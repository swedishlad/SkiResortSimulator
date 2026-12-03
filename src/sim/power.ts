import type { Plan } from './actions';
import { BUILDING_TYPES, CABLE_COST, LIFT_TYPES } from './config';
import { clamp, dist, segmentDistance, type Vec2 } from './geometry';
import type { PathSample } from './network';
import type { Sim } from './sim';
import { inBounds } from './terrain';
import type { Building, Lift, PowerLine, Run, WeatherKind } from './types';

// Electricity. Structures close together share a grid; anything further away needs a cable. Each grid
// balances its own supply and demand, and switches off the least important things when it runs short.

/** Gap two structures can bridge without a cable. */
export const STRUCTURE_LINK = 42;
/** How far a cable feeds a structure beside it. */
export const CABLE_LINK = 24;
/** How far a cable or structure feeds lights and snow guns along a run. */
export const RUN_REACH = 42;
/** Share of a run that must be in reach before its lights can be used. */
export const COVER_NEEDED = 0.8;
export const LIFT_SIZE = 8;

const UTILITY_PRICE = 0.17;
const NIGHT_PRICE = 0.09;
const DIESEL_PRICE = 0.6;

export type SourceKind = 'utility' | 'diesel' | 'wind' | 'solar' | 'battery';

export interface Grid {
  id: number;
  buildings: number[];
  lifts: number[];
  lines: number[];
  /** Most it could deliver right now, kW. */
  capacity: number;
  /** What its users want right now, and what they get. */
  demand: number;
  served: number;
  /** Delivered by each kind of source, kW. */
  from: Record<SourceKind, number>;
  stored: number;
  storage: number;
  /** Going into batteries right now, kW. */
  charging: number;
  hasSource: boolean;
}

export interface PowerMap {
  grids: Grid[];
  building: Map<number, Grid>;
  lift: Map<number, Grid>;
  line: Map<number, Grid>;
  /** For runs with lights or snow guns: the grid that reaches most of the run, and how much. */
  run: Map<number, { grid: Grid | null; share: number }>;
}

export const emptyPower = (): PowerMap => ({ grids: [], building: new Map(), lift: new Map(), line: new Map(), run: new Map() });

// --- What things use and make --------------------------------------------------------------------

export function liftDemand(sim: Sim, lift: Lift): number {
  const length = sim.net.lifts.get(lift.id)?.length ?? 300;
  return LIFT_TYPES[lift.type].power * (0.55 + (0.45 * length) / 300);
}

export function buildingDemand(b: Building): number {
  return BUILDING_TYPES[b.type].tiers[b.tier].power ?? 0;
}

export function lightsDemand(sim: Sim, run: Run): number {
  return (sim.net.runs.get(run.id)?.length ?? 0) * 0.075;
}

export function gunsDemand(sim: Sim, run: Run): number {
  return (sim.net.runs.get(run.id)?.length ?? 0) * 0.2;
}

const SUN: Record<WeatherKind, number> = { sunny: 1, cloudy: 0.45, snow: 0.2, storm: 0.1, fog: 0.3, thaw: 0.8 };

/** Output of one source right now, kW. Batteries report what they could discharge. */
export function sourceOutput(sim: Sim, b: Building): number {
  const t = BUILDING_TYPES[b.type].tiers[b.tier];
  const w = sim.state.weather;
  if (b.type === 'baseLodge') return sim.state.hookup;
  switch (b.type) {
    case 'windTurbine': {
      const alt = clamp((sim.height(b) - sim.terrain.baseHeight) / (sim.terrain.maxHeight - sim.terrain.baseHeight), 0, 1);
      if (w.wind > 100) return 0;
      return (t.supply ?? 0) * clamp(((w.wind - 4) / 30) * (0.6 + 0.75 * alt), 0, 1);
    }
    case 'solar': {
      const hour = (sim.state.minute % 1440) / 60;
      const sun = Math.sin(clamp((hour - 6.8) / 10.4, 0, 1) * Math.PI);
      return (t.supply ?? 0) * Math.max(0, sun) * SUN[w.kind];
    }
    default:
      return t.supply ?? 0;
  }
}

export function sourceKind(b: Building): SourceKind | null {
  switch (b.type) {
    case 'baseLodge':
    case 'substation': return 'utility';
    case 'generator': return 'diesel';
    case 'windTurbine': return 'wind';
    case 'solar': return 'solar';
    case 'battery': return 'battery';
    default: return null;
  }
}

// --- Who is connected to what --------------------------------------------------------------------

function lineDistance(p: Vec2, line: PowerLine): number {
  let best = Infinity;
  for (let i = 1; i < line.points.length; i++) best = Math.min(best, segmentDistance(p, line.points[i - 1], line.points[i]).d);
  return best;
}

function along(line: { points: readonly Vec2[] }, step: number): Vec2[] {
  const out: Vec2[] = [line.points[0]];
  for (let i = 1; i < line.points.length; i++) {
    const a = line.points[i - 1];
    const b = line.points[i];
    const n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  return out;
}

export function buildPowerMap(sim: Sim): PowerMap {
  const s = sim.state;
  const spots = [
    ...s.buildings.map((b) => ({ p: b as Vec2, r: BUILDING_TYPES[b.type].radius })),
    ...s.lifts.map((l) => ({ p: l.base, r: LIFT_SIZE })),
  ];
  const nS = spots.length;
  const parent = Array.from({ length: nS + s.powerLines.length }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const join = (a: number, b: number): void => {
    parent[find(a)] = find(b);
  };
  for (let i = 0; i < nS; i++) {
    for (let j = i + 1; j < nS; j++) if (dist(spots[i].p, spots[j].p) <= spots[i].r + spots[j].r + STRUCTURE_LINK) join(i, j);
    s.powerLines.forEach((line, k) => {
      if (lineDistance(spots[i].p, line) <= spots[i].r + CABLE_LINK) join(i, nS + k);
    });
  }
  for (let a = 0; a < s.powerLines.length; a++) {
    const points = along(s.powerLines[a], 10);
    for (let b = 0; b < s.powerLines.length; b++) {
      if (a !== b && find(nS + a) !== find(nS + b) && points.some((p) => lineDistance(p, s.powerLines[b]) <= 12)) join(nS + a, nS + b);
    }
  }

  const map = emptyPower();
  const byRoot = new Map<number, Grid>();
  const gridOf = (i: number): Grid => {
    const root = find(i);
    let g = byRoot.get(root);
    if (!g) {
      g = {
        id: map.grids.length, buildings: [], lifts: [], lines: [], capacity: 0, demand: 0, served: 0,
        from: { utility: 0, diesel: 0, wind: 0, solar: 0, battery: 0 }, stored: 0, storage: 0, charging: 0, hasSource: false,
      };
      byRoot.set(root, g);
      map.grids.push(g);
    }
    return g;
  };
  s.buildings.forEach((b, i) => {
    const g = gridOf(i);
    g.buildings.push(b.id);
    map.building.set(b.id, g);
    const kind = sourceKind(b);
    if (kind && kind !== 'battery') g.hasSource = true;
  });
  s.lifts.forEach((l, i) => {
    const g = gridOf(s.buildings.length + i);
    g.lifts.push(l.id);
    map.lift.set(l.id, g);
  });
  s.powerLines.forEach((l, k) => {
    const g = gridOf(nS + k);
    g.lines.push(l.id);
    map.line.set(l.id, g);
  });
  for (const run of s.runs) {
    if (run.lights || run.snowmaking) map.run.set(run.id, runCover(sim, map, run));
  }
  return map;
}

/** The grid that reaches most of a run. Live grids win over dead ones. */
export function runCover(sim: Sim, map: PowerMap, run: Run): { grid: Grid | null; share: number } {
  const info = sim.net.runs.get(run.id);
  if (!info) return { grid: null, share: 0 };
  const samples: PathSample[] = info.path.filter((_, i) => i % 3 === 0);
  const pad = run.width / 2;
  let best: { grid: Grid | null; share: number } = { grid: null, share: 0 };
  for (const g of map.grids) {
    const lines = sim.state.powerLines.filter((l) => g.lines.includes(l.id));
    const spots = [
      ...sim.state.buildings.filter((b) => g.buildings.includes(b.id)).map((b) => ({ p: b as Vec2, r: BUILDING_TYPES[b.type].radius })),
      ...sim.state.lifts.filter((l) => g.lifts.includes(l.id)).map((l) => ({ p: l.base, r: LIFT_SIZE })),
    ];
    let hits = 0;
    for (const p of samples) {
      if (spots.some((q) => dist(q.p, p) <= q.r + RUN_REACH + pad) || lines.some((l) => lineDistance(p, l) <= RUN_REACH + pad)) hits++;
    }
    const share = hits / Math.max(1, samples.length);
    if (share > 0 && (share + (g.hasSource ? 2 : 0) > best.share + (best.grid?.hasSource ? 2 : 0))) best = { grid: g, share };
  }
  return best;
}

// --- Running the grid ----------------------------------------------------------------------------

interface Load {
  key: string;
  kw: number;
  /** Lower is kept on longer. */
  rank: number;
  /** Breaks ties within a rank, lowest first. */
  order: number;
}

/** Everything that would like power now. Keys: b building, l lift, r run lights, g snow guns. */
function loads(sim: Sim, grid: Grid): Load[] {
  const s = sim.state;
  const out: Load[] = [];
  const night = s.phase === 'night';
  for (const id of grid.buildings) {
    const b = s.buildings.find((x) => x.id === id)!;
    const kw = buildingDemand(b) * (night ? 0.4 : 1);
    if (kw > 0) out.push({ key: `b${id}`, kw, rank: b.type === 'tubing' ? 2 : 0, order: kw });
  }
  for (const id of grid.lifts) {
    const lift = sim.liftById.get(id);
    // Lifts nearest the base stay on longest: without them nobody reaches the rest.
    if (lift && sim.liftWanted(lift)) out.push({ key: `l${id}`, kw: liftDemand(sim, lift), rank: 1, order: dist(lift.base, sim.net.home) });
  }
  for (const run of s.runs) {
    const cover = sim.power.run.get(run.id);
    if (cover?.grid !== grid) continue;
    if (run.lights && sim.lightsWanted(run) && cover.share >= COVER_NEEDED) out.push({ key: `r${run.id}`, kw: lightsDemand(sim, run), rank: 3, order: run.id });
    if (run.snowmaking && sim.gunsWanted(run)) out.push({ key: `g${run.id}`, kw: gunsDemand(sim, run) * cover.share, rank: 4, order: run.id });
  }
  return out.sort((a, b) => a.rank - b.rank || a.order - b.order);
}

/** Share of a battery kept back by day for when the grid runs short. */
export const BATTERY_RESERVE = 0.3;

/** Balances every grid, charges for what was used, and records what is without power. */
export function runPower(sim: Sim, hours: number): void {
  const s = sim.state;
  const off = new Set<string>();
  const night = s.phase === 'night';
  for (const grid of sim.power.grids) {
    const wants = loads(sim, grid);
    const free = { wind: 0, solar: 0 };
    let utility = 0;
    let diesel = 0;
    const cells: { b: Building; supply: number; store: number }[] = [];
    grid.stored = 0;
    grid.storage = 0;
    for (const id of grid.buildings) {
      const b = s.buildings.find((x) => x.id === id)!;
      const kind = sourceKind(b);
      if (!kind) continue;
      const kw = sourceOutput(sim, b);
      if (kind === 'wind' || kind === 'solar') free[kind] += kw;
      else if (kind === 'utility') utility += kw;
      else if (kind === 'diesel') diesel += kw;
      else {
        const t = BUILDING_TYPES[b.type].tiers[b.tier];
        b.charge = clamp(b.charge ?? 0, 0, t.store ?? 0);
        cells.push({ b, supply: t.supply ?? 0, store: t.store ?? 0 });
        grid.stored += b.charge;
        grid.storage += t.store ?? 0;
      }
    }
    const span = Math.max(1 / 60, hours);
    // What the batteries could give: all of it, and only what is above the day reserve.
    const canGive = (keep: number): number =>
      cells.reduce((a, c) => a + Math.min(c.supply, Math.max(0, (c.b.charge ?? 0) - c.store * keep) / span), 0);
    const battery = canGive(0);
    grid.capacity = free.wind + free.solar + battery + utility + diesel;
    grid.demand = wants.reduce((a, w) => a + w.kw, 0);
    let left = grid.capacity + 1e-6;
    grid.served = 0;
    for (const w of wants) {
      if (w.kw <= left) {
        left -= w.kw;
        grid.served += w.kw;
      } else off.add(w.key);
    }
    // Free power first. By day stored power comes next (it was bought cheap at night), down to a reserve
    // kept for shortfalls; at night the grid is cheap, so batteries only help when it runs short.
    let need = grid.served;
    const take = (available: number): number => {
      const used = Math.min(need, available);
      need -= used;
      return used;
    };
    const wind = take(free.wind);
    const solar = take(free.solar);
    let fromBattery = night ? 0 : take(canGive(BATTERY_RESERVE));
    const bought = take(utility);
    fromBattery += take(battery - fromBattery);
    const burned = take(diesel);
    grid.from = { wind, solar, battery: fromBattery, utility: bought, diesel: burned };
    grid.charging = 0;
    if (hours > 0) {
      let price = bought * (night ? NIGHT_PRICE : UTILITY_PRICE);
      // Drain the batteries in proportion to what each holds.
      const held = cells.reduce((a, c) => a + (c.b.charge ?? 0), 0);
      for (const c of cells) {
        if (held > 0) c.b.charge = Math.max(0, (c.b.charge ?? 0) - (fromBattery * hours * (c.b.charge ?? 0)) / held);
      }
      // Fill them from spare wind and sun, and at night from the grid at the night rate.
      let surplus = free.wind + free.solar - wind - solar;
      let spare = night && fromBattery === 0 ? utility - bought : 0;
      for (const c of cells) {
        let room = Math.min(c.supply, (c.store - (c.b.charge ?? 0)) / hours);
        const gain = Math.min(room, surplus);
        surplus -= gain;
        room -= gain;
        const paid = Math.max(0, Math.min(room, spare));
        spare -= paid;
        price += paid * NIGHT_PRICE;
        c.b.charge = Math.min(c.store, (c.b.charge ?? 0) + (gain + paid) * hours);
        grid.charging += gain + paid;
      }
      grid.stored = cells.reduce((a, c) => a + (c.b.charge ?? 0), 0);
      const cost = (price + burned * DIESEL_PRICE) * hours;
      if (cost > 0) sim.spend('energy', cost);
      s.energyToday += grid.served * hours;
    }
  }
  // Consumers on runs no grid reaches.
  for (const run of s.runs) {
    const cover = sim.power.run.get(run.id);
    if (run.lights && (!cover?.grid || cover.share < COVER_NEEDED)) off.add(`r${run.id}`);
    if (run.snowmaking && !cover?.grid) off.add(`g${run.id}`);
  }
  const liftsChanged = s.lifts.some((l) => off.has(`l${l.id}`) !== sim.unpowered.has(`l${l.id}`));
  const lightsChanged = s.runs.some((r) => off.has(`r${r.id}`) !== sim.unpowered.has(`r${r.id}`));
  const before = sim.unpowered;
  sim.unpowered = off;
  if (s.phase === 'night' && hours > 0) {
    for (const run of s.runs) {
      if (run.snowmaking && sim.gunsWanted(run) && !off.has(`g${run.id}`)) run.gunHours = (run.gunHours ?? 0) + hours * (sim.power.run.get(run.id)?.share ?? 0);
    }
  }
  if (liftsChanged || lightsChanged) sim.refreshRoutes();
  if (hours > 0) warn(sim, before);
}

function warn(sim: Sim, before: Set<string>): void {
  const s = sim.state;
  for (const l of s.lifts) {
    if (!sim.unpowered.has(`l${l.id}`) || before.has(`l${l.id}`)) continue;
    const grid = sim.power.lift.get(l.id);
    sim.alert('bad', grid?.hasSource
      ? `${l.name} lost power: its grid needs ${Math.round(grid.demand)} kW and has ${Math.round(grid.capacity)}`
      : `${l.name} has no power. Run a cable to it`, l.base);
  }
}

/** The most every user could want at once, kW. */
export function peakDemand(sim: Sim): number {
  const s = sim.state;
  let kw = 0;
  for (const b of s.buildings) kw += buildingDemand(b);
  for (const l of s.lifts) if (l.open) kw += liftDemand(sim, l);
  const day = kw;
  let evening = kw;
  if (s.nightSkiing) for (const r of s.runs) if (r.lights) evening += lightsDemand(sim, r);
  let night = kw * 0.2;
  for (const r of s.runs) if (r.snowmaking) night += gunsDemand(sim, r);
  return Math.max(day, evening, night);
}

// --- Cables --------------------------------------------------------------------------------------

export interface CablePlan extends Plan {
  length: number;
  touches: string[];
  live: boolean;
}

export function cableLength(points: readonly Vec2[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += dist(points[i - 1], points[i]);
  return length;
}

/** What a cable along these points would join up. */
export function planCable(sim: Sim, points: readonly Vec2[]): CablePlan {
  const s = sim.state;
  const length = cableLength(points);
  const cost = Math.round((length * CABLE_COST) / 10) * 10;
  const line: PowerLine = { id: -1, points: points.map((p) => ({ ...p })), invested: 0 };
  const touches: string[] = [];
  let live = false;
  if (points.length >= 2) {
    for (const b of s.buildings) {
      if (lineDistance(b, line) > BUILDING_TYPES[b.type].radius + CABLE_LINK) continue;
      touches.push(b.name);
      if (sim.power.building.get(b.id)?.hasSource) live = true;
    }
    for (const l of s.lifts) {
      if (lineDistance(l.base, line) > LIFT_SIZE + CABLE_LINK) continue;
      touches.push(l.name);
      if (sim.power.lift.get(l.id)?.hasSource) live = true;
    }
    const mine = along(line, 10);
    for (const other of s.powerLines) {
      if (!mine.some((p) => lineDistance(p, other) <= 12)) continue;
      if (!touches.includes('another cable')) touches.push('another cable');
      if (sim.power.line.get(other.id)?.hasSource) live = true;
    }
  }
  const result = (ok: boolean, reason: string): CablePlan => ({ ok, reason, cost, length, touches, live });
  if (points.length < 2 || length < 8) return result(false, 'Click another point');
  if (points.some((p) => !inBounds(p))) return result(false, 'Too close to the edge of the map');
  if (cost > s.cash) return result(false, 'Not enough cash');
  return result(true, '');
}

export function buildCable(sim: Sim, points: readonly Vec2[]): PowerLine | Plan {
  const plan = planCable(sim, points);
  if (!plan.ok) return plan;
  sim.spend('construction', plan.cost);
  const line: PowerLine = { id: sim.nextId(), points: points.map((p) => ({ x: p.x, z: p.z })), invested: plan.cost };
  sim.state.powerLines.push(line);
  sim.rebuild();
  return line;
}

/** Nearest point of any live grid to p. */
function nearestLive(sim: Sim, p: Vec2): Vec2 | null {
  const s = sim.state;
  let best: Vec2 | null = null;
  let bestD = Infinity;
  const offer = (q: Vec2, slack: number): void => {
    const d = dist(p, q) - slack;
    if (d < bestD) {
      bestD = d;
      best = { x: q.x, z: q.z };
    }
  };
  for (const b of s.buildings) if (sim.power.building.get(b.id)?.hasSource) offer(b, BUILDING_TYPES[b.type].radius);
  for (const l of s.lifts) if (sim.power.lift.get(l.id)?.hasSource) offer(l.base, LIFT_SIZE);
  for (const line of s.powerLines) if (sim.power.line.get(line.id)?.hasSource) for (const q of along(line, 12)) offer(q, 0);
  return best;
}

export type CableTarget = { kind: 'building' | 'lift' | 'run'; id: number };

/** A sensible cable to bring power to something, or null if nothing live exists. */
export function suggestCable(sim: Sim, target: CableTarget): Vec2[] | null {
  if (target.kind === 'run') {
    const run = sim.runById.get(target.id);
    const info = sim.net.runs.get(target.id);
    if (!run || !info) return null;
    const side = (k: number): Vec2[] => {
      const off = (run.width / 2 + 8) * k;
      const out: Vec2[] = [];
      for (let i = 0; i < info.path.length; i += 4) {
        const a = info.path[i];
        const b = info.path[Math.min(info.path.length - 1, i + 1)];
        const c = info.path[Math.max(0, i - 1)];
        const len = Math.hypot(b.x - c.x, b.z - c.z) || 1;
        out.push({ x: a.x - ((b.z - c.z) / len) * off, z: a.z + ((b.x - c.x) / len) * off });
      }
      return out;
    };
    let best: Vec2[] | null = null;
    let bestLength = Infinity;
    for (const k of [1, -1]) {
      const edge = side(k);
      for (const path of [edge, edge.slice().reverse()]) {
        const from = nearestLive(sim, path[0]);
        if (!from) return null;
        const points = [from, ...path];
        const length = cableLength(points);
        if (length < bestLength) {
          bestLength = length;
          best = points;
        }
      }
    }
    return best;
  }
  const p = target.kind === 'lift' ? sim.liftById.get(target.id)?.base : sim.state.buildings.find((b) => b.id === target.id);
  if (!p) return null;
  const from = nearestLive(sim, p);
  return from ? [from, { x: p.x, z: p.z }] : null;
}

export function connect(sim: Sim, target: CableTarget): Plan {
  const points = suggestCable(sim, target);
  if (!points) return { ok: false, reason: 'There is no powered grid to connect to', cost: 0 };
  const result = buildCable(sim, points);
  return 'reason' in result ? result : { ok: true, reason: '', cost: result.invested };
}

/** Wires up resorts saved before electricity existed, so nothing they own stops working. */
export function wireOldResort(sim: Sim): void {
  const s = sim.state;
  const lay = (points: Vec2[] | null): void => {
    if (!points) return;
    s.powerLines.push({ id: sim.nextId(), points: points.map((p) => ({ x: p.x, z: p.z })), invested: 0 });
    sim.power = buildPowerMap(sim);
  };
  for (const l of s.lifts) if (!sim.power.lift.get(l.id)?.hasSource) lay(suggestCable(sim, { kind: 'lift', id: l.id }));
  for (const b of s.buildings) {
    if (buildingDemand(b) > 0 && !sim.power.building.get(b.id)?.hasSource) lay(suggestCable(sim, { kind: 'building', id: b.id }));
  }
  for (const r of s.runs) {
    if (r.snowmaking && (sim.power.run.get(r.id)?.share ?? 0) < COVER_NEEDED) lay(suggestCable(sim, { kind: 'run', id: r.id }));
  }
  s.hookup = Math.max(s.hookup, Math.ceil((peakDemand(sim) * 1.2) / 5) * 5);
  sim.rebuild();
}
