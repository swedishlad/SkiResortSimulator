import { BUILDING_TYPES } from './config';
import { calendarFactor, priceFactor } from './economy';
import { clamp, lerp, type Vec2 } from './geometry';
import type { Sim } from './sim';
import type { Building, Guest } from './types';

// The tubing hill: a short groomed slope with its own conveyor, for visitors who do not ski.

export const TUBING_LENGTH = 84;
export const LANE_WIDTH = 4.6;
const CLIMB_SECONDS = 11;
const SLIDE_SECONDS = 4.6;

/** Straight downhill at a spot, and how far a hill laid there would drop. */
export function tubingLine(sim: Sim, p: Vec2): { dir: Vec2; drop: number } {
  const r = 24;
  const gx = sim.height({ x: p.x + r, z: p.z }) - sim.height({ x: p.x - r, z: p.z });
  const gz = sim.height({ x: p.x, z: p.z + r }) - sim.height({ x: p.x, z: p.z - r });
  const len = Math.hypot(gx, gz) || 1;
  const dir = { x: -gx / len, z: -gz / len };
  const half = TUBING_LENGTH / 2;
  const drop = sim.height({ x: p.x - dir.x * half, z: p.z - dir.z * half }) - sim.height({ x: p.x + dir.x * half, z: p.z + dir.z * half });
  return { dir, drop };
}

export const lanesOf = (b: Building): number => BUILDING_TYPES.tubing.tiers[b.tier].lanes ?? 0;

/** rot holds the downhill heading. */
export function tubingDir(b: { rot: number }): Vec2 {
  return { x: Math.sin(b.rot), z: Math.cos(b.rot) };
}

/** A point on the hill: f runs from 0 at the top to 1 at the bottom, across is metres from the middle. */
export function tubingPoint(b: { x: number; z: number; rot: number }, f: number, across: number): Vec2 {
  const d = tubingDir(b);
  const s = (f - 0.5) * TUBING_LENGTH;
  return { x: b.x + d.x * s - d.z * across, z: b.z + d.z * s + d.x * across };
}

export function laneOffset(lanes: number, lane: number): number {
  return (lane - (lanes - 1) / 2) * LANE_WIDTH;
}

export function conveyorOffset(lanes: number): number {
  return (lanes / 2) * LANE_WIDTH + 4;
}

export function fairTubingPrice(sim: Sim): number {
  const best = Math.max(0, ...sim.state.buildings.filter((b) => b.type === 'tubing').map((b) => b.tier));
  return 15 + best * 3 + sim.state.reputation * 0.05;
}

export function tubingOpen(sim: Sim, b: Building): boolean {
  return sim.state.snowpack > 14 && !sim.unpowered.has(`b${b.id}`) && sim.state.weather.kind !== 'storm';
}

export function tubingDemand(sim: Sim): number {
  const s = sim.state;
  const hills = s.buildings.filter((b) => b.type === 'tubing');
  if (hills.length === 0 || s.weather.kind === 'storm' || s.snowpack <= 14) return 0;
  const lanes = hills.reduce((a, b) => a + lanesOf(b), 0);
  const weather = { sunny: 1.15, cloudy: 1, snow: 0.95, storm: 0, fog: 0.8, thaw: 0.85 }[s.weather.kind];
  return (7 + 10 * Math.pow(lanes, 0.82)) * calendarFactor(s) * weather * (0.55 + s.reputation / 110) * priceFactor(s.tubingPrice / fairTubingPrice(sim));
}

/** Where a tuber with a slot should be. g.s runs 0 to 1 up the conveyor, then 1 to 2 down a lane. */
export function tuberPlace(b: Building, g: Guest): Vec2 {
  const lanes = lanesOf(b);
  if (g.seat < 0) {
    const i = (g.id * 7) % 12;
    return tubingPoint(b, 1.08 + (i % 4) * 0.03, conveyorOffset(lanes) - 2 - Math.floor(i / 4) * 2.4);
  }
  if (g.s < 1) return tubingPoint(b, lerp(1.02, -0.02, g.s), conveyorOffset(lanes));
  return tubingPoint(b, lerp(-0.02, 1.06, Math.pow(clamp(g.s - 1, 0, 1), 1.5)), laneOffset(lanes, g.seat));
}

/** One frame of a tuber's ride. Returns true when they are done with this turn. */
export function rideTube(sim: Sim, g: Guest, b: Building, dt: number): 'riding' | 'done' | 'shut' {
  if (!tubingOpen(sim, b)) return 'shut';
  const lanes = lanesOf(b);
  if (g.seat < 0) {
    g.waited += dt;
    if (g.waited > 14) g.happy -= dt * 0.5;
    // A lane can have one person sliding and two on the way up.
    const load = new Array<number>(lanes).fill(0);
    for (const o of sim.state.guests) if (o.state === 'tubing' && o.buildingId === b.id && o.seat >= 0 && o.seat < lanes) load[o.seat]++;
    const lane = load.indexOf(Math.min(...load));
    if (load[lane] < 3) {
      g.seat = lane;
      g.s = 0;
      g.waited = 0;
    }
  } else {
    g.s += g.s < 1 ? dt / CLIMB_SECONDS : dt / SLIDE_SECONDS;
  }
  const p = tuberPlace(b, g);
  g.x = p.x;
  g.z = p.z;
  const d = tubingDir(b);
  g.heading = g.seat >= 0 && g.s < 1 ? Math.atan2(-d.x, -d.z) : Math.atan2(d.x, d.z);
  if (g.s >= 2 && g.seat >= 0) return 'done';
  return 'riding';
}

/** Books the day's tubers, spread over the middle of the day. */
export function planTubers(sim: Sim): void {
  const s = sim.state;
  const n = Math.round(tubingDemand(sim) * sim.rng.range(0.9, 1.1));
  s.tubers = [];
  for (let i = 0; i < n; i++) s.tubers.push(clamp(12.4 * 60 + sim.rng.gauss() * 95, Math.max(9.5 * 60, s.minute + 5), 15.4 * 60));
  s.tubers.sort((a, b) => a - b);
}
