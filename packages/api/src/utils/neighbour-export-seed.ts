// Local testing (fork): seed a whole world in memory from a seed and export
// its neighbours (see neighbour-export.ts). Used by scripts/local/export-neighbours.ts.

import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import type { Server } from '@pillage-first/types/models/server';
import type { PlayableTribe } from '@pillage-first/types/models/tribe';
import { createDbFacade } from '@pillage-first/utils/facades/database';
import { migrateAndSeed } from '../db';
import { exportNeighbours } from './neighbour-export';
import { exportTiles } from './tile-export';

type SeedNeighbourExportArgs = {
  seed: string;
  tribe: PlayableTribe;
  speed: Server['configuration']['speed'];
  mapSize: Server['configuration']['mapSize'];
  radius: number;
};

export const exportSeedNeighbours = async ({
  seed,
  tribe,
  speed,
  mapSize,
  radius,
}: SeedNeighbourExportArgs) => {
  const sqlite3 = await sqlite3InitModule();
  const oo1Db = new sqlite3.oo1.DB(':memory:', 'c');
  const database = createDbFacade(oo1Db);

  // The seeders stamp resources with the current time, so read them right away:
  // the export shows every village as it is when the world is created.
  const createdAt = Date.now();
  const server: Server = {
    id: 'travisim-export',
    slug: 's-travisim',
    name: 'TraviSim export',
    seed,
    version: '0.0.0',
    createdAt,
    playerConfiguration: { name: 'Player', tribe },
    configuration: { mapSize, speed, culturePointsRequirementSpeed: 1 },
  };

  try {
    migrateAndSeed(database, server);
    return exportNeighbours(database, {
      radius,
      timestamp: Date.now(),
    });
  } finally {
    oo1Db.close();
  }
};

// Same world as above, but every map tile around the player's village
// ("pf-tiles/1", see tile-export.ts).
export const exportSeedTiles = async ({
  seed,
  tribe,
  speed,
  mapSize,
  radius,
}: SeedNeighbourExportArgs) => {
  const sqlite3 = await sqlite3InitModule();
  const oo1Db = new sqlite3.oo1.DB(':memory:', 'c');
  const database = createDbFacade(oo1Db);
  const server: Server = {
    id: 'travisim-export',
    slug: 's-travisim',
    name: 'TraviSim export',
    seed,
    version: '0.0.0',
    createdAt: Date.now(),
    playerConfiguration: { name: 'Player', tribe },
    configuration: { mapSize, speed, culturePointsRequirementSpeed: 1 },
  };

  try {
    migrateAndSeed(database, server);
    return exportTiles(database, { radius });
  } finally {
    oo1Db.close();
  }
};
