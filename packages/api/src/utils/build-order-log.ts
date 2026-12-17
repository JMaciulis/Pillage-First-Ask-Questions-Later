import { z } from 'zod';
import { PLAYER_ID } from '@pillage-first/game-assets/player';
import { getQuestRewards } from '@pillage-first/game-assets/utils/quests';
import { questIdSchema } from '@pillage-first/types/models/quest';
import {
  type Resource,
  resourceSchema,
} from '@pillage-first/types/models/resource';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import { isResourceQuestReward } from '@pillage-first/utils/guards/quest';
import type { CreateEvents } from '../http/events/resolver';
import { executeNpcTrade, previewNpcTrade } from './npc-trade';
import { collectQuestReward } from './quest-collection';
import { calculateResourceSiteResourcesAt } from './resource-site';
import { getVillageTileId } from './village';

// Local testing (fork): remember each imported TraviSim build order, and what
// Pillage First's village looked like when each queued upgrade started, so the
// two can be compared side by side. Tables are created on first use, so
// existing worlds get them too.

export const ensureBuildOrderTables = (database: DbFacade): void => {
  database.execMulti({
    sql: `
      CREATE TABLE IF NOT EXISTS build_order_imports (
        id INTEGER PRIMARY KEY,
        village_id INTEGER NOT NULL,
        imported_at INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS build_order_log (
        id INTEGER PRIMARY KEY,
        village_id INTEGER NOT NULL,
        building_field_id INTEGER NOT NULL,
        level INTEGER NOT NULL,
        started_at INTEGER NOT NULL,
        duration INTEGER NOT NULL,
        wood INTEGER NOT NULL,
        clay INTEGER NOT NULL,
        iron INTEGER NOT NULL,
        wheat INTEGER NOT NULL,
        wood_production REAL NOT NULL,
        clay_production REAL NOT NULL,
        iron_production REAL NOT NULL,
        wheat_production REAL NOT NULL
      );
    `,
  });

  // Quest reward claims from the build order (travisim-build-order/2)
  database.exec({
    sql: `
      CREATE TABLE IF NOT EXISTS build_order_quests (
        id INTEGER PRIMARY KEY,
        village_id INTEGER NOT NULL,
        order_index INTEGER NOT NULL,
        quest_id TEXT NOT NULL,
        after_started INTEGER NOT NULL,
        claimed_at INTEGER,
        wood INTEGER,
        clay INTEGER,
        iron INTEGER,
        wheat INTEGER,
        wood_production REAL,
        clay_production REAL,
        iron_production REAL,
        wheat_production REAL
      );
    `,
  });

  // NPC trades from the build order (travisim-build-order/3)
  database.exec({
    sql: `
      CREATE TABLE IF NOT EXISTS build_order_trades (
        id INTEGER PRIMARY KEY,
        village_id INTEGER NOT NULL,
        order_index INTEGER NOT NULL,
        sell TEXT NOT NULL,
        buy TEXT NOT NULL,
        give INTEGER NOT NULL,
        after_started INTEGER NOT NULL,
        done_at INTEGER,
        received INTEGER,
        wood INTEGER,
        clay INTEGER,
        iron INTEGER,
        wheat INTEGER,
        wood_production REAL,
        clay_production REAL,
        iron_production REAL,
        wheat_production REAL
      );
    `,
  });

  // Added later: the building type, so buildings still match after they are
  // moved to another site (village layout rearranging changes the field id)
  const hasBuildingId =
    database.selectValue({
      sql: "SELECT COUNT(*) FROM pragma_table_info('build_order_log') WHERE name = 'building_id';",
      schema: z.number(),
    }) === 1;
  if (!hasBuildingId) {
    database.exec({
      sql: 'ALTER TABLE build_order_log ADD COLUMN building_id TEXT;',
    });
  }

  // Added later: the sim minute of each trade, so a file with military
  // actions never trades earlier than the sim did
  const hasTradeSimTick =
    database.selectValue({
      sql: "SELECT COUNT(*) FROM pragma_table_info('build_order_trades') WHERE name = 'sim_tick';",
      schema: z.number(),
    }) === 1;
  if (!hasTradeSimTick) {
    database.exec({
      sql: 'ALTER TABLE build_order_trades ADD COLUMN sim_tick INTEGER;',
    });
  }
  const hasQuestSimTick =
    database.selectValue({
      sql: "SELECT COUNT(*) FROM pragma_table_info('build_order_quests') WHERE name = 'sim_tick';",
      schema: z.number(),
    }) === 1;
  if (!hasQuestSimTick) {
    database.exec({
      sql: 'ALTER TABLE build_order_quests ADD COLUMN sim_tick INTEGER;',
    });
  }
};

// Local testing (fork): files with military actions (travisim-build-order/4)
// replay their trades, actions and quest claims no earlier than the sim's
// minute (their amounts fit the sim's village then). The import time, or null
// for other files.
export const getActionReplayStart = (
  database: DbFacade,
  villageId: number,
): number | null => {
  if (
    !tableExists(database, 'build_order_actions') ||
    !tableExists(database, 'build_order_imports')
  ) {
    return null;
  }
  const actions = database.selectValue({
    sql: 'SELECT COUNT(*) FROM build_order_actions WHERE village_id = $village_id;',
    bind: { $village_id: villageId },
    schema: z.number(),
  })!;
  if (actions === 0) {
    return null;
  }
  return (
    database.selectValue({
      sql: 'SELECT MAX(imported_at) FROM build_order_imports WHERE village_id = $village_id;',
      bind: { $village_id: villageId },
      schema: z.number().nullable(),
    }) ?? null
  );
};

const buildOrderTablesExist = (database: DbFacade): boolean =>
  database.selectValue({
    sql: "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'build_order_log';",
    schema: z.number(),
  }) === 1;

export const saveBuildOrderImport = (
  database: DbFacade,
  villageId: number,
  importedAt: number,
  orders: Record<string, unknown>[],
): void => {
  ensureBuildOrderTables(database);
  database.exec({
    sql: 'DELETE FROM build_order_imports WHERE village_id = $village_id;',
    bind: { $village_id: villageId },
  });
  database.exec({
    sql: 'DELETE FROM build_order_log WHERE village_id = $village_id;',
    bind: { $village_id: villageId },
  });
  database.exec({
    sql: 'DELETE FROM build_order_quests WHERE village_id = $village_id;',
    bind: { $village_id: villageId },
  });
  database.exec({
    sql: 'DELETE FROM build_order_trades WHERE village_id = $village_id;',
    bind: { $village_id: villageId },
  });
  database.exec({
    sql: `
      INSERT INTO build_order_imports (village_id, imported_at, data)
      VALUES ($village_id, $imported_at, $data);
    `,
    bind: {
      $village_id: villageId,
      $imported_at: importedAt,
      $data: JSON.stringify(orders),
    },
  });
};

export type ResourceSnapshot = {
  resources: [number, number, number, number];
  production: [number, number, number, number];
};

// Before the upgrade is paid, like TraviSim's snapshot
export const takeResourceSnapshot = (
  database: DbFacade,
  villageId: number,
  timestamp: number,
): ResourceSnapshot => {
  const r = calculateResourceSiteResourcesAt(
    database,
    getVillageTileId(database, villageId),
    timestamp,
  );
  return {
    resources: [r.currentWood, r.currentClay, r.currentIron, r.currentWheat],
    production: [
      r.hourlyProduction.wood,
      r.hourlyProduction.clay,
      r.hourlyProduction.iron,
      r.hourlyProduction.wheat,
    ],
  };
};

export const logBuildOrderStart = (
  database: DbFacade,
  args: {
    villageId: number;
    buildingId: string;
    buildingFieldId: number;
    level: number;
    startedAt: number;
    snapshot: ResourceSnapshot;
  },
): void => {
  if (!buildOrderTablesExist(database)) {
    return;
  }
  ensureBuildOrderTables(database);

  const duration =
    database.selectValue({
      sql: `
        SELECT duration FROM events
        WHERE village_id = $village_id
          AND type = 'buildingLevelChange'
          AND CAST(JSON_EXTRACT(meta, '$.buildingFieldId') AS INTEGER) = $field_id
          AND CAST(JSON_EXTRACT(meta, '$.level') AS INTEGER) = $level
        ORDER BY id DESC
        LIMIT 1;
      `,
      bind: {
        $village_id: args.villageId,
        $field_id: args.buildingFieldId,
        $level: args.level,
      },
      schema: z.number().nullable(),
    }) ?? 0;

  const [wood, clay, iron, wheat] = args.snapshot.resources;
  const [woodP, clayP, ironP, wheatP] = args.snapshot.production;

  database.exec({
    sql: `
      INSERT INTO build_order_log (
        village_id, building_id, building_field_id, level, started_at, duration,
        wood, clay, iron, wheat,
        wood_production, clay_production, iron_production, wheat_production
      )
      VALUES (
        $village_id, $building_id, $field_id, $level, $started_at, $duration,
        $wood, $clay, $iron, $wheat,
        $wood_p, $clay_p, $iron_p, $wheat_p
      );
    `,
    bind: {
      $village_id: args.villageId,
      $building_id: args.buildingId,
      $field_id: args.buildingFieldId,
      $level: args.level,
      $started_at: args.startedAt,
      $duration: duration,
      $wood: Math.floor(wood),
      $clay: Math.floor(clay),
      $iron: Math.floor(iron),
      $wheat: Math.floor(wheat),
      $wood_p: woodP,
      $clay_p: clayP,
      $iron_p: ironP,
      $wheat_p: wheatP,
    },
  });
};

// A quest claim waits until every upgrade before it in the build order has
// started (`after_started`), like the sim claims it between those orders.
export const addBuildOrderQuest = (
  database: DbFacade,
  args: {
    villageId: number;
    orderIndex: number;
    questId: string;
    afterStarted: number;
    simTick?: number | null;
  },
): void => {
  database.exec({
    sql: `
      INSERT INTO build_order_quests (village_id, order_index, quest_id, after_started, sim_tick)
      VALUES ($village_id, $order_index, $quest_id, $after_started, $sim_tick);
    `,
    bind: {
      $village_id: args.villageId,
      $order_index: args.orderIndex,
      $quest_id: args.questId,
      $after_started: args.afterStarted,
      $sim_tick: args.simTick ?? null,
    },
  });
};

const tableExists = (database: DbFacade, name: string): boolean =>
  database.selectValue({
    sql: "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = $name;",
    bind: { $name: name },
    schema: z.number(),
  }) === 1;

// Claim the build order's quest rewards that are due: in order, each once the
// upgrades before it have started and PF has the quest completed. Called after
// an upgrade is paid and when a build finishes, like the sim checks.
// Whether a quest's resource reward fits in storage now (like TraviSim's claim
// rule); null for an unknown quest id.
const parsedRewardFits = (
  database: DbFacade,
  villageId: number,
  questId: string,
  timestamp: number,
): boolean | null => {
  const parsed = questIdSchema.safeParse(questId);
  if (!parsed.success) {
    return null;
  }
  let amount = 0;
  for (const reward of getQuestRewards(parsed.data)) {
    if (isResourceQuestReward(reward)) {
      amount += reward.amount;
    }
  }
  if (amount === 0) {
    return true;
  }
  const site = calculateResourceSiteResourcesAt(
    database,
    getVillageTileId(database, villageId),
    timestamp,
  );
  return (
    site.currentWood + amount <= site.warehouseCapacity &&
    site.currentClay + amount <= site.warehouseCapacity &&
    site.currentIron + amount <= site.warehouseCapacity &&
    site.currentWheat + amount <= site.granaryCapacity
  );
};

export const claimDueBuildOrderQuests = (
  database: DbFacade,
  villageId: number,
  timestamp: number,
): void => {
  if (!tableExists(database, 'build_order_quests')) {
    return;
  }

  const startedCount = database.selectValue({
    sql: 'SELECT COUNT(*) FROM build_order_log WHERE village_id = $village_id;',
    bind: { $village_id: villageId },
    schema: z.number(),
  })!;

  const due = database.selectObjects({
    sql: `
      SELECT id, quest_id AS questId, sim_tick AS simTick
      FROM build_order_quests
      WHERE village_id = $village_id
        AND claimed_at IS NULL
        AND after_started <= $started
      ORDER BY order_index;
    `,
    bind: { $village_id: villageId, $started: startedCount },
    schema: z.strictObject({
      id: z.number(),
      questId: z.string(),
      simTick: z.number().nullable(),
    }),
  });
  const replayStart = getActionReplayStart(database, villageId);

  for (const { id, questId, simTick } of due) {
    if (
      replayStart !== null &&
      simTick !== null &&
      timestamp < replayStart + simTick * 60_000
    ) {
      // Not before the sim claimed it (the reward may not fit yet)
      return;
    }
    if (
      replayStart !== null &&
      parsedRewardFits(database, villageId, questId, timestamp) === false
    ) {
      // The sim claims only when the reward fits in storage: wait for room
      return;
    }
    const snapshot = takeResourceSnapshot(database, villageId, timestamp);
    const parsedQuestId = questIdSchema.safeParse(questId);
    if (
      !parsedQuestId.success ||
      !collectQuestReward(
        database,
        PLAYER_ID,
        villageId,
        parsedQuestId.data,
        timestamp,
      )
    ) {
      // Not completed in PF yet: keep the order, try again later
      return;
    }

    const [wood, clay, iron, wheat] = snapshot.resources;
    const [woodP, clayP, ironP, wheatP] = snapshot.production;
    database.exec({
      sql: `
        UPDATE build_order_quests
        SET claimed_at = $claimed_at,
          wood = $wood, clay = $clay, iron = $iron, wheat = $wheat,
          wood_production = $wood_p, clay_production = $clay_p,
          iron_production = $iron_p, wheat_production = $wheat_p
        WHERE id = $id;
      `,
      bind: {
        $id: id,
        $claimed_at: timestamp,
        $wood: Math.floor(wood),
        $clay: Math.floor(clay),
        $iron: Math.floor(iron),
        $wheat: Math.floor(wheat),
        $wood_p: woodP,
        $clay_p: clayP,
        $iron_p: ironP,
        $wheat_p: wheatP,
      },
    });
  }
};

// An NPC trade waits, like a quest claim, until every upgrade before it in the
// build order has started, and also until no build is running: the sim trades
// when it picks its next order, which is when the build slot is free.
export const addBuildOrderTrade = (
  database: DbFacade,
  args: {
    villageId: number;
    orderIndex: number;
    sell: Resource;
    buy: Resource;
    give: number;
    afterStarted: number;
    simTick?: number | null;
  },
): void => {
  database.exec({
    sql: `
      INSERT INTO build_order_trades (village_id, order_index, sell, buy, give, after_started, sim_tick)
      VALUES ($village_id, $order_index, $sell, $buy, $give, $after_started, $sim_tick);
    `,
    bind: {
      $village_id: args.villageId,
      $order_index: args.orderIndex,
      $sell: args.sell,
      $buy: args.buy,
      $give: args.give,
      $after_started: args.afterStarted,
      $sim_tick: args.simTick ?? null,
    },
  });
};

// Make the build order's NPC trades that are due, in order. Each sells the
// file's amount, or less if Pillage First has fewer free merchants, less stock
// or less room (utils/npc-trade.ts). A trade that buys nothing is marked done
// with 0 received; with no free merchant it waits for the next check. Called when a build finishes and when
// a waiting queue entry re-checks, before the next upgrade starts.
export const makeDueBuildOrderTrades = (
  database: DbFacade,
  createEvents: CreateEvents,
  villageId: number,
  timestamp: number,
): void => {
  if (!tableExists(database, 'build_order_trades')) {
    return;
  }
  if (
    tableExists(database, 'build_order_actions') &&
    database.selectValue({
      sql: 'SELECT COUNT(*) FROM build_order_actions WHERE village_id = $village_id;',
      bind: { $village_id: villageId },
      schema: z.number(),
    })! > 0
  ) {
    // A file with military actions: its trades run in file order with them
    // (makeDueBuildOrderActions), not only while the build slot is free
    return;
  }

  const running = database.selectValue({
    sql: `
      SELECT COUNT(*) FROM events
      WHERE village_id = $village_id
        AND type = 'buildingLevelChange'
        AND starts_at + duration > $timestamp;
    `,
    bind: { $village_id: villageId, $timestamp: timestamp },
    schema: z.number(),
  })!;
  if (running > 0) {
    return;
  }

  const startedCount = database.selectValue({
    sql: 'SELECT COUNT(*) FROM build_order_log WHERE village_id = $village_id;',
    bind: { $village_id: villageId },
    schema: z.number(),
  })!;

  const due = database.selectObjects({
    sql: `
      SELECT id, sell, buy, give
      FROM build_order_trades
      WHERE village_id = $village_id
        AND done_at IS NULL
        AND after_started <= $started
      ORDER BY order_index;
    `,
    bind: { $village_id: villageId, $started: startedCount },
    schema: z.strictObject({
      id: z.number(),
      sell: resourceSchema,
      buy: resourceSchema,
      give: z.number(),
    }),
  });

  for (const row of due) {
    if (
      runBuildOrderTrade(database, createEvents, villageId, row, timestamp) ===
      'wait'
    ) {
      return;
    }
  }
};

// One NPC trade of the build order: 'wait' if the merchants are still away,
// otherwise it is made (or buys nothing) and marked done.
export const runBuildOrderTrade = (
  database: DbFacade,
  createEvents: CreateEvents,
  villageId: number,
  {
    id,
    sell,
    buy,
    give,
  }: { id: number; sell: Resource; buy: Resource; give: number },
  timestamp: number,
): 'done' | 'wait' => {
  const trade = { sell, buy, give };
  const preview = previewNpcTrade(database, villageId, trade, timestamp);
  if (preview.marketplaceLevel > 0 && preview.freeMerchants < 1) {
    // Merchants still away: try again at the next check
    return 'wait';
  }
  const snapshot = takeResourceSnapshot(database, villageId, timestamp);
  const plan = executeNpcTrade(
    database,
    createEvents,
    villageId,
    trade,
    timestamp,
  );

  const [wood, clay, iron, wheat] = snapshot.resources;
  const [woodP, clayP, ironP, wheatP] = snapshot.production;
  database.exec({
    sql: `
      UPDATE build_order_trades
      SET done_at = $done_at, received = $received,
        wood = $wood, clay = $clay, iron = $iron, wheat = $wheat,
        wood_production = $wood_p, clay_production = $clay_p,
        iron_production = $iron_p, wheat_production = $wheat_p
      WHERE id = $id;
    `,
    bind: {
      $id: id,
      $done_at: timestamp,
      $received: plan?.received ?? 0,
      $wood: Math.floor(wood),
      $clay: Math.floor(clay),
      $iron: Math.floor(iron),
      $wheat: Math.floor(wheat),
      $wood_p: woodP,
      $clay_p: clayP,
      $iron_p: ironP,
      $wheat_p: wheatP,
    },
  });
  return 'done';
};

const logRowSchema = z.strictObject({
  building_id: z.string().nullable(),
  building_field_id: z.number(),
  level: z.number(),
  started_at: z.number(),
  duration: z.number(),
  wood: z.number(),
  clay: z.number(),
  iron: z.number(),
  wheat: z.number(),
  wood_production: z.number(),
  clay_production: z.number(),
  iron_production: z.number(),
  wheat_production: z.number(),
});

const DAY_MS = 86_400_000;

export const buildOrderComparisonRowSchema = z.strictObject({
  index: z.number(),
  type: z.string(),
  name: z.string().nullable(),
  pf: z.string().nullable(),
  level: z.number().nullable(),
  sim: z
    .strictObject({
      day: z.number(),
      buildMinutes: z.number().nullable(),
      // null when the file was exported without sim numbers (older TraviSim)
      production: z.array(z.number()).nullable(),
      resources: z.array(z.number()).nullable(),
    })
    .nullable(),
  actual: z
    .strictObject({
      day: z.number(),
      buildMinutes: z.number().nullable(),
      production: z.array(z.number()),
      resources: z.array(z.number()),
    })
    .nullable(),
});

export const buildOrderComparisonSchema = z.strictObject({
  importedAt: z.number().nullable(),
  now: z.number(),
  rows: z.array(buildOrderComparisonRowSchema),
});

const RESOURCE_KEYS = ['wood', 'clay', 'iron', 'crop'] as const;

const importedOrderSchema = z.looseObject({
  type: z.string(),
  name: z.string().optional(),
  pf: z.string().optional(),
  level: z.number().optional(),
  nth: z.number().optional(),
  quest: z.string().optional(),
  sell: z.string().optional(),
  buy: z.string().optional(),
  give: z.number().optional(),
  get: z.number().optional(),
  day: z.number().optional(),
  buildMinutes: z.number().optional(),
  fieldId: z.number().nullable().optional(),
  sim: z
    .looseObject({
      prod: z.record(z.string(), z.number()).optional(),
      res: z.record(z.string(), z.number()).optional(),
    })
    .optional(),
});

export const getBuildOrderComparison = (
  database: DbFacade,
  villageId: number,
): z.infer<typeof buildOrderComparisonSchema> => {
  const now = Date.now();

  if (!buildOrderTablesExist(database)) {
    return { importedAt: null, now, rows: [] };
  }

  const imported = database.selectObject({
    sql: `
      SELECT imported_at AS importedAt, data
      FROM build_order_imports
      WHERE village_id = $village_id
      ORDER BY id DESC
      LIMIT 1;
    `,
    bind: { $village_id: villageId },
    schema: z.strictObject({ importedAt: z.number(), data: z.string() }),
  });

  if (!imported) {
    return { importedAt: null, now, rows: [] };
  }
  ensureBuildOrderTables(database);

  const orders = z.array(importedOrderSchema).parse(JSON.parse(imported.data));

  const logRows = database.selectObjects({
    sql: `
      SELECT building_id, building_field_id, level, started_at, duration,
        wood, clay, iron, wheat,
        wood_production, clay_production, iron_production, wheat_production
      FROM build_order_log
      WHERE village_id = $village_id
      ORDER BY id;
    `,
    bind: { $village_id: villageId },
    schema: logRowSchema,
  });

  const logByFieldAndLevel = new Map(
    logRows.map((row) => [`${row.building_field_id}:${row.level}`, row]),
  );
  // Buildings match by type and level, in start order: a building moved to
  // another site keeps its type but gets a new field id
  const logsByBuildingAndLevel = new Map<string, typeof logRows>();
  for (const row of logRows) {
    if (row.building_id === null) {
      continue;
    }
    const key = `${row.building_id}:${row.level}`;
    logsByBuildingAndLevel.set(key, [
      ...(logsByBuildingAndLevel.get(key) ?? []),
      row,
    ]);
  }
  const takeBuildingLog = (pf: string, level: number) =>
    logsByBuildingAndLevel.get(`${pf}:${level}`)?.shift();

  const questRows = tableExists(database, 'build_order_quests')
    ? database.selectObjects({
        sql: `
          SELECT order_index, claimed_at, wood, clay, iron, wheat,
            wood_production, clay_production, iron_production, wheat_production
          FROM build_order_quests
          WHERE village_id = $village_id AND claimed_at IS NOT NULL;
        `,
        bind: { $village_id: villageId },
        schema: z.strictObject({
          order_index: z.number(),
          claimed_at: z.number(),
          wood: z.number(),
          clay: z.number(),
          iron: z.number(),
          wheat: z.number(),
          wood_production: z.number(),
          clay_production: z.number(),
          iron_production: z.number(),
          wheat_production: z.number(),
        }),
      })
    : [];
  const questByIndex = new Map(questRows.map((row) => [row.order_index, row]));

  const tradeRows = tableExists(database, 'build_order_trades')
    ? database.selectObjects({
        sql: `
          SELECT order_index, done_at AS claimed_at, wood, clay, iron, wheat,
            wood_production, clay_production, iron_production, wheat_production
          FROM build_order_trades
          WHERE village_id = $village_id AND done_at IS NOT NULL;
        `,
        bind: { $village_id: villageId },
        schema: z.strictObject({
          order_index: z.number(),
          claimed_at: z.number(),
          wood: z.number(),
          clay: z.number(),
          iron: z.number(),
          wheat: z.number(),
          wood_production: z.number(),
          clay_production: z.number(),
          iron_production: z.number(),
          wheat_production: z.number(),
        }),
      })
    : [];
  for (const row of tradeRows) {
    questByIndex.set(row.order_index, row);
  }

  const rows = orders.map((order, index) => {
    const sim =
      order.day === undefined
        ? null
        : {
            day: order.day,
            buildMinutes: order.buildMinutes ?? null,
            production: order.sim?.prod
              ? RESOURCE_KEYS.map((r) => order.sim?.prod?.[r] ?? 0)
              : null,
            resources: order.sim?.res
              ? RESOURCE_KEYS.map((r) => order.sim?.res?.[r] ?? 0)
              : null,
          };

    const quest = questByIndex.get(index);
    if (order.type === 'quest' || order.type === 'trade') {
      return {
        index,
        type: order.type,
        name:
          order.type === 'trade'
            ? `${order.sell ?? '?'} ${order.give ?? '?'} → ${order.buy ?? '?'} ${order.get ?? '?'}`
            : typeof order.quest === 'string'
              ? order.quest
              : null,
        pf: null,
        level: null,
        sim,
        actual: quest
          ? {
              day: (quest.claimed_at - imported.importedAt) / DAY_MS,
              buildMinutes: null,
              production: [
                quest.wood_production,
                quest.clay_production,
                quest.iron_production,
                quest.wheat_production,
              ],
              resources: [quest.wood, quest.clay, quest.iron, quest.wheat],
            }
          : null,
      };
    }

    const isBuilding =
      order.nth === undefined &&
      order.pf !== undefined &&
      order.level !== undefined;
    const log =
      (isBuilding
        ? takeBuildingLog(order.pf as string, order.level as number)
        : undefined) ??
      (order.fieldId != null && order.level !== undefined
        ? logByFieldAndLevel.get(`${order.fieldId}:${order.level}`)
        : undefined);

    const actual = log
      ? {
          day: (log.started_at - imported.importedAt) / DAY_MS,
          buildMinutes: log.duration / 60_000,
          production: [
            log.wood_production,
            log.clay_production,
            log.iron_production,
            log.wheat_production,
          ],
          resources: [log.wood, log.clay, log.iron, log.wheat],
        }
      : null;

    return {
      index,
      type: order.type,
      name: order.name ?? null,
      pf: order.pf ?? null,
      level: order.level ?? null,
      sim,
      actual,
    };
  });

  return { importedAt: imported.importedAt, now, rows };
};
