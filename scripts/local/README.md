# Local testing (fork)

Run Pillage First on your own PC and replay a TraviSim build order.

## Once

```powershell
git clone https://github.com/JMaciulis/Pillage-First-Ask-Questions-Later.git
cd Pillage-First-Ask-Questions-Later
powershell -ExecutionPolicy Bypass -File scripts\local\setup.ps1
```

`setup.ps1` installs Node.js 26+ with winget if needed, then runs `npm ci` and `npm run inject-graphics`.
After a `git pull` that changed `package-lock.json`, run it again.

## Every time

```powershell
powershell -ExecutionPolicy Bypass -File scripts\local\run.ps1
```

The game opens at http://localhost:5173. Ctrl+C stops it. Your worlds are kept in the browser.

## Replay a build order

1. Create a **new** world: tribe **Romans**, speed **3x** (older worlds don't have the switches).
2. Preferences > turn on **Developer tools**.
3. Developer tools button (top bar) > **Village** > **Build order** > pick the JSON from
   `python -m travisim.export`. This turns on, under **General**:
   - **Waiting building queue**: no 5-entry limit; each entry waits until it is affordable, then pays and starts.
   - **One building slot for Romans**: one build at a time, like TraviSim.
4. You can close the tab: when you open the world again, the game catches up on everything that
   happened meanwhile.

Settlers and celebrations in the file are skipped for now.

## Export a seed's neighbours for TraviSim

TraviSim doesn't make up its own neighbours: it loads the NPC villages that Pillage First
generates for a seed. This builds the world in memory with PF's own seeders (no browser) and
writes the villages around yours to JSON (format `pf-neighbours/1`):

```powershell
npm run export-neighbours -- --seed 23223ca711 --tribe gauls --speed 3 --map-size 100 --radius 10 --out neighbours.json
```

Per village: position and distance, owner and tribe, population, every field and building with its
level, wall, cranny capacity, troops at home, net production per hour, storage and resources at world
creation. `units` and `walls` hold the combat stats of every unit and wall that appears.

The same seed, map size, speed and tribe in **Create new game world** gives the same neighbours
in the browser, so sim actions can be replayed there against the same villages.

## Replay a TraviSim raider run (units, raids, scouting)

`python -m travisim.raids --days 4.5 --out raider.json` writes a `travisim-build-order/4` file:
the build order plus `research`, `train`, `raid` and `scout` entries, and the seed its neighbours
come from.

New worlds now default to seed **23223ca711** and speed **3x** (TraviSim's bundled neighbours).
Keep both, tribe **Gauls**, then **Import** the file. The import:

- refuses a world with another seed (raid targets are tiles of that seed's villages);
- turns on **TraviSim combat**: raids fight with PF's combat engine (until now only in the combat
  simulator), defenders die, survivors carry the loot, battle reports are written; scouts-only raids
  are scouting with TraviSim's rule and write scouting reports;
- runs each research/train/raid/scout in file order once the upgrades before it have started and PF
  can do it (resources, research, troops at home), checking again every game minute. If PF's losses
  differ from the sim and no more troops are coming, a raid sends what's at home.

Without a browser (fresh world from the seed, fake clock):

```powershell
npm run replay-build-order -- --file raider.json --days 4.5 --out replay.json
```

## Replay a TraviSim multi-city run (travisim-empire/1)

Export it in TraviSim (`python -m travisim.export_empire --model runs/empire3/best_model.zip --out empire.json`),
then create a world with the file's seed (23223ca711, Gauls, speed 3) and use the Import button, or headless:

    npm run replay-build-order -- --file empire.json --days 30 --out empire-replay.json

City 1's orders go into the starting village. The other cities' orders wait until Pillage First founds
a village on their tile (settlers from the `found` entry), then load into that village on the same clock.
New action types: `settler` (Residence), `celebration` (small), `found` (3 settlers; 750 of each resource
are taken from the sending village, as in TraviSim) and `ship` (merchants to another city; sends what the
village has if it has less). With the import, villages 3 and up need Travian's CP for the server speed too.
The headless output lists each city: founding day sim vs PF and the first action its queue waits on.
