import type { Plan } from './actions';
import { clamp, lerp, smoothstep } from './geometry';
import { samplePath, type RunInfo } from './network';
import type { Sim } from './sim';
import type { Guest, Run } from './types';

// Terrain parks: what can be built on a park run, where, and what happens when someone rides it.

export type FeatureTypeId = 'box' | 'rail' | 'kink' | 'rainbow' | 'kicker' | 'bigair' | 'wall' | 'halfpipe';

export interface ParkFeature {
  id: number;
  type: FeatureTypeId;
  /** Distance down the run to the middle of the feature. */
  s: number;
  /** Metres right of the centre line. */
  off: number;
  /** Turn relative to the fall line, radians. */
  rot: number;
}

export interface FeatureType {
  id: FeatureTypeId;
  name: string;
  blurb: string;
  cost: number;
  length: number;
  width: number;
  /** Lowest skill that rides it comfortably. */
  skill: number;
  fun: number;
  risk: number;
  /** Peak height riders reach, metres. */
  air: number;
  /** Can be turned when placing. */
  turns: boolean;
}

export const FEATURES: Record<FeatureTypeId, FeatureType> = {
  box: { id: 'box', name: 'Fun box', blurb: 'Wide and low. Everyone\'s first slide.', cost: 350, length: 9, width: 2.6, skill: 0.28, fun: 1, risk: 0.4, air: 1.5, turns: true },
  rail: { id: 'rail', name: 'Flat rail', blurb: 'A straight steel rail.', cost: 450, length: 10, width: 1.6, skill: 0.4, fun: 1.2, risk: 0.7, air: 1.7, turns: true },
  kink: { id: 'kink', name: 'Kinked rail', blurb: 'Down, flat, down again.', cost: 750, length: 14, width: 1.6, skill: 0.56, fun: 1.7, risk: 1, air: 2.1, turns: true },
  rainbow: { id: 'rainbow', name: 'Rainbow rail', blurb: 'Arched up and over.', cost: 850, length: 12, width: 1.6, skill: 0.52, fun: 1.6, risk: 0.9, air: 2.8, turns: true },
  kicker: { id: 'kicker', name: 'Kicker', blurb: 'A friendly jump with a clean landing.', cost: 900, length: 24, width: 5, skill: 0.42, fun: 1.8, risk: 1, air: 3.4, turns: false },
  bigair: { id: 'bigair', name: 'Big air jump', blurb: 'Huge. Experts queue for it.', cost: 2600, length: 42, width: 7.5, skill: 0.68, fun: 3, risk: 1.9, air: 7.5, turns: false },
  wall: { id: 'wall', name: 'Wall ride', blurb: 'A banked timber wall at the edge of the run.', cost: 1300, length: 13, width: 4, skill: 0.5, fun: 1.6, risk: 0.9, air: 2.6, turns: false },
  halfpipe: { id: 'halfpipe', name: 'Half pipe', blurb: 'Long, icy walls and big airs. The star of any park.', cost: 14000, length: 92, width: 17, skill: 0.55, fun: 6, risk: 2.6, air: 4.6, turns: false },
};

export const FEATURE_ORDER: FeatureTypeId[] = ['box', 'rail', 'rainbow', 'kink', 'kicker', 'bigair', 'wall', 'halfpipe'];
export const MAX_FEATURES = 30;

/** Half the pipe's steepest wall height; shared by the model and the riders. */
export const PIPE_WALL = 4.6;

/** How good a park is, 0 to 1. Repeats of the same feature count for less. */
export function parkScore(run: Run): number {
  if (!run.park) return 0;
  const seen = new Map<string, number>();
  let points = 0;
  for (const f of run.features ?? []) {
    const n = seen.get(f.type) ?? 0;
    seen.set(f.type, n + 1);
    points += FEATURES[f.type].fun * Math.pow(0.72, n);
  }
  return 1 - Math.exp(-points / 8);
}

/** How much the park itself appeals to someone of this skill. */
export function parkPull(run: Run, skill: number): number {
  if (!run.park || skill < 0.3) return 0;
  const taste = smoothstep(0.3, 0.5, skill) * (1 - 0.45 * smoothstep(0.9, 1, skill));
  return (0.03 + 0.34 * parkScore(run)) * taste;
}

const no = (reason: string, cost: number): Plan => ({ ok: false, reason, cost });

export function planFeature(sim: Sim, run: Run, type: FeatureTypeId, s: number, off: number): Plan {
  const t = FEATURES[type];
  const info = sim.net.runs.get(run.id)!;
  if (!run.park) return no('Build the terrain park first', t.cost);
  if ((run.features?.length ?? 0) >= MAX_FEATURES) return no(`A park holds at most ${MAX_FEATURES} features`, t.cost);
  if (type === 'halfpipe' && run.width < 20) return no('A half pipe needs a standard or wide run', t.cost);
  if (s - t.length / 2 < 14 || s + t.length / 2 > info.length - 14) return no('Too close to the end of the run', t.cost);
  if (Math.abs(off) + t.width / 2 > run.width / 2) return no('Off the edge of the run', t.cost);
  for (const f of run.features ?? []) {
    const o = FEATURES[f.type];
    const apart = Math.abs(f.s - s) - (o.length + t.length) / 2;
    const beside = Math.abs(f.off - off) - (o.width + t.width) / 2;
    if (apart < 5 && beside < 0.6) return no(`Too close to a ${o.name.toLowerCase()}`, t.cost);
  }
  if (type === 'halfpipe' || type === 'bigair') {
    const grade = averageGrade(info, s - t.length / 2, s + t.length / 2);
    if (grade < 4) return no('Too flat here to carry speed', t.cost);
    if (grade > 27) return no('Too steep here', t.cost);
  }
  if (t.cost > sim.state.cash) return no('Not enough cash', t.cost);
  return { ok: true, reason: '', cost: t.cost };
}

function averageGrade(info: RunInfo, a: number, b: number): number {
  let sum = 0;
  for (let i = 0; i <= 8; i++) sum += samplePath(info.path, lerp(a, b, i / 8)).grade;
  return sum / 9;
}

/** Keeps a cursor position legal where it can: pipes sit on the centre line, walls at an edge. */
export function snapFeature(run: Run, type: FeatureTypeId, off: number): number {
  const t = FEATURES[type];
  const limit = Math.max(0, run.width / 2 - t.width / 2);
  if (type === 'halfpipe') return 0;
  if (type === 'wall') return (off < 0 ? -1 : 1) * limit;
  return clamp(off, -limit, limit);
}

export function addFeature(sim: Sim, run: Run, type: FeatureTypeId, s: number, off: number, rot: number): Plan {
  const plan = planFeature(sim, run, type, s, off);
  if (!plan.ok) return plan;
  sim.spend('construction', plan.cost);
  run.features = [...(run.features ?? []), { id: sim.nextId(), type, s, off, rot: FEATURES[type].turns ? rot : 0 }];
  run.invested += plan.cost;
  sim.appealTimer = 0;
  sim.emit('layout');
  return plan;
}

export function removeFeature(sim: Sim, run: Run, id: number): number {
  const f = run.features?.find((x) => x.id === id);
  if (!f) return 0;
  const back = Math.round(FEATURES[f.type].cost * 0.3);
  run.features = run.features!.filter((x) => x.id !== id);
  run.invested = Math.max(0, run.invested - FEATURES[f.type].cost);
  sim.earn('construction', back);
  for (const g of sim.state.guests) {
    if (g.hit === id) {
      g.hit = undefined;
      g.air = 0;
    }
  }
  sim.appealTimer = 0;
  sim.emit('layout');
  return back;
}

/** Parks from before features existed came with painted-on obstacles; give them real ones instead. */
export function furnishOldPark(sim: Sim, run: Run): void {
  if (!run.park || run.features) return;
  const length = sim.net.runs.get(run.id)?.length ?? 0;
  const set: FeatureTypeId[] = ['box', 'kicker', 'rail', 'rainbow'];
  run.features = [];
  for (let i = 0, s = 45; i < set.length && s < length - 45; i++, s += 48) {
    run.features.push({ id: sim.nextId(), type: set[i], s, off: 0, rot: 0 });
  }
}

// --- Riding ------------------------------------------------------------------------------------

export interface Ride {
  /** Blend from normal skiing (0) to riding the feature (1). */
  pull: number;
  off: number;
  air: number;
  /** Set on the frame a rider lands. */
  landed: ParkFeature | null;
}

const APPROACH = 16;

/** Works out where a guest on a park run should be, and whether they just finished a feature. */
export function rideFeatures(sim: Sim, g: Guest, run: Run, prev: number): Ride | null {
  const list = run.features;
  if (!run.park || !list || list.length === 0) return null;
  if (g.hit === undefined) {
    for (const f of list) {
      const t = FEATURES[f.type];
      const start = f.s - t.length / 2 - APPROACH;
      if (prev > start || g.s < start) continue;
      const keen = smoothstep(t.skill - 0.16, t.skill + 0.14, g.skill);
      if (g.goal === 'ski' && sim.rng.next() < keen * (f.type === 'halfpipe' ? 0.75 : 0.6)) {
        g.hit = f.id;
        break;
      }
    }
  }
  const f = g.hit === undefined ? undefined : list.find((x) => x.id === g.hit);
  if (!f) {
    g.hit = undefined;
    return null;
  }
  const t = FEATURES[f.type];
  const a = f.s - t.length / 2;
  const b = f.s + t.length / 2;
  const landed = prev < b && g.s >= b ? f : null;
  if (g.s > b + APPROACH) {
    g.hit = undefined;
    return landed ? { pull: 0, off: f.off, air: 0, landed } : null;
  }
  const pull = smoothstep(a - APPROACH, a - 1, g.s) * (1 - smoothstep(b, b + APPROACH, g.s));
  const u = clamp((g.s - a) / t.length, 0, 1);
  let off = f.off;
  let air = 0;
  if (f.type === 'halfpipe') {
    const swing = Math.sin(u * Math.PI * 2 * 2.5 + (f.id % 2 ? 0 : Math.PI));
    const side = Math.abs(swing);
    off += swing * t.width * 0.45;
    // Up the wall, then out above the lip.
    air = (PIPE_WALL * Math.pow(side, 2.4) + t.air * (0.5 + g.skill * 0.7) * smoothstep(0.86, 1, side)) * Math.sin(Math.min(1, u * 8) * Math.PI * 0.5) * (1 - smoothstep(0.95, 1, u));
  } else if (f.type === 'kicker' || f.type === 'bigair') {
    const lip = f.type === 'bigair' ? 0.28 : 0.3;
    const rampTop = f.type === 'bigair' ? 3.2 : 1.7;
    if (u < lip) air = rampTop * Math.pow(u / lip, 1.7);
    else {
      const v = (u - lip) / (1 - lip);
      air = rampTop * (1 - v) + (t.air - rampTop * 0.5) * 4 * v * (1 - v);
    }
  } else if (f.type === 'rainbow') air = 0.5 + (t.air - 0.5) * Math.sin(u * Math.PI);
  else if (f.type === 'wall') air = t.air * Math.sin(u * Math.PI);
  else air = t.air * smoothstep(0, 0.12, u) * (1 - smoothstep(0.88, 1, u)) * (f.type === 'kink' ? 1 - u * 0.45 : 1);
  return { pull, off, air: g.s < a || g.s > b ? 0 : air, landed };
}

/** Chance that a rider crashes on a feature they just rode. */
export function crashChance(f: ParkFeature, skill: number, quality: number): number {
  const t = FEATURES[f.type];
  return 0.0005 * t.risk * Math.exp(3.2 * clamp(t.skill + 0.1 - skill, 0, 1)) * (1 + (1 - quality / 100));
}
