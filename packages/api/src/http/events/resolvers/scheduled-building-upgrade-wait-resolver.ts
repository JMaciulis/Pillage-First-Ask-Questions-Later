import type { GameEvent } from '@pillage-first/types/models/game-event';
import { promoteNextScheduledBuildingUpgrade } from '../../../utils/scheduled-building-upgrades';
import { defineEventResolver, type Resolver } from '../resolver';

// Local testing (fork): a waiting queue entry should now be affordable, so try
// to start it. If it still can't start, the promotion schedules a new wait.
const resolveScheduledBuildingUpgradeWait: Resolver<
  GameEvent<'scheduledBuildingUpgradeWait'>
> = (database, event, createEvents) => {
  const { villageId, buildingFieldId, resolvesAt } = event;

  promoteNextScheduledBuildingUpgrade(
    createEvents,
    database,
    villageId,
    resolvesAt,
    buildingFieldId,
  );

  return {
    affectedVillageIds: [villageId],
    affectedTileIds: [],
  };
};

export const scheduledBuildingUpgradeWaitResolver =
  defineEventResolver<'scheduledBuildingUpgradeWait'>(
    () => ({
      duration: () => 0,
    }),
    resolveScheduledBuildingUpgradeWait,
  );
