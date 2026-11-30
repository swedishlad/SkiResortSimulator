import {
  BUILDING_TYPES, LIFT_ORDER, WALK_RANGE, LIFT_TYPES, LOAN_STEP, MAX_MIDWAYS, PARK_COST, WILD_WIDTH, RUN_COST_PER_AREA, SNOWMAKING_COST_PER_UNIT,
  type BuildingTypeId, type LiftTypeId, type Rating,
} from './config';
import { planArrivals } from './days';
import { clamp, dist, nearestOnPath, segmentDistance, type Vec2 } from './geometry';
import { liftName, runName } from './names';
import { findEnd, findStart, isLodge, profilePath, stationsOf, wildDifficulty, type PathProfile } from './network';
import { planTubers, tubingLine } from './tubing';
import { checkObjectives } from './objectives';
import { newRunDepth, type Sim } from './sim';
import { wildQuality } from './snow';
import { inBounds, slopeAt } from './terrain';
import type { Building, Lift, Run } from './types';

// Every build command has a plan (what it would cost, and why not) that the interface shows live.

export interface Plan {
  ok: boolean;
  reason: string;
  cost: number;
}

export interface RunPlan extends Plan {
  profile: PathProfile;
  startsAt: string | null;
  endsAt: string | null;
  /** Set when the run would end at a lodge nobody could leave. */
  deadEnd: string | null;
}

const no = (reason: string, cost = 0): Plan => ({ ok: false, reason, cost });

function afford(sim: Sim, cost: number): Plan {
  return cost > sim.state.cash ? no('Not enough cash', cost) : { ok: true, reason: '', cost };
}

const widthsOf = (sim: Sim) => new Map(sim.state.runs.map((r) => [r.id, r.width]));

// --- Runs --------------------------------------------------------------------------------------

export function runStartAt(sim: Sim, p: Vec2): string | null {
  const start = findStart(p, sim.state.lifts, sim.net.runs, widthsOf(sim));
  if (start.lifts.length > 0) {
    const lift = sim.liftById.get(start.lifts[0])!;
    const mid = (lift.mids ?? []).some((m) => dist(m, p) < dist(lift.top, p));
    return `${mid ? 'midway station' : 'top'} of ${lift.name}`;
  }
  if (start.run) return `junction on ${sim.runById.get(start.run.id)!.name}`;
  return null;
}

export function runEndAt(sim: Sim, p: Vec2): string | null {
  const end = findEnd(p, sim.net.home, sim.state.lifts, sim.net.runs, widthsOf(sim), sim.state.buildings);
  if (end.home) return 'base lodge';
  if (end.lifts.length > 0) return `bottom of ${sim.liftById.get(end.lifts[0])!.name}`;
  if (end.mids.length > 0) return `midway station of ${sim.liftById.get(end.mids[0].lift)!.name}`;
  if (end.lodges.length > 0) return sim.state.buildings.find((b) => b.id === end.lodges[0])!.name;
  if (end.run) return `merges into ${sim.runById.get(end.run.id)!.name}`;
  return null;
}

/** Names the lodge a run would end at if there is no lift, station, run or base within reach of it. */
function lodgeDeadEnd(sim: Sim, p: Vec2): string | null {
  const s = sim.state;
  const end = findEnd(p, sim.net.home, s.lifts, sim.net.runs, widthsOf(sim), s.buildings);
  if (end.home || end.lifts.length > 0 || end.mids.length > 0 || end.run || end.lodges.length === 0) return null;
  const lodge = s.buildings.find((b) => b.id === end.lodges[0])!;
  if (lodge.type === 'hotel' || dist(p, sim.net.home) <= WALK_RANGE + 40) return null;
  if (s.lifts.some((l) => [l.base, ...stationsOf(l)].some((q) => dist(q, p) <= WALK_RANGE))) return null;
  for (const run of s.runs) {
    if (sim.net.runs.get(run.id)!.passes.some((x) => end.lodges.includes(x.buildingId))) return null;
  }
  return lodge.name;
}

/** Pulls a point clicked on a lodge out to its doorstep, on the side it was approached from. */
export function doorstep(sim: Sim, p: Vec2, from: Vec2, width: number): Vec2 {
  for (const b of sim.state.buildings) {
    if (!isLodge(b) && b.type !== 'baseLodge') continue;
    const clear = BUILDING_TYPES[b.type].radius + width * 0.3 + 2;
    if (dist(b, p) >= clear) continue;
    const d = dist(b, from) || 1;
    return { x: b.x + ((from.x - b.x) / d) * clear, z: b.z + ((from.z - b.z) / d) * clear };
  }
  return p;
}

export function planRun(sim: Sim, points: readonly Vec2[], width: number, wild = false): RunPlan {
  const profile = profilePath(sim.terrain, points.length >= 2 ? points : [points[0], { x: points[0].x + 1, z: points[0].z }]);
  if (wild) {
    profile.difficulty = wildDifficulty(profile.difficulty);
    profile.suggested = Math.min(3, Math.floor(profile.difficulty)) as Rating;
  }
  const cost = wild ? 0 : Math.round((profile.length * width * RUN_COST_PER_AREA * (1 + Math.max(0, profile.steep) / 70) + 250) / 10) * 10;
  const startsAt = runStartAt(sim, points[0]);
  const endsAt = points.length >= 2 ? runEndAt(sim, points[points.length - 1]) : null;
  const deadEnd = points.length >= 2 ? lodgeDeadEnd(sim, points[points.length - 1]) : null;
  const result = (p: Plan): RunPlan => ({ ...p, profile, startsAt, endsAt, deadEnd });
  if (points.length < 2) return result(no('Add more points', 0));
  if (!startsAt) return result(no('Start at the top of a lift or on another run', cost));
  if (points.some((p) => !inBounds(p))) return result(no('Too close to the edge of the map', cost));
  if (profile.vertical < 6) return result(no('A run has to go downhill', cost));
  if (profile.climb > Math.max(7, profile.vertical * 0.12)) return result(no('Too much uphill', cost));
  if (wild && profile.steep < 11) return result(no('Too flat: powder skiers need a pitch', cost));
  if (profile.steep > 50) return result(no('Too steep to ski', cost));
  for (const b of sim.state.buildings) {
    if (nearestOnPath(b, profile.path).d < BUILDING_TYPES[b.type].radius + width * 0.3) {
      return result(no(`${b.name} is in the way`, cost));
    }
  }
  if (profile.length < 60) return result(no('Too short', cost));
  if (!endsAt) return result(no('End at a lift, a lodge or another run', cost));
  return result(afford(sim, cost));
}

export function buildRun(sim: Sim, points: readonly Vec2[], rating: Rating, width: number, wild = false): Run | Plan {
  if (wild) {
    width = WILD_WIDTH;
    rating = Math.max(2, rating) as Rating;
  }
  const plan = planRun(sim, points, width, wild);
  if (!plan.ok) return plan;
  const s = sim.state;
  sim.spend('construction', plan.cost);
  const run: Run = {
    id: sim.nextId(), name: runName(rating, new Set(s.runs.map((r) => r.name)), sim.rng), rating, width,
    points: points.map((p) => ({ x: p.x, z: p.z })), open: true, grooming: wild ? 0 : rating <= 1 ? 2 : rating === 2 ? 1 : 0,
    snowmaking: false, park: false, depth: newRunDepth(sim, points), quality: 92, powder: 0, avalanche: 0,
    avalancheClosed: false, groomedLastNight: false, descentsToday: 0, descentsTotal: 0, injuriesToday: 0,
    injuriesTotal: 0, enjoySum: 0, enjoyCount: 0, invested: plan.cost,
  };
  if (wild) {
    run.wild = true;
    // Nobody has been in there yet.
    run.powder = 14;
    run.quality = wildQuality(run.powder);
  }
  s.runs.push(run);
  sim.rebuild();
  // The very first run opens the resort; the day's guests have not been planned yet.
  if (s.arrivalsPlanned === 0 && s.phase === 'day' && s.minute < 12 * 60) planArrivals(sim);
  checkObjectives(sim);
  return run;
}

export function setRunRating(sim: Sim, run: Run, rating: Rating): void {
  run.rating = run.wild ? (Math.max(2, rating) as Rating) : rating;
  sim.refreshRoutes();
  sim.emit('layout');
}

export function setRunOpen(sim: Sim, run: Run, open: boolean): void {
  run.open = open;
  sim.refreshRoutes();
}

export function snowmakingCost(sim: Sim, run: Run): number {
  return Math.round(((sim.net.runs.get(run.id)?.length ?? 0) * SNOWMAKING_COST_PER_UNIT) / 10) * 10;
}

export function addSnowmaking(sim: Sim, run: Run): Plan {
  const plan = afford(sim, snowmakingCost(sim, run));
  if (!plan.ok || run.snowmaking) return plan;
  sim.spend('construction', plan.cost);
  run.snowmaking = true;
  run.invested += plan.cost;
  sim.rebuild();
  return plan;
}

export function addPark(sim: Sim, run: Run): Plan {
  if (run.wild) return no('Off-piste runs stay wild', PARK_COST);
  const plan = afford(sim, PARK_COST);
  if (!plan.ok || run.park) return plan;
  sim.spend('construction', plan.cost);
  run.park = true;
  run.features = [];
  run.invested += plan.cost;
  sim.emit('layout');
  return plan;
}

// --- Lifts -------------------------------------------------------------------------------------

export function liftCost(type: LiftTypeId, length: number): number {
  const t = LIFT_TYPES[type];
  return Math.round((t.baseCost + t.costPerUnit * length) / 50) * 50;
}

export function planLift(sim: Sim, type: LiftTypeId, base: Vec2, top: Vec2): Plan & { length: number; vertical: number } {
  const t = LIFT_TYPES[type];
  const length = dist(base, top);
  const vertical = sim.height(top) - sim.height(base);
  const cost = liftCost(type, length);
  const result = (p: Plan) => ({ ...p, length, vertical });
  if (sim.stars < t.minStars) return result(no(`Needs ${t.minStars} stars`, cost));
  if (!inBounds(base) || !inBounds(top)) return result(no('Too close to the edge of the map', cost));
  if (length < t.minLength) return result(no(`Too short (at least ${t.minLength} m)`, cost));
  if (length > t.maxLength) return result(no(`Too long (at most ${t.maxLength} m)`, cost));
  if (vertical < (type === 'carpet' ? 4 : 12)) return result(no('The top must be higher than the bottom', cost));
  const limit = type === 'carpet' ? 14 : 34;
  if (slopeAt(sim.terrain, base.x, base.z) > limit) return result(no('Bottom station is on ground that is too steep', cost));
  if (slopeAt(sim.terrain, top.x, top.z) > limit + 4) return result(no('Top station is on ground that is too steep', cost));
  if (type === 'carpet') {
    for (let f = 0; f <= 1; f += 0.1) {
      const x = base.x + (top.x - base.x) * f;
      const z = base.z + (top.z - base.z) * f;
      if (slopeAt(sim.terrain, x, z) > 16) return result(no('Too steep for a carpet', cost));
    }
  }
  for (const l of sim.state.lifts) {
    for (const a of [l.base, ...stationsOf(l)]) {
      for (const b of [base, top]) if (dist(a, b) < 17) return result(no(`Too close to ${l.name}`, cost));
    }
  }
  for (const b of sim.state.buildings) {
    const r = BUILDING_TYPES[b.type].radius;
    if (dist(b, base) < r + 10 || dist(b, top) < r + 10) return result(no(`Too close to ${b.name}`, cost));
    if (segmentDistance(b, base, top).d < r * 0.5) return result(no(`The line crosses ${b.name}`, cost));
  }
  return result(afford(sim, cost));
}

export function buildLift(sim: Sim, type: LiftTypeId, base: Vec2, top: Vec2): Lift | Plan {
  const plan = planLift(sim, type, base, top);
  if (!plan.ok) return plan;
  sim.spend('construction', plan.cost);
  const lift: Lift = {
    id: sim.nextId(), name: liftName(new Set(sim.state.lifts.map((l) => l.name)), sim.rng), type,
    base: { ...base }, top: { ...top }, open: true, condition: 100, travel: 0, broken: 0, windHold: false, queue: [],
    ridesToday: 0, ridesTotal: 0, waitSum: 0, waitCount: 0, lastWait: 0, invested: plan.cost,
  };
  sim.state.lifts.push(lift);
  sim.rebuild();
  checkObjectives(sim);
  return lift;
}

export function liftUpgrades(sim: Sim, lift: Lift): { type: LiftTypeId; plan: Plan }[] {
  const length = dist(lift.base, lift.top);
  const current = LIFT_TYPES[lift.type];
  return LIFT_ORDER.filter((id) => LIFT_TYPES[id].tier > current.tier && current.tier > 0).map((id) => {
    const t = LIFT_TYPES[id];
    const cost = Math.max(1500, liftCost(id, length) - Math.round(liftCost(lift.type, length) * 0.6));
    let plan: Plan;
    if (sim.stars < t.minStars) plan = no(`Needs ${t.minStars} stars`, cost);
    else if (length < t.minLength) plan = no(`This line is too short (${t.minLength} m needed)`, cost);
    else plan = afford(sim, cost);
    return { type: id, plan };
  });
}

export function upgradeLift(sim: Sim, lift: Lift, type: LiftTypeId): Plan {
  const option = liftUpgrades(sim, lift).find((o) => o.type === type);
  if (!option) return no('Not available');
  if (!option.plan.ok) return option.plan;
  sim.spend('construction', option.plan.cost);
  // Riders in the air finish their trip on the new lift.
  for (const g of sim.state.guests) {
    if ((g.state === 'riding' || g.state === 'downloading') && g.liftId === lift.id) g.seat = 0;
  }
  lift.type = type;
  lift.invested += option.plan.cost;
  lift.condition = 100;
  lift.broken = 0;
  sim.rebuild();
  checkObjectives(sim);
  return option.plan;
}

/** The new top for a cursor position: always straight on along the existing line. */
export function extensionTop(sim: Sim, lift: Lift, cursor: Vec2): Vec2 {
  const info = sim.net.lifts.get(lift.id)!;
  const along = (cursor.x - lift.base.x) * info.dir.x + (cursor.z - lift.base.z) * info.dir.z;
  const s = Math.max(info.length, along);
  return { x: lift.base.x + info.dir.x * s, z: lift.base.z + info.dir.z * s };
}

export function planExtension(sim: Sim, lift: Lift, top: Vec2): Plan & { length: number; added: number; vertical: number } {
  const t = LIFT_TYPES[lift.type];
  const length = dist(lift.base, top);
  const added = length - dist(lift.base, lift.top);
  const vertical = sim.height(top) - sim.height(lift.top);
  // New line, plus rebuilding the old top as a midway station.
  const cost = Math.round((t.costPerUnit * added * 1.1 + t.baseCost * 0.3) / 50) * 50;
  const result = (p: Plan) => ({ ...p, length, added, vertical });
  if ((lift.mids?.length ?? 0) >= MAX_MIDWAYS) return result(no(`A lift can have at most ${MAX_MIDWAYS} midway stations`, cost));
  if (added < 40) return result(no('Extend it at least 40 m', cost));
  if (length > t.maxLength) return result(no(`A ${t.name.toLowerCase()} can be at most ${t.maxLength} m. Upgrade it to go further`, cost));
  if (!inBounds(top)) return result(no('Too close to the edge of the map', cost));
  if (vertical < (lift.type === 'carpet' ? 1.5 : 6)) return result(no('The new top must be higher than the old one', cost));
  const limit = lift.type === 'carpet' ? 18 : 38;
  if (slopeAt(sim.terrain, top.x, top.z) > limit) return result(no('New top is on ground that is too steep', cost));
  if (lift.type === 'carpet') {
    for (let f = 0; f <= 1; f += 0.1) {
      if (slopeAt(sim.terrain, lift.top.x + (top.x - lift.top.x) * f, lift.top.z + (top.z - lift.top.z) * f) > 16) return result(no('Too steep for a carpet', cost));
    }
  }
  for (const l of sim.state.lifts) {
    if (l.id !== lift.id && [l.base, ...stationsOf(l)].some((q) => dist(q, top) < 17)) return result(no(`Too close to ${l.name}`, cost));
  }
  for (const b of sim.state.buildings) {
    const r = BUILDING_TYPES[b.type].radius;
    if (dist(b, top) < r + 10) return result(no(`Too close to ${b.name}`, cost));
    if (segmentDistance(b, lift.top, top).d < r * 0.5) return result(no(`The line crosses ${b.name}`, cost));
  }
  return result(afford(sim, cost));
}

export function extendLift(sim: Sim, lift: Lift, top: Vec2): Plan {
  const plan = planExtension(sim, lift, top);
  if (!plan.ok) return plan;
  sim.spend('construction', plan.cost);
  const oldStop = lift.mids?.length ?? 0;
  for (const g of sim.state.guests) {
    if (g.liftId !== lift.id) continue;
    // People already on their way keep the stop they set out for.
    if (g.state === 'riding' || g.state === 'queue') g.stop = Math.min(g.stop ?? oldStop, oldStop);
    if (g.state === 'downloading') g.boardTravel -= plan.added;
  }
  lift.mids = [...(lift.mids ?? []), lift.top];
  lift.top = { x: top.x, z: top.z };
  lift.invested += plan.cost;
  sim.rebuild();
  checkObjectives(sim);
  return plan;
}

export function overhaulCost(lift: Lift): number {
  return Math.round((lift.invested * 0.05 * (1 - lift.condition / 100) + 80) / 10) * 10;
}

export function overhaulLift(sim: Sim, lift: Lift): Plan {
  const plan = afford(sim, overhaulCost(lift));
  if (!plan.ok) return plan;
  sim.spend('repairs', plan.cost);
  lift.condition = 100;
  return plan;
}

export function setLiftOpen(sim: Sim, lift: Lift, open: boolean): void {
  lift.open = open;
  sim.refreshRoutes();
}

// --- Buildings ---------------------------------------------------------------------------------

export function planBuilding(sim: Sim, type: BuildingTypeId, p: Vec2): Plan {
  const t = BUILDING_TYPES[type];
  const tier = t.tiers[0];
  if (sim.stars < tier.minStars) return no(`Needs ${tier.minStars} stars`, tier.cost);
  if (!inBounds(p, 30)) return no('Too close to the edge of the map', tier.cost);
  if (t.valley && dist(p, sim.net.home) > 330) return no('Has to be near the base lodge', tier.cost);
  if (type === 'tubing') {
    const { drop } = tubingLine(sim, p);
    if (drop < 6) return no('Too flat for tubing', tier.cost);
    if (drop > 25) return no('Too steep for tubing', tier.cost);
  } else if (slopeAt(sim.terrain, p.x, p.z, t.radius * 0.8) > t.maxSlope) return no('Ground is too steep', tier.cost);
  for (const b of sim.state.buildings) {
    if (dist(b, p) < BUILDING_TYPES[b.type].radius + t.radius) return no(`Too close to ${b.name}`, tier.cost);
  }
  for (const run of sim.state.runs) {
    const info = sim.net.runs.get(run.id)!;
    if (nearestOnPath(p, info.path).d < run.width / 2 + t.radius * 0.85) return no(`On top of ${run.name}`, tier.cost);
  }
  for (const l of sim.state.lifts) {
    if ([l.base, ...stationsOf(l)].some((q) => dist(q, p) < t.radius + 10)) return no(`Too close to ${l.name}`, tier.cost);
    if (segmentDistance(p, l.base, l.top).d < t.radius * 0.5) return no(`Under the ${l.name} line`, tier.cost);
    if ((l.mids ?? []).some((q) => dist(q, p) < t.radius + 24)) return no(`Blocks the midway line for ${l.name}`, tier.cost);
    const dir = sim.net.lifts.get(l.id)!.dir;
    const back = { x: l.base.x - dir.x * 48, z: l.base.z - dir.z * 48 };
    if (segmentDistance(p, l.base, back).d < t.radius * 0.8 + 5) return no(`Blocks the line for ${l.name}`, tier.cost);
  }
  return afford(sim, tier.cost);
}

export function buildBuilding(sim: Sim, type: BuildingTypeId, p: Vec2, rot: number): Building | Plan {
  const plan = planBuilding(sim, type, p);
  if (!plan.ok) return plan;
  const t = BUILDING_TYPES[type];
  sim.spend('construction', plan.cost);
  const count = sim.state.buildings.filter((b) => b.type === type).length;
  const b: Building = {
    id: sim.nextId(), type, name: count === 0 ? t.name : `${t.name} ${count + 1}`, tier: 0, x: p.x, z: p.z, rot,
    seated: 0, inStalls: 0, visitsToday: 0, turnedAwayToday: 0, soldToday: 0, invested: plan.cost,
  };
  if (type === 'tubing') {
    const { dir } = tubingLine(sim, p);
    b.rot = Math.atan2(dir.x, dir.z);
  }
  if (type === 'battery') b.charge = 0;
  sim.state.buildings.push(b);
  sim.rebuild();
  if (type === 'tubing' && sim.state.phase === 'day' && sim.state.minute < 13 * 60) planTubers(sim);
  checkObjectives(sim);
  return b;
}

export function upgradePlan(sim: Sim, b: Building): Plan | null {
  const next = BUILDING_TYPES[b.type].tiers[b.tier + 1];
  if (!next) return null;
  if (sim.stars < next.minStars) return no(`Needs ${next.minStars} stars`, next.cost);
  return afford(sim, next.cost);
}

export function upgradeBuilding(sim: Sim, b: Building): Plan {
  const plan = upgradePlan(sim, b);
  if (!plan) return no('Fully upgraded');
  if (!plan.ok) return plan;
  sim.spend('construction', plan.cost);
  b.tier++;
  b.invested += plan.cost;
  sim.rebuild();
  checkObjectives(sim);
  return plan;
}

// --- Removal and money -------------------------------------------------------------------------

export function salvage(invested: number): number {
  return Math.round((invested * 0.3) / 10) * 10;
}

export function demolish(sim: Sim, kind: 'lift' | 'run' | 'building' | 'cable', id: number): boolean {
  const s = sim.state;
  if (kind === 'cable') {
    const i = s.powerLines.findIndex((l) => l.id === id);
    if (i < 0) return false;
    sim.earn('construction', salvage(s.powerLines[i].invested));
    s.powerLines.splice(i, 1);
  } else if (kind === 'lift') {
    const i = s.lifts.findIndex((l) => l.id === id);
    if (i < 0) return false;
    sim.earn('construction', salvage(s.lifts[i].invested));
    s.lifts.splice(i, 1);
  } else if (kind === 'run') {
    const i = s.runs.findIndex((r) => r.id === id);
    if (i < 0) return false;
    s.runs.splice(i, 1);
  } else {
    const i = s.buildings.findIndex((b) => b.id === id);
    if (i < 0 || s.buildings[i].type === 'baseLodge') return false;
    sim.earn('construction', salvage(s.buildings[i].invested));
    s.buildings.splice(i, 1);
  }
  sim.rebuild();
  return true;
}

export function borrow(sim: Sim): boolean {
  if (sim.state.loan + LOAN_STEP > sim.loanLimit) return false;
  sim.state.loan += LOAN_STEP;
  sim.state.cash += LOAN_STEP;
  return true;
}

export function repay(sim: Sim): boolean {
  const amount = Math.min(LOAN_STEP, sim.state.loan);
  if (amount <= 0 || sim.state.cash < amount) return false;
  sim.state.loan -= amount;
  sim.state.cash -= amount;
  return true;
}

// --- Route helper ------------------------------------------------------------------------------

/** Cheapest-first search for a path between two points that keeps its grade near a rating's comfort zone. */
export function suggestRoute(sim: Sim, from: Vec2, to: Vec2, rating: Rating): Vec2[] | null {
  const step = 20;
  const ideal = [8, 16, 24, 34][rating];
  const limit = [13, 21, 31, 46][rating];
  const key = (ix: number, iz: number) => ix * 1000 + iz;
  const start = { x: from.x, z: from.z };
  const open: RouteNode[] = [];
  const best = new Map<number, number>();
  const nodes: RouteNode[] = [];
  const h0 = sim.height(start);
  heapPush(open, { ix: 0, iz: 0, x: start.x, z: start.z, y: h0, g: 0, f: dist(start, to), prev: -1, dir: -1 });
  const dirs: [number, number][] = [];
  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) if ((dx || dz) && Math.max(Math.abs(dx), Math.abs(dz)) > 0 && !(dx % 2 === 0 && dz % 2 === 0)) dirs.push([dx, dz]);
  }
  for (let iter = 0; iter < 7000 && open.length > 0; iter++) {
    const cur = heapPop(open);
    const k = key(cur.ix + 200, cur.iz + 200);
    if ((best.get(k) ?? Infinity) < cur.g) continue;
    nodes.push(cur);
    const index = nodes.length - 1;
    if (dist(cur, to) < step * 1.6) {
      const out: Vec2[] = [{ x: to.x, z: to.z }];
      for (let n = cur.prev; n >= 0; n = nodes[n].prev) out.push({ x: nodes[n].x, z: nodes[n].z });
      out.push(start);
      out.reverse();
      return thin(out, 3);
    }
    for (const [dx, dz] of dirs) {
      const x = cur.x + dx * step;
      const z = cur.z + dz * step;
      if (!inBounds({ x, z }, 40)) continue;
      const y = sim.height({ x, z });
      const d = Math.hypot(dx, dz) * step;
      const grade = (Math.atan((cur.y - y) / d) * 180) / Math.PI;
      if (grade < -5) continue;
      const over = Math.max(0, grade - limit);
      const ang = Math.atan2(dz, dx);
      const turn = cur.dir < -0.5 && cur.prev < 0 ? 0 : Math.abs(Math.atan2(Math.sin(ang - cur.dir), Math.cos(ang - cur.dir)));
      let blocked = 0;
      for (const b of sim.state.buildings) if (dist(b, { x, z }) < BUILDING_TYPES[b.type].radius + 22) blocked += 200;
      // Keep clear of lift lines except right at the stations.
      for (const l of sim.state.lifts) {
        if (segmentDistance({ x, z }, l.base, l.top).d < 17 && stationsOf(l).every((q) => dist(q, { x, z }) > 40) && dist(l.base, { x, z }) > 40) blocked += 45;
      }
      const cost = d * (1 + Math.abs(grade - ideal) * 0.045 + over * 0.5 + (grade < 1.5 ? 2.2 : 0)) + turn * 14 + blocked;
      const g = cur.g + cost;
      const nk = key(cur.ix + dx + 200, cur.iz + dz + 200);
      if (g >= (best.get(nk) ?? Infinity)) continue;
      best.set(nk, g);
      heapPush(open, { ix: cur.ix + dx, iz: cur.iz + dz, x, z, y, g, f: g + dist({ x, z }, to) * 1.1, prev: index, dir: ang });
    }
  }
  return null;
}

interface RouteNode {
  ix: number;
  iz: number;
  x: number;
  z: number;
  y: number;
  g: number;
  f: number;
  prev: number;
  dir: number;
}

function heapPush(heap: RouteNode[], node: RouteNode): void {
  heap.push(node);
  let i = heap.length - 1;
  while (i > 0) {
    const up = (i - 1) >> 1;
    if (heap[up].f <= heap[i].f) break;
    [heap[up], heap[i]] = [heap[i], heap[up]];
    i = up;
  }
}

function heapPop(heap: RouteNode[]): RouteNode {
  const top = heap[0];
  const last = heap.pop()!;
  if (heap.length > 0) {
    heap[0] = last;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let m = i;
      if (l < heap.length && heap[l].f < heap[m].f) m = l;
      if (r < heap.length && heap[r].f < heap[m].f) m = r;
      if (m === i) break;
      [heap[m], heap[i]] = [heap[i], heap[m]];
      i = m;
    }
  }
  return top;
}

function thin(points: Vec2[], every: number): Vec2[] {
  const out = points.filter((_, i) => i === 0 || i === points.length - 1 || (i % every === 0 && points.length - 1 - i >= 2));
  return out.map((p) => ({ x: clamp(p.x, -700, 700), z: clamp(p.z, -700, 700) }));
}
