import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  prepareTestDatabase,
  setTestBuildingLevel,
} from '@pillage-first/api/testing';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import { createControllerArgs } from '../../http/controllers/__tests__/utils/controller-args';
import { importVillageBuildOrder } from '../../http/controllers/developer-tools-controllers';
import { getActionQueue, getBuildOrderActions } from '../build-order-actions';
import { isTravisimCombatEnabled } from '../travisim-combat';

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

const runImport = (database: DbFacade, body: Record<string, unknown>) =>
  importVillageBuildOrder(
    database,
    createControllerArgs({ path: { villageId }, body }),
  ) as { actions: number; stoppedAt: { reason: string } | null };

const eventCount = (database: DbFacade, type: string) =>
  database.selectValue({
    sql: 'SELECT COUNT(*) FROM events WHERE type = $type;',
    bind: { $type: type },
    schema: z.number(),
  })!;

const tileAt = (database: DbFacade, x: number, y: number) =>
  database.selectValue({
    sql: 'SELECT id FROM tiles WHERE x = $x AND y = $y;',
    bind: { $x: x, $y: y },
    schema: z.number(),
  })!;

describe('TraviSim actions import (local testing)', () => {
  test('trains and raids in order, waiting for what is missing', async () => {
    using database = await prepareTestDatabase();
    setTestBuildingLevel(database, villageId, 'BARRACKS', 1);
    setResources(database, 5000);
    const target = tileAt(database, 0, 1);

    const result = runImport(database, {
      seed: '23223ca711',
      orders: [
        { type: 'train', pfUnit: 'PHALANX', count: 2, tick: 0 },
        // The village starts with 3 Phalanxes; 5 are home once training ends
        {
          type: 'raid',
          tile: target,
          name: 'Farm',
          troops: { PHALANX: 5 },
          // Same minute as the training: only the troops make it wait
          tick: 0,
        },
      ],
    });

    expect(result.stoppedAt).toBeNull();
    expect(result.actions).toBe(2);
    expect(isTravisimCombatEnabled(database)).toBe(true);
    expect(eventCount(database, 'troopTraining')).toBe(2);
    // The raid waits for its troops
    expect(eventCount(database, 'troopMovementRaid')).toBe(0);
    expect(eventCount(database, 'buildOrderActionCheck')).toBe(1);
    const [train, raid] = getBuildOrderActions(database, villageId);
    expect(train.doneAt).not.toBeNull();
    expect(raid.doneAt).toBeNull();
    expect(raid.lastError).toBe('waiting for 5 PHALANX at home');

    // The action queue shows what still waits
    const queue = getActionQueue(database, villageId, 30);
    expect(queue.total).toBe(1);
    expect(queue.entries[0]).toMatchObject({
      type: 'raid',
      unitId: 'PHALANX',
      count: 5,
      targetName: 'Farm',
      simTick: 0,
      lastError: 'waiting for 5 PHALANX at home',
    });
  });

  test('an upgrade after a waiting action waits for it, like in the sim', async () => {
    using database = await prepareTestDatabase();
    setTestBuildingLevel(database, villageId, 'BARRACKS', 1);
    setResources(database, 5000);
    const level = database.selectValue({
      sql: `
        SELECT bf.level FROM building_fields bf
        JOIN building_ids bi ON bi.id = bf.building_id
        WHERE bf.village_id = $village_id AND bi.building = 'CLAY_PIT'
        ORDER BY bf.field_id LIMIT 1;
      `,
      bind: { $village_id: villageId },
      schema: z.number(),
    })!;

    runImport(database, {
      seed: '23223ca711',
      orders: [
        // 100 Phalanxes cost far more than the village has
        { type: 'train', pfUnit: 'PHALANX', count: 100, tick: 0 },
        {
          type: 'upgrade',
          name: 'clay_1',
          pf: 'CLAY_PIT',
          nth: 1,
          level: level + 1,
        },
      ],
    });

    // The building queue would afford the clay pit, but the training comes first
    expect(eventCount(database, 'buildingLevelChange')).toBe(0);
    const [train] = getBuildOrderActions(database, villageId);
    expect(train.lastError).toBe('Not enough resources');
  });

  test('an action never runs before its sim minute', async () => {
    using database = await prepareTestDatabase();
    setTestBuildingLevel(database, villageId, 'BARRACKS', 1);
    setResources(database, 5000);
    runImport(database, {
      seed: '23223ca711',
      orders: [{ type: 'train', pfUnit: 'PHALANX', count: 1, tick: 30 }],
    });
    expect(eventCount(database, 'troopTraining')).toBe(0);
    expect(eventCount(database, 'buildOrderActionCheck')).toBe(1);
  });

  test('raids need a world with the same seed', async () => {
    using database = await prepareTestDatabase();
    const result = runImport(database, {
      seed: 'another-seed',
      orders: [{ type: 'raid', tile: 1, troops: { PHALANX: 1 } }],
    });
    expect(result.stoppedAt?.reason).toContain('seed another-seed');
    expect(isTravisimCombatEnabled(database)).toBe(false);
  });
});
