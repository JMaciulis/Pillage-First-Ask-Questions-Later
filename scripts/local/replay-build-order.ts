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
    `raids  sim ${simRaids.length || (data.orders ?? []).filter((o: { type: string; tick?: number }) => o.type === 'raid' && (o.tick ?? 0) <= days * 1440).length}, loot ${sum(simRaids.map((r: { loot: Record<string, number> }) => sum(Object.values(r.loot))))} | PF ${result.raided.raids}, loot ${result.raided.total}`,
    `scout reports: PF ${result.scoutReports}`,
    `actions done ${result.actions.filter((a: { doneAt: number | null }) => a.doneAt !== null).length}/${result.actions.length}`,
    `troops PF ${JSON.stringify(result.troopsHome)}`,
    `first waiting action: ${JSON.stringify(result.actions.find((a: { doneAt: number | null }) => a.doneAt === null) ?? null)}`,
  ];
  if (data.summary) {
    lines.push(`sim summary (whole run): ${JSON.stringify(data.summary)}`);
  }
  // travisim-empire/1: each city, sim vs PF
  for (const city of result.cities ?? []) {
    const sim = (data.cities ?? []).find(
      (c: { city: number }) => c.city === city.city,
    );
    lines.push(
      `city ${city.city}: founded day sim ${sim ? (sim.foundedTick / 1440).toFixed(2) : '?'} | PF ${city.day === null ? 'not founded' : city.day.toFixed(2)}, levels ${city.sumOfLevels ?? '-'}, actions ${city.actionsDone}/${city.actions}, upgrades waiting ${city.upgradesWaiting ?? '-'}${city.firstWaiting ? `, waits on ${JSON.stringify(city.firstWaiting)}` : ''}${city.importResult?.stoppedAt ? `, import stopped: ${JSON.stringify(city.importResult.stoppedAt)}` : ''}`,
    );
  }
  // biome-ignore lint/suspicious/noConsole: command line output
  console.log(lines.join('\n'));
  if (values.out) {
    await writeFile(values.out, `${JSON.stringify(result, null, 1)}\n`);
  }
} finally {
  await vite.close();
}
