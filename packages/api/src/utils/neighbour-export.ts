// Local testing (fork): export the NPC villages around the player's village
// as JSON, so TraviSim can use the same neighbours that this world generated.
// Format "pf-neighbours/1". Read-only: nothing in the world changes.

import { z } from 'zod';
import { wallDefenceByTribe } from '@pillage-first/game-assets/buildings';
import { PLAYER_ID } from '@pillage-first/game-assets/player';
import { calculateTotalPopulationForLevel } from '@pillage-first/game-assets/utils/buildings';
import { getUnitDefinition } from '@pillage-first/game-assets/utils/units';
import { buildingIdSchema } from '@pillage-first/types/models/building';
import { tribeSchema } from '@pillage-first/types/models/tribe';
import { unitIdSchema } from '@pillage-first/types/models/unit';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import { calculateComputedEffect } from '@pillage-first/utils/game/calculate-computed-effect';
import { selectAllRelevantEffectsByIdQuery } from '../queries/effect-queries';
import { calculateResourceSiteResourcesAt } from './resource-site';
import { apiEffectsJsonSchema } from './zod/effect-schemas';
import { numberSchema } from './zod/primitive-schemas';

export const NEIGHBOUR_EXPORT_FORMAT = 'pf-neighbours/1';

const villageRowSchema = z.strictObject({
  village_id: numberSchema,
  name: z.string(),
  tile_id: numberSchema,
  x: numberSchema,
  y: numberSchema,
  player_id: numberSchema,
  player_name: z.string(),
  tribe: tribeSchema,
});

const serverRowSchema = z.strictObject({
  seed: z.string(),
  speed: numberSchema,
  map_size: numberSchema,
  player_tribe: tribeSchema,
});

const buildingRowSchema = z.strictObject({
  field_id: numberSchema,
  building_id: buildingIdSchema,
  level: numberSchema,
});

const troopRowSchema = z.strictObject({
  unit_id: unitIdSchema,
  amount: numberSchema,
});

const round2 = (value: number) => Math.round(value * 100) / 100;

const villageEffectTotal = (
  database: DbFacade,
  effectId: 'crannyCapacity',
  villageId: number,
  tileId: number,
): number => {
  const effects = database.selectValue({
    sql: selectAllRelevantEffectsByIdQuery,
    bind: { $effect_id: effectId, $village_id: villageId },
    schema: apiEffectsJsonSchema,
  })!;

  // Same rule as the raid resolver: no cranny building, no cranny capacity.
  if (!effects.some(({ type }) => type === 'base')) {
    return 0;
  }

  return calculateComputedEffect(effectId, effects, tileId).total;
};

export type NeighbourExportOptions = {
  // Villages up to this many fields away from the player's village.
  radius: number;
  // Resources are read as they are at this time (ms since epoch).
  timestamp: number;
};

export const exportNeighbours = (
  database: DbFacade,
  { radius, timestamp }: NeighbourExportOptions,
) => {
  const server = database.selectObject({
    sql: 'SELECT seed, speed, map_size, player_tribe FROM servers LIMIT 1;',
    schema: serverRowSchema,
  })!;

  const villageQuery = `
    SELECT
      v.id AS village_id,
      v.name,
      t.id AS tile_id,
      t.x,
      t.y,
      p.id AS player_id,
      p.name AS player_name,
      ti.tribe
    FROM
      villages v
        JOIN tiles t ON t.id = v.tile_id
        JOIN players p ON p.id = v.player_id
        JOIN tribe_ids ti ON ti.id = p.tribe_id
  `;

  // The first village of the player (the one at 0|0 in a new world).
  const home = database.selectObject({
    sql: `${villageQuery} WHERE v.player_id = $player_id ORDER BY v.id LIMIT 1;`,
    bind: { $player_id: PLAYER_ID },
    schema: villageRowSchema,
  })!;

  const candidates = database.selectObjects({
    sql: `${villageQuery}
      WHERE
        v.player_id != $player_id
        AND t.x BETWEEN $min_x AND $max_x
        AND t.y BETWEEN $min_y AND $max_y;`,
    bind: {
      $player_id: PLAYER_ID,
      $min_x: home.x - radius,
      $max_x: home.x + radius,
      $min_y: home.y - radius,
      $max_y: home.y + radius,
    },
    schema: villageRowSchema,
  });

  const villages = candidates
    .map((row) => ({
      row,
      distance: Math.hypot(row.x - home.x, row.y - home.y),
    }))
    .filter(({ distance }) => distance <= radius)
    .sort((a, b) => a.distance - b.distance || a.row.tile_id - b.row.tile_id)
    .map(({ row, distance }) => {
      const buildings = database.selectObjects({
        sql: `
          SELECT bf.field_id, bi.building AS building_id, bf.level
          FROM
            building_fields bf
              JOIN building_ids bi ON bi.id = bf.building_id
          WHERE bf.village_id = $village_id
          ORDER BY bf.field_id;
        `,
        bind: { $village_id: row.village_id },
        schema: buildingRowSchema,
      });

      const troops = database.selectObjects({
        sql: `
          SELECT ui.unit AS unit_id, tr.amount
          FROM
            troops tr
              JOIN unit_ids ui ON ui.id = tr.unit_id
          WHERE tr.tile_id = $tile_id AND tr.source_tile_id = $tile_id
          ORDER BY ui.id;
        `,
        bind: { $tile_id: row.tile_id },
        schema: troopRowSchema,
      });

      const site = calculateResourceSiteResourcesAt(
        database,
        row.tile_id,
        timestamp,
      );

      const wall = buildings.find(({ field_id }) => field_id === 40);

      let population = 0;
      for (const { building_id, level } of buildings) {
        population += calculateTotalPopulationForLevel(building_id, level);
      }

      return {
        villageId: row.village_id,
        tileId: row.tile_id,
        name: row.name,
        x: row.x,
        y: row.y,
        distance: round2(distance),
        playerId: row.player_id,
        playerName: row.player_name,
        tribe: row.tribe,
        population,
        buildings: buildings.map(({ field_id, building_id, level }) => ({
          fieldId: field_id,
          buildingId: building_id,
          level,
        })),
        wall: wall ? { buildingId: wall.building_id, level: wall.level } : null,
        crannyCapacity: villageEffectTotal(
          database,
          'crannyCapacity',
          row.village_id,
          row.tile_id,
        ),
        troops: troops.map(({ unit_id, amount }) => ({
          unitId: unit_id,
          amount,
        })),
        // Net hourly production (wheat after upkeep), already at server speed.
        production: {
          wood: round2(site.hourlyProduction.wood),
          clay: round2(site.hourlyProduction.clay),
          iron: round2(site.hourlyProduction.iron),
          wheat: round2(site.hourlyProduction.wheat),
        },
        storage: {
          warehouse: site.warehouseCapacity,
          granary: site.granaryCapacity,
        },
        resources: {
          wood: Math.floor(site.currentWood),
          clay: Math.floor(site.currentClay),
          iron: Math.floor(site.currentIron),
          wheat: Math.floor(site.currentWheat),
        },
      };
    });

  // Stats of every unit and wall that appears, so TraviSim needs no copy of
  // the other tribes' tables.
  const unitIds = [
    ...new Set(villages.flatMap(({ troops }) => troops.map((t) => t.unitId))),
  ];
  const units = Object.fromEntries(
    unitIds.map((unitId) => {
      const unit = getUnitDefinition(unitId);
      return [
        unitId,
        {
          tribe: unit.tribe,
          category: unit.category,
          tier: unit.tier,
          attack: unit.attack,
          infantryDefence: unit.infantryDefence,
          cavalryDefence: unit.cavalryDefence,
          speed: unit.unitSpeed,
          carry: unit.unitCarryCapacity,
          upkeep: unit.unitWheatConsumption,
          cost: unit.baseRecruitmentCost,
        },
      ];
    }),
  );
  const tribes = [...new Set(villages.map(({ tribe }) => tribe))].sort();
  const walls = Object.fromEntries(
    tribes.map((tribe) => [tribe, wallDefenceByTribe[tribe]]),
  );

  return {
    format: NEIGHBOUR_EXPORT_FORMAT,
    server: {
      seed: server.seed,
      speed: server.speed,
      mapSize: server.map_size,
      playerTribe: server.player_tribe,
    },
    radius,
    timestamp,
    home: {
      villageId: home.village_id,
      tileId: home.tile_id,
      x: home.x,
      y: home.y,
    },
    villages,
    units,
    walls,
  };
};
