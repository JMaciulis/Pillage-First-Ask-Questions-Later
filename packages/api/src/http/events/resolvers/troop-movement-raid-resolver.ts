import { PLAYER_ID } from '@pillage-first/game-assets/player';
import { calculateTotalCarryCapacity } from '@pillage-first/game-assets/utils/troops';
import type { GameEvent } from '@pillage-first/types/models/game-event';
import {
  nullableVillageIdSchema,
  villageSchema,
} from '@pillage-first/types/models/village';
import { calculateComputedEffect } from '@pillage-first/utils/game/calculate-computed-effect';
import { selectAllRelevantEffectsByIdQuery } from '../../../queries/effect-queries';
import {
  selectPlayerVillageIdByTileIdQuery,
  selectVillageIdByTileIdQuery,
} from '../../../queries/village-queries';
import { stealResourcesFromTarget } from '../../../utils/combat';
import { addRaidedLoot } from '../../../utils/raided-total';
import {
  isScoutingMovement,
  isTravisimCombatEnabled,
  resolveTravisimRaid,
  resolveTravisimScouting,
} from '../../../utils/travisim-combat';
import {
  getMovementDuration,
  getTravelDuration,
} from '../../../utils/troop-movements';
import { removeTroops, validateTroopMovement } from '../../../utils/troops';
import { apiEffectsJsonSchema } from '../../../utils/zod/effect-schemas';
import { defineEventResolver, type Resolver } from '../resolver';

const resolveRaidMovement: Resolver<GameEvent<'troopMovementRaid'>> = (
  database,
  args,
  createEvents,
) => {
  const { villageId, resolvesAt, troops, originTileId, targetTileId } = args;

  // Local testing (fork): TraviSim combat and scouting
  if (isTravisimCombatEnabled(database)) {
    if (isScoutingMovement(args)) {
      resolveTravisimScouting(database, createEvents, args);
    } else {
      resolveTravisimRaid(database, createEvents, args);
    }
    const playerVillageIds = database.selectValues({
      sql: selectPlayerVillageIdByTileIdQuery,
      bind: { $tile_id: targetTileId, $player_id: PLAYER_ID },
      schema: villageSchema.shape.id,
    });
    return {
      affectedVillageIds: [villageId, ...playerVillageIds],
      affectedTileIds: [originTileId, targetTileId],
    };
  }

  let crannyCapacity = 0;

  const targetVillageId =
    database.selectValue({
      sql: selectVillageIdByTileIdQuery,
      bind: { $tile_id: targetTileId },
      schema: nullableVillageIdSchema,
    }) ?? null;

  if (targetVillageId !== null) {
    const effects = database.selectValue({
      sql: selectAllRelevantEffectsByIdQuery,
      bind: {
        $effect_id: 'crannyCapacity',
        $village_id: targetVillageId,
      },
      schema: apiEffectsJsonSchema,
    })!;

    if (effects.some(({ type }) => type === 'base')) {
      const { total } = calculateComputedEffect(
        'crannyCapacity',
        effects,
        targetTileId,
      );

      crannyCapacity = total;
    }
  }

  const loot = stealResourcesFromTarget(
    database,
    targetVillageId,
    targetTileId,
    resolvesAt,
    calculateTotalCarryCapacity(troops),
    crannyCapacity,
  );
  // Local testing (fork): the top bar's raided total
  addRaidedLoot(database, villageId, loot);

  createEvents<'troopMovementReturn'>(database, {
    villageId,
    troops,
    startsAt: resolvesAt,
    targetTileId: originTileId,
    originTileId: targetTileId,
    type: 'troopMovementReturn',
    originalMovementType: 'troopMovementRaid',
    loot,
  });

  const targetVillageIds = database.selectValues({
    sql: selectPlayerVillageIdByTileIdQuery,
    bind: { $tile_id: targetTileId, $player_id: PLAYER_ID },
    schema: villageSchema.shape.id,
  });

  return {
    affectedVillageIds: [villageId, ...targetVillageIds],
    affectedTileIds: [originTileId, targetTileId],
  };
};

export const raidMovementResolver = defineEventResolver<'troopMovementRaid'>(
  (database, event) => ({
    validate: (now) => {
      const errors = validateTroopMovement(database, event, now);

      if (errors.length > 0) {
        throw new Error(errors[0]);
      }
    },
    duration: () => {
      return getMovementDuration(database, () =>
        getTravelDuration(database, event),
      );
    },
    afterInsert: () => {
      removeTroops(database, event.troops);
    },
  }),
  resolveRaidMovement,
);
