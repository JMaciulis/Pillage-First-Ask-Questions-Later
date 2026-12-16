// Local testing (fork): replay a TraviSim build order (with raids and
// scouting, travisim-build-order/4) in Pillage First without a browser, on a
// fresh world from the file's seed, and print how it went next to the sim.
//
//   npm run replay-build-order -- --file raider.json --days 4.5 --out replay.json

import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

const { values } = parseArgs({
  options: {
    file: { type: 'string' },
    days: { type: 'string' },
    'map-size': { type: 'string', default: '100' },
    out: { type: 'string' },
  },
});

if (!values.file) {
  throw new Error('--file is required');
}

const data = JSON.parse(await readFile(values.file, 'utf8'));
const days = Number(values.days ?? data.days);

const vite = await createServer({
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true, include: [] },
});

try {
  const { replayHeadless } = await vite.ssrLoadModule(
    '/packages/api/src/utils/headless-replay.ts',
  );
  const result = await replayHeadless({
    seed: data.seed,
    tribe: data.tribe,
    speed: data.speed,
    mapSize: Number(values['map-size']),
    orders: data.orders,
    hero: data.hero === true,
    days,
  });

  const simRaids = (data.reports ?? []).filter(
    (r: { type: string; tick: number }) =>
      r.type === 'raid' && r.tick <= days * 1440,
  );
  const sum = (xs: number[]) => {
    let total = 0;
    for (const x of xs) {
      total += x;
    }
    return total;
  };
  const lines = [
    `PF: ${result.eventsResolved} events in ${days} days`,
    `raids  sim ${simRaids.length}, loot ${sum(simRaids.map((r: { loot: Record<string, number> }) => sum(Object.values(r.loot))))} | PF ${result.raids.length}, loot ${sum(result.raids.map((r: { loot: number }) => r.loot))}`,
    `scout reports: PF ${result.scoutReports}`,
    `actions done ${result.actions.filter((a: { doneAt: number | null }) => a.doneAt !== null).length}/${result.actions.length}`,
    `troops PF ${JSON.stringify(result.troopsHome)}`,
    `first waiting action: ${JSON.stringify(result.actions.find((a: { doneAt: number | null }) => a.doneAt === null) ?? null)}`,
  ];
  // biome-ignore lint/suspicious/noConsole: command line output
  console.log(lines.join('\n'));
  if (values.out) {
    await writeFile(values.out, `${JSON.stringify(result, null, 1)}\n`);
  }
} finally {
  await vite.close();
}
