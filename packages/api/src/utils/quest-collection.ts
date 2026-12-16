import { getQuestRewards } from '@pillage-first/game-assets/utils/quests';
import type { Quest } from '@pillage-first/types/models/quest';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import {
  isHeroExperienceQuestReward,
  isResourceQuestReward,
} from '@pillage-first/utils/guards/quest';
import { collectQuestQuery } from '../queries/quest-queries';
import { addPlayerCulturePoints } from './culture-points';
import { addHeroExperience } from './hero';
import { addResourceSiteResourcesAt } from './resource-site';
import { getVillageTileId } from './village';
import { numberSchema } from './zod/primitive-schemas';

// Marks a completed quest as collected and hands out its rewards. Returns
// false when the quest is not completed yet or was already collected.
export const collectQuestReward = (
  database: DbFacade,
  playerId: number,
  villageId: number,
  questId: Quest['id'],
  timestamp: number = Date.now(),
): boolean => {
  const collectedQuestId = database.selectValue({
    sql: collectQuestQuery,
    bind: {
      $collected_at: timestamp,
      $quest_id: questId,
      $village_id: villageId,
      $player_id: playerId,
    },
    schema: numberSchema,
  });

  if (collectedQuestId === undefined) {
    return false;
  }

  for (const reward of getQuestRewards(questId)) {
    if (reward.type === 'culture-points') {
      addPlayerCulturePoints(database, reward.amount, timestamp, playerId);
      continue;
    }

    if (isResourceQuestReward(reward)) {
      const { amount } = reward;

      addResourceSiteResourcesAt(
        database,
        getVillageTileId(database, villageId),
        timestamp,
        [amount, amount, amount, amount],
      );
      continue;
    }

    if (isHeroExperienceQuestReward(reward)) {
      addHeroExperience(database, reward.amount, playerId);
    }
  }

  return true;
};
