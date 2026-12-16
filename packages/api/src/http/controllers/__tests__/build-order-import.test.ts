import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  prepareTestDatabase,
  setTestBuildingLevel,
} from '@pillage-first/api/testing';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import { makeDueBuildOrderTrades } from '../../../utils/build-order-log';
import { createEvents } from '../../../utils/create-event';
import {
  getDeveloperSettings,
  getVillageBuildOrderComparison,
  importVillageBuildOrder,
} from '../developer-tools-controllers';
import { getScheduledBuildingUpgrades } from '../scheduled-building-upgrades-controllers';
import { createControllerArgs } from './utils/controller-args';

const villageId = 1;

const setResources = (database: DbFacade, amount: number) => {
  database.exec({
    sql: `
      UPDATE resource_sites
      SET wood = $amount, clay = $amount, iron = $amount, wheat = $amount,
        updated_at = $now
      WHERE tile_id = (SELECT tile_id FROM villages WHERE id = $village_id);
    `,
    bind: { $amount: amount, $now: Date.now(), $village_id: villageId },
  });
};

const runImport = (database: DbFacade, orders: unknown[]) =>
  importVillageBuildOrder(
    database,
    createControllerArgs({ path: { villageId }, body: { orders } }),
  ) as {
    scheduled: number;
    quests: number;
    trades: number;
    skipped: { index: number; kind: string; reason: string }[];
    stoppedAt: { index: number; reason: string } | null;
  };

const fieldLevel = (database: DbFacade, buildingId: string, nth: number) =>
  database.selectObjects({
    sql: `
      SELECT bf.field_id AS fieldId, bf.level
      FROM building_fields bf
      JOIN building_ids bi ON bi.id = bf.building_id
      WHERE bf.village_id = $village_id AND bi.building = $building_id
        AND bf.field_id <= 18
      ORDER BY bf.field_id;
    `,
    bind: { $village_id: villageId, $building_id: buildingId },
    schema: z.strictObject({ fieldId: z.number(), level: z.number() }),
  })[nth - 1];

describe('build order import (local testing)', () => {
  test('turns on both switches and queues the orders in order', async () => {
    using database = await prepareTestDatabase();
    setResources(database, 0);
    const clay2 = fieldLevel(database, 'CLAY_PIT', 2);

    const result = runImport(database, [
      {
        type: 'upgrade',
        name: 'clay_2',
        pf: 'CLAY_PIT',
        nth: 2,
        level: clay2.level + 1,
      },
      {
        type: 'upgrade',
        name: 'clay_2',
        pf: 'CLAY_PIT',
        nth: 2,
        level: clay2.level + 2,
      },
      {
        type: 'upgrade',
        name: 'warehouse',
        pf: 'WAREHOUSE',
        site: 30,
        level: 1,
      },
      { type: 'settler' },
    ]);

    expect(result.stoppedAt).toBeNull();
    expect(result.scheduled).toBe(3);
    expect(result.skipped).toStrictEqual([
      { index: 3, kind: 'unsupported', reason: 'settler' },
    ]);

    const settings = getDeveloperSettings(database, createControllerArgs({}));
    expect(settings.isWaitingBuildingQueueEnabled).toBe(true);
    expect(settings.isSingleBuildingQueueEnabled).toBe(true);

    const queue = getScheduledBuildingUpgrades(
      database,
      createControllerArgs({ path: { villageId } }),
    );
    expect(
      queue.map(({ buildingFieldId, buildingId, level }) => [
        buildingFieldId,
        buildingId,
        level,
      ]),
    ).toStrictEqual([
      // The first upgrade already started: the import gives the starting 750
      [clay2.fieldId, 'CLAY_PIT', clay2.level + 2],
      [expect.any(Number), 'WAREHOUSE', 1],
    ]);
  });

  test('starts the world clock at the import', async () => {
    using database = await prepareTestDatabase();
    setResources(database, 0);
    database.exec({ sql: 'UPDATE servers SET created_at = 0, speed = 3;' });
    const before = Date.now();

    runImport(database, []);

    const state = database.selectObject({
      sql: `
        SELECT
          (SELECT created_at FROM servers) AS createdAt,
          (SELECT wood FROM resource_sites
            WHERE tile_id = (SELECT tile_id FROM villages WHERE id = $village_id)) AS wood,
          (SELECT culture_points FROM culture_points) AS culturePoints;
      `,
      bind: { $village_id: villageId },
      schema: z.strictObject({
        createdAt: z.number(),
        wood: z.number(),
        culturePoints: z.number(),
      }),
    })!;
    expect(state.createdAt).toBeGreaterThanOrEqual(before);
    expect(state.wood).toBe(750);
    expect(state.culturePoints).toBe(167);
  });

  test('skips levels the village already has and stops at a gap', async () => {
    using database = await prepareTestDatabase();
    setResources(database, 0);
    const wood1 = fieldLevel(database, 'WOODCUTTER', 1);

    const result = runImport(database, [
      {
        type: 'upgrade',
        name: 'wood_1',
        pf: 'WOODCUTTER',
        nth: 1,
        level: wood1.level === 0 ? 1 : wood1.level,
      },
      {
        type: 'upgrade',
        name: 'wood_1',
        pf: 'WOODCUTTER',
        nth: 1,
        level: wood1.level + 5,
      },
    ]);

    expect(result.stoppedAt?.index).toBe(1);
  });

  test('compares the sim numbers with the village when an order starts', async () => {
    using database = await prepareTestDatabase();
    setResources(database, 10_000);
    const clay1 = fieldLevel(database, 'CLAY_PIT', 1);
    const sim = {
      prod: { wood: 60, clay: 72, iron: 36, crop: 42 },
      res: { wood: 750, clay: 750, iron: 750, crop: 750 },
    };

    runImport(database, [
      {
        type: 'upgrade',
        name: 'clay_1',
        pf: 'CLAY_PIT',
        nth: 1,
        level: clay1.level + 1,
        day: 0,
        buildMinutes: 2,
        sim,
      },
      {
        type: 'upgrade',
        name: 'clay_1',
        pf: 'CLAY_PIT',
        nth: 1,
        level: clay1.level + 2,
        day: 0.1,
        buildMinutes: 5,
        sim,
      },
    ]);

    const { rows, importedAt } = getVillageBuildOrderComparison(
      database,
      createControllerArgs({ path: { villageId } }),
    ) as {
      rows: {
        sim: unknown;
        actual: {
          day: number;
          buildMinutes: number;
          resources: number[];
          production: number[];
        } | null;
      }[];
      importedAt: number;
    };

    expect(importedAt).toBeGreaterThan(0);
    expect(rows).toHaveLength(2);
    expect(rows[0].sim).toStrictEqual({
      day: 0,
      buildMinutes: 2,
      production: [60, 72, 36, 42],
      resources: [750, 750, 750, 750],
    });
    // Started right away: logged with the village's numbers before paying
    expect(rows[0].actual?.day).toBeGreaterThanOrEqual(0);
    expect(rows[0].actual?.buildMinutes).toBeGreaterThan(0);
    expect(rows[0].actual?.resources[0]).toBeGreaterThan(0); // stock, capped by storage
    expect(rows[0].actual?.production).toHaveLength(4);
    // Still queued behind the first one
    expect(rows[1].actual).toBeNull();
  });

  test('matches a building moved to another site by type and level', async () => {
    using database = await prepareTestDatabase();

    runImport(database, [
      {
        type: 'upgrade',
        name: 'cranny',
        pf: 'CRANNY',
        site: 25,
        level: 1,
        day: 0,
      },
    ]);
    // The village layout was rearranged: the cranny now sits on site 30
    database.exec({
      sql: 'UPDATE build_order_log SET building_field_id = 30;',
    });

    const { rows } = getVillageBuildOrderComparison(
      database,
      createControllerArgs({ path: { villageId } }),
    ) as { rows: { actual: unknown }[] };

    expect(rows[0].actual).not.toBeNull();
  });

  test('replays quest reward claims at their place in the order', async () => {
    using database = await prepareTestDatabase();
    const wood1 = fieldLevel(database, 'WOODCUTTER', 1);

    const result = runImport(database, [
      { type: 'quest', quest: 'oneOf-MAIN_BUILDING-1', day: 0 },
      {
        type: 'upgrade',
        name: 'wood_1',
        pf: 'WOODCUTTER',
        nth: 1,
        level: wood1.level + 1,
        day: 0,
      },
      // Completes only when the woodcutter is done: still waiting
      { type: 'quest', quest: 'oneOf-WOODCUTTER-1', day: 0.01 },
    ]);
    expect(result.quests).toBe(2);

    const collected = database.selectObjects({
      sql: `
        SELECT quest_id AS questId FROM quests
        WHERE collected_at IS NOT NULL ORDER BY quest_id;
      `,
      schema: z.strictObject({ questId: z.string() }),
    });
    expect(collected).toStrictEqual([{ questId: 'oneOf-MAIN_BUILDING-1' }]);

    const { rows } = getVillageBuildOrderComparison(
      database,
      createControllerArgs({ path: { villageId } }),
    ) as {
      rows: { type: string; name: string | null; actual: unknown }[];
    };
    expect(rows.map(({ type, name }) => [type, name])).toStrictEqual([
      ['quest', 'oneOf-MAIN_BUILDING-1'],
      ['upgrade', 'wood_1'],
      ['quest', 'oneOf-WOODCUTTER-1'],
    ]);
    expect(rows[0].actual).not.toBeNull();
    expect(rows[2].actual).toBeNull();
  });

  test('replays NPC trades with the same rule as the sim', async () => {
    using database = await prepareTestDatabase();
    setTestBuildingLevel(database, villageId, 'MARKETPLACE', 2, 32);
    const wood1 = fieldLevel(database, 'WOODCUTTER', 1);

    // The import starts the village at 750 of each resource
    const result = runImport(database, [
      { type: 'trade', sell: 'wood', buy: 'iron', give: 200, get: 100, day: 0 },
      {
        type: 'upgrade',
        name: 'wood_1',
        pf: 'WOODCUTTER',
        nth: 1,
        level: wood1.level + 1,
        day: 0,
      },
      {
        type: 'trade',
        sell: 'crop',
        buy: 'clay',
        give: 100,
        get: 50,
        day: 0.01,
      },
    ]);
    expect(result.trades).toBe(2);
    expect(result.scheduled).toBe(1);

    const selectTrades = () =>
      database.selectObjects({
        sql: `
          SELECT buy, done_at IS NOT NULL AS done, received
          FROM build_order_trades ORDER BY order_index;
        `,
        schema: z.strictObject({
          buy: z.string(),
          done: z.number(),
          received: z.number().nullable(),
        }),
      });
    // The first trade came before any build: made at once, but iron (750 of
    // 800) only had room for 49 more. The second waits for wood_1 to finish.
    expect(selectTrades()).toStrictEqual([
      { buy: 'iron', done: 1, received: 49 },
      { buy: 'clay', done: 0, received: null },
    ]);

    // wood_1 is done: now it trades
    const finishedAt = database.selectValue({
      sql: `
        SELECT starts_at + duration FROM events
        WHERE type = 'buildingLevelChange' AND village_id = $village_id;
      `,
      bind: { $village_id: villageId },
      schema: z.number(),
    })!;
    makeDueBuildOrderTrades(database, createEvents, villageId, finishedAt);
    const [, clayTrade] = selectTrades();
    expect(clayTrade.done).toBe(1);
    expect(clayTrade.received).toBe(Math.floor((100 * 100) / 197));
    expect(
      database.selectValue({
        sql: "SELECT COUNT(*) FROM events WHERE type = 'npcTrade';",
        schema: z.number(),
      }),
    ).toBe(2);

    const { rows } = getVillageBuildOrderComparison(
      database,
      createControllerArgs({ path: { villageId } }),
    ) as {
      rows: { type: string; name: string | null; actual: unknown }[];
    };
    expect(rows.map(({ type, name }) => [type, name])).toStrictEqual([
      ['trade', 'wood 200 → iron 100'],
      ['upgrade', 'wood_1'],
      ['trade', 'crop 100 → clay 50'],
    ]);
    expect(rows[0].actual).not.toBeNull();
    expect(rows[2].actual).not.toBeNull();
  });

  test('keeps hero production for files with a hero', async () => {
    using database = await prepareTestDatabase();

    importVillageBuildOrder(
      database,
      createControllerArgs({
        path: { villageId },
        body: { orders: [], hero: true },
      }),
    );

    const settings = getDeveloperSettings(database, createControllerArgs({}));
    expect(settings.isHeroProductionDisabled).toBe(false);
  });
});
