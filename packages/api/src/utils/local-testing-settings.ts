import { z } from 'zod';
import { PLAYER_ID } from '@pillage-first/game-assets/player';
import {
  PILLAGE_FIRST_STARTING_CULTURE_POINTS,
  TRAVIAN_CULTURE_POINTS_BY_SPEED,
  TRAVIAN_VILLAGE_CULTURE_POINTS_BY_SPEED,
} from '@pillage-first/game-assets/utils/culture-points';
import { heroResourceToProduceSchema } from '@pillage-first/types/models/hero';
import { speedSchema } from '@pillage-first/types/models/server';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import { updateHeroResourceProductionEffects } from './hero';
import { updateResourceSiteResourcesAt } from './resource-site';
import { numberSchema } from './zod/primitive-schemas';

// Local testing (fork): developer settings that change game state when they
// are switched, so they can be compared with the TraviSim simulator.

const heroProductionRowSchema = z.strictObject({
  villageId: numberSchema,
  tileId: numberSchema,
  resourceProduction: numberSchema,
  resourceToProduce: heroResourceToProduceSchema,
  tribe: z.string(),
});

export const setHeroProductionDisabled = (
  database: DbFacade,
  disabled: boolean,
): void => {
  database.exec({
    sql: 'UPDATE developer_settings SET is_hero_production_disabled = $value;',
    bind: { $value: disabled ? 1 : 0 },
  });

  const hero = database.selectObject({
    sql: `
      SELECT
        h.village_id AS villageId,
        v.tile_id AS tileId,
        hsa.resource_production AS resourceProduction,
        h.resource_to_produce AS resourceToProduce,
        ti.tribe
      FROM
        heroes h
          JOIN villages v ON v.id = h.village_id
          JOIN hero_selectable_attributes hsa ON hsa.hero_id = h.id
          JOIN players p ON p.id = h.player_id
          JOIN tribe_ids ti ON ti.id = p.tribe_id
      WHERE
        h.player_id = $player_id;
    `,
    bind: { $player_id: PLAYER_ID },
    schema: heroProductionRowSchema,
  });

  if (!hero) {
    return;
  }

  // Bank what was produced so far at the old rate before the rate changes.
  updateResourceSiteResourcesAt(database, hero.tileId, Date.now());

  updateHeroResourceProductionEffects({
    database,
    villageId: hero.villageId,
    tribe: hero.tribe,
    resourceProduction: hero.resourceProduction,
    resourceToProduce: hero.resourceToProduce,
  });
};

export const getTravianSecondVillageCulturePoints = (
  database: DbFacade,
): number | undefined => {
  const row = database.selectObject({
    sql: `
      SELECT
        (SELECT is_travian_village_culture_points_enabled FROM developer_settings LIMIT 1) AS enabled,
        (SELECT speed FROM servers LIMIT 1) AS speed;
    `,
    schema: z.strictObject({ enabled: numberSchema, speed: speedSchema }),
  });

  if (row?.enabled !== 1) {
    return undefined;
  }

  return TRAVIAN_CULTURE_POINTS_BY_SPEED[row.speed].secondVillage;
};

// The whole Travian table (village 3 and up too), or undefined when the
// "Travian CP for village 2" setting is off
export const getTravianVillageCulturePointsTable = (
  database: DbFacade,
): readonly number[] | undefined => {
  const row = database.selectObject({
    sql: `
      SELECT
        (SELECT is_travian_village_culture_points_enabled FROM developer_settings LIMIT 1) AS enabled,
        (SELECT speed FROM servers LIMIT 1) AS speed;
    `,
    schema: z.strictObject({ enabled: numberSchema, speed: speedSchema }),
  });

  if (row?.enabled !== 1) {
    return undefined;
  }

  return TRAVIAN_VILLAGE_CULTURE_POINTS_BY_SPEED[row.speed];
};

// Switching on also swaps Pillage First's 500 starting CP for Travian's
// starting CP at this speed (167 at 3x). Switching off gives it back.
export const setTravianVillageCulturePoints = (
  database: DbFacade,
  enabled: boolean,
): void => {
  const row = database.selectObject({
    sql: `
      SELECT
        (SELECT is_travian_village_culture_points_enabled FROM developer_settings LIMIT 1) AS enabled,
        (SELECT speed FROM servers LIMIT 1) AS speed;
    `,
    schema: z.strictObject({ enabled: numberSchema, speed: speedSchema }),
  })!;

  if ((row.enabled === 1) === enabled) {
    return;
  }

  database.exec({
    sql: 'UPDATE developer_settings SET is_travian_village_culture_points_enabled = $value;',
    bind: { $value: enabled ? 1 : 0 },
  });

  const startingDifference =
    PILLAGE_FIRST_STARTING_CULTURE_POINTS -
    TRAVIAN_CULTURE_POINTS_BY_SPEED[row.speed].starting;

  database.exec({
    sql: `
      UPDATE culture_points
      SET culture_points = MAX(0, culture_points + $change)
      WHERE player_id = $player_id;
    `,
    bind: {
      $change: enabled ? -startingDifference : startingDifference,
      $player_id: PLAYER_ID,
    },
  });
};

const STARTING_RESOURCES = 750;

// The world "starts" when a build order is imported, like a TraviSim run: the
// elapsed game time counts from now, the village gets the starting 750 of each
// resource and the player gets the starting CP for this speed.
export const restartWorldClock = (
  database: DbFacade,
  villageId: number,
  now: number,
): void => {
  database.exec({
    sql: 'UPDATE servers SET created_at = $now;',
    bind: { $now: now },
  });

  database.exec({
    sql: `
      UPDATE resource_sites
      SET wood = $amount, clay = $amount, iron = $amount, wheat = $amount,
        updated_at = $now
      WHERE tile_id = (SELECT tile_id FROM villages WHERE id = $village_id);
    `,
    bind: { $amount: STARTING_RESOURCES, $now: now, $village_id: villageId },
  });

  const speed = database.selectValue({
    sql: 'SELECT speed FROM servers LIMIT 1;',
    schema: speedSchema,
  })!;

  database.exec({
    sql: `
      UPDATE culture_points
      SET culture_points = $culture_points, culture_points_updated_at = $now
      WHERE player_id = $player_id;
    `,
    bind: {
      $culture_points: TRAVIAN_CULTURE_POINTS_BY_SPEED[speed].starting,
      $now: now,
      $player_id: PLAYER_ID,
    },
  });
};
