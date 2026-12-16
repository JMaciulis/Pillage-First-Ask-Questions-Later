import type { GameEvent } from '@pillage-first/types/models/game-event';
import { makeDueBuildOrderActions } from '../../../utils/build-order-actions';
import { defineEventResolver, type Resolver } from '../resolver';

// Local testing (fork): try the waiting TraviSim actions again. If one still
// has to wait, it schedules the next check.
const resolveBuildOrderActionCheck: Resolver<
  GameEvent<'buildOrderActionCheck'>
> = (database, event, createEvents) => {
  makeDueBuildOrderActions(
    database,
    createEvents,
    event.villageId,
    event.resolvesAt,
  );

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
