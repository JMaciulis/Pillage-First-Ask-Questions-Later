// Local testing (fork): replay a TraviSim run's military actions
// (travisim-build-order/4): academy research, troop training, raids and
// scouting, against the same Pillage First neighbours (same seed).
//
// Each action runs, in file order, once the upgrades before it in the file
// have started and Pillage First can do it (resources, research done, troops
// at home). While any action waits, a "buildOrderActionCheck" event tries
// again every game minute. What happened is stored per action, for the
// comparison with the sim.

import { z } from 'zod';
import { PLAYER_ID } from '@pillage-first/game-assets/player';
import { getUnitDefinition } from '@pillage-first/game-assets/utils/units';
import {
  type Resource,
  resourceSchema,
} from '@pillage-first/types/models/resource';
import { type UnitId, unitIdSchema } from '@pillage-first/types/models/unit';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import type { CreateEvents } from '../http/events/resolver';
import { selectTribeByVillageId } from '../queries/village-queries';
import { getActionReplayStart, runBuildOrderTrade } from './build-order-log';
import { startCelebration } from './celebration';
import { getMerchantAmount, getVillageMerchantStats } from './marketplace';
import {
  calculateResourceSiteResourcesAt,
  subtractResourceSiteResourcesAt,
} from './resource-site';
import { getVillageTileId } from './village';

export const BUILD_ORDER_ACTION_TYPES = [
  'research',
  'train',
  'raid',
  'scout',
  // travisim-empire/1: several cities
  'settler',
  'celebration',
  'found',
  'ship',
] as const;

export type BuildOrderActionType = (typeof BUILD_ORDER_ACTION_TYPES)[number];

export const ACTION_CHECK_INTERVAL_MS = 60_000;

// Open entries read per run: the runner stops at the first one that waits, and
// files with thousands of raids made reading them all on every event slow
const OPEN_BATCH = 50;

const tableExists = (database: DbFacade, name: string): boolean =>
  database.selectValue({
    sql: "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = $name;",
    bind: { $name: name },
    schema: z.number(),
  }) === 1;

export const ensureBuildOrderActionsTable = (database: DbFacade): void => {
  database.exec({
    sql: `
      CREATE TABLE IF NOT EXISTS build_order_actions (
        id INTEGER PRIMARY KEY,
        village_id INTEGER NOT NULL,
        order_index INTEGER NOT NULL,
        type TEXT NOT NULL,
        data TEXT NOT NULL,
        after_started INTEGER NOT NULL,
        sim_tick INTEGER,
        done_at INTEGER,
        last_error TEXT
      );
    `,
  });
};

export const clearBuildOrderActions = (
  database: DbFacade,
  villageId: number,
): void => {
  if (!tableExists(database, 'build_order_actions')) {
    return;
  }
  database.exec({
    sql: 'DELETE FROM build_order_actions WHERE village_id = $village_id;',
    bind: { $village_id: villageId },
  });
};

export const addBuildOrderAction = (
  database: DbFacade,
  args: {
    villageId: number;
    orderIndex: number;
    type: BuildOrderActionType;
    data: Record<string, unknown>;
    afterStarted: number;
    simTick: number | null;
  },
): void => {
  ensureBuildOrderActionsTable(database);
  database.exec({
    sql: `
      INSERT INTO build_order_actions (village_id, order_index, type, data, after_started, sim_tick)
      VALUES ($village_id, $order_index, $type, $data, $after_started, $sim_tick);
    `,
    bind: {
      $village_id: args.villageId,
      $order_index: args.orderIndex,
      $type: args.type,
      $data: JSON.stringify(args.data),
      $after_started: args.afterStarted,
      $sim_tick: args.simTick,
    },
  });
};

const troopsDataSchema = z.record(z.string(), z.int().positive());

const actionDataSchema = z.looseObject({
  pfUnit: unitIdSchema.optional(),
  count: z.int().positive().optional(),
  tile: z.int().positive().optional(),
  what: z.enum(['resources', 'defences']).optional(),
  troops: troopsDataSchema.optional(),
  name: z.string().optional(),
  // ship: target city number and what the sim's merchants carried
  to: z.int().positive().optional(),
  resources: z.record(z.string(), z.number()).optional(),
  // found: where (for the action queue)
  x: z.number().optional(),
  y: z.number().optional(),
});

// TraviSim sends 750 of each resource with the settlers; Pillage First's new
// village starts with 750 of each out of nothing, so the replay takes them
// from the sending village instead
const FOUNDING_RESOURCES = [750, 750, 750, 750] as const;

const sumOf = (amounts: number[]): number => {
  let total = 0;
  for (const amount of amounts) {
    total += amount;
  }
  return total;
};

const SETTLER_BY_TRIBE: Record<string, UnitId> = {
  romans: 'ROMAN_SETTLER',
  gauls: 'GAUL_SETTLER',
  teutons: 'TEUTONIC_SETTLER',
  egyptians: 'EGYPTIAN_SETTLER',
  huns: 'HUN_SETTLER',
};

const settlerOf = (database: DbFacade, villageId: number): UnitId => {
  const tribe = database.selectValue({
    sql: selectTribeByVillageId,
    bind: { $village_id: villageId },
    schema: z.string(),
  })!;
  return SETTLER_BY_TRIBE[tribe];
};

// The village of TraviSim city `city` of the imported file, once founded
export const getBuildOrderCityVillageId = (
  database: DbFacade,
  city: number,
): number | null => {
  if (!tableExists(database, 'build_order_cities')) {
    return null;
  }
  return (
    database.selectValue({
      sql: 'SELECT village_id FROM build_order_cities WHERE city = $city;',
      bind: { $city: city },
      schema: z.number().nullable(),
    }) ?? null
  );
};

class Wait extends Error {}

const troopsAtHome = (
  database: DbFacade,
  tileId: number,
  unitId: UnitId,
): number =>
  database.selectValue({
    sql: `
      SELECT COALESCE(SUM(amount), 0) FROM troops
      WHERE tile_id = $tile_id AND source_tile_id = $tile_id
        AND unit_id = (SELECT id FROM unit_ids WHERE unit = $unit_id);
    `,
    bind: { $tile_id: tileId, $unit_id: unitId },
    schema: z.number(),
  })!;

// Units of this type still training, or out and coming back
const moreComing = (
  database: DbFacade,
  villageId: number,
  unitId: UnitId,
): boolean =>
  database.selectValue({
    sql: `
      SELECT COUNT(*) FROM events
      WHERE village_id = $village_id
        AND (
          (type = 'troopTraining' AND json_extract(meta, '$.unitId') = $unit_id)
          OR (
            type IN ('troopMovementRaid', 'troopMovementReturn')
            AND EXISTS (
              SELECT 1 FROM json_each(json_extract(meta, '$.troops'))
              WHERE json_extract(value, '$.unitId') = $unit_id
            )
          )
        );
    `,
    bind: { $village_id: villageId, $unit_id: unitId },
    schema: z.number(),
  })! > 0;

const trainingBuilding = (unitId: UnitId) => {
  const { category } = getUnitDefinition(unitId);
  return category === 'cavalry'
    ? ({
        buildingId: 'STABLE',
        durationEffectId: 'stableTrainingDuration',
      } as const)
    : ({
        buildingId: 'BARRACKS',
        durationEffectId: 'barracksTrainingDuration',
      } as const);
};

const runAction = (
  database: DbFacade,
  createEvents: CreateEvents,
  villageId: number,
  type: BuildOrderActionType,
  data: z.infer<typeof actionDataSchema>,
  timestamp: number,
): void => {
  const tileId = getVillageTileId(database, villageId);

  if (type === 'research') {
    createEvents<'unitResearch'>(database, {
      type: 'unitResearch',
      villageId,
      unitId: data.pfUnit!,
      startsAt: timestamp,
    });
    return;
  }

  if (type === 'celebration') {
    // TraviSim's small celebration (throws while one runs or it can't be paid)
    startCelebration(database, villageId, PLAYER_ID, 'small', timestamp);
    return;
  }

  if (type === 'found') {
    const settler = settlerOf(database, villageId);
    if (troopsAtHome(database, tileId, settler) < 3) {
      throw new Wait('waiting for 3 settlers at home');
    }
    const r = calculateResourceSiteResourcesAt(database, tileId, timestamp);
    if (
      [r.currentWood, r.currentClay, r.currentIron, r.currentWheat].some(
        (amount, i) => amount < FOUNDING_RESOURCES[i],
      )
    ) {
      throw new Wait('waiting for 750 of each resource for the new village');
    }
    // Pillage First checks culture points and the tile
    createEvents<'troopMovementFindNewVillage'>(database, {
      type: 'troopMovementFindNewVillage',
      villageId,
      troops: [{ unitId: settler, amount: 3, tileId, sourceTileId: tileId }],
      originTileId: tileId,
      targetTileId: data.tile!,
      startsAt: timestamp,
    });
    subtractResourceSiteResourcesAt(
      database,
      tileId,
      timestamp,
      () => FOUNDING_RESOURCES,
    );
    return;
  }

  if (type === 'ship') {
    const targetVillageId = getBuildOrderCityVillageId(database, data.to!);
    if (targetVillageId === null) {
      throw new Wait(`waiting for city ${data.to} to be founded`);
    }
    const { merchant, marketplaceLevel, usedMerchantAmount } =
      getVillageMerchantStats(database, villageId);
    const free = marketplaceLevel - usedMerchantAmount;
    if (free <= 0) {
      throw new Wait('waiting for free merchants');
    }
    // The sim's amounts, or what this village has and its free merchants carry
    const r = calculateResourceSiteResourcesAt(database, tileId, timestamp);
    const wanted = data.resources ?? {};
    const keys = ['wood', 'clay', 'iron', 'crop'] as const;
    const have = [r.currentWood, r.currentClay, r.currentIron, r.currentWheat];
    let amounts = keys.map((k, i) =>
      Math.max(0, Math.min(Math.floor(wanted[k] ?? 0), Math.floor(have[i]))),
    );
    let total = sumOf(amounts);
    const capacity = free * merchant.merchantCapacity;
    if (total > capacity) {
      amounts = amounts.map((a) => Math.floor((a * capacity) / total));
      total = sumOf(amounts);
    }
    if (total === 0) {
      throw new Wait('waiting for resources to ship');
    }
    const resources = {
      wood: amounts[0],
      clay: amounts[1],
      iron: amounts[2],
      wheat: amounts[3],
    };
    createEvents<'resourceTransfer'>(database, {
      type: 'resourceTransfer',
      villageId,
      targetVillageId,
      originTileId: tileId,
      targetTileId: getVillageTileId(database, targetVillageId),
      resources,
      merchantAmount: getMerchantAmount(resources, merchant.merchantCapacity),
      repeatRemaining: 0,
      repeatResources: resources,
      startsAt: timestamp,
    });
    return;
  }

  if (type === 'train' || type === 'settler') {
    const unitId =
      type === 'settler' ? settlerOf(database, villageId) : data.pfUnit!;
    const { buildingId, durationEffectId } =
      type === 'settler'
        ? ({
            buildingId: 'RESIDENCE',
            durationEffectId: 'residenceTrainingDuration',
          } as const)
        : trainingBuilding(unitId);
    // After what this building is training already, like the training queue
    const queueEnd = database.selectValue({
      sql: `
        SELECT COALESCE(MAX(resolves_at), $now) FROM events
        WHERE type = 'troopTraining' AND village_id = $village_id
          AND json_extract(meta, '$.buildingId') = $building_id;
      `,
      bind: {
        $now: timestamp,
        $village_id: villageId,
        $building_id: buildingId,
      },
      schema: z.number(),
    })!;
    createEvents<'troopTraining'>(database, {
      type: 'troopTraining',
      villageId,
      unitId,
      amount: type === 'settler' ? 1 : data.count!,
      buildingId,
      durationEffectId,
      batchId: `travisim-${timestamp}-${unitId}`,
      startsAt: Math.max(queueEnd, timestamp),
    });
    return;
  }

  // raid / scout: the sim's amounts. Losses can differ a little from the
  // sim, so when no more of a unit is training or on its way, the troops at
  // home go instead (if any).
  const wanted: [UnitId, number][] = [];
  for (const [unitId, amount] of Object.entries(data.troops ?? {}) as [
    UnitId,
    number,
  ][]) {
    const home = troopsAtHome(database, tileId, unitId);
    if (home >= amount) {
      wanted.push([unitId, amount]);
    } else if (home > 0 && !moreComing(database, villageId, unitId)) {
      wanted.push([unitId, home]);
    } else {
      throw new Wait(`waiting for ${amount} ${unitId} at home`);
    }
  }
  createEvents<'troopMovementRaid'>(database, {
    type: 'troopMovementRaid',
    villageId,
    troops: wanted.map(([unitId, amount]) => ({
      unitId,
      amount,
      tileId,
      sourceTileId: tileId,
    })),
    originTileId: tileId,
    targetTileId: data.tile!,
    ...(type === 'scout'
      ? {
          scoutingTarget:
            data.what === 'resources' ? 'resources' : 'defensiveStructures',
        }
      : {}),
    startsAt: timestamp,
  });
};

const scheduleCheck = (
  database: DbFacade,
  createEvents: CreateEvents,
  villageId: number,
  timestamp: number,
): void => {
  const pending = database.selectValue({
    sql: `
      SELECT COUNT(*) FROM events
      WHERE type = 'buildOrderActionCheck' AND village_id = $village_id;
    `,
    bind: { $village_id: villageId },
    schema: z.number(),
  })!;
  if (pending > 0) {
    return;
  }
  createEvents<'buildOrderActionCheck'>(database, {
    type: 'buildOrderActionCheck',
    villageId,
    startsAt: timestamp,
    duration: ACTION_CHECK_INTERVAL_MS,
  });
};

// Run the due actions in order; stop at the first one that has to wait.
export const makeDueBuildOrderActions = (
  database: DbFacade,
  createEvents: CreateEvents,
  villageId: number,
  timestamp: number,
): void => {
  if (!tableExists(database, 'build_order_actions')) {
    return;
  }

  const startedCount = tableExists(database, 'build_order_log')
    ? database.selectValue({
        sql: 'SELECT COUNT(*) FROM build_order_log WHERE village_id = $village_id;',
        bind: { $village_id: villageId },
        schema: z.number(),
      })!
    : 0;

  type OpenEntry =
    | {
        kind: 'action';
        id: number;
        orderIndex: number;
        type: BuildOrderActionType;
        data: string;
        afterStarted: number;
        simTick: number | null;
      }
    | {
        kind: 'trade';
        id: number;
        orderIndex: number;
        sell: Resource;
        buy: Resource;
        give: number;
        afterStarted: number;
        simTick: number | null;
      };

  const open: OpenEntry[] = database
    .selectObjects({
      sql: `
        SELECT id, order_index, type, data, after_started, sim_tick
        FROM build_order_actions
        WHERE village_id = $village_id AND done_at IS NULL
        ORDER BY order_index
        LIMIT ${OPEN_BATCH};
      `,
      bind: { $village_id: villageId },
      schema: z.strictObject({
        id: z.number(),
        order_index: z.number(),
        type: z.enum(BUILD_ORDER_ACTION_TYPES),
        data: z.string(),
        after_started: z.number(),
        sim_tick: z.number().nullable(),
      }),
    })
    .map((row) => ({
      kind: 'action' as const,
      id: row.id,
      orderIndex: row.order_index,
      type: row.type,
      data: row.data,
      afterStarted: row.after_started,
      simTick: row.sim_tick,
    }));

  // The file's NPC trades run in the same order (it has actions, so
  // makeDueBuildOrderTrades leaves them to us)
  let tradeBatchFull = false;
  if (tableExists(database, 'build_order_trades')) {
    const trades = database.selectObjects({
      sql: `
        SELECT id, order_index, sell, buy, give, after_started, sim_tick
        FROM build_order_trades
        WHERE village_id = $village_id AND done_at IS NULL
        ORDER BY order_index
        LIMIT ${OPEN_BATCH};
      `,
      bind: { $village_id: villageId },
      schema: z.strictObject({
        id: z.number(),
        order_index: z.number(),
        sell: resourceSchema,
        buy: resourceSchema,
        give: z.number(),
        after_started: z.number(),
        sim_tick: z.number().nullable(),
      }),
    });
    for (const row of trades) {
      open.push({
        kind: 'trade',
        id: row.id,
        orderIndex: row.order_index,
        sell: row.sell,
        buy: row.buy,
        give: row.give,
        afterStarted: row.after_started,
        simTick: row.sim_tick,
      });
    }
    tradeBatchFull = trades.length === OPEN_BATCH;
    open.sort((x, y) => x.orderIndex - y.orderIndex);
  }

  // Each list was read only up to OPEN_BATCH entries: past the last one read of
  // a full list, the other list could skip entries, so stop there and read again
  const actionBatchFull =
    open.filter((entry) => entry.kind === 'action').length === OPEN_BATCH;
  let cutoff = Number.POSITIVE_INFINITY;
  for (const [kind, full] of [
    ['action', actionBatchFull],
    ['trade', tradeBatchFull],
  ] as const) {
    if (full) {
      const last = open.filter((entry) => entry.kind === kind).at(-1);
      cutoff = Math.min(cutoff, last ? last.orderIndex : cutoff);
    }
  }
  const batch = open.filter((entry) => entry.orderIndex <= cutoff);

  // Never earlier than the sim did it: the file's amounts (trades, troops) fit
  // the sim's village at that minute
  const importedAt = getActionReplayStart(database, villageId);

  for (const entry of batch) {
    if (
      importedAt !== null &&
      entry.simTick !== null &&
      timestamp < importedAt + entry.simTick * 60_000
    ) {
      scheduleCheck(database, createEvents, villageId, timestamp);
      return;
    }
    if (entry.afterStarted > startedCount) {
      // Upgrades before it haven't started yet: a build start checks again
      scheduleCheck(database, createEvents, villageId, timestamp);
      return;
    }
    if (entry.kind === 'trade') {
      if (
        runBuildOrderTrade(
          database,
          createEvents,
          villageId,
          entry,
          timestamp,
        ) === 'wait'
      ) {
        scheduleCheck(database, createEvents, villageId, timestamp);
        return;
      }
      continue;
    }
    try {
      runAction(
        database,
        createEvents,
        villageId,
        entry.type,
        actionDataSchema.parse(JSON.parse(entry.data)),
        timestamp,
      );
    } catch (error) {
      database.exec({
        sql: 'UPDATE build_order_actions SET last_error = $error WHERE id = $id;',
        bind: {
          $id: entry.id,
          $error: error instanceof Error ? error.message : String(error),
        },
      });
      scheduleCheck(database, createEvents, villageId, timestamp);
      return;
    }
    database.exec({
      sql: 'UPDATE build_order_actions SET done_at = $done_at, last_error = NULL WHERE id = $id;',
      bind: { $id: entry.id, $done_at: timestamp },
    });
  }

  // All read entries ran: there may be more
  if (cutoff !== Number.POSITIVE_INFINITY) {
    makeDueBuildOrderActions(database, createEvents, villageId, timestamp);
  }
};

// True while an action or trade that comes before the next waiting upgrade in
// the imported file is still open: the upgrade waits for it, like in the sim
// (otherwise the building queue spends what the action was waiting for).
export const isNextUpgradeHeldByActions = (
  database: DbFacade,
  villageId: number,
): boolean => {
  if (!tableExists(database, 'build_order_actions')) {
    return false;
  }
  const startedCount = tableExists(database, 'build_order_log')
    ? database.selectValue({
        sql: 'SELECT COUNT(*) FROM build_order_log WHERE village_id = $village_id;',
        bind: { $village_id: villageId },
        schema: z.number(),
      })!
    : 0;
  const actions = database.selectValue({
    sql: `
      SELECT COUNT(*) FROM build_order_actions
      WHERE village_id = $village_id AND done_at IS NULL AND after_started <= $started;
    `,
    bind: { $village_id: villageId, $started: startedCount },
    schema: z.number(),
  })!;
  if (actions > 0) {
    return true;
  }
  if (!tableExists(database, 'build_order_trades')) {
    return false;
  }
  const hasActions =
    database.selectValue({
      sql: 'SELECT COUNT(*) FROM build_order_actions WHERE village_id = $village_id;',
      bind: { $village_id: villageId },
      schema: z.number(),
    })! > 0;
  return (
    hasActions &&
    database.selectValue({
      sql: `
        SELECT COUNT(*) FROM build_order_trades
        WHERE village_id = $village_id AND done_at IS NULL AND after_started <= $started;
      `,
      bind: { $village_id: villageId, $started: startedCount },
      schema: z.number(),
    })! > 0
  );
};

export const buildOrderActionRowSchema = z.strictObject({
  orderIndex: z.number(),
  type: z.enum(BUILD_ORDER_ACTION_TYPES),
  simTick: z.number().nullable(),
  doneAt: z.number().nullable(),
  lastError: z.string().nullable(),
});

export const getBuildOrderActions = (database: DbFacade, villageId: number) => {
  if (!tableExists(database, 'build_order_actions')) {
    return [];
  }
  return database.selectObjects({
    sql: `
      SELECT order_index AS orderIndex, type, sim_tick AS simTick,
        done_at AS doneAt, last_error AS lastError
      FROM build_order_actions
      WHERE village_id = $village_id
      ORDER BY order_index;
    `,
    bind: { $village_id: villageId },
    schema: buildOrderActionRowSchema,
  });
};

// The imported build order's waiting actions (research, training, raids,
// scouting, NPC trades and quest claims), in file order, for the action queue
// next to the building queue. Upgrades are shown there already.
export const actionQueueEntrySchema = z.strictObject({
  orderIndex: z.number(),
  type: z.enum([...BUILD_ORDER_ACTION_TYPES, 'trade', 'quest']),
  unitId: unitIdSchema.nullable(),
  count: z.number().nullable(),
  targetName: z.string().nullable(),
  what: z.string().nullable(),
  sell: z.string().nullable(),
  buy: z.string().nullable(),
  questId: z.string().nullable(),
  simTick: z.number().nullable(),
  lastError: z.string().nullable(),
});

export type ActionQueueEntry = z.infer<typeof actionQueueEntrySchema>;

const countTroops = (troops: Record<string, number> | undefined): number => {
  let total = 0;
  for (const amount of Object.values(troops ?? {})) {
    total += amount;
  }
  return total;
};

export const getActionQueue = (
  database: DbFacade,
  villageId: number,
  limit: number,
): { total: number; entries: ActionQueueEntry[] } => {
  const entries: ActionQueueEntry[] = [];
  let total = 0;
  const empty = {
    unitId: null,
    count: null,
    targetName: null,
    what: null,
    sell: null,
    buy: null,
    questId: null,
    simTick: null,
    lastError: null,
  };

  if (tableExists(database, 'build_order_actions')) {
    total += database.selectValue({
      sql: 'SELECT COUNT(*) FROM build_order_actions WHERE village_id = $village_id AND done_at IS NULL;',
      bind: { $village_id: villageId },
      schema: z.number(),
    })!;
    const rows = database.selectObjects({
      sql: `
        SELECT order_index AS orderIndex, type, data, sim_tick AS simTick, last_error AS lastError
        FROM build_order_actions
        WHERE village_id = $village_id AND done_at IS NULL
        ORDER BY order_index
        LIMIT $limit;
      `,
      bind: { $village_id: villageId, $limit: limit },
      schema: z.strictObject({
        orderIndex: z.number(),
        type: z.enum(BUILD_ORDER_ACTION_TYPES),
        data: z.string(),
        simTick: z.number().nullable(),
        lastError: z.string().nullable(),
      }),
    });
    for (const row of rows) {
      const data = actionDataSchema.parse(JSON.parse(row.data));
      const troops = data.troops ?? {};
      const [firstUnit] = Object.keys(troops);
      const unit =
        data.pfUnit ?? (firstUnit ? unitIdSchema.parse(firstUnit) : null);
      entries.push({
        ...empty,
        orderIndex: row.orderIndex,
        type: row.type,
        unitId: unit,
        count:
          data.count ??
          (data.troops
            ? countTroops(data.troops)
            : data.resources
              ? countTroops(data.resources)
              : null),
        targetName:
          typeof data.name === 'string'
            ? data.name
            : row.type === 'found'
              ? `${data.x}|${data.y}`
              : row.type === 'ship'
                ? `${data.to}`
                : null,
        what: data.what ?? null,
        simTick: row.simTick,
        lastError: row.lastError,
      });
    }
  }

  if (tableExists(database, 'build_order_trades')) {
    total += database.selectValue({
      sql: 'SELECT COUNT(*) FROM build_order_trades WHERE village_id = $village_id AND done_at IS NULL;',
      bind: { $village_id: villageId },
      schema: z.number(),
    })!;
    const rows = database.selectObjects({
      sql: `
        SELECT order_index AS orderIndex, sell, buy, give
        FROM build_order_trades
        WHERE village_id = $village_id AND done_at IS NULL
        ORDER BY order_index
        LIMIT $limit;
      `,
      bind: { $village_id: villageId, $limit: limit },
      schema: z.strictObject({
        orderIndex: z.number(),
        sell: z.string(),
        buy: z.string(),
        give: z.number(),
      }),
    });
    for (const row of rows) {
      entries.push({
        ...empty,
        orderIndex: row.orderIndex,
        type: 'trade',
        count: row.give,
        sell: row.sell,
        buy: row.buy,
      });
    }
  }

  if (tableExists(database, 'build_order_quests')) {
    total += database.selectValue({
      sql: 'SELECT COUNT(*) FROM build_order_quests WHERE village_id = $village_id AND claimed_at IS NULL;',
      bind: { $village_id: villageId },
      schema: z.number(),
    })!;
    const rows = database.selectObjects({
      sql: `
        SELECT order_index AS orderIndex, quest_id AS questId
        FROM build_order_quests
        WHERE village_id = $village_id AND claimed_at IS NULL
        ORDER BY order_index
        LIMIT $limit;
      `,
      bind: { $village_id: villageId, $limit: limit },
      schema: z.strictObject({ orderIndex: z.number(), questId: z.string() }),
    });
    for (const row of rows) {
      entries.push({
        ...empty,
        orderIndex: row.orderIndex,
        type: 'quest',
        questId: row.questId,
      });
    }
  }

  entries.sort((a, b) => a.orderIndex - b.orderIndex);
  return { total, entries: entries.slice(0, limit) };
};
