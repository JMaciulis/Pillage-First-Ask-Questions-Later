import { z } from 'zod';
import type { Building } from '@pillage-first/types/models/building';
import { buildingIdSchema } from '@pillage-first/types/models/building';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import { scheduleBuildingUpgradeForVillage } from '../http/controllers/scheduled-building-upgrades-controllers';
import { selectScheduledBuildingVirtualLevelQuery } from '../queries/scheduled-building-upgrades-queries';
import {
  addBuildOrderAction,
  clearBuildOrderActions,
  makeDueBuildOrderActions,
} from './build-order-actions';
import {
  addBuildOrderQuest,
  addBuildOrderTrade,
  claimDueBuildOrderQuests,
  makeDueBuildOrderTrades,
  saveBuildOrderImport,
} from './build-order-log';
import { createEvents } from './create-event';
import {
  restartWorldClock,
  setHeroProductionDisabled,
  setTravianVillageCulturePoints,
} from './local-testing-settings';
import { setTravisimCombatEnabled } from './travisim-combat';
import { nullableBuildingLevelSchema } from './zod/building-schemas';

// Local testing (fork): load a build order exported from TraviSim
// (`python -m travisim.export`, format "travisim-build-order/1") into the
// waiting building queue of one village.

export const buildOrderEntrySchema = z.looseObject({
  type: z.enum([
    'upgrade',
    'settler',
    'celebration',
    'quest',
    'trade',
    'research',
    'train',
    'raid',
    'scout',
    // travisim-empire/1
    'found',
    'ship',
  ]),
  // TraviSim name, like "wood_2", "main_building" or "warehouse_2"
  name: z.string().optional(),
  pf: buildingIdSchema.optional(),
  level: z.int().positive().optional(),
  // Fields: wood_2 is the 2nd woodcutter field of the village, by field id
  nth: z.int().positive().optional(),
  // Buildings: TraviSim building site, used when it is free in Pillage First
  site: z.int().nullable().optional(),
  // Quests: Pillage First quest id, like "oneOf-WOODCUTTER-1"
  quest: z.string().optional(),
  // NPC trades (travisim-build-order/3): sell `give` of one resource for another
  sell: z.enum(['wood', 'clay', 'iron', 'crop']).optional(),
  buy: z.enum(['wood', 'clay', 'iron', 'crop']).optional(),
  give: z.int().positive().optional(),
  // Units and troop movements (travisim-build-order/4): Pillage First unit id,
  // amount to train, target tile and {unitId: amount} sent
  pfUnit: z.string().optional(),
  count: z.int().positive().optional(),
  tile: z.int().positive().optional(),
  what: z.enum(['resources', 'defences']).optional(),
  troops: z.record(z.string(), z.int().positive()).optional(),
  tick: z.number().optional(),
  // travisim-empire/1: the TraviSim city that gave the order (1 = the
  // starting village), the city a "found" entry became, and "ship" entries'
  // target city and resources
  city: z.int().positive().optional(),
  newCity: z.int().positive().nullable().optional(),
  to: z.int().positive().optional(),
  resources: z.record(z.string(), z.number()).optional(),
});

export type BuildOrderEntry = z.infer<typeof buildOrderEntrySchema>;

export type BuildOrderImportResult = {
  scheduled: number;
  // quest reward claims waiting for their turn
  quests: number;
  // NPC trades waiting for their turn
  trades: number;
  // research, training, raids and scouting waiting for their turn
  actions: number;
  // already-built: Pillage First already has this level (its villages start
  // with some buildings); unsupported: settlers and celebrations, for now
  skipped: {
    index: number;
    kind: 'already-built' | 'unsupported';
    reason: string;
  }[];
  stoppedAt: { index: number; reason: string } | null;
};

const RALLY_POINT_FIELD_ID = 39;
const BUILDING_SITES = Array.from({ length: 20 }, (_, i) => 19 + i); // 19-38

const fieldRowSchema = z.strictObject({
  fieldId: z.number(),
  buildingId: buildingIdSchema,
  level: z.number(),
});

const selectVillageFields = (database: DbFacade, villageId: number) =>
  database.selectObjects({
    sql: `
      SELECT bf.field_id AS fieldId, bi.building AS buildingId, bf.level
      FROM building_fields bf
      JOIN building_ids bi ON bi.id = bf.building_id
      WHERE bf.village_id = $village_id
      ORDER BY bf.field_id;
    `,
    bind: { $village_id: villageId },
    schema: fieldRowSchema,
  });

const ensureBuildOrderCitiesTable = (database: DbFacade): void => {
  database.exec({
    sql: `
      CREATE TABLE IF NOT EXISTS build_order_cities (
        city INTEGER PRIMARY KEY,
        tile_id INTEGER,
        village_id INTEGER,
        founded_at INTEGER,
        import_result TEXT,
        imported_at INTEGER NOT NULL,
        orders TEXT NOT NULL
      );
    `,
  });
};

// travisim-empire/1: keep the other cities' orders until Pillage First
// founds a village on their tile (see importFoundedCityBuildOrder)
const saveEmpireCities = (
  database: DbFacade,
  villageId: number,
  importedAt: number,
  orders: BuildOrderEntry[],
): BuildOrderEntry[] => {
  ensureBuildOrderCitiesTable(database);
  database.exec({ sql: 'DELETE FROM build_order_cities;' });
  const byCity = new Map<number, BuildOrderEntry[]>();
  const tileOf = new Map<number, number>();
  for (const order of orders) {
    const city = order.city ?? 1;
    byCity.set(city, [...(byCity.get(city) ?? []), order]);
    if (order.type === 'found' && order.newCity && order.tile !== undefined) {
      tileOf.set(order.newCity, order.tile);
    }
  }
  for (const [city, cityOrders] of byCity) {
    if (city === 1) {
      continue;
    }
    database.exec({
      sql: `
        INSERT INTO build_order_cities (city, tile_id, village_id, imported_at, orders)
        VALUES ($city, $tile_id, NULL, $imported_at, $orders);
      `,
      bind: {
        $city: city,
        $tile_id: tileOf.get(city) ?? null,
        $imported_at: importedAt,
        $orders: JSON.stringify(cityOrders),
      },
    });
  }
  database.exec({
    sql: `
      INSERT INTO build_order_cities (city, tile_id, village_id, founded_at, imported_at, orders)
      VALUES (1, (SELECT tile_id FROM villages WHERE id = $village_id), $village_id, $imported_at, $imported_at, '[]');
    `,
    bind: { $village_id: villageId, $imported_at: importedAt },
  });
  return byCity.get(1) ?? [];
};

// travisim-empire/1: Pillage First just founded `villageId` on `tileId`. If
// the imported file has a city there, load its orders into the new village,
// on the same clock as the starting village (the file's ticks count from the
// import).
export const importFoundedCityBuildOrder = (
  database: DbFacade,
  tileId: number,
  villageId: number,
  now: number,
): BuildOrderImportResult | null => {
  const exists =
    database.selectValue({
      sql: "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'build_order_cities';",
      schema: z.number(),
    }) === 1;
  if (!exists) {
    return null;
  }
  const row = database.selectObject({
    sql: `
      SELECT city, imported_at AS importedAt, orders FROM build_order_cities
      WHERE tile_id = $tile_id AND village_id IS NULL;
    `,
    bind: { $tile_id: tileId },
    schema: z.strictObject({
      city: z.number(),
      importedAt: z.number(),
      orders: z.string(),
    }),
  });
  if (!row) {
    return null;
  }
  database.exec({
    sql: 'UPDATE build_order_cities SET village_id = $village_id, founded_at = $now WHERE city = $city;',
    bind: { $village_id: villageId, $city: row.city, $now: now },
  });
  const orders = z.array(buildOrderEntrySchema).parse(JSON.parse(row.orders));
  const result = importBuildOrder(database, villageId, orders, {
    city: { importedAt: row.importedAt, now },
  });
  database.exec({
    sql: 'UPDATE build_order_cities SET import_result = $result WHERE city = $city;',
    bind: {
      $result: JSON.stringify({
        ...result,
        skipped: result.skipped.filter(({ kind }) => kind !== 'already-built'),
      }),
      $city: row.city,
    },
  });
  return result;
};

export const importBuildOrder = (
  database: DbFacade,
  villageId: number,
  allOrders: BuildOrderEntry[],
  {
    hero = false,
    seed,
    city,
  }: {
    hero?: boolean;
    seed?: string;
    // a city founded later in a travisim-empire/1 file: same clock as the
    // starting village's import, no world restart
    city?: { importedAt: number; now: number };
  } = {},
): BuildOrderImportResult => {
  const result: BuildOrderImportResult = {
    scheduled: 0,
    quests: 0,
    trades: 0,
    actions: 0,
    skipped: [],
    stoppedAt: null,
  };

  const importedAt = city?.importedAt ?? Date.now();
  const now = city?.now ?? importedAt;
  let orders = allOrders;

  if (city === undefined) {
    // The import only makes sense with the local testing switches on
    database.exec({
      sql: `
        UPDATE developer_settings
        SET is_waiting_building_queue_enabled = 1,
          is_single_building_queue_enabled = 1;
      `,
    });
    // Older TraviSim files (format /1) have no hero; /2 has PF's hero production.
    // TraviSim uses Travian's CP for village 2 (and later villages).
    setHeroProductionDisabled(database, !hero);
    setTravianVillageCulturePoints(database, true);
    // The world clock starts now, like the TraviSim run
    restartWorldClock(database, villageId, importedAt);
    if (allOrders.some((order) => (order.city ?? 1) !== 1)) {
      orders = saveEmpireCities(database, villageId, importedAt, allOrders);
    }
  }

  // TraviSim building name -> Pillage First field id
  const fieldIdByName = new Map<string, number>();
  // Pillage First field id per order, for the sim comparison
  const fieldIdByIndex = new Map<number, number>();

  // Saved first: the first upgrade can start (and be logged) during the import
  saveBuildOrderImport(database, villageId, importedAt, orders);
  clearBuildOrderActions(database, villageId);

  // Raids and scouting need the same neighbours as the sim: same seed
  const hasMovements = orders.some(
    ({ type }) => type === 'raid' || type === 'scout',
  );
  if (hasMovements && city === undefined) {
    const worldSeed = database.selectValue({
      sql: 'SELECT seed FROM servers LIMIT 1;',
      schema: z.string(),
    });
    if (seed !== undefined && worldSeed !== seed) {
      result.stoppedAt = {
        index: 0,
        reason: `the file was played on seed ${seed}, this world has seed ${worldSeed}: create a world with seed ${seed}`,
      };
      return result;
    }
    setTravisimCombatEnabled(database, true);
  }

  const findFieldId = (
    order: BuildOrderEntry,
    pf: Building['id'],
  ): number | string => {
    const fields = selectVillageFields(database, villageId);

    if (order.nth !== undefined) {
      const ofType = fields.filter(
        ({ fieldId, buildingId }) => fieldId <= 18 && buildingId === pf,
      );
      const field = ofType[order.nth - 1];
      return field
        ? field.fieldId
        : `village has only ${ofType.length} ${pf} fields`;
    }

    const name = order.name ?? pf;
    const known = fieldIdByName.get(name);
    if (known !== undefined) {
      return known;
    }

    const claimed = new Set(fieldIdByName.values());
    const existing = fields.find(
      ({ fieldId, buildingId }) =>
        fieldId > 18 && buildingId === pf && !claimed.has(fieldId),
    );
    if (existing) {
      return existing.fieldId;
    }

    if (pf === 'RALLY_POINT') {
      return RALLY_POINT_FIELD_ID;
    }

    const occupied = new Set([...claimed, ...fields.map((f) => f.fieldId)]);
    const preferred = order.site ?? null;
    if (
      preferred !== null &&
      BUILDING_SITES.includes(preferred) &&
      !occupied.has(preferred)
    ) {
      return preferred;
    }

    const free = BUILDING_SITES.find((site) => !occupied.has(site));
    return free ?? 'no free building site';
  };

  for (const [index, order] of orders.entries()) {
    if (order.type === 'quest' && order.quest !== undefined) {
      // Claimed once the upgrades before it have started (see build-order-log)
      addBuildOrderQuest(database, {
        villageId,
        orderIndex: index,
        questId: order.quest,
        afterStarted: result.scheduled,
        simTick: order.tick ?? null,
      });
      result.quests += 1;
      continue;
    }

    if (
      order.type === 'trade' &&
      order.sell !== undefined &&
      order.buy !== undefined &&
      order.give !== undefined
    ) {
      // Made once the upgrades before it have started and no build runs
      addBuildOrderTrade(database, {
        villageId,
        orderIndex: index,
        sell: order.sell === 'crop' ? 'wheat' : order.sell,
        buy: order.buy === 'crop' ? 'wheat' : order.buy,
        give: order.give,
        afterStarted: result.scheduled,
        simTick: order.tick ?? null,
      });
      result.trades += 1;
      // A trade before any build is running is made right away, before the
      // next upgrade is queued (and maybe started)
      makeDueBuildOrderTrades(database, createEvents, villageId, now);
      continue;
    }

    if (
      order.type === 'research' ||
      order.type === 'train' ||
      order.type === 'raid' ||
      order.type === 'scout' ||
      order.type === 'settler' ||
      order.type === 'celebration' ||
      order.type === 'found' ||
      order.type === 'ship'
    ) {
      // Run once the upgrades before it have started and PF can do it
      addBuildOrderAction(database, {
        villageId,
        orderIndex: index,
        type: order.type,
        // Without the sim's village numbers: thousands of raids would carry them all
        data: { ...order, sim: undefined },
        afterStarted: result.scheduled,
        simTick: order.tick ?? null,
      });
      result.actions += 1;
      continue;
    }

    if (order.type !== 'upgrade') {
      result.skipped.push({
        index,
        kind: 'unsupported',
        reason: order.type,
      });
      continue;
    }

    const { pf, level } = order;
    if (pf === undefined || level === undefined) {
      result.stoppedAt = { index, reason: 'upgrade needs "pf" and "level"' };
      break;
    }

    const fieldIdOrError = findFieldId(order, pf);
    if (typeof fieldIdOrError === 'string') {
      result.stoppedAt = { index, reason: fieldIdOrError };
      break;
    }
    const buildingFieldId = fieldIdOrError;
    fieldIdByIndex.set(index, buildingFieldId);

    const virtualLevel =
      database.selectValue({
        sql: selectScheduledBuildingVirtualLevelQuery,
        bind: {
          $village_id: villageId,
          $building_field_id: buildingFieldId,
          $building_id: pf,
        },
        schema: nullableBuildingLevelSchema,
      }) ?? 0;

    if (level <= virtualLevel) {
      result.skipped.push({
        index,
        kind: 'already-built',
        reason: `${pf} ${level}`,
      });
      if (order.name !== undefined && order.nth === undefined) {
        fieldIdByName.set(order.name, buildingFieldId);
      }
      continue;
    }

    if (level > virtualLevel + 1) {
      result.stoppedAt = {
        index,
        reason: `${order.name ?? pf} is at level ${virtualLevel}, the order wants level ${level}`,
      };
      break;
    }

    try {
      scheduleBuildingUpgradeForVillage(database, villageId, {
        buildingId: pf,
        buildingFieldId,
        level,
      });
    } catch (error) {
      result.stoppedAt = {
        index,
        reason: error instanceof Error ? error.message : String(error),
      };
      break;
    }

    if (order.nth === undefined) {
      fieldIdByName.set(order.name ?? pf, buildingFieldId);
    }
    result.scheduled += 1;
  }

  // Now that every order has its field, store them with the import
  saveBuildOrderFieldIds(database, villageId, orders, fieldIdByIndex);

  // Quests the sim claimed at the start (or after upgrades that already began)
  claimDueBuildOrderQuests(database, villageId, now);
  makeDueBuildOrderTrades(database, createEvents, villageId, now);
  makeDueBuildOrderActions(database, createEvents, villageId, now);

  return result;
};

const saveBuildOrderFieldIds = (
  database: DbFacade,
  villageId: number,
  orders: BuildOrderEntry[],
  fieldIdByIndex: Map<number, number>,
): void => {
  database.exec({
    sql: `
      UPDATE build_order_imports
      SET data = $data
      WHERE id = (
        SELECT MAX(id) FROM build_order_imports WHERE village_id = $village_id
      );
    `,
    bind: {
      $village_id: villageId,
      $data: JSON.stringify(
        orders.map((order, index) => ({
          ...order,
          fieldId: fieldIdByIndex.get(index) ?? null,
        })),
      ),
    },
  });
};
