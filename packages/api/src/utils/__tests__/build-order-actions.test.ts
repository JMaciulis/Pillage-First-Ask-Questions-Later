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
          tick: 40,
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
      simTick: 40,
      lastError: 'waiting for 5 PHALANX at home',
    });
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
