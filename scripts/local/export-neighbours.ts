// Local testing (fork): build a world from a seed with Pillage First's own
// seeders (no browser) and write the NPC villages around the player's
// village to JSON ("pf-neighbours/1"), for TraviSim.
//
//   npm run export-neighbours -- --seed 23223ca711 --tribe gauls --speed 3 --radius 10 --out neighbours.json
//
// The same seed, map size, speed and tribe in "Create new game world" gives
// the same neighbours in the browser.

import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '23223ca711' },
    tribe: { type: 'string', default: 'gauls' },
    speed: { type: 'string', default: '3' },
    'map-size': { type: 'string', default: '100' },
    radius: { type: 'string', default: '10' },
    out: { type: 'string', default: 'neighbours.json' },
  },
});

const vite = await createServer({
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true, include: [] },
});

try {
  const { exportSeedNeighbours } = await vite.ssrLoadModule(
    '/packages/api/src/utils/neighbour-export-seed.ts',
  );

  const result = await exportSeedNeighbours({
    seed: values.seed,
    tribe: values.tribe,
    speed: Number(values.speed),
    mapSize: Number(values['map-size']),
    radius: Number(values.radius),
  });

  await writeFile(values.out, `${JSON.stringify(result, null, 2)}\n`);
  // biome-ignore lint/suspicious/noConsole: command line output
  console.log(
    `${result.villages.length} villages within ${values.radius} fields -> ${values.out}`,
  );
} finally {
  await vite.close();
}
