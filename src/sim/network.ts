import {
  BUILDING_RANGE, BUILDING_TYPES, END_SNAP, JUNCTION_SNAP, LIFT_TYPES, LODGE_SNAP, RATING_LIMITS, RUN_STOP_RANGE, START_SNAP,
  WALK_RANGE,
  type Rating,
} from './config';
import { clamp, dist, nearestOnPath, smoothPath, type Vec2 } from './geometry';
import { heightAt, type Terrain } from './terrain';
import type { Building, GameState, Lift, Run } from './types';

export const PATH_STEP = 6;

export interface PathSample extends Vec2 {
  y: number;
  s: number;
  /** Degrees; positive is downhill. */
  grade: number;
}

export interface PathProfile {
  path: PathSample[];
  length: number;
  vertical: number;
  avg: number;
  steep: number;
  climb: number;
  /** Continuous difficulty: 0-1 green, 1-2 blue, 2-3 black, 3-4 double black. */
  difficulty: number;
  suggested: Rating;
}

export interface RunInfo extends PathProfile {
  id: number;
  startLifts: number[];
  startRun: { id: number; s: number } | null;
  endLifts: number[];
  endMids: { lift: number; station: number }[];
  /** Mountain lodges and hotels it stops beside. */
  endLodges: number[];
  /** Lodges and hotels it goes past, where people can join it. */
  passes: { s: number; buildingId: number }[];
  endRun: { id: number; s: number } | null;
  endHome: boolean;
  branches: { s: number; runId: number }[];
  stops: { s: number; buildingId: number }[];
  /** Seconds from the top of this run to the base; Infinity when it goes nowhere. */
  homeCost: number;
  connected: boolean;
  skiers: number;
}

/** Every place a lift unloads, lowest first; the last is the top. */
export function stationsOf(lift: Lift): Vec2[] {
  return lift.mids ? [...lift.mids, lift.top] : [lift.top];
}

export interface StationInfo {
  p: Vec2;
  /** Distance from the bottom. */
  s: number;
  runs: number[];
  /** Seconds to the base from here on foot, on skis or by riding up. */
  out: number;
  /** The same, also counting a ride back down, which only people getting off this lift can take. */
  cost: number;
}

export interface LiftInfo {
  id: number;
  length: number;
  baseY: number;
  topY: number;
  dir: Vec2;
  stations: StationInfo[];
  /** Runs from any of its stations. */
  topRuns: number[];
  /** Every run that can be skied after riding this lift. */
  reach: number[];
  baseCost: number;
}

export interface Network {
  runs: Map<number, RunInfo>;
  lifts: Map<number, LiftInfo>;
  home: Vec2;
}

export function difficultyFromDegrees(deg: number): number {
  const [g, b, k] = RATING_LIMITS;
  if (deg <= g) return clamp(deg / g, 0, 0.999);
  if (deg <= b) return 1 + (deg - g) / (b - g);
  if (deg <= k) return 2 + (deg - b) / (k - b);
  return Math.min(3.99, 3 + (deg - k) / 15);
}

/** Trees and ungroomed snow make everything harder. */
export function wildDifficulty(d: number): number {
  return Math.min(3.99, Math.max(2, d + 0.55));
}

export function profilePath(terrain: Terrain, points: readonly Vec2[]): PathProfile {
  const pts = smoothPath(points, PATH_STEP);
  const raw = pts.map((p) => heightAt(terrain, p.x, p.z));
  // A groomed run is graded a little smoother than the bare ground.
  const ys = raw.map((h, i) => (raw[Math.max(0, i - 1)] + 2 * h + raw[Math.min(raw.length - 1, i + 1)]) / 4);
  const path: PathSample[] = [];
  let s = 0;
  let climb = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) {
      s += dist(pts[i - 1], pts[i]);
      climb += Math.max(0, ys[i] - ys[i - 1]);
    }
    path.push({ x: pts[i].x, z: pts[i].z, y: raw[i], s, grade: 0 });
  }
  for (let i = 0; i < path.length; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(path.length - 1, i + 1);
    const run = Math.max(0.1, path[b].s - path[a].s);
    path[i].grade = (Math.atan((ys[a] - ys[b]) / run) * 180) / Math.PI;
  }
  const vertical = ys[0] - ys[ys.length - 1];
  const avg = (Math.atan(vertical / Math.max(1, s)) * 180) / Math.PI;
  let steep = avg;
  const window = Math.min(path.length - 1, 6);
  for (let i = 0; i + window < path.length; i++) {
    const run = path[i + window].s - path[i].s;
    if (run > 0) steep = Math.max(steep, (Math.atan((ys[i] - ys[i + window]) / run) * 180) / Math.PI);
  }
  const difficulty = difficultyFromDegrees(0.4 * avg + 0.6 * steep);
  return {
    path, length: s, vertical, avg, steep, climb, difficulty,
    suggested: Math.min(3, Math.floor(difficulty)) as Rating,
  };
}

export function samplePath(path: readonly PathSample[], s: number): { x: number; z: number; dx: number; dz: number; grade: number } {
  const i = clamp(Math.floor(s / PATH_STEP), 0, path.length - 2);
  let k = i;
  while (k < path.length - 2 && path[k + 1].s < s) k++;
  while (k > 0 && path[k].s > s) k--;
  const a = path[k];
  const b = path[k + 1];
  const len = Math.max(0.001, b.s - a.s);
  const f = clamp((s - a.s) / len, 0, 1);
  return {
    x: a.x + (b.x - a.x) * f,
    z: a.z + (b.z - a.z) * f,
    dx: (b.x - a.x) / len,
    dz: (b.z - a.z) / len,
    grade: a.grade + (b.grade - a.grade) * f,
  };
}

export function homeOf(state: GameState): Vec2 {
  const lodge = state.buildings.find((b) => b.type === 'baseLodge');
  return lodge ? { x: lodge.x, z: lodge.z } : { x: 0, z: 0 };
}

/** Lodges other than the base lodge, which is home and handled separately. */
export function isLodge(b: Building): boolean {
  return b.type === 'lodge' || b.type === 'hotel';
}

export function besideLodge(b: Building, p: Vec2, slack = LODGE_SNAP): boolean {
  return isLodge(b) && dist(b, p) <= BUILDING_TYPES[b.type].radius + slack;
}

/** Seconds home for someone joining a run part way down. */
export function costFrom(info: RunInfo, s: number): number {
  const frac = 1 - s / Math.max(1, info.length);
  return info.homeCost * (0.3 + 0.7 * frac);
}

/** Where a run starting at p would attach. */
export function findStart(
  p: Vec2, lifts: readonly Lift[], runs: ReadonlyMap<number, { path: PathSample[]; length: number }>, widths: ReadonlyMap<number, number>, skip = -1,
): { lifts: number[]; run: { id: number; s: number } | null } {
  const near = lifts.filter((l) => stationsOf(l).some((t) => dist(t, p) <= START_SNAP)).map((l) => l.id);
  let run: { id: number; s: number } | null = null;
  if (near.length === 0) {
    let best = Infinity;
    for (const [id, info] of runs) {
      if (id === skip) continue;
      const hit = nearestOnPath(p, info.path);
      if (hit.d < (widths.get(id) ?? 20) / 2 + JUNCTION_SNAP && hit.d < best && hit.s < info.length - 20) {
        best = hit.d;
        run = { id, s: hit.s };
      }
    }
  }
  return { lifts: near, run };
}

export function findEnd(
  p: Vec2, home: Vec2, lifts: readonly Lift[], runs: ReadonlyMap<number, { path: PathSample[]; length: number }>, widths: ReadonlyMap<number, number>, buildings: readonly Building[], skip = -1,
): { home: boolean; lifts: number[]; mids: { lift: number; station: number }[]; lodges: number[]; run: { id: number; s: number } | null } {
  const atHome = dist(p, home) <= END_SNAP + 15;
  const near = lifts.filter((l) => dist(l.base, p) <= END_SNAP).map((l) => l.id);
  const mids = lifts.flatMap((l) => (l.mids ?? []).map((m, station) => ({ lift: l.id, station, d: dist(m, p) })))
    .filter((m) => m.d <= END_SNAP).map(({ lift, station }) => ({ lift, station }));
  let run: { id: number; s: number } | null = null;
  let lodges = buildings.filter((b) => besideLodge(b, p)).map((b) => b.id);
  if (!atHome && near.length === 0 && mids.length === 0) {
    let best = Infinity;
    let onto = false;
    for (const [id, info] of runs) {
      if (id === skip) continue;
      const hit = nearestOnPath(p, info.path);
      const half = (widths.get(id) ?? 20) / 2;
      if (hit.d < half + JUNCTION_SNAP && hit.d < best && hit.s < info.length - 8) {
        best = hit.d;
        onto = hit.d <= half + 3;
        run = { id, s: hit.s };
      }
    }
    // Finishing right on another run is a merge, even with a lodge next to it.
    if (run && lodges.length > 0) {
      if (onto) lodges = [];
      else run = null;
    }
  }
  return { home: atHome, lifts: near, mids, lodges, run };
}

export function buildNetwork(state: GameState, terrain: Terrain): Network {
  const home = homeOf(state);
  const runs = new Map<number, RunInfo>();
  const widths = new Map<number, number>();
  for (const run of state.runs) {
    const profile = profilePath(terrain, run.points);
    if (run.wild) profile.difficulty = wildDifficulty(profile.difficulty);
    widths.set(run.id, run.width);
    runs.set(run.id, {
      ...profile, id: run.id, startLifts: [], startRun: null, endLifts: [], endMids: [], endLodges: [], passes: [], endRun: null, endHome: false,
      branches: [], stops: [], homeCost: Infinity, connected: false, skiers: 0,
    });
  }

  const lifts = new Map<number, LiftInfo>();
  for (const lift of state.lifts) {
    const length = dist(lift.base, lift.top);
    lifts.set(lift.id, {
      id: lift.id, length,
      baseY: heightAt(terrain, lift.base.x, lift.base.z),
      topY: heightAt(terrain, lift.top.x, lift.top.z),
      dir: { x: (lift.top.x - lift.base.x) / length, z: (lift.top.z - lift.base.z) / length },
      stations: stationsOf(lift).map((p) => ({ p, s: dist(lift.base, p), runs: [], out: Infinity, cost: Infinity })),
      topRuns: [], reach: [], baseCost: Infinity,
    });
  }

  for (const info of runs.values()) {
    const first = info.path[0];
    const last = info.path[info.path.length - 1];
    const start = findStart(first, state.lifts, runs, widths, info.id);
    info.startLifts = start.lifts;
    info.startRun = start.run;
    for (const id of start.lifts) {
      const lift = lifts.get(id)!;
      lift.topRuns.push(info.id);
      const nearest = lift.stations.slice().sort((a, b) => dist(a.p, first) - dist(b.p, first))[0];
      nearest.runs.push(info.id);
    }
    if (start.run) runs.get(start.run.id)!.branches.push({ s: start.run.s, runId: info.id });
    const end = findEnd(last, home, state.lifts, runs, widths, state.buildings, info.id);
    info.endHome = end.home;
    info.endLifts = end.lifts;
    info.endMids = end.mids;
    info.endLodges = end.lodges;
    for (const b of state.buildings) {
      if (!isLodge(b)) continue;
      const hit = nearestOnPath(b, info.path);
      if (hit.d < RUN_STOP_RANGE + (widths.get(info.id) ?? 20) / 2 && hit.s > 8 && hit.s < info.length - 40) info.passes.push({ s: hit.s, buildingId: b.id });
    }
    info.endRun = end.run;
    for (const b of state.buildings) {
      if (!servesGuests(b)) continue;
      const hit = nearestOnPath(b, info.path);
      if (hit.d < RUN_STOP_RANGE + (widths.get(info.id) ?? 20) / 2 && hit.s > 10 && hit.s < info.length - 10) {
        info.stops.push({ s: hit.s, buildingId: b.id });
      }
    }
    info.branches.sort((a, b) => a.s - b.s);
    info.stops.sort((a, b) => a.s - b.s);
  }
  for (const info of runs.values()) info.branches.sort((a, b) => a.s - b.s);

  solveHomeCosts(state, runs, lifts, home);

  // A run counts only if guests can both get to its top and get out of its bottom.
  const fed = new Set<number>();
  const onward = (info: RunInfo): number[] => {
    const out = info.branches.map((b) => b.runId);
    if (info.endRun) out.push(info.endRun.id);
    if (info.endLodges.length > 0) {
      for (const other of runs.values()) {
        if (other.id !== info.id && other.passes.some((p) => info.endLodges.includes(p.buildingId))) out.push(other.id);
      }
    }
    return out;
  };
  const visit = (id: number) => {
    if (fed.has(id)) return;
    fed.add(id);
    for (const next of onward(runs.get(id)!)) visit(next);
  };
  for (const lift of lifts.values()) for (const id of lift.topRuns) visit(id);
  for (const info of runs.values()) info.connected = fed.has(info.id) && Number.isFinite(info.homeCost);

  for (const lift of lifts.values()) {
    const seen = new Set<number>();
    const walk = (id: number) => {
      if (seen.has(id)) return;
      seen.add(id);
      for (const next of onward(runs.get(id)!)) walk(next);
    };
    for (const id of lift.topRuns) walk(id);
    lift.reach = [...seen];
  }
  return { runs, lifts, home };
}

export function servesGuests(b: Building): boolean {
  return b.type === 'lodge' || b.type === 'bathroom' || b.type === 'baseLodge';
}

/** Relaxes travel time back to the base across lifts and runs until nothing improves. */
export function solveHomeCosts(
  state: GameState, runs: Map<number, RunInfo>, lifts: Map<number, LiftInfo>, home: Vec2,
): void {
  const runById = new Map<number, Run>(state.runs.map((r) => [r.id, r]));
  const liftById = new Map<number, Lift>(state.lifts.map((l) => [l.id, l]));
  for (const info of runs.values()) info.homeCost = Infinity;
  for (const info of lifts.values()) {
    info.baseCost = Infinity;
    for (const st of info.stations) {
      st.out = Infinity;
      st.cost = Infinity;
    }
  }
  for (let pass = 0; pass < 40; pass++) {
    let changed = false;
    for (const lift of state.lifts) {
      const info = lifts.get(lift.id)!;
      const running = lift.open && !lift.windHold && lift.broken <= 0;
      const ride = info.length / LIFT_TYPES[lift.type].speed + (running ? 0 : 300);
      let base = info.baseCost;
      const walkHome = dist(lift.base, home);
      if (walkHome <= WALK_RANGE + 30) base = Math.min(base, walkHome / 9);
      for (const st of info.stations) base = Math.min(base, ride * (st.s / info.length) + 12 + st.cost);
      for (const other of state.lifts) {
        if (other.id === lift.id) continue;
        const d = dist(lift.base, other.base);
        if (d <= WALK_RANGE) base = Math.min(base, d / 9 + lifts.get(other.id)!.baseCost);
        // A lift that starts where another one unloads: walk over and ski that lift's runs home.
        for (const st of lifts.get(other.id)!.stations) {
          const up = dist(lift.base, st.p);
          if (up <= WALK_RANGE) base = Math.min(base, up / 9 + st.out);
        }
      }
      info.stations.forEach((st, i) => {
        let out = st.out;
        for (const id of st.runs) out = Math.min(out, runs.get(id)!.homeCost);
        for (const higher of info.stations.slice(i + 1)) {
          out = Math.min(out, ride * ((higher.s - st.s) / info.length) + 12 + higher.cost);
        }
        for (const other of state.lifts) {
          if (other.id === lift.id) continue;
          const d = dist(st.p, other.base);
          if (d <= WALK_RANGE) out = Math.min(out, d / 9 + lifts.get(other.id)!.baseCost);
          for (const far of lifts.get(other.id)!.stations) {
            const across = dist(st.p, far.p);
            if (across <= WALK_RANGE) out = Math.min(out, across / 9 + far.out);
          }
        }
        // Riding back down always works but nobody enjoys it.
        const cost = Math.min(out, ride * (st.s / info.length) + 60 + base);
        if (out < st.out - 0.01 || cost < st.cost - 0.01) {
          st.out = out;
          st.cost = cost;
          changed = true;
        }
      });
      if (base < info.baseCost - 0.01) {
        info.baseCost = base;
        changed = true;
      }
    }
    for (const info of runs.values()) {
      let end = Infinity;
      const last = info.path[info.path.length - 1];
      if (info.endHome) end = dist(last, home) / 9;
      if (info.endLodges.length > 0) {
        // From a lodge: walk to a lift or station, join a run going past, or stroll home if it is close.
        const toHome = dist(last, home);
        const hotel = state.buildings.some((b) => b.type === 'hotel' && info.endLodges.includes(b.id));
        if (hotel || toHome <= WALK_RANGE + 40) end = Math.min(end, toHome / 9);
        for (const lift of state.lifts) {
          const li = lifts.get(lift.id)!;
          const d = dist(last, lift.base);
          if (d <= WALK_RANGE) end = Math.min(end, d / 9 + li.baseCost);
          for (const st of li.stations) {
            const up = dist(last, st.p);
            if (up <= WALK_RANGE) end = Math.min(end, up / 9 + st.out);
          }
        }
        for (const other of runs.values()) {
          if (other.id === info.id) continue;
          for (const p of other.passes) if (info.endLodges.includes(p.buildingId)) end = Math.min(end, 6 + costFrom(other, p.s));
        }
      }
      for (const m of info.endMids) {
        const st = lifts.get(m.lift)!.stations[m.station];
        end = Math.min(end, dist(last, st.p) / 9 + st.out);
      }
      for (const id of info.endLifts) end = Math.min(end, dist(last, liftById.get(id)!.base) / 9 + lifts.get(id)!.baseCost);
      if (info.endRun) {
        const next = runs.get(info.endRun.id)!;
        const frac = 1 - info.endRun.s / Math.max(1, next.length);
        end = Math.min(end, next.homeCost * (0.3 + 0.7 * frac));
      }
      let cost = info.length / 28 + end;
      for (const b of info.branches) cost = Math.min(cost, b.s / 28 + runs.get(b.runId)!.homeCost);
      const run = runById.get(info.id);
      if (run && !run.open) cost += 25;
      if (run?.wild) cost += 150;
      if (cost < info.homeCost - 0.01) {
        info.homeCost = cost;
        changed = true;
      }
    }
    if (!changed) break;
  }
}

export function buildingsNear(state: GameState, p: Vec2, range = BUILDING_RANGE): Building[] {
  return state.buildings.filter((b) => servesGuests(b) && dist(b, p) <= range);
}
