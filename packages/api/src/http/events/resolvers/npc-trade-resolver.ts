import type { GameEvent } from '@pillage-first/types/models/game-event';
import { defineEventResolver, type Resolver } from '../resolver';

// Local testing (fork): the NPC trade itself was instant. This event only keeps
// its merchants busy (they are counted as used until it resolves).
const resolveNpcTrade: Resolver<GameEvent<'npcTrade'>> = (_database, event) => {
  return {
    affectedVillageIds: [event.villageId],
    affectedTileIds: [],
  };
};

export const npcTradeResolver = defineEventResolver<'npcTrade'>(
  () => ({
    // Callers pass the duration (busy time / server speed)
    duration: () => 0,
  }),
  resolveNpcTrade,
);
