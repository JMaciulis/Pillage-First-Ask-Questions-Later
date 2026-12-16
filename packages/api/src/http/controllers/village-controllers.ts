import { z } from 'zod';
import { occupiableOasisDtoSchema } from '@pillage-first/types/dtos/oasis';
import {
  rearrangeBuildingFieldsDtoSchema,
  villageCulturePointsDtoSchema,
} from '@pillage-first/types/dtos/village';
import { gatherersHutExpeditionsSchema } from '@pillage-first/types/models/gatherers-hut-expeditions';
import { villageSchema } from '@pillage-first/types/models/village';
import {
  createRearrangeSourceFieldsTableQuery,
  deleteRearrangedBuildingFieldsQuery,
  dropRearrangeSourceFieldsTableQuery,
  insertRearrangedBuildingFieldsQuery,
  selectInvalidRearrangeSourceFieldCountQuery,
  selectOccupiableOasisInRangeQuery,
  selectVillageBySlugQuery,
  updateRearrangedBuildingFieldEffectsQuery,
  updateRearrangedBuildingFieldEventsQuery,
  updateRearrangedScheduledBuildingUpgradesQuery,
} from '../../queries/village-queries';
import {
  calculatePlayerCulturePointsProduction,
  calculateVillageCulturePointsProduction,
  getPlayerCulturePointsRequirementContext,
  updatePlayerCulturePointsAt,
} from '../../utils/culture-points';
import { getVillagePlayerId } from '../../utils/village';
import { numberSchema } from '../../utils/zod/primitive-schemas';
import { createController } from '../controller';
import {
  mapOccupiableOasisRowToDto,
  mapVillageBySlug,
} from './mappers/village-mapper';
import {
  getOccupiableOasisInRangeRowSchema,
  getVillageBySlugSchema,
} from './schemas/village-schemas';

export const getVillageBySlug = createController('/villages/:villageSlug', {
  summary: 'Get village by slug',
  requestParams: {
    path: z.strictObject({
      villageSlug: z.string(),
    }),
  },
  response: villageSchema,
})(({ database, path: { villageSlug } }) => {
  const row = database.selectObject({
    sql: selectVillageBySlugQuery,
    bind: { $slug: villageSlug },
    schema: getVillageBySlugSchema,
  })!;

  return mapVillageBySlug(row);
});

export const getOccupiableOasisInRange = createController(
  '/villages/:villageId/occupiable-oasis',
  {
    summary: 'Get occupiable oasis in range',
    requestParams: {
      path: z.strictObject({
        villageId: z.coerce.number(),
      }),
    },
    response: z.array(occupiableOasisDtoSchema),
  },
)(({ database, path: { villageId } }) => {
  const rows = database.selectObjects({
    sql: selectOccupiableOasisInRangeQuery,
    bind: {
      $village_id: villageId,
      $radius: 3,
    },
    schema: getOccupiableOasisInRangeRowSchema,
  });
  return rows.map(mapOccupiableOasisRowToDto);
});

export const getGatherersHutExpeditions = createController(
  '/villages/:villageId/gatherers-hut/expeditions',
  {
    summary: 'Get Gatherers Hut expeditions',
    requestParams: {
      path: z.strictObject({
        villageId: z.coerce.number(),
      }),
    },
    response: gatherersHutExpeditionsSchema,
  },
)(({ database, path: { villageId } }) => {
  const completed = database.selectValue({
    sql: `
        SELECT COALESCE((
          SELECT completed
          FROM
            gatherers_hut_expeditions
          WHERE
            village_id = $village_id
        ), 0);
      `,
    bind: {
      $village_id: villageId,
    },
    schema: gatherersHutExpeditionsSchema.shape.completed,
  })!;

  return gatherersHutExpeditionsSchema.parse({
    completed,
  });
});

export const getVillageCulturePoints = createController(
  '/villages/:villageId/culture-points',
  {
    summary: 'Get village and player culture points',
    requestParams: {
      path: z.strictObject({
        villageId: z.coerce.number(),
      }),
    },
    response: villageCulturePointsDtoSchema,
  },
)(({ database, path: { villageId } }) => {
  const now = Date.now();
  const playerId = getVillagePlayerId(database, villageId);

  const playerCulturePointsProduction = calculatePlayerCulturePointsProduction(
    database,
    playerId,
  );

  const culturePoints = updatePlayerCulturePointsAt(
    database,
    now,
    playerId,
    playerCulturePointsProduction,
  )!;

  return villageCulturePointsDtoSchema.parse({
    culturePoints,
    currentVillageCulturePointsProduction:
      calculateVillageCulturePointsProduction(database, villageId),
    playerCulturePointsProduction,
    ...getPlayerCulturePointsRequirementContext(database, playerId),
  });
});

// Local testing (fork): everything this village's player has stolen in raids, from the battle
// reports of raids sent from any of the player's villages (deleting reports lowers it).
export const getVillageRaidedTotal = createController(
  '/villages/:villageId/raided-total',
  {
    summary: 'Get the total loot of all raids sent by the village owner',
    requestParams: {
      path: z.strictObject({
        villageId: z.coerce.number(),
      }),
    },
    response: z.strictObject({
      raids: z.number(),
      loot: z.tuple([z.number(), z.number(), z.number(), z.number()]),
      total: z.number(),
    }),
  },
)(({ database, path: { villageId } }) => {
  const playerId = getVillagePlayerId(database, villageId);
  const row = database.selectObject({
    sql: `
      SELECT
        COUNT(*) AS raids,
        COALESCE(SUM(br.loot_wood), 0) AS wood,
        COALESCE(SUM(br.loot_clay), 0) AS clay,
        COALESCE(SUM(br.loot_iron), 0) AS iron,
        COALESCE(SUM(br.loot_wheat), 0) AS wheat
      FROM
        battle_reports br
        JOIN villages v ON v.tile_id = br.origin_tile_id
      WHERE
        br.is_raid = 1
        AND v.player_id = $player_id;
    `,
    bind: { $player_id: playerId },
    schema: z.strictObject({
      raids: z.number(),
      wood: z.number(),
      clay: z.number(),
      iron: z.number(),
      wheat: z.number(),
    }),
  })!;
  const loot: [number, number, number, number] = [
    row.wood,
    row.clay,
    row.iron,
    row.wheat,
  ];
  return {
    raids: row.raids,
    loot,
    total: row.wood + row.clay + row.iron + row.wheat,
  };
});

export const rearrangeBuildingFields = createController(
  '/villages/:villageId/building-fields',
  'patch',
  {
    summary: 'Rearrange building fields',
    requestParams: {
      path: z.strictObject({
        villageId: z.coerce.number(),
      }),
    },
    requestBody: rearrangeBuildingFieldsDtoSchema,
  },
)(({ database, path: { villageId }, body: updates }) => {
  database.transaction(() => {
    database.exec({
      sql: dropRearrangeSourceFieldsTableQuery,
    });

    database.exec({
      sql: createRearrangeSourceFieldsTableQuery,
      bind: {
        $village_id: villageId,
      },
    });

    const invalidSourceFieldCount = database.selectValue({
      sql: selectInvalidRearrangeSourceFieldCountQuery,
      bind: {
        $updates: JSON.stringify(updates),
      },
      schema: numberSchema,
    })!;

    if (invalidSourceFieldCount > 0) {
      throw new Error('Invalid rearranged building source field');
    }

    database.exec({
      sql: deleteRearrangedBuildingFieldsQuery,
      bind: {
        $village_id: villageId,
        $updates: JSON.stringify(updates),
      },
    });

    database.exec({
      sql: insertRearrangedBuildingFieldsQuery,
      bind: {
        $village_id: villageId,
        $updates: JSON.stringify(updates),
      },
    });

    // Keep building effects attached to the field that now contains their source building.
    database.exec({
      sql: updateRearrangedBuildingFieldEffectsQuery,
      bind: {
        $village_id: villageId,
        $updates: JSON.stringify(updates),
      },
    });

    // Update events
    // We only update events of types that have buildingFieldId and buildingId in meta
    database.exec({
      sql: updateRearrangedBuildingFieldEventsQuery,
      bind: {
        $village_id: villageId,
        $updates: JSON.stringify(updates),
      },
    });

    database.exec({
      sql: updateRearrangedScheduledBuildingUpgradesQuery,
      bind: {
        $village_id: villageId,
        $updates: JSON.stringify(updates),
      },
    });

    database.exec({
      sql: dropRearrangeSourceFieldsTableQuery,
    });
  });
});
