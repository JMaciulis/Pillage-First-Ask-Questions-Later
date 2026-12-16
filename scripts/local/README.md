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
