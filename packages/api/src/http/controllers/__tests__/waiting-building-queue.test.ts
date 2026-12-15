import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { prepareTestDatabase } from '@pillage-first/api/testing';
import { buildingIdSchema } from '@pillage-first/types/models/building';
import type { GameEvent } from '@pillage-first/types/models/game-event';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import { setTestDeveloperSetting } from '../../../db/testing/seed-test-developer-setting';
import { validateBuildingQueue } from '../../../utils/buildings';
import { createEvents } from '../../../utils/create-event';
import {
  baseEventRowSchema,
  mapEventRowToTypedEvent,
} from '../../../utils/zod/event-schemas';
import { getEventResolver } from '../../events/resolver-registry';
import {
  cancelScheduledBuildingUpgrade,
  getScheduledBuildingUpgrades,
  scheduleBuildingUpgrade,
} from '../scheduled-building-upgrades-controllers';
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

const setTribe = (database: DbFacade, tribe: string) => {
  database.exec({
    sql: `
      UPDATE players
      SET tribe_id = (SELECT id FROM tribe_ids WHERE tribe = $tribe)
      WHERE id = (SELECT player_id FROM villages WHERE id = $village_id);
    `,
    bind: { $tribe: tribe, $village_id: villageId },
  });
};

const getFields = (database: DbFacade, predicate: string) =>
  database.selectObjects({
    sql: `
      SELECT bf.field_id AS fieldId, bf.level, bi.building AS buildingId
      FROM building_fields bf
      JOIN building_ids bi ON bi.id = bf.building_id
      WHERE bf.village_id = $village_id AND ${predicate}
      ORDER BY bf.field_id;
    `,
    bind: { $village_id: villageId },
    schema: z.strictObject({
      fieldId: z.number(),
      level: z.number(),
      buildingId: buildingIdSchema,
    }),
  });

const schedule = (
  database: DbFacade,
  field: { fieldId: number; level: number; buildingId: string },
  levelsAhead = 1,
) =>
  scheduleBuildingUpgrade(
    database,
    createControllerArgs({
      path: { villageId },
      body: {
        buildingId: field.buildingId,
        buildingFieldId: field.fieldId,
        level: field.level + levelsAhead,
      },
    }),
  );

const countEvents = (database: DbFacade, type: string) =>
  database.selectValue({
    sql: 'SELECT COUNT(*) FROM events WHERE village_id = $village_id AND type = $type;',
    bind: { $village_id: villageId, $type: type },
    schema: z.number(),
  });

const countScheduled = (database: DbFacade) =>
  getScheduledBuildingUpgrades(
    database,
    createControllerArgs({ path: { villageId } }),
  ).length;

const getWaitEvent = (database: DbFacade) => {
  const row = database.selectObject({
    sql: `
      SELECT id, type, starts_at, duration, resolves_at, meta, village_id
      FROM events
      WHERE type = 'scheduledBuildingUpgradeWait';
    `,
    schema: baseEventRowSchema,
  })!;

  return mapEventRowToTypedEvent(
    row,
  ) as GameEvent<'scheduledBuildingUpgradeWait'>;
};

describe('waiting building queue (local testing)', () => {
  test('queues and starts an affordable upgrade while nothing is being built', async () => {
    using database = await prepareTestDatabase();
    setTestDeveloperSetting(database, 'is_waiting_building_queue_enabled', 1);
    setResources(database, 10_000);
    const [field] = getFields(database, 'bf.field_id <= 18');

    schedule(database, field);

    expect(countEvents(database, 'buildingLevelChange')).toBe(1);
    expect(countScheduled(database)).toBe(0);
  });

  test('an unaffordable entry waits instead of being cancelled, then starts', async () => {
    using database = await prepareTestDatabase();
    setTestDeveloperSetting(database, 'is_waiting_building_queue_enabled', 1);
    setResources(database, 0);
    const [field] = getFields(database, 'bf.field_id <= 18');

    schedule(database, field);

    expect(countEvents(database, 'buildingLevelChange')).toBe(0);
    expect(countScheduled(database)).toBe(1);
    expect(countEvents(database, 'scheduledBuildingUpgradeWait')).toBe(1);

    const waitEvent = getWaitEvent(database);
    expect(waitEvent.duration).toBeGreaterThan(0);

    // Production ran during the wait: the entry can now be paid for
    setResources(database, 10_000);
    database.exec({
      sql: 'DELETE FROM events WHERE id = $id;',
      bind: { $id: waitEvent.id },
    });
    getEventResolver('scheduledBuildingUpgradeWait').resolve(
      database,
      { ...waitEvent, resolvesAt: Date.now() },
      createEvents,
    );

    expect(countEvents(database, 'buildingLevelChange')).toBe(1);
    expect(countScheduled(database)).toBe(0);
  });

  test('allows more than 5 queued entries', async () => {
    using database = await prepareTestDatabase();
    setTestDeveloperSetting(database, 'is_waiting_building_queue_enabled', 1);
    setResources(database, 0);
    const fields = getFields(database, 'bf.field_id <= 18').slice(0, 8);

    for (const field of fields) {
      schedule(database, field);
    }

    expect(countScheduled(database)).toBe(8);
    // Only the head of the queue waits
    expect(countEvents(database, 'scheduledBuildingUpgradeWait')).toBe(1);
  });

  test('cancelling the waiting head moves on to the next entry', async () => {
    using database = await prepareTestDatabase();
    setTestDeveloperSetting(database, 'is_waiting_building_queue_enabled', 1);
    setResources(database, 0);
    const [first, second] = getFields(database, 'bf.field_id <= 18');

    schedule(database, first);
    schedule(database, second);
    setResources(database, 10_000);

    const [head] = getScheduledBuildingUpgrades(
      database,
      createControllerArgs({ path: { villageId } }),
    );

    cancelScheduledBuildingUpgrade(
      database,
      createControllerArgs({
        path: {
          villageId,
          scheduledUpgradeId: head.id,
        },
      }),
    );

    expect(countEvents(database, 'buildingLevelChange')).toBe(1);
    expect(countScheduled(database)).toBe(0);
  });

  test('without the setting, scheduling still needs an active construction', async () => {
    using database = await prepareTestDatabase();
    const [field] = getFields(database, 'bf.field_id <= 18');

    expect(() => schedule(database, field)).toThrow(
      'Cannot schedule building upgrade without active construction',
    );
  });
});

describe('single building slot for Romans (local testing)', () => {
  const startFieldUpgrade = (database: DbFacade) => {
    setResources(database, 10_000);
    const [field] = getFields(database, 'bf.field_id <= 18');
    createEvents<'buildingLevelChange'>(database, {
      type: 'buildingLevelChange',
      villageId,
      buildingId: field.buildingId,
      buildingFieldId: field.fieldId,
      previousLevel: field.level,
      level: field.level + 1,
    });
  };

  test('Romans can build a field and a building at the same time by default', async () => {
    using database = await prepareTestDatabase();
    setTribe(database, 'romans');
    startFieldUpgrade(database);

    expect(() => validateBuildingQueue(database, villageId, 26)).not.toThrow();
  });

  test('with the setting, Romans have one building slot', async () => {
    using database = await prepareTestDatabase();
    setTribe(database, 'romans');
    setTestDeveloperSetting(database, 'is_single_building_queue_enabled', 1);
    startFieldUpgrade(database);

    expect(() => validateBuildingQueue(database, villageId, 26)).toThrow();
  });
});
