import { snakeCase } from 'moderndash';
import { z } from 'zod';
import { calculateHeroLevel } from '@pillage-first/game-assets/utils/hero';
import { developerSettingsSchema } from '@pillage-first/types/models/developer-settings';
import type { GameEventType } from '@pillage-first/types/models/game-event';
import { heroSchema } from '@pillage-first/types/models/hero';
import { resourceSchema } from '@pillage-first/types/models/resource';
import { tileIdSchema } from '@pillage-first/types/models/tile';
import { materializeHeroAdventurePointsAt } from '../../utils/adventures';
import {
  actionQueueEntrySchema,
  getActionQueue,
} from '../../utils/build-order-actions';
import {
  buildOrderEntrySchema,
  importBuildOrder,
} from '../../utils/build-order-import';
import {
  buildOrderComparisonSchema,
  getBuildOrderComparison,
} from '../../utils/build-order-log';
import { addPlayerCulturePoints } from '../../utils/culture-points';
import { onHeroDeath } from '../../utils/hero';
import {
  setHeroProductionDisabled,
  setTravianVillageCulturePoints,
} from '../../utils/local-testing-settings';
import { adjustLoyalty } from '../../utils/loyalty';
import {
  addResourceSiteResourcesAt,
  subtractResourceSiteResourcesAt,
} from '../../utils/resource-site';
import { getVillageTileId } from '../../utils/village';
import { numberSchema } from '../../utils/zod/primitive-schemas';
import { createController } from '../controller';
import { triggerKick } from '../events/scheduler/scheduler-signal';
import { mapDeveloperSettingsRowToDto } from './mappers/developer-tools-mapper';
import { getDeveloperSettingsRowSchema } from './schemas/developer-tools-schemas';

export const getDeveloperSettings = createController('/developer-settings', {
  summary: 'Get developer settings',
  response: developerSettingsSchema,
})(({ database }) => {
  const row = database.selectObject({
    sql: `
      SELECT
        is_instant_building_construction_enabled,
        is_instant_unit_training_enabled,
        is_instant_unit_improvement_enabled,
        is_instant_unit_research_enabled,
        is_instant_unit_travel_enabled,
        is_free_building_construction_enabled,
        is_free_unit_training_enabled,
        is_free_unit_improvement_enabled,
        is_free_unit_research_enabled,
        is_free_hunting_parties_enabled,
        is_instant_hero_revive_enabled,
        is_free_celebrations_enabled,
        is_instant_celebrations_enabled,
        is_free_hero_revive_enabled,
        is_waiting_building_queue_enabled,
        is_single_building_queue_enabled,
        is_hero_production_disabled,
        is_travian_village_culture_points_enabled
      FROM
        developer_settings
    `,
    schema: getDeveloperSettingsRowSchema,
  })!;

  return mapDeveloperSettingsRowToDto(row);
});

export const updateDeveloperSettings = createController(
  '/developer-settings/:developerSettingName',
  'patch',
  {
    summary: 'Update developer setting',
    requestParams: {
      path: z.strictObject({
        developerSettingName: developerSettingsSchema.keyof(),
      }),
    },
    requestBody: z.strictObject({
      value: z.boolean(),
    }),
  },
)(({ database, body: { value }, path: { developerSettingName } }) => {
  // Local testing (fork): these switches also change game state.
  if (developerSettingName === 'isHeroProductionDisabled') {
    setHeroProductionDisabled(database, value);
    return;
  }

  if (developerSettingName === 'isTravianVillageCulturePointsEnabled') {
    setTravianVillageCulturePoints(database, value);
    return;
  }

  const column = snakeCase(developerSettingName);

  database.exec({
    sql: `
      UPDATE developer_settings
      SET
        ${column} = $value
    `,
    bind: {
      $value: value ? 1 : 0,
    },
  });

  if (value) {
    let eventTypes: GameEventType[] = [];

    switch (developerSettingName) {
      case 'isInstantBuildingConstructionEnabled': {
        eventTypes = [
          'buildingLevelChange',
          'buildingConstruction',
          'buildingDestruction',
        ];
        break;
      }
      case 'isInstantUnitTrainingEnabled': {
        eventTypes = [
          'troopTraining',
          'animalCageProduction',
          'trapperCageProduction',
        ];
        break;
      }
      case 'isInstantUnitImprovementEnabled': {
        eventTypes = ['unitImprovement'];
        break;
      }
      case 'isInstantUnitResearchEnabled': {
        eventTypes = ['unitResearch'];
        break;
      }
      case 'isInstantUnitTravelEnabled': {
        eventTypes = [
          'troopMovementReinforcements',
          'troopMovementRelocation',
          'troopMovementReturn',
          'troopMovementFindNewVillage',
          'troopMovementAttack',
          'troopMovementRaid',
          'troopMovementOasisOccupation',
          'troopMovementAdventure',
          'huntersLodgeHunt',
          'gatherersHutGatheringTrip',
        ];
        break;
      }
      case 'isInstantCelebrationsEnabled': {
        database.exec({
          sql: `
            UPDATE villages
            SET celebration_type = NULL, celebration_ends_at = NULL
            WHERE celebration_ends_at IS NOT NULL;
          `,
        });
        break;
      }
      case 'isInstantHeroReviveEnabled': {
        eventTypes = ['heroRevival'];
        break;
      }
      case 'isFreeBuildingConstructionEnabled':
      case 'isFreeCelebrationsEnabled':
      case 'isFreeHeroReviveEnabled':
      case 'isFreeHuntingPartiesEnabled':
      case 'isFreeUnitImprovementEnabled':
      case 'isFreeUnitResearchEnabled':
      case 'isFreeUnitTrainingEnabled':
      case 'isWaitingBuildingQueueEnabled':
      case 'isSingleBuildingQueueEnabled': {
        break;
      }
      default: {
        throw new Error('Unknown developer setting');
      }
    }

    if (eventTypes.length > 0) {
      database.exec({
        sql: `
          UPDATE events
          SET
            starts_at = $now,
            duration = 0
          WHERE
            type IN (${eventTypes.map((t) => `'${t}'`).join(', ')})
        `,
        bind: {
          $now: Date.now(),
        },
      });

      triggerKick();
    }
  }
});

export const levelUpHero = createController(
  '/developer/heroes/:heroId/level-up',
  'patch',
  {
    summary: 'Level up hero',
    requestParams: {
      path: z.strictObject({
        heroId: z.coerce.number(),
      }),
    },
  },
)(({ database, path: { heroId } }) => {
  const currentExperience = database.selectValue({
    sql: 'SELECT experience FROM heroes WHERE id = $hero_id',
    bind: { $hero_id: heroId },
    schema: heroSchema.shape.stats.shape.experience,
  })!;

  const { expToNextLevel } = calculateHeroLevel(currentExperience);

  database.exec({
    sql: `
      UPDATE heroes
      SET
        experience = $nextLevelExp
      WHERE
        id = $hero_id
    `,
    bind: {
      $hero_id: heroId,
      $nextLevelExp: currentExperience + expToNextLevel,
    },
  });
});

export const spawnHeroItem = createController(
  '/developer/heroes/:heroId/spawn-item',
  'patch',
  {
    summary: 'Spawn hero item',
    requestParams: {
      path: z.strictObject({
        heroId: z.coerce.number(),
      }),
    },
    requestBody: z.strictObject({
      itemId: numberSchema,
      amount: numberSchema,
    }),
  },
)(({ database, body: { itemId, amount }, path: { heroId } }) => {
  database.exec({
    sql: `
      INSERT INTO
        hero_inventory (hero_id, item_id, amount)
      VALUES
        ($hero_id, $itemId, $amount)
      ON CONFLICT (hero_id, item_id) DO UPDATE SET
        amount = amount + $amount
    `,
    bind: {
      $hero_id: heroId,
      $itemId: itemId,
      $amount: amount,
    },
  });
});

export const updateVillageResources = createController(
  '/developer/villages/:villageId/resources',
  'patch',
  {
    summary: 'Update village resources',
    requestParams: {
      path: z.strictObject({
        villageId: z.coerce.number(),
      }),
    },
    requestBody: z.strictObject({
      resource: resourceSchema,
      amount: numberSchema,
      direction: z.enum(['add', 'subtract']),
    }),
  },
)(({ database, body, path: { villageId } }) => {
  const { resource, amount, direction } = body;

  const now = Date.now();

  const resources = [0, 0, 0, 0];
  const resourceIndexMap = {
    wood: 0,
    clay: 1,
    iron: 2,
    wheat: 3,
  };

  resources[resourceIndexMap[resource]] = amount;
  const tileId = getVillageTileId(database, villageId);

  if (direction === 'add') {
    addResourceSiteResourcesAt(database, tileId, now, resources);
    return;
  }

  subtractResourceSiteResourcesAt(database, tileId, now, () => resources);
});

export const adjustCulturePoints = createController(
  '/developer/me/culture-points',
  'patch',
  {
    summary: 'Adjust player culture points',
    requestBody: z.strictObject({
      amount: z.union([
        z.literal(-10_000),
        z.literal(-1000),
        z.literal(1000),
        z.literal(10_000),
      ]),
    }),
  },
)(({ database, context: { playerId }, body: { amount } }) => {
  addPlayerCulturePoints(database, amount, Date.now(), playerId);
});

export const incrementHeroAdventurePoints = createController(
  '/developer/heroes/:heroId/increment-adventure-points',
  'patch',
  {
    summary: 'Increment hero adventure points',
    requestParams: {
      path: z.strictObject({
        heroId: z.coerce.number(),
      }),
    },
  },
)(({ database, path: { heroId } }) => {
  const now = Date.now();

  materializeHeroAdventurePointsAt(database, heroId, now);

  database.exec({
    sql: `
      UPDATE hero_adventures
      SET
        available = available + 1,
        last_updated_at = $now
      WHERE
        hero_id = $hero_id
    `,
    bind: {
      $hero_id: heroId,
      $now: now,
    },
  });
});

export const killHero = createController(
  '/developer/heroes/:heroId/kill',
  'patch',
  {
    summary: 'Kill hero',
    requestParams: {
      path: z.strictObject({
        heroId: z.coerce.number(),
      }),
    },
  },
)(({ database, path: { heroId } }) => {
  const heroInTroops = database.selectValue({
    sql: `
      SELECT
        1
      FROM
        troops
      WHERE
        unit_id = (SELECT id FROM unit_ids WHERE unit = 'HERO')
        AND tile_id = source_tile_id
    `,
    schema: numberSchema,
  });

  if (!heroInTroops) {
    throw new Error('Hero must be at home to be killed');
  }

  const now = Date.now();

  database.exec({
    sql: `
      UPDATE heroes
      SET
        health = 0
      WHERE
        id = $hero_id
    `,
    bind: {
      $hero_id: heroId,
    },
  });

  database.exec({
    sql: `
      DELETE FROM
        troops
      WHERE
        unit_id = (SELECT id FROM unit_ids WHERE unit = 'HERO')
        AND tile_id = source_tile_id
    `,
  });

  onHeroDeath(database, now);
});

export const adjustVillageLoyalty = createController(
  '/developer/tiles/:tileId/loyalty',
  'patch',
  {
    summary: 'Adjust village loyalty',
    requestParams: {
      path: z.strictObject({ tileId: z.coerce.number().pipe(tileIdSchema) }),
    },
    requestBody: z.strictObject({ amount: numberSchema }),
  },
)(({ database, path: { tileId }, body: { amount } }) => {
  adjustLoyalty(database, tileId, amount);
});

// Local testing (fork): load a TraviSim build order into the village's
// waiting building queue. Turns on the waiting queue and the single Roman slot.
// Local testing (fork): the imported build order's waiting actions (research,
// training, raids, scouting, trades, quest claims) for the action queue.
export const getVillageActionQueue = createController(
  '/developer/villages/:villageId/action-queue',
  {
    summary: 'Get the waiting actions of the imported TraviSim build order',
    requestParams: {
      path: z.strictObject({
        villageId: z.coerce.number().int().positive(),
      }),
    },
    response: z.strictObject({
      total: z.number(),
      entries: z.array(actionQueueEntrySchema),
    }),
  },
)(({ database, path: { villageId } }) => {
  return getActionQueue(database, villageId, 30);
});

export const importVillageBuildOrder = createController(
  '/developer/villages/:villageId/build-order',
  'post',
  {
    summary: 'Import a TraviSim build order into the building queue',
    requestParams: {
      path: z.strictObject({
        villageId: z.coerce.number().int().positive(),
      }),
    },
    requestBody: z.looseObject({
      orders: z.array(buildOrderEntrySchema),
      // travisim-build-order/2: the sim has PF's hero production
      hero: z.boolean().optional(),
      // travisim-build-order/4: the Pillage First seed the run played on
      seed: z.string().optional(),
    }),
    response: z.strictObject({
      scheduled: z.number(),
      quests: z.number(),
      trades: z.number(),
      actions: z.number(),
      skipped: z.array(
        z.strictObject({
          index: z.number(),
          kind: z.enum(['already-built', 'unsupported']),
          reason: z.string(),
        }),
      ),
      stoppedAt: z
        .strictObject({ index: z.number(), reason: z.string() })
        .nullable(),
    }),
  },
)(({ database, path: { villageId }, body: { orders, hero, seed } }) => {
  let result: ReturnType<typeof importBuildOrder> | undefined;

  database.transaction((db) => {
    result = importBuildOrder(db, villageId, orders, {
      hero: hero === true,
      seed,
    });
  });

  triggerKick();

  return result!;
});

// Local testing (fork): sim vs Pillage First numbers for each imported order
export const getVillageBuildOrderComparison = createController(
  '/developer/villages/:villageId/build-order-comparison',
  {
    summary: 'Compare the imported TraviSim build order with this village',
    requestParams: {
      path: z.strictObject({
        villageId: z.coerce.number().int().positive(),
      }),
    },
    response: buildOrderComparisonSchema,
  },
)(({ database, path: { villageId } }) => {
  return getBuildOrderComparison(database, villageId);
});
