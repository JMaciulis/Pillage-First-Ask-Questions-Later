import { getBuildingDefinition } from '@pillage-first/game-assets/utils/buildings';
import type { GameEvent } from '@pillage-first/types/models/game-event';
import { makeDueBuildOrderActions } from '../../../utils/build-order-actions';
import {
  claimDueBuildOrderQuests,
  makeDueBuildOrderTrades,
} from '../../../utils/build-order-log';
import {
  applyBuildingLevelChange,
  getBuildingChangeDuration,
  getBuildingLevelChangeCost,
  validateBuildingQueue,
  validateDowngrade,
} from '../../../utils/buildings';
import { assessBuildingQuestCompletion } from '../../../utils/quests';
import { promoteNextScheduledBuildingUpgrade } from '../../../utils/scheduled-building-upgrades';
import { defineEventResolver, type Resolver } from '../resolver';

const resolveBuildingLevelChange: Resolver<GameEvent<'buildingLevelChange'>> = (
  database,
  args,
  createEvents,
) => {
  const {
    buildingFieldId,
    level,
    buildingId,
    villageId,
    previousLevel,
    resolvesAt,
  } = args;

  const tileId = applyBuildingLevelChange(database, args);

  if (previousLevel < level) {
    assessBuildingQuestCompletion(
      database,
      villageId,
      buildingId,
      level,
      resolvesAt,
    );

    // Local testing (fork): quest rewards of an imported build order that the
    // sim claimed when a build finished
    claimDueBuildOrderQuests(database, villageId, resolvesAt);
    // and its NPC trades, made when the build slot is free again
    makeDueBuildOrderTrades(database, createEvents, villageId, resolvesAt);
    // and its research, training, raids and scouting
    makeDueBuildOrderActions(database, createEvents, villageId, resolvesAt);

    promoteNextScheduledBuildingUpgrade(
      createEvents,
      database,
      villageId,
      resolvesAt,
      buildingFieldId,
    );
  }

  return {
    affectedVillageIds: [villageId],
    affectedTileIds: [tileId],
  };
};

export const buildingLevelChangeResolver =
  defineEventResolver<'buildingLevelChange'>(
    (database, event) => ({
      validate: () => {
        const { villageId, buildingFieldId, buildingId, level, previousLevel } =
          event;

        if (previousLevel > level) {
          validateDowngrade(database, villageId);
          return;
        }

        validateBuildingQueue(database, villageId, buildingFieldId);
        const { maxLevel } = getBuildingDefinition(buildingId);

        if (level > maxLevel) {
          throw new Error('Building level cannot exceed max level');
        }
      },
      cost: () => getBuildingLevelChangeCost(database, event),
      duration: () =>
        getBuildingChangeDuration(
          database,
          event,
          event.previousLevel > event.level,
        ),
      chargeAt: (startsAt) => startsAt,
    }),
    resolveBuildingLevelChange,
  );
