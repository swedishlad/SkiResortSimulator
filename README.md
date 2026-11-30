# Ski Resort Simulator

A low-poly 3D management game. You start with a warming hut and a single chairlift at the foot of a big mountain, and try to build the most profitable resort you can. Every new game generates a different mountain.

Runs in the browser. Built with TypeScript, Three.js and Preact.

## Play

```
npm install
npm run dev
```

Then open http://localhost:5183. Add `?seed=any-text` to choose a mountain.

Other commands: `npm test` (rules and terrain), `npm run balance` (a bot plays and prints a day-by-day report; set `SEED` and `DAYS`), `npm run build`.

## How it fits together

| Folder | What it does |
| --- | --- |
| `src/sim` | The game itself: terrain, guests, lifts, money, safety, weather. No graphics, so it can be tested and fast-forwarded. The whole game state is plain JSON. |
| `src/render` | Draws the simulation in 3D. Reads it, never changes it. |
| `src/ui` | Panels, build bar, menu and trail labels. |
| `src/game.ts` | Mouse and keyboard, build tools, saving. |
| `tests` | Tests, plus a bot that plays the game for balancing. |

Costs, capacities and prices are in `src/sim/config.ts`. Demand is in `src/sim/economy.ts`.

Electricity is in `src/sim/power.ts`: structures close together share a grid, cables join grids and serve lights and snow guns beside them, and a grid that runs short switches off snow guns, lights, lifts and buildings in that order. Night skiing is in `src/sim/evening.ts`, the tubing hill in `src/sim/tubing.ts`, terrain parks in `src/sim/park.ts`.

## The mountain

`src/sim/terrain.ts` picks a mountain shape from the seed (lone summit, twin summits, ridge, bowl or shoulder), adds spurs, crags and benches, then runs droplet erosion to cut gullies. Each candidate is checked for a usable first lift line and a fair share of green, blue and black terrain, and rerolled if it falls short.

`src/render/terrainMesh.ts` turns that into low-poly ground using the approach in [this article](https://www.pinwheelstud.io/post/low-poly-terrains-in-unity-and-how-to-make-them-look-good): triangles are split only where the ground needs detail, vertices are nudged in x and z so no grid shows, faces do not share vertices so each is flat shaded, colour comes from height and steepness, and the mesh is cut into chunks. Runs are painted on with one colour map over the whole terrain.
