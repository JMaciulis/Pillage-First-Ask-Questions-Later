import { z } from 'zod';
import type { GameEvent } from '@pillage-first/types/models/game-event';
import { makeDueBuildOrderActions } from '../../../utils/build-order-actions';
import { claimDueBuildOrderQuests } from '../../../utils/build-order-log';
import { promoteNextScheduledBuildingUpgrade } from '../../../utils/scheduled-building-upgrades';
import { defineEventResolver, type Resolver } from '../resolver';

// Local testing (fork): try the waiting TraviSim actions again. If one still
// has to wait, it schedules the next check.
const resolveBuildOrderActionCheck: Resolver<
  GameEvent<'buildOrderActionCheck'>
> = (database, event, createEvents) => {
  // Quest claims that waited for the sim's minute
  claimDueBuildOrderQuests(database, event.villageId, event.resolvesAt);
  makeDueBuildOrderActions(
    database,
    createEvents,
    event.villageId,
    event.resolvesAt,
  );
  // Upgrades that waited for those actions can start now, if nothing is
  // being built (a finishing build promotes the next one itself)
  const building = database.selectValue({
    sql: `
      SELECT COUNT(*) FROM events
      WHERE village_id = $village_id
        AND type = 'buildingLevelChange'
        AND starts_at + duration > $timestamp;
    `,
    bind: { $village_id: event.villageId, $timestamp: event.resolvesAt },
    schema: z.number(),
  })!;
  if (building === 0) {
    promoteNextScheduledBuildingUpgrade(
      createEvents,
      database,
      event.villageId,
      event.resolvesAt,
    );
  }

  return {
    affectedVillageIds: [event.villageId],
    affectedTileIds: [],
  };
};

export const buildOrderActionCheckResolver =
  defineEventResolver<'buildOrderActionCheck'>(
    () => ({
      // Callers pass the duration (the check interval)
      duration: () => 0,
    }),
    resolveBuildOrderActionCheck,
  );
