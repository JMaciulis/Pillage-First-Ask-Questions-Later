import { z } from 'zod';
import {
  type Quest,
  questIdSchema,
  questSchema,
} from '@pillage-first/types/models/quest';
import {
  questCatchableAnimalIds,
  selectCollectableQuestCountQuery,
  selectVillageQuestsQuery,
} from '../../queries/quest-queries';
import { collectQuestReward } from '../../utils/quest-collection';
import { numberSchema } from '../../utils/zod/primitive-schemas';
import { createController } from '../controller';
import { mapQuestRowToDto } from './mappers/quest-mapper';
import { getQuestsRowSchema } from './schemas/quest-schemas';

export const getQuests = createController('/me/quests', {
  summary: 'Get village and global quests with progress',
  requestParams: {
    query: z.strictObject({
      villageId: z.coerce.number(),
    }),
  },
  response: z.array(questSchema),
})(({ database, context: { playerId }, query: { villageId } }): Quest[] => {
  const rows = database.selectObjects({
    sql: selectVillageQuestsQuery,
    bind: {
      $village_id: villageId,
      $player_id: playerId,
      $unit_ids: questCatchableAnimalIds,
    },
    schema: getQuestsRowSchema,
  });

  return rows.map(mapQuestRowToDto);
});

export const getCollectableQuestCount = createController(
  '/me/quests/collectable-count',
  {
    summary: 'Get collectable quests count',
    requestParams: {
      query: z.strictObject({
        villageId: z.coerce.number(),
      }),
    },
    response: z.strictObject({
      collectableQuestCount: numberSchema,
    }),
  },
)(({ database, context: { playerId }, query: { villageId } }) => {
  const collectableQuestCount = database.selectValue({
    sql: selectCollectableQuestCountQuery,
    bind: {
      $village_id: villageId,
      $player_id: playerId,
    },
    schema: numberSchema,
  })!;

  return {
    collectableQuestCount,
  };
});

export const collectQuest = createController(
  '/me/quests/:questId/collect',
  'post',
  {
    summary: 'Collect quest reward',
    requestBody: z.strictObject({ villageId: numberSchema.int().positive() }),
    requestParams: {
      path: z.strictObject({
        questId: questIdSchema,
      }),
    },
  },
)(
  ({
    database,
    context: { playerId },
    path: { questId },
    body: { villageId },
  }) => {
    database.transaction(() => {
      if (!collectQuestReward(database, playerId, villageId, questId)) {
        throw new Error('Quest is unavailable or already collected');
      }
    });
  },
);
