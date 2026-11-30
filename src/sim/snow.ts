import { BUILDING_TYPES, CAT_AREA_PER_NIGHT, CAT_COST_PER_NIGHT, MIN_DEPTH, SNOWMAKING_NIGHT_COST_PER_UNIT } from './config';
import { clamp, type Vec2 } from './geometry';
import type { Sim } from './sim';

/** Higher ground holds more snow. */
export function heightFactor(sim: Sim, p: Vec2): number {
  const t = sim.terrain;
  return 0.78 + 0.55 * clamp((sim.height(p) - t.baseHeight) / (t.maxHeight - t.baseHeight), 0, 1);
}

export function catCount(sim: Sim): number {
  let cats = 0;
  for (const b of sim.state.buildings) cats += BUILDING_TYPES[b.type].tiers[b.tier].cats ?? 0;
  return cats;
}

/** Weather working on the runs during the day. */
export function stepSnow(sim: Sim, hours: number): void {
  const s = sim.state;
  // Forty percent of a storm lands before opening; the rest falls through the day.
  const fall = ((s.weather.snowfall * 0.6) / 11) * hours;
  const warm = Math.max(0, s.weather.temp) * hours;
  s.snowpack = Math.max(0, s.snowpack + fall - warm * 0.12);
  for (const run of s.runs) {
    const mid = run.points[Math.floor(run.points.length / 2)];
    const f = heightFactor(sim, mid);
    run.depth = Math.max(0, run.depth + fall * f - (warm * 0.16) / f);
    run.powder = clamp(run.powder + fall * f, 0, 60);
    run.quality = run.wild ? wildQuality(run.powder) : clamp(run.quality + fall * 1.1 - warm * 0.42, 0, 100);
  }
}

/** Nobody grooms the trees: off-piste is only ever as good as its fresh snow. */
export function wildQuality(powder: number): number {
  return clamp(26 + powder * 3.2, 0, 100);
}

/** One skier scraping down the run. */
export function wearRun(sim: Sim, runId: number): void {
  const run = sim.runById.get(runId);
  const info = sim.net.runs.get(runId);
  if (!run || !info) return;
  const area = info.length * run.width;
  if (run.wild) {
    run.powder = Math.max(0, run.powder - 1900 / area);
    run.depth = Math.max(0, run.depth - 40 / area);
    run.quality = wildQuality(run.powder);
    return;
  }
  run.quality = Math.max(0, run.quality - 1350 / area);
  run.depth = Math.max(0, run.depth - 60 / area);
  run.powder = Math.max(0, run.powder - 1500 / area);
}

export interface NightWork {
  groomed: number[];
  skipped: number[];
}

/** Grooming, snowmaking and overnight settling. Returns which runs the cats reached. */
export function workNight(sim: Sim): NightWork {
  const s = sim.state;
  const cats = catCount(sim);
  let area = cats * CAT_AREA_PER_NIGHT;
  const queue = s.runs
    .filter((r) => r.grooming > 0 && !r.wild && r.depth >= MIN_DEPTH * 0.6)
    .sort((a, b) => b.grooming - a.grooming || a.quality - b.quality);
  const result: NightWork = { groomed: [], skipped: [] };
  for (const run of s.runs) run.groomedLastNight = false;
  for (const run of queue) {
    const need = (sim.net.runs.get(run.id)?.length ?? 0) * run.width;
    if (area <= 0) {
      result.skipped.push(run.id);
      continue;
    }
    const share = Math.min(1, area / Math.max(1, need));
    area -= need;
    run.quality += (97 - run.quality) * share;
    run.powder *= 1 - share;
    run.groomedLastNight = share > 0.5;
    (share > 0.5 ? result.groomed : result.skipped).push(run.id);
  }
  if (result.groomed.length > 0) sim.spend('grooming', cats * CAT_COST_PER_NIGHT);

  for (const run of s.runs) {
    run.gunHours = 0;
    if (run.wild) {
      // Stashes in the trees keep for days.
      run.powder *= 0.95;
      run.depth *= 0.968;
      run.quality = wildQuality(run.powder);
      continue;
    }
    // A thaw that refreezes turns to ice unless a cat breaks it up.
    if (!run.groomedLastNight) {
      if (s.weather.temp > 0) run.quality = Math.max(0, run.quality - 12);
      else run.quality = clamp(run.quality + 2.5, 0, 100);
    }
    run.powder *= 0.9;
    // The pack settles under its own weight.
    run.depth *= 0.962;
  }
  s.snowpack *= 0.962;
  return result;
}

/** What the snow guns managed overnight, counted at dawn. They only run while they have power. */
export function finishSnowmaking(sim: Sim): void {
  let cost = 0;
  for (const run of sim.state.runs) {
    const share = clamp((run.gunHours ?? 0) / 8, 0, 1);
    run.gunHours = 0;
    if (share <= 0) continue;
    cost += (sim.net.runs.get(run.id)?.length ?? 0) * SNOWMAKING_NIGHT_COST_PER_UNIT * share;
    run.depth += 9 * share;
    run.quality = Math.min(100, run.quality + 7 * share);
  }
  if (cost > 0) sim.spend('snowmaking', Math.round(cost));
}
