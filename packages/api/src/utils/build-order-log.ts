import { z } from 'zod';
import type { DbFacade } from '@pillage-first/utils/facades/database';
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
      buildMinutes: z.number(),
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
