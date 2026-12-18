import { PLAYER_ID } from '@pillage-first/game-assets/player';
// Local testing (fork): replay an imported TraviSim run without a browser.
// Seeds a world from the file's seed (PF's own seeders), imports the file
// like the Import button does, then resolves every event in time order with
// a fake clock until the end. Used by scripts/local/replay-build-order.ts.

import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { z } from 'zod';
import type { Server } from '@pillage-first/types/models/server';
import type { PlayableTribe } from '@pillage-first/types/models/tribe';
import { createDbFacade } from '@pillage-first/utils/facades/database';
import { migrateAndSeed } from '../db';
import { resolveEvent } from '../http/events/resolve-event';
import { getBuildOrderActions } from './build-order-actions';
import { type BuildOrderEntry, importBuildOrder } from './build-order-import';
import { getBuildOrderComparison } from './build-order-log';
import { getPlayerRaidedTotal } from './raided-total';
import { calculateResourceSiteResourcesAt } from './resource-site';

type HeadlessReplayArgs = {
  seed: string;
  tribe: PlayableTribe;
  speed: Server['configuration']['speed'];
  mapSize: Server['configuration']['mapSize'];
  orders: BuildOrderEntry[];
  hero: boolean;
  days: number;
};

const DAY_MS = 86_400_000;

export const replayHeadless = async ({
  seed,
  tribe,
  speed,
  mapSize,
  orders,
  hero,
  days,
}: HeadlessReplayArgs) => {
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;

  const sqlite3 = await sqlite3InitModule();
  const oo1Db = new sqlite3.oo1.DB(':memory:', 'c');
  const database = createDbFacade(oo1Db);

  try {
    migrateAndSeed(database, {
      id: 'travisim-replay',
      slug: 's-replay',
      name: 'TraviSim replay',
      seed,
      version: '0.0.0',
      createdAt: clock,
      playerConfiguration: { name: 'Player', tribe },
      configuration: { mapSize, speed, culturePointsRequirementSpeed: 1 },
    });

    const villageId = 1;
    const start = clock;
    let result: ReturnType<typeof importBuildOrder> | undefined;
    database.transaction((db) => {
      result = importBuildOrder(db, villageId, orders, { hero, seed });
    });

    const end = start + days * DAY_MS;
    let resolved = 0;
    for (;;) {
      const next = database.selectObject({
        sql: 'SELECT id, starts_at + duration AS resolves_at FROM events ORDER BY resolves_at, id LIMIT 1;',
        schema: z.strictObject({ id: z.number(), resolves_at: z.number() }),
      });
      if (!next || next.resolves_at > end) {
        break;
      }
      clock = Math.max(clock, next.resolves_at);
      resolveEvent(database, next.id, null);
      resolved += 1;
    }
    clock = end;

    const tileId = database.selectValue({
      sql: 'SELECT tile_id FROM villages WHERE id = $village_id;',
      bind: { $village_id: villageId },
      schema: z.number(),
    })!;
    const site = calculateResourceSiteResourcesAt(database, tileId, end);
    const raids = database.selectObjects({
      sql: `
        SELECT r.timestamp, br.loot_wood + br.loot_clay + br.loot_iron + br.loot_wheat AS loot,
          br.attacker_points, br.defender_points
        FROM battle_reports br JOIN reports r ON r.id = br.report_id
        ORDER BY r.timestamp;
      `,
      schema: z.strictObject({
        timestamp: z.number(),
        loot: z.number(),
        attacker_points: z.number(),
        defender_points: z.number(),
      }),
    });
    const scouting = database.selectValue({
      sql: 'SELECT COUNT(*) FROM scouting_reports;',
      schema: z.number(),
    })!;
    const troops = database.selectObjects({
      sql: `
        SELECT ui.unit AS unitId, SUM(tr.amount) AS amount FROM troops tr
        JOIN unit_ids ui ON ui.id = tr.unit_id
        WHERE tr.source_tile_id = $tile_id GROUP BY ui.unit ORDER BY ui.id;
      `,
      bind: { $tile_id: tileId },
      schema: z.strictObject({ unitId: z.string(), amount: z.number() }),
    });
    const actions = getBuildOrderActions(database, villageId);
    const levels = database.selectValue({
      sql: 'SELECT SUM(level) FROM building_fields WHERE village_id = $village_id;',
      bind: { $village_id: villageId },
      schema: z.number(),
    })!;

    // What the village looks like at the end, to see where a replay got stuck
    const buildings = database.selectObjects({
      sql: `
        SELECT bi.building AS buildingId, bf.level FROM building_fields bf
        JOIN building_ids bi ON bi.id = bf.building_id
        WHERE bf.village_id = $village_id AND bf.level > 0
        ORDER BY bf.field_id;
      `,
      bind: { $village_id: villageId },
      schema: z.strictObject({ buildingId: z.string(), level: z.number() }),
    });

    const trades = database.selectObjects({
      sql: `
        SELECT order_index AS orderIndex, sell, buy, give, received, done_at AS doneAt,
          wood, clay, iron, wheat, wheat_production AS wheatProduction
        FROM build_order_trades WHERE village_id = $village_id ORDER BY order_index;
      `,
      bind: { $village_id: villageId },
      schema: z.strictObject({
        orderIndex: z.number(),
        sell: z.string(),
        buy: z.string(),
        give: z.number(),
        received: z.number().nullable(),
        doneAt: z.number().nullable(),
        // the village's stock just before the trade
        wood: z.number().nullable(),
        clay: z.number().nullable(),
        iron: z.number().nullable(),
        wheat: z.number().nullable(),
        wheatProduction: z.number().nullable(),
      }),
    });

    const quests = database.selectObjects({
      sql: `
        SELECT order_index AS orderIndex, quest_id AS questId, claimed_at AS claimedAt
        FROM build_order_quests WHERE village_id = $village_id ORDER BY order_index;
      `,
      bind: { $village_id: villageId },
      schema: z.strictObject({
        orderIndex: z.number(),
        questId: z.string(),
        claimedAt: z.number().nullable(),
      }),
    });

    // travisim-empire/1: every village, when it was founded and how far its
    // own orders got
    const hasCities =
      database.selectValue({
        sql: "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'build_order_cities';",
        schema: z.number(),
      }) === 1;
    const cities = hasCities
      ? database
          .selectObjects({
            sql: `
              SELECT c.city, c.tile_id AS tileId, c.village_id AS villageId,
                (SELECT SUM(level) FROM building_fields WHERE village_id = c.village_id) AS sumOfLevels,
                c.founded_at AS foundedAt, c.import_result AS importResult
              FROM build_order_cities c ORDER BY c.city;
            `,
            schema: z.strictObject({
              city: z.number(),
              tileId: z.number().nullable(),
              villageId: z.number().nullable(),
              sumOfLevels: z.number().nullable(),
              foundedAt: z.number().nullable(),
              importResult: z.string().nullable(),
            }),
          })
          .map((c) => {
            const done =
              c.villageId === null
                ? []
                : getBuildOrderActions(database, c.villageId);
            const upgradesLeft =
              c.villageId === null
                ? null
                : database.selectValue({
                    sql: 'SELECT COUNT(*) FROM scheduled_building_upgrades WHERE village_id = $village_id;',
                    bind: { $village_id: c.villageId },
                    schema: z.number(),
                  });
            return {
              ...c,
              importResult:
                c.importResult === null ? null : JSON.parse(c.importResult),
              day: c.foundedAt === null ? null : (c.foundedAt - start) / DAY_MS,
              actionsDone: done.filter((a) => a.doneAt !== null).length,
              actions: done.length,
              upgradesWaiting: upgradesLeft,
              firstWaiting: done.find((a) => a.doneAt === null) ?? null,
            };
          })
      : [];

    return {
      import: result,
      cities,
      // all raids (the battle reports below keep only PF's newest 1000)
      raided: getPlayerRaidedTotal(database, PLAYER_ID),
      comparison: getBuildOrderComparison(database, villageId).rows,
      buildings,
      quests: quests.map((q) => ({
        ...q,
        day: q.claimedAt === null ? null : (q.claimedAt - start) / DAY_MS,
      })),
      trades: trades.map((t) => ({
        ...t,
        day: t.doneAt === null ? null : (t.doneAt - start) / DAY_MS,
      })),
      eventsResolved: resolved,
      days,
      raids: raids.map((r) => ({ ...r, day: (r.timestamp - start) / DAY_MS })),
      scoutReports: scouting,
      troopsHome: troops,
      resources: {
        wood: Math.floor(site.currentWood),
        clay: Math.floor(site.currentClay),
        iron: Math.floor(site.currentIron),
        wheat: Math.floor(site.currentWheat),
      },
      sumOfLevels: levels,
      actions: actions.map((a) => ({
        ...a,
        pfDay: a.doneAt === null ? null : (a.doneAt - start) / DAY_MS,
        simDay: a.simTick === null ? null : a.simTick / 1440,
      })),
    };
  } finally {
    oo1Db.close();
    Date.now = realNow;
  }
};
