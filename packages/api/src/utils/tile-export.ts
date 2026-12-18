// Local testing (fork): export the map tiles around the player's village as
// JSON, so TraviSim can found new villages on the same tiles this world has.
// Format "pf-tiles/1". Read-only: nothing in the world changes.
//
// Every tile within the radius: free tiles with their resource field
// composition (e.g. "4446", "3339", "11115"), oases with their bonuses and
// animals, and which tiles already hold a village.

import { z } from 'zod';
import { PLAYER_ID } from '@pillage-first/game-assets/player';
import { resourceSchema } from '@pillage-first/types/models/resource';
import { resourceFieldCompositionSchema } from '@pillage-first/types/models/resource-field-composition';
import { unitIdSchema } from '@pillage-first/types/models/unit';
import type { DbFacade } from '@pillage-first/utils/facades/database';
import { numberSchema } from './zod/primitive-schemas';

export const TILE_EXPORT_FORMAT = 'pf-tiles/1';

const round2 = (value: number) => Math.round(value * 100) / 100;

const tileRowSchema = z.strictObject({
  tile_id: numberSchema,
  x: numberSchema,
  y: numberSchema,
  type: z.enum(['free', 'oasis']),
  composition: resourceFieldCompositionSchema.nullable(),
  village_id: numberSchema.nullable(),
  player_id: numberSchema.nullable(),
  graphics: numberSchema.nullable(),
  tribe: z.string().nullable(),
});

const oasisRowSchema = z.strictObject({
  tile_id: numberSchema,
  resource: resourceSchema,
  bonus: numberSchema,
  village_id: numberSchema.nullable(),
});

const troopRowSchema = z.strictObject({
  tile_id: numberSchema,
  unit_id: unitIdSchema,
  amount: numberSchema,
});

export const exportTiles = (
  database: DbFacade,
  { radius }: { radius: number },
) => {
  const server = database.selectObject({
    sql: 'SELECT seed, speed, map_size, player_tribe FROM servers LIMIT 1;',
    schema: z.strictObject({
      seed: z.string(),
      speed: numberSchema,
      map_size: numberSchema,
      player_tribe: z.string(),
    }),
  })!;

  const home = database.selectObject({
    sql: `
      SELECT t.x, t.y FROM villages v JOIN tiles t ON t.id = v.tile_id
      WHERE v.player_id = $player_id ORDER BY v.id LIMIT 1;`,
    bind: { $player_id: PLAYER_ID },
    schema: z.strictObject({ x: numberSchema, y: numberSchema }),
  })!;

  const box = {
    $min_x: home.x - radius,
    $max_x: home.x + radius,
    $min_y: home.y - radius,
    $max_y: home.y + radius,
  };

  const rows = database.selectObjects({
    sql: `
      SELECT
        t.id AS tile_id, t.x, t.y, tt.type,
        rfc.resource_field_composition AS composition,
        v.id AS village_id, v.player_id,
        t.oasis_graphics AS graphics, tr.tribe
      FROM
        tiles t
          JOIN tile_type_ids tt ON tt.id = t.type_id
          LEFT JOIN resource_field_composition_ids rfc ON rfc.id = t.resource_field_composition_id
          LEFT JOIN villages v ON v.tile_id = t.id
          LEFT JOIN players p ON p.id = v.player_id
          LEFT JOIN tribe_ids tr ON tr.id = p.tribe_id
      WHERE t.x BETWEEN $min_x AND $max_x AND t.y BETWEEN $min_y AND $max_y
      ORDER BY t.id;`,
    bind: box,
    schema: tileRowSchema,
  });

  const oases = database.selectObjects({
    sql: `
      SELECT o.tile_id, r.resource, o.bonus, o.village_id
      FROM
        oasis o
          JOIN resource_ids r ON r.id = o.resource_id
          JOIN tiles t ON t.id = o.tile_id
      WHERE t.x BETWEEN $min_x AND $max_x AND t.y BETWEEN $min_y AND $max_y
      ORDER BY o.tile_id, o.id;`,
    bind: box,
    schema: oasisRowSchema,
  });

  // Animals (and anything else) standing on oasis tiles.
  const troops = database.selectObjects({
    sql: `
      SELECT tr.tile_id, ui.unit AS unit_id, tr.amount
      FROM
        troops tr
          JOIN unit_ids ui ON ui.id = tr.unit_id
          JOIN tiles t ON t.id = tr.tile_id
          JOIN tile_type_ids tt ON tt.id = t.type_id
      WHERE
        tt.type = 'oasis'
        AND tr.tile_id = tr.source_tile_id
        AND t.x BETWEEN $min_x AND $max_x AND t.y BETWEEN $min_y AND $max_y
      ORDER BY tr.tile_id, ui.id;`,
    bind: box,
    schema: troopRowSchema,
  });

  const tiles = rows
    .map((row) => ({
      row,
      distance: Math.hypot(row.x - home.x, row.y - home.y),
    }))
    .filter(({ distance }) => distance <= radius)
    .sort((a, b) => a.distance - b.distance || a.row.tile_id - b.row.tile_id)
    .map(({ row, distance }) => {
      const tile: Record<string, unknown> = {
        tileId: row.tile_id,
        x: row.x,
        y: row.y,
        distance: round2(distance),
        type: row.type,
      };
      if (row.type === 'free') {
        tile.composition = row.composition;
        tile.villageId = row.village_id;
        tile.owner =
          row.village_id === null
            ? null
            : row.player_id === PLAYER_ID
              ? 'player'
              : 'npc';
        if (row.tribe !== null) {
          tile.tribe = row.tribe;
        }
      } else {
        // bit-packed oasis artwork (decodeGraphicsProperty); 1-4 = map border
        tile.graphics = row.graphics;
        tile.oasis = oases
          .filter(({ tile_id }) => tile_id === row.tile_id)
          .map(({ resource, bonus, village_id }) => ({
            resource,
            bonus,
            villageId: village_id,
          }));
        tile.animals = Object.fromEntries(
          troops
            .filter(({ tile_id }) => tile_id === row.tile_id)
            .map(({ unit_id, amount }) => [unit_id, amount]),
        );
      }
      return tile;
    });

  return {
    format: TILE_EXPORT_FORMAT,
    server: {
      seed: server.seed,
      speed: server.speed,
      mapSize: server.map_size,
      playerTribe: server.player_tribe,
    },
    home,
    radius,
    tiles,
  };
};
