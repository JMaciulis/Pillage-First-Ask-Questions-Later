// Local testing (fork): a running total of what each village has stolen in
// raids. Pillage First keeps only the newest 1000 reports, so the top bar's
// "Raided" stat can't be summed from battle reports. Created on first use.

import { z } from 'zod';
import type { DbFacade } from '@pillage-first/utils/facades/database';

const ensureRaidedTotalsTable = (database: DbFacade): void => {
  database.exec({
    sql: `
      CREATE TABLE IF NOT EXISTS raided_totals (
        village_id INTEGER PRIMARY KEY,
        raids INTEGER NOT NULL,
        wood INTEGER NOT NULL,
        clay INTEGER NOT NULL,
        iron INTEGER NOT NULL,
        wheat INTEGER NOT NULL
      );
    `,
  });
};

export const addRaidedLoot = (
  database: DbFacade,
  villageId: number,
  loot: readonly number[],
): void => {
  ensureRaidedTotalsTable(database);
  const [wood = 0, clay = 0, iron = 0, wheat = 0] = loot;
  database.exec({
    sql: `
      INSERT INTO raided_totals (village_id, raids, wood, clay, iron, wheat)
      VALUES ($village_id, 1, $wood, $clay, $iron, $wheat)
      ON CONFLICT (village_id) DO UPDATE SET
        raids = raids + 1,
        wood = wood + excluded.wood,
        clay = clay + excluded.clay,
        iron = iron + excluded.iron,
        wheat = wheat + excluded.wheat;
    `,
    bind: {
      $village_id: villageId,
      $wood: Math.floor(wood),
      $clay: Math.floor(clay),
      $iron: Math.floor(iron),
      $wheat: Math.floor(wheat),
    },
  });
};

// Everything the player's villages have raided so far
export const getPlayerRaidedTotal = (
  database: DbFacade,
  playerId: number,
): { raids: number; loot: [number, number, number, number]; total: number } => {
  ensureRaidedTotalsTable(database);
  const row = database.selectObject({
    sql: `
      SELECT
        COALESCE(SUM(rt.raids), 0) AS raids,
        COALESCE(SUM(rt.wood), 0) AS wood,
        COALESCE(SUM(rt.clay), 0) AS clay,
        COALESCE(SUM(rt.iron), 0) AS iron,
        COALESCE(SUM(rt.wheat), 0) AS wheat
      FROM raided_totals rt
      JOIN villages v ON v.id = rt.village_id
      WHERE v.player_id = $player_id;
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
  return {
    raids: row.raids,
    loot: [row.wood, row.clay, row.iron, row.wheat],
    total: row.wood + row.clay + row.iron + row.wheat,
  };
};
