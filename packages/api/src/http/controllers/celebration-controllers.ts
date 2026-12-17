import { z } from 'zod';
import {
  celebrationSchema,
  culturePointsCelebrationTypeSchema,
} from '@pillage-first/types/models/celebration';
import {
  getActiveCelebration,
  startCelebration,
} from '../../utils/celebration';
import { createController } from '../controller';
import { celebrationPathSchema } from './schemas/celebration-schemas';

export const getVillageCelebration = createController(
  '/villages/:villageId/celebration',
  {
    summary: 'Get the active Town Hall celebration',
    requestParams: { path: celebrationPathSchema },
    response: celebrationSchema.nullable(),
  },
)(({ database, path: { villageId } }) => {
  return getActiveCelebration(database, villageId, Date.now());
});

export const startVillageCelebration = createController(
  '/villages/:villageId/celebration',
  'post',
  {
    summary: 'Start a Town Hall celebration',
    requestParams: { path: celebrationPathSchema },
    requestBody: z.strictObject({
      celebrationType: culturePointsCelebrationTypeSchema,
    }),
  },
)(
  ({
    database,
    context: { playerId },
    path: { villageId },
    body: { celebrationType },
  }) => {
    database.transaction((tx) => {
      startCelebration(tx, villageId, playerId, celebrationType, Date.now());
    });
  },
);
