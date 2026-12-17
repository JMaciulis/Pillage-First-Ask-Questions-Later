import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { prepareTestDatabase } from '@pillage-first/api/testing';
import { createTroopMovementRaidEventMock } from '@pillage-first/mocks/event';
import type { GameEvent } from '@pillage-first/types/models/game-event';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import { createControllerArgs } from '../../http/controllers/__tests__/utils/controller-args';
import { getVillageRaidedTotal } from '../../http/controllers/village-controllers';
import { raidMovementResolver } from '../../http/events/resolvers/troop-movement-raid-resolver';
import { createEvents } from '../create-event';
import { setTravisimCombatEnabled } from '../travisim-combat';
import {
  baseEventRowSchema,
  mapEventRowToTypedEvent,
} from '../zod/event-schemas';

const villageId = 1;

const tileAt = (database: DbFacade, x: number, y: number) =>
  database.selectValue({
    sql: 'SELECT id FROM tiles WHERE x = $x AND y = $y;',
    bind: { $x: x, $y: y },
    schema: z.number(),
  })!;

const homeTile = (database: DbFacade) =>
  database.selectValue({
    sql: 'SELECT tile_id FROM villages WHERE id = $village_id;',
    bind: { $village_id: villageId },
    schema: z.number(),
  })!;

const troopsAt = (database: DbFacade, tileId: number) =>
  Object.fromEntries(
    database
      .selectObjects({
        sql: `
          SELECT ui.unit AS unitId, tr.amount FROM troops tr
          JOIN unit_ids ui ON ui.id = tr.unit_id
          WHERE tr.tile_id = $tile_id AND tr.source_tile_id = $tile_id
          ORDER BY ui.id;
        `,
        bind: { $tile_id: tileId },
        schema: z.strictObject({ unitId: z.string(), amount: z.number() }),
      })
      .map(({ unitId, amount }) => [unitId, amount]),
  );

const returnEvent = (database: DbFacade) => {
  const row = database.selectObject({
    sql: "SELECT id, type, starts_at, duration, (starts_at + duration) AS resolves_at, meta, village_id FROM events WHERE type = 'troopMovementReturn' LIMIT 1;",
    schema: baseEventRowSchema,
  });
  return row
    ? (mapEventRowToTypedEvent(row) as GameEvent<'troopMovementReturn'>)
    : null;
};

describe('TraviSim combat (local testing)', () => {
  test('a raid fights with the combat engine, like TraviSim', async () => {
    using database = await prepareTestDatabase();
    setTravisimCombatEnabled(database, true);
    const origin = homeTile(database);
    const target = tileAt(database, 0, 1);
    // Same seed as TraviSim's bundled neighbours: 11 Mercenaries, 21 Bowmen, wall 5
    expect(troopsAt(database, target)).toStrictEqual({
      MERCENARY: 11,
      BOWMAN: 21,
    });

    raidMovementResolver.resolve(
      database,
      createTroopMovementRaidEventMock({
        id: 3,
        startsAt: Date.now(),
        duration: 1000,
        villageId,
        originTileId: origin,
        targetTileId: target,
        troops: [
          {
            unitId: 'THEUTATES_THUNDER',
            amount: 20,
            tileId: origin,
            sourceTileId: origin,
          },
        ],
      }),
      createEvents,
    );

    // travisim tests/test_combat.py: 17 Thunders survive, 2 + 4 defenders
    expect(troopsAt(database, target)).toStrictEqual({
      MERCENARY: 2,
      BOWMAN: 4,
    });
    const back = returnEvent(database)!;
    expect(back.troops).toStrictEqual([
      {
        unitId: 'THEUTATES_THUNDER',
        amount: 17,
        tileId: origin,
        sourceTileId: origin,
      },
    ]);
    let loot = 0;
    for (const amount of back.loot ?? []) {
      loot += amount;
    }
    expect(loot).toBeGreaterThan(0);
    expect(loot).toBeLessThanOrEqual(17 * 75);

    const report = database.selectObject({
      sql: 'SELECT is_raid, attacker_points, defender_points FROM battle_reports LIMIT 1;',
      schema: z.strictObject({
        is_raid: z.number(),
        attacker_points: z.number(),
        defender_points: z.number(),
      }),
    });
    expect(report).toStrictEqual({
      is_raid: 1,
      attacker_points: 1800,
      defender_points: 625,
    });

    // The top bar's raided total adds up the raid reports
    const raided = getVillageRaidedTotal(
      database,
      createControllerArgs({ path: { villageId: 1 } }),
    ) as { raids: number; total: number };
    expect(raided).toMatchObject({ raids: 1, total: loot });
  });

  test('a hopeless raid sends nobody home', async () => {
    using database = await prepareTestDatabase();
    setTravisimCombatEnabled(database, true);
    const origin = homeTile(database);
    raidMovementResolver.resolve(
      database,
      createTroopMovementRaidEventMock({
        id: 3,
        startsAt: Date.now(),
        duration: 1000,
        villageId,
        originTileId: origin,
        targetTileId: tileAt(database, 0, 1),
        troops: [
          {
            unitId: 'PHALANX',
            amount: 3,
            tileId: origin,
            sourceTileId: origin,
          },
        ],
      }),
      createEvents,
    );
    expect(returnEvent(database)).toBeNull();
  });

  test('scouts see the defences and come home', async () => {
    using database = await prepareTestDatabase();
    setTravisimCombatEnabled(database, true);
    const origin = homeTile(database);
    raidMovementResolver.resolve(
      database,
      createTroopMovementRaidEventMock({
        id: 3,
        startsAt: Date.now(),
        duration: 1000,
        villageId,
        originTileId: origin,
        targetTileId: tileAt(database, 0, 1),
        scoutingTarget: 'defensiveStructures',
        troops: [
          {
            unitId: 'GAUL_SCOUT',
            amount: 2,
            tileId: origin,
            sourceTileId: origin,
          },
        ],
      }),
      createEvents,
    );
    const report = database.selectObject({
      sql: 'SELECT successful, scouting_target FROM scouting_reports LIMIT 1;',
      schema: z.strictObject({
        successful: z.number(),
        scouting_target: z.string(),
      }),
    });
    expect(report).toStrictEqual({
      successful: 1,
      scouting_target: 'defensiveStructures',
    });
    expect(returnEvent(database)!.troops[0].amount).toBe(2);
    expect(
      database.selectValue({
        sql: 'SELECT COUNT(*) FROM battle_reports;',
        schema: z.number(),
      }),
    ).toBe(0);
  });

  test('without the setting, raids only take loot as before', async () => {
    using database = await prepareTestDatabase();
    const origin = homeTile(database);
    const target = tileAt(database, 0, 1);
    raidMovementResolver.resolve(
      database,
      createTroopMovementRaidEventMock({
        id: 3,
        startsAt: Date.now(),
        duration: 1000,
        villageId,
        originTileId: origin,
        targetTileId: target,
        troops: [
          {
            unitId: 'PHALANX',
            amount: 3,
            tileId: origin,
            sourceTileId: origin,
          },
        ],
      }),
      createEvents,
    );
    expect(troopsAt(database, target)).toStrictEqual({
      MERCENARY: 11,
      BOWMAN: 21,
    });
    expect(returnEvent(database)!.troops[0].amount).toBe(3);
  });
});
