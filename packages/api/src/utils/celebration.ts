import {
  CULTURE_POINTS_CELEBRATION_COSTS,
  calculateCulturePointsCelebrationDuration,
  calculateCulturePointsCelebrationReward,
} from '@pillage-first/game-assets/utils/culture-points';
import {
  type CulturePointsCelebrationType,
  celebrationSchema,
} from '@pillage-first/types/models/celebration';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import { celebrationSettingsRowSchema } from '../http/controllers/schemas/celebration-schemas';
import { completeCelebrationQuestsQuery } from '../queries/quest-queries';
import { requireVillageBuildingLevel } from './buildings';
import {
  addPlayerCulturePoints,
  calculatePlayerCulturePointsProduction,
  calculateVillageCulturePointsProduction,
} from './culture-points';
import { subtractResourceSiteResourcesAt } from './resource-site';
import { getVillagePlayerId, getVillageTileId } from './village';

export const getActiveCelebration = (
  database: DbFacade,
  villageId: number,
  now: number,
) => {
  return (
    database.selectObject({
      sql: `
      SELECT celebration_type AS celebrationType, celebration_ends_at AS endsAt
      FROM villages
      WHERE id = $village_id AND celebration_ends_at > $now;
    `,
      bind: { $village_id: villageId, $now: now },
      schema: celebrationSchema,
    }) ?? null
  );
};

// Start a Town Hall celebration in the village (pay, set its end, add its CP).
// Used by the celebration endpoint and by the TraviSim build order replay.
export const startCelebration = (
  tx: DbFacade,
  villageId: number,
  playerId: number,
  celebrationType: CulturePointsCelebrationType,
  now: number,
): void => {
  if (getVillagePlayerId(tx, villageId) !== playerId) {
    throw new Error('Village does not belong to player');
  }

  const townHallLevel = requireVillageBuildingLevel(
    tx,
    villageId,
    'TOWN_HALL',
    'Town Hall is required',
  );

  if (celebrationType === 'large' && townHallLevel < 10) {
    throw new Error('Large celebrations require Town Hall level 10');
  }

  if (getActiveCelebration(tx, villageId, now)) {
    throw new Error('Town Hall is already holding a celebration');
  }

  const { speed, isFree, isInstant } = tx.selectObject({
    sql: `
    SELECT s.speed, d.is_free_celebrations_enabled AS isFree,
      d.is_instant_celebrations_enabled AS isInstant
    FROM servers s CROSS JOIN developer_settings d
    LIMIT 1;
  `,
    schema: celebrationSettingsRowSchema,
  })!;

  if (!isFree) {
    const cost = CULTURE_POINTS_CELEBRATION_COSTS[celebrationType];
    const [wood, clay, iron, wheat] = cost;

    subtractResourceSiteResourcesAt(
      tx,
      getVillageTileId(tx, villageId),
      now,
      ({ currentWood, currentClay, currentIron, currentWheat }) => {
        if (
          currentWood < wood ||
          currentClay < clay ||
          currentIron < iron ||
          currentWheat < wheat
        ) {
          throw new Error('Not enough resources');
        }

        return cost;
      },
    );
  }

  if (!isInstant) {
    const duration = calculateCulturePointsCelebrationDuration({
      celebrationType,
      townHallLevel,
      serverSpeed: speed,
    });

    tx.exec({
      sql: `
      UPDATE villages
      SET celebration_type = $type, celebration_ends_at = $ends_at
      WHERE id = $village_id;
    `,
      bind: {
        $village_id: villageId,
        $type: celebrationType,
        $ends_at: now + duration,
      },
    });
  }

  const production = calculatePlayerCulturePointsProduction(tx, playerId);
  const reward = calculateCulturePointsCelebrationReward(
    celebrationType,
    celebrationType === 'small'
      ? calculateVillageCulturePointsProduction(tx, villageId)
      : production,
  );

  addPlayerCulturePoints(tx, reward, now, playerId, production);

  tx.exec({
    sql: `
    UPDATE culture_points
    SET celebrations_held = celebrations_held + 1
    WHERE player_id = $player_id;
  `,
    bind: { $player_id: playerId },
  });
  tx.exec({
    sql: completeCelebrationQuestsQuery,
    bind: { $completed_at: now, $player_id: playerId },
  });
};
