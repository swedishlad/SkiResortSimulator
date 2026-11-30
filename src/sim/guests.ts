import {
  BUILDING_RANGE, BUILDING_TYPES, LAST_CHAIR, LIFT_TYPES, RATINGS, WAGES, WALK_RANGE, WALK_SPEED,
} from './config';
import { fairPrice } from './economy';
import { clamp, dist, lerp, smoothstep, type Vec2 } from './geometry';
import { lastChair } from './evening';
import { rideTube, tubingOpen, tuberPlace } from './tubing';
import { allQueues, estimateWait, queueAt, queueSpot, ropeMoves } from './lifts';
import { besideLodge, buildingsNear, costFrom, samplePath } from './network';
import { FEATURES, crashChance, parkPull, parkScore, rideFeatures } from './park';
import { injure, rollInjury } from './safety';
import type { Sim } from './sim';
import { wearRun } from './snow';
import type { Building, Guest, Lift, Run } from './types';

export const THOUGHTS = {
  stash: { text: 'Untouched snow in the trees', good: true },
  trackedOut: { text: 'Off-piste was tracked out', good: false },
  nightRun: { text: 'Skiing under the lights is magic', good: true },
  dark: { text: 'The power went out', good: false },
  tubeFun: { text: 'Tubing was a riot', good: true },
  tubeWait: { text: 'Long waits for a tube', good: false },
  queueLong: { text: 'Long lift lines', good: false },
  gaveUp: { text: 'Left because the lines were hopeless', good: false },
  queueShort: { text: 'No wait at the lifts', good: true },
  tooHard: { text: 'Runs too hard for me', good: false },
  tooEasy: { text: 'Nothing challenging to ski', good: false },
  mislabel: { text: 'Trail signs are misleading', good: false },
  greatRun: { text: 'Fantastic runs', good: true },
  badSnow: { text: 'Scraped-off, icy snow', good: false },
  goodSnow: { text: 'Perfect grooming', good: true },
  powder: { text: 'Deep powder', good: true },
  crowded: { text: 'Crowded slopes', good: false },
  noFood: { text: 'Nowhere to eat', good: false },
  fedWell: { text: 'Good food', good: true },
  foodPrice: { text: 'Overpriced food', good: false },
  lodgeFull: { text: 'No seats in the lodge', good: false },
  noToilet: { text: 'Cannot find a bathroom', good: false },
  toiletLine: { text: 'Bathroom lines', good: false },
  tired: { text: 'Worn out with nowhere to rest', good: false },
  pricey: { text: 'Tickets cost too much', good: false },
  bargain: { text: 'Great value tickets', good: true },
  nowhere: { text: 'Nowhere to ski', good: false },
  liftBroken: { text: 'Stuck on a broken lift', good: false },
  coldLift: { text: 'Slow, freezing chairlift', good: false },
  comfyLift: { text: 'Comfortable lifts', good: true },
  accident: { text: 'Saw someone get hurt', good: false },
  slowRescue: { text: 'Patrol took too long', good: false },
  rescued: { text: 'Patrol was quick and kind', good: true },
  sameRuns: { text: 'Same runs over and over', good: false },
  variety: { text: 'So much variety', good: true },
  bigTrick: { text: 'Landed something huge', good: true },
  emptyPark: { text: 'The terrain park has nothing in it', good: false },
  parkFun: { text: 'The terrain park is a blast', good: true },
  lesson: { text: 'My instructor was great', good: true },
} as const;

export type ThoughtKey = keyof typeof THOUGHTS;

export function think(sim: Sim, g: Guest, key: ThoughtKey, detail?: string): void {
  const text = detail ?? THOUGHTS[key].text;
  if (g.thoughts[g.thoughts.length - 1] === text) return;
  g.thoughts.push(text);
  if (g.thoughts.length > 5) g.thoughts.shift();
  sim.state.thoughtsToday[key] = (sim.state.thoughtsToday[key] ?? 0) + 1;
}

/** The difficulty this guest enjoys most, on the same 0-4 scale as runs. */
export function idealDifficulty(skill: number): number {
  return 0.3 + 3.3 * skill;
}

export function skillLabel(skill: number): string {
  return skill < 0.26 ? 'Beginner' : skill < 0.55 ? 'Intermediate' : skill < 0.8 ? 'Advanced' : 'Expert';
}

export const BANDS = 8;
const bandSkill = (band: number): number => (band + 0.5) / BANDS;

/** How much a guest wants to ski a run, judged by its sign, the snow and how busy it is. */
export function runAppeal(sim: Sim, run: Run, skill: number): number {
  const info = sim.net.runs.get(run.id);
  if (!info || !sim.runOpen(run, info)) return 0;
  const d = run.rating + 0.5 - idealDifficulty(skill);
  const match = d > 0 ? Math.max(0.03, 1 - 0.78 * d) : Math.max(0.12, 1 + 0.3 * d);
  if (run.wild) {
    // Experts only, and only for fresh snow.
    const nerve = smoothstep(0.5, 0.72, skill);
    if (nerve <= 0) return 0;
    return Math.max(0.01, nerve * (0.06 + 1.15 * smoothstep(2, 18, run.powder)) * Math.max(0.35, match));
  }
  const snow = 0.4 + 0.6 * (run.quality / 100);
  const powder = (Math.min(30, run.powder) / 30) * Math.max(0, skill - 0.4) * 0.9;
  const park = parkPull(run, skill);
  const density = info.skiers / Math.max(1, (info.length * run.width) / 1000);
  return Math.max(0.01, match * snow + powder + park - Math.max(0, density - 2.6) * 0.12);
}

/** Everywhere people can get on a lift. */
export function boardingPoints(lift: Lift): { at: number; p: Vec2 }[] {
  return [{ at: -1, p: lift.base }, ...(lift.mids ?? []).map((p, at) => ({ at, p }))];
}

export function refreshAppeal(sim: Sim): void {
  const s = sim.state;
  sim.liftAppeal.clear();
  for (const lift of s.lifts) {
    const info = sim.net.lifts.get(lift.id)!;
    const rows = boardingPoints(lift).map(({ at }) => {
      const ahead = info.stations.slice(at + 1).flatMap((st) => st.runs);
      const row: number[] = [];
      for (let band = 0; band < BANDS; band++) {
        const skill = bandSkill(band);
        const values = ahead.map((id) => runAppeal(sim, sim.runById.get(id)!, skill)).filter((v) => v > 0).sort((a, b) => b - a);
        if (values.length === 0) {
          row.push(0);
          continue;
        }
        const top = values.slice(0, 3);
        const mean = top.reduce((a, b) => a + b, 0) / top.length;
        row.push(values[0] * 0.75 + mean * 0.25 + Math.min(0.15, (info.reach.length - 1) * 0.03));
      }
      return row;
    });
    sim.liftAppeal.set(lift.id, rows);
  }
  // A lift with no runs of its own can still be worth riding to reach another lift.
  for (const lift of s.lifts) {
    const stations = sim.net.lifts.get(lift.id)!.stations;
    for (const { at } of boardingPoints(lift)) {
      const row = sim.liftAppeal.get(lift.id)![at + 1];
      const ahead = stations.slice(at + 1);
      for (const next of s.lifts) {
        if (next.id === lift.id || !sim.liftRunning(next)) continue;
        for (const b of boardingPoints(next)) {
          if (!ahead.some((st) => dist(st.p, b.p) <= WALK_RANGE)) continue;
          const nextRow = sim.liftAppeal.get(next.id)![b.at + 1];
          for (let i = 0; i < BANDS; i++) row[i] = Math.max(row[i], nextRow[i] * 0.86);
        }
      }
    }
  }
}

function appealFor(sim: Sim, lift: Lift, skill: number, at: number): number {
  const row = sim.liftAppeal.get(lift.id)?.[at + 1];
  return row ? row[clamp(Math.floor(skill * BANDS), 0, BANDS - 1)] : 0;
}

// --- Arriving and leaving ----------------------------------------------------------------------

/** Where guests walk in from: the valley road south of the lodge. */
export function entryPoint(sim: Sim): Vec2 {
  const lots = sim.state.buildings.filter((b) => b.type === 'parking');
  const b = sim.terrain.base;
  if (lots.length > 0 && sim.rng.chance(0.75)) {
    const lot = sim.rng.pick(lots);
    return { x: lot.x + sim.rng.range(-8, 8), z: lot.z + sim.rng.range(-8, 8) };
  }
  return { x: b.x + sim.rng.range(-26, 26), z: b.z + 92 };
}

export function spawnGuest(sim: Sim, skill: number, lodger: boolean): Guest {
  const s = sim.state;
  const rng = sim.rng;
  const from = lodger ? hotelDoor(sim) : entryPoint(sim);
  const ratio = s.ticketPrice / fairPrice(sim);
  const g: Guest = {
    id: sim.nextId(), skill, wealth: clamp(0.5 + rng.gauss() * 0.2, 0.05, 1), patience: clamp(0.5 + rng.gauss() * 0.22, 0.05, 1),
    jacket: Math.floor(rng.next() * 8), lodger, lesson: false, happy: 60 + clamp((1 - ratio) * 30, -20, 10) + rng.gauss() * 4,
    energy: 1, hunger: rng.range(0, 0.35), bladder: rng.range(0, 0.4), state: 'walking', goal: 'ski',
    x: from.x, z: from.z, y: 0, heading: 0, tx: from.x, tz: from.z, arrive: { kind: 'hub' }, liftId: -1, runId: -1,
    s: 0, seat: 0, boardTravel: 0, phase: rng.range(0, 6), timer: 0, waited: 0, cooldown: 0, returnRun: -1, returnS: 0,
    buildingId: -1, use: 'ticket', laps: 0, leaveAt: clamp(15 * 60 + rng.gauss() * 50, 12.5 * 60, LAST_CHAIR + 5), recent: [],
    lastBranch: -1, thoughts: [], severity: 0,
  };
  if (ratio > 1.3 && rng.chance((ratio - 1.2) * 0.9)) think(sim, g, 'pricey');
  else if (ratio < 0.72 && rng.chance(0.35)) think(sim, g, 'bargain');
  const lodge = s.buildings.find((b) => b.type === 'baseLodge')!;
  walkTo(g, lodge, { kind: 'building', id: lodge.id, use: 'ticket' }, 8);
  s.guests.push(g);
  sim.guestById.set(g.id, g);
  return g;
}

function hotelDoor(sim: Sim): Vec2 {
  const hotels = sim.state.buildings.filter((b) => b.type === 'hotel');
  return hotels.length > 0 ? { ...sim.rng.pick(hotels) } : entryPoint(sim);
}

export function removeGuest(sim: Sim, g: Guest, counted = true): void {
  const s = sim.state;
  if (counted) {
    s.happySum += clamp(g.happy, 0, 100);
    s.happyCount++;
  }
  leaveBuilding(sim, g);
  if (g.state === 'queue') {
    dropFromLine(sim, g);
  }
  sim.guestById.delete(g.id);
  const i = s.guests.indexOf(g);
  if (i >= 0) s.guests.splice(i, 1);
}

function leaveBuilding(sim: Sim, g: Guest): void {
  if (g.state !== 'inside') return;
  const b = sim.state.buildings.find((x) => x.id === g.buildingId);
  if (!b) return;
  if (g.use === 'toilet') b.inStalls = Math.max(0, b.inStalls - 1);
  else if (g.use !== 'ticket') b.seated = Math.max(0, b.seated - 1);
}

/** After demolition, anyone attached to something that no longer exists picks a new plan. */
export function rehomeLostGuests(sim: Sim): void {
  for (const g of sim.state.guests) {
    const lostLift = (g.state === 'queue' || g.state === 'riding' || g.state === 'downloading') && !sim.liftById.has(g.liftId);
    const lostRun = g.state === 'skiing' && !sim.net.runs.has(g.runId);
    const lostBuilding = (g.state === 'inside' || g.state === 'tubing') && !sim.state.buildings.some((b) => b.id === g.buildingId);
    if (g.returnRun >= 0 && !sim.net.runs.has(g.returnRun)) g.returnRun = -1;
    if (!lostLift && !lostRun && !lostBuilding) continue;
    g.state = 'walking';
    g.returnRun = -1;
    g.timer = 0;
    walkTo(g, sim.net.home, { kind: 'hub' }, 10);
  }
  for (const lift of sim.state.lifts) {
    lift.queue = lift.queue.filter((id) => sim.guestById.get(id)?.state === 'queue');
    lift.midQueues = lift.midQueues?.map((q) => q.filter((id) => sim.guestById.get(id)?.state === 'queue'));
  }
}

// --- Movement ----------------------------------------------------------------------------------

function walkTo(g: Guest, p: Vec2, arrive: Guest['arrive'], stopShort = 0): void {
  g.state = 'walking';
  const d = dist(g, p);
  const f = d > stopShort + 1 ? (d - stopShort) / d : 1;
  g.tx = g.x + (p.x - g.x) * f;
  g.tz = g.z + (p.z - g.z) * f;
  g.arrive = arrive;
}

function dropFromLine(sim: Sim, g: Guest): void {
  const lift = sim.liftById.get(g.liftId);
  if (!lift) return;
  for (const q of allQueues(lift)) {
    const i = q.indexOf(g.id);
    if (i >= 0) q.splice(i, 1);
  }
}

export function leaveQueue(sim: Sim, g: Guest): void {
  dropFromLine(sim, g);
  g.waited = 0;
  decide(sim, g, -1);
}

function startRun(sim: Sim, g: Guest, runId: number, s: number): void {
  g.state = 'skiing';
  g.runId = runId;
  g.s = s;
  g.lastBranch = -1;
  g.hit = undefined;
  g.air = 0;
  g.phase = sim.rng.range(0, 6);
}

/** Chooses what to do next at any spot where walking is possible. atLift is the lift just ridden, or -1. */
export function decide(sim: Sim, g: Guest, atLift: number): void {
  const s = sim.state;
  const here: Vec2 = { x: g.x, z: g.z };
  const home = sim.net.home;
  const atHome = dist(here, home) <= WALK_RANGE + 40;
  if (s.minute >= g.leaveAt || g.happy < 10 || g.energy < 0.06) g.goal = 'home';
  if (s.minute > lastChair(sim)) g.goal = 'home';

  if (g.goal === 'home') {
    const hotel = s.buildings.find((b) => b.type === 'hotel' && besideLodge(b, here, 60));
    if (g.tubes !== undefined) {
      walkTo(g, entryPoint(sim), { kind: 'exit' }, 2);
    } else if (hotel) {
      // Ski-in, ski-out; day visitors stroll down the valley road to their cars.
      walkTo(g, g.lodger ? hotel : entryPoint(sim), { kind: 'exit' }, 2);
    } else if (atHome) {
      const exit = entryPoint(sim);
      walkTo(g, g.lodger ? hotelDoor(sim) : exit, { kind: 'exit' }, 2);
    } else {
      routeHome(sim, g, atLift);
    }
    return;
  }

  if (g.cooldown <= 0 && visitNearby(sim, g, here)) return;
  if (g.tubes !== undefined) {
    tubeNext(sim, g);
    return;
  }
  if (g.goal === 'base') {
    if (atHome) g.goal = 'ski';
    else {
      routeHome(sim, g, atLift);
      return;
    }
  }

  let bestScore = -Infinity;
  let act: (() => void) | null = null;
  for (const lift of s.lifts) {
    for (const st of sim.net.lifts.get(lift.id)!.stations) {
      if (dist(st.p, here) > (atLift >= 0 ? 60 : WALK_RANGE)) continue;
      for (const id of st.runs) {
        const run = sim.runById.get(id)!;
        const a = runAppeal(sim, run, g.skill);
        if (a <= 0) continue;
        const seen = g.recent.filter((r) => r === id).length;
        // Skiing on is the natural choice just after a ride; after a run, riding again is just as tempting.
        const score = a * 3 - seen * 0.22 + sim.rng.gauss() * 0.3 + (atLift >= 0 ? 0.4 : 0.05) - Math.min(1.2, (lineBelow(sim, id) / (14 + 22 * g.patience)) * 0.6);
        if (score > bestScore) {
          bestScore = score;
          const first = sim.net.runs.get(id)!.path[0];
          act = () => walkTo(g, first, { kind: 'run', id, s: 0 });
        }
      }
    }
    if (lift.id === atLift || !sim.liftRunning(lift)) continue;
    for (const b of boardingPoints(lift)) {
      const d = dist(b.p, here);
      if (d > WALK_RANGE + (atHome && b.at < 0 ? 60 : 0)) continue;
      const appeal = appealFor(sim, lift, g.skill, b.at);
      if (appeal <= 0) continue;
      const wait = estimateWait(lift, b.at) / (14 + 22 * g.patience);
      const info = sim.net.lifts.get(lift.id)!;
      const ride = (info.length - (b.at < 0 ? 0 : info.stations[b.at].s)) / LIFT_TYPES[lift.type].speed;
      const stale = g.liftId === lift.id ? 0.14 : 0;
      const score = appeal * 3 - wait - ride / 150 - d / 140 - stale + sim.rng.gauss() * 0.3 - (atLift >= 0 ? 0.3 : 0);
      if (score > bestScore) {
        bestScore = score;
        act = () => walkTo(g, queueSpot(sim, lift, queueAt(lift, b.at).length, b.at), { kind: 'lift', id: lift.id, at: b.at });
      }
    }
  }
  for (const join of passingRuns(sim, here)) {
    const run = sim.runById.get(join.id)!;
    const a = runAppeal(sim, run, g.skill);
    if (a <= 0) continue;
    const seen = g.recent.filter((r) => r === join.id).length;
    const score = a * 3 - seen * 0.22 + sim.rng.gauss() * 0.3 - Math.min(1.2, (lineBelow(sim, join.id) / (14 + 22 * g.patience)) * 0.6);
    if (score > bestScore) {
      bestScore = score;
      act = () => walkTo(g, join.p, { kind: 'run', id: join.id, s: join.s });
    }
  }
  if (act && bestScore > -3.2) {
    act();
    return;
  }
  if (!act && dist(here, home) > 60 && s.buildings.some((b) => b.type === 'hotel' && besideLodge(b, here, 60))) {
    // Nothing to ride from the hotel itself: walk along to the base.
    walkTo(g, home, { kind: 'hub' }, 14);
    return;
  }
  // Either nothing is open, or every line is hopeless.
  g.happy -= act ? 14 : 10;
  think(sim, g, act ? 'gaveUp' : 'nowhere');
  g.goal = 'home';
  if (atHome) walkTo(g, entryPoint(sim), { kind: 'exit' }, 2);
  else routeHome(sim, g, atLift);
}

/** Runs that can be joined part way down from a lodge at this spot. */
function passingRuns(sim: Sim, here: Vec2): { id: number; s: number; p: Vec2 }[] {
  const beside = sim.state.buildings.filter((b) => besideLodge(b, here, 60)).map((b) => b.id);
  if (beside.length === 0) return [];
  const out: { id: number; s: number; p: Vec2 }[] = [];
  for (const info of sim.net.runs.values()) {
    const pass = info.passes.find((p) => beside.includes(p.buildingId));
    if (pass && info.connected) out.push({ id: info.id, s: pass.s, p: samplePath(info.path, pass.s) });
  }
  return out;
}

/** The shortest wait, in seconds, at the lifts a run leads to. */
function lineBelow(sim: Sim, runId: number): number {
  let info = sim.net.runs.get(runId);
  for (let hop = 0; hop < 4 && info?.endRun; hop++) info = sim.net.runs.get(info.endRun.id);
  if (!info) return 0;
  let best = Infinity;
  for (const id of info.endLifts) best = Math.min(best, estimateWait(sim.liftById.get(id)!));
  for (const m of info.endMids) best = Math.min(best, estimateWait(sim.liftById.get(m.lift)!, m.station));
  if (info.endLodges.length > 0) {
    const last = info.path[info.path.length - 1];
    for (const l of sim.state.lifts) if (dist(l.base, last) <= WALK_RANGE) best = Math.min(best, estimateWait(l));
  }
  return Number.isFinite(best) ? best : 0;
}

/** Picks where to get off a lift that stops at more than one place. */
function chooseStation(sim: Sim, g: Guest, lift: Lift, at: number): number {
  const stations = sim.net.lifts.get(lift.id)!.stations;
  let best = stations.length - 1;
  if (at + 1 >= best) return best;
  let bestScore = -Infinity;
  stations.forEach((st, i) => {
    if (i <= at) return;
    let score: number;
    if (g.goal !== 'ski') {
      score = -st.cost - st.s / 10;
    } else {
      let appeal = 0;
      for (const id of st.runs) appeal = Math.max(appeal, runAppeal(sim, sim.runById.get(id)!, g.skill));
      for (const next of sim.state.lifts) {
        if (next.id === lift.id || !sim.liftRunning(next)) continue;
        for (const b of boardingPoints(next)) {
          if (dist(st.p, b.p) <= WALK_RANGE) appeal = Math.max(appeal, appealFor(sim, next, g.skill, b.at) * 0.86);
        }
      }
      score = appeal > 0 ? appeal * 3 + sim.rng.gauss() * 0.35 : -100 + i;
    }
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

/** Tubers go round again until their slides run out. */
function tubeNext(sim: Sim, g: Guest): void {
  const hills = sim.state.buildings.filter((b) => b.type === 'tubing' && tubingOpen(sim, b));
  if (hills.length === 0 || (g.tubes ?? 0) <= 0) {
    if (hills.length === 0 && (g.tubes ?? 0) > 0) {
      g.happy -= 14;
      think(sim, g, 'dark');
    }
    g.goal = 'home';
    walkTo(g, entryPoint(sim), { kind: 'exit' }, 2);
    return;
  }
  const b = hills.sort((p, q) => dist(p, g) - dist(q, g))[0];
  const door = tuberPlace(b, { ...g, seat: -1 });
  walkTo(g, door, { kind: 'tubing', id: b.id });
}

/** Takes the next step on the quickest way back to the base. */
function routeHome(sim: Sim, g: Guest, atLift: number): void {
  const here: Vec2 = { x: g.x, z: g.z };
  let best = Infinity;
  let act: (() => void) | null = null;
  for (const lift of sim.state.lifts) {
    const info = sim.net.lifts.get(lift.id)!;
    for (const st of info.stations) {
      const toTop = dist(st.p, here);
      if (toTop > WALK_RANGE) continue;
      for (const id of st.runs) {
        const run = sim.net.runs.get(id)!;
        // Tired guests still avoid terrain far beyond them if there is any other way.
        const scare = Math.max(0, sim.runById.get(id)!.rating + 0.5 - idealDifficulty(g.skill) - 0.4) * 40;
        const cost = toTop / 9 + run.homeCost + scare;
        if (cost < best) {
          best = cost;
          act = () => walkTo(g, run.path[0], { kind: 'run', id, s: 0 });
        }
      }
    }
    if (lift.id === atLift) {
      const along = Math.min(info.length, dist(lift.base, here));
      const cost = along / LIFT_TYPES[lift.type].speed + 55 + info.baseCost;
      if (cost < best) {
        best = cost;
        act = () => {
          g.state = 'downloading';
          g.liftId = lift.id;
          g.boardTravel = lift.travel - (info.length - along);
          g.seat = 0;
        };
      }
    }
    if (lift.id === atLift || !sim.liftRunning(lift)) continue;
    for (const b of boardingPoints(lift)) {
      const d = dist(b.p, here);
      if (d > WALK_RANGE) continue;
      const from = b.at < 0 ? 0 : info.stations[b.at].s;
      let onward = b.at < 0 ? info.baseCost : Infinity;
      if (b.at >= 0) {
        for (const st of info.stations.slice(b.at + 1)) onward = Math.min(onward, (st.s - from) / LIFT_TYPES[lift.type].speed + 12 + st.cost);
      }
      const cost = d / 9 + onward;
      if (cost < best) {
        best = cost;
        act = () => walkTo(g, queueSpot(sim, lift, queueAt(lift, b.at).length, b.at), { kind: 'lift', id: lift.id, at: b.at });
      }
    }
  }
  for (const join of passingRuns(sim, here)) {
    const cost = dist(join.p, here) / 9 + costFrom(sim.net.runs.get(join.id)!, join.s);
    if (cost < best) {
      best = cost;
      act = () => walkTo(g, join.p, { kind: 'run', id: join.id, s: join.s });
    }
  }
  if (act && Number.isFinite(best)) act();
  else walkTo(g, sim.net.home, { kind: 'hub' }, 12);
}

// --- Needs -------------------------------------------------------------------------------------

function capacity(b: Building): { seats: number; stalls: number } {
  const t = BUILDING_TYPES[b.type].tiers[b.tier];
  return { seats: t.seats ?? 0, stalls: t.stalls ?? 0 };
}

function need(g: Guest): 'toilet' | 'food' | 'rest' | null {
  if (g.bladder > 0.66) return 'toilet';
  if (g.hunger > 0.62) return 'food';
  if (g.energy < 0.34) return 'rest';
  return null;
}

/** Heads into a building nearby if the guest needs one. */
function visitNearby(sim: Sim, g: Guest, here: Vec2): boolean {
  const want = need(g);
  if (!want) return false;
  const options = buildingsNear(sim.state, here, BUILDING_RANGE).filter((b) => {
    const c = capacity(b);
    return want === 'toilet' ? c.stalls > 0 : c.seats > 0;
  });
  if (options.length === 0) {
    const desperate = want === 'toilet' ? g.bladder > 0.85 : want === 'food' ? g.hunger > 0.85 : g.energy < 0.2;
    if (desperate && g.goal === 'ski') {
      g.happy -= 2.5;
      think(sim, g, want === 'toilet' ? 'noToilet' : want === 'food' ? 'noFood' : 'tired');
      g.goal = 'base';
      g.cooldown = 8;
    }
    return false;
  }
  options.sort((a, b) => load(a, want) - load(b, want) || dist(a, here) - dist(b, here));
  const b = options[0];
  walkTo(g, b, { kind: 'building', id: b.id, use: want }, BUILDING_TYPES[b.type].radius * 0.6);
  return true;
}

function load(b: Building, want: 'toilet' | 'food' | 'rest'): number {
  const c = capacity(b);
  return want === 'toilet' ? b.inStalls / c.stalls : b.seated / c.seats;
}

function enterBuilding(sim: Sim, g: Guest, b: Building, use: Guest['use']): void {
  const s = sim.state;
  const c = capacity(b);
  const service = WAGES[s.wages].service;
  if ((use === 'food' || use === 'rest') && sim.unpowered.has(`b${b.id}`)) return refuse(sim, g, b, 'dark', 4);
  if (use === 'toilet' && b.inStalls >= c.stalls) return refuse(sim, g, b, 'toiletLine', 4);
  if ((use === 'food' || use === 'rest') && b.seated >= c.seats) return refuse(sim, g, b, 'lodgeFull', 5);
  g.state = 'inside';
  g.buildingId = b.id;
  g.use = use;
  if (use === 'ticket') {
    g.timer = 1.2;
    return;
  }
  b.visitsToday++;
  if (use === 'toilet') {
    b.inStalls++;
    g.timer = 3.5 / service;
  } else {
    b.seated++;
    g.timer = (use === 'food' ? 13 : 7) / service;
    if (use === 'food') {
      const tier = b.type === 'lodge' ? b.tier + 1 : b.tier;
      const worth = 10 + tier * 3.5 + g.wealth * 9;
      const price = s.foodPrice * (b.type === 'lodge' ? 1.15 : 1);
      if (price > worth * 1.35) {
        g.happy -= 4;
        think(sim, g, 'foodPrice');
        sim.earn('food', price * 0.3);
        b.soldToday += price * 0.3;
      } else {
        // Ingredients eat a third of the bill.
        const bill = price * (0.8 + g.wealth * 0.6) * 0.67;
        sim.earn('food', bill);
        b.soldToday += bill;
        g.happy += price > worth ? -1 : 2.5 + tier * 0.5;
        if (price <= worth * 0.9 && sim.rng.chance(0.25)) think(sim, g, 'fedWell');
        if (price > worth * 1.12) think(sim, g, 'foodPrice');
      }
    }
  }
}

function refuse(sim: Sim, g: Guest, b: Building, key: ThoughtKey, penalty: number): void {
  b.turnedAwayToday++;
  g.happy -= penalty;
  g.cooldown = 14;
  think(sim, g, key);
  leaveDoor(sim, g);
}

function leaveDoor(sim: Sim, g: Guest): void {
  if (g.returnRun >= 0 && sim.net.runs.has(g.returnRun)) {
    const id = g.returnRun;
    const at = g.returnS;
    g.returnRun = -1;
    const p = samplePath(sim.net.runs.get(id)!.path, at);
    walkTo(g, p, { kind: 'run', id, s: at });
    return;
  }
  decide(sim, g, -1);
}

// --- Per-frame update --------------------------------------------------------------------------

export function stepGuests(sim: Sim, dt: number): void {
  const s = sim.state;
  sim.appealTimer -= dt;
  if (sim.appealTimer <= 0) {
    sim.appealTimer = 2;
    refreshAppeal(sim);
  }
  for (const info of sim.net.runs.values()) info.skiers = 0;
  for (const g of s.guests) {
    if (g.state === 'skiing') {
      const info = sim.net.runs.get(g.runId);
      if (info) info.skiers++;
    }
  }
  for (const lift of s.lifts) {
    allQueues(lift).forEach((queue, line) => {
      for (let i = 0; i < queue.length; i++) {
        const g = sim.guestById.get(queue[i]);
        if (!g) continue;
        const p = queueSpot(sim, lift, i, line - 1);
        const k = Math.min(1, dt * 4);
        g.x += (p.x - g.x) * k;
        g.z += (p.z - g.z) * k;
        g.heading = Math.atan2(lift.top.x - g.x, lift.top.z - g.z);
      }
    });
  }
  // Iterate over a copy: guests leave during the loop.
  for (const g of s.guests.slice()) stepGuest(sim, g, dt);
}

function stepGuest(sim: Sim, g: Guest, dt: number): void {
  if (g.state === 'injured' || g.state === 'rescued') return;
  const s = sim.state;
  g.hunger = Math.min(1, g.hunger + dt * 0.0056);
  g.bladder = Math.min(1, g.bladder + dt * 0.0052);
  g.cooldown = Math.max(0, g.cooldown - dt);
  const cold = Math.max(0, -s.weather.temp - 6) * 0.00012;
  if (g.state !== 'inside') g.energy = Math.max(0, g.energy - dt * (0.0022 + cold + (g.state === 'skiing' ? 0.0028 : 0)));
  if (g.hunger > 0.92) g.happy -= dt * 0.22;
  if (g.bladder > 0.95) g.happy -= dt * 0.25;
  g.happy = clamp(g.happy, 0, 100);

  switch (g.state) {
    case 'walking': {
      const dx = g.tx - g.x;
      const dz = g.tz - g.z;
      const d = Math.hypot(dx, dz);
      const move = WALK_SPEED * dt;
      if (d <= move) {
        g.x = g.tx;
        g.z = g.tz;
        arriveAt(sim, g);
      } else {
        g.x += (dx / d) * move;
        g.z += (dz / d) * move;
        g.heading = Math.atan2(dx, dz);
      }
      break;
    }
    case 'queue': {
      g.waited += dt;
      const limit = 12 + 26 * g.patience;
      if (g.waited > limit) {
        g.happy -= dt * 0.5;
        if (g.waited > limit * 1.15 && g.waited - dt <= limit * 1.15) think(sim, g, 'queueLong', `Long line at ${sim.liftById.get(g.liftId)?.name ?? 'the lift'}`);
      }
      break;
    }
    case 'riding': {
      const lift = sim.liftById.get(g.liftId)!;
      const info = sim.net.lifts.get(g.liftId)!;
      const stop = info.stations[Math.min(g.stop ?? 99, info.stations.length - 1)];
      const along = Math.min(stop.s, Math.max(0, lift.travel - g.boardTravel));
      g.x = lift.base.x + info.dir.x * along;
      g.z = lift.base.z + info.dir.z * along;
      g.heading = Math.atan2(info.dir.x, info.dir.z);
      if (!ropeMoves(sim, lift)) {
        g.happy -= dt * 0.35;
        if (sim.rng.chance(dt * 0.05)) think(sim, g, 'liftBroken');
      }
      if (along >= stop.s) {
        const comfort = LIFT_TYPES[lift.type].comfort;
        g.happy += (comfort - 0.5) * 1.6;
        if (comfort < 0.55 && s.weather.temp < -8 && sim.rng.chance(0.2)) think(sim, g, 'coldLift');
        if (comfort > 0.85 && sim.rng.chance(0.1)) think(sim, g, 'comfyLift');
        decide(sim, g, lift.id);
      }
      break;
    }
    case 'downloading': {
      const lift = sim.liftById.get(g.liftId)!;
      const info = sim.net.lifts.get(g.liftId)!;
      const along = Math.max(0, info.length - (lift.travel - g.boardTravel));
      g.x = lift.base.x + info.dir.x * along;
      g.z = lift.base.z + info.dir.z * along;
      g.heading = Math.atan2(-info.dir.x, -info.dir.z);
      if (along <= 0) {
        g.happy -= 4;
        decide(sim, g, -1);
      }
      break;
    }
    case 'skiing':
      ski(sim, g, dt);
      break;
    case 'tubing': {
      const b = s.buildings.find((x) => x.id === g.buildingId);
      const result = b ? rideTube(sim, g, b, dt) : 'shut';
      if (result === 'riding') break;
      if (result === 'done') {
        g.tubes = (g.tubes ?? 1) - 1;
        g.laps++;
        g.happy += 3.2;
        if (sim.rng.chance(0.15)) think(sim, g, 'tubeFun');
        if (b) b.visitsToday++;
      }
      if (g.waited > 14) think(sim, g, 'tubeWait');
      g.state = 'walking';
      decide(sim, g, -1);
      break;
    }
    case 'inside': {
      g.timer -= dt;
      if (g.timer > 0) break;
      const use = g.use;
      leaveBuilding(sim, g);
      if (use === 'toilet') g.bladder = 0;
      if (use === 'food') {
        g.hunger = 0;
        g.energy = Math.min(1, g.energy + 0.3);
      }
      if (use === 'rest') g.energy = Math.min(1, g.energy + 0.38);
      g.state = 'walking';
      leaveDoor(sim, g);
      break;
    }
  }
}

function arriveAt(sim: Sim, g: Guest): void {
  const a = g.arrive;
  switch (a.kind) {
    case 'exit':
      removeGuest(sim, g);
      return;
    case 'hub':
      decide(sim, g, -1);
      return;
    case 'lift': {
      const lift = sim.liftById.get(a.id);
      if (!lift || !sim.liftRunning(lift) || a.at >= (lift.mids?.length ?? 0)) return decide(sim, g, -1);
      // Lines that grew while walking over send the impatient elsewhere, once.
      g.state = 'queue';
      g.liftId = lift.id;
      g.boardAt = a.at;
      g.stop = chooseStation(sim, g, lift, a.at);
      g.waited = 0;
      queueAt(lift, a.at).push(g.id);
      return;
    }
    case 'run':
      if (!sim.net.runs.has(a.id)) return decide(sim, g, -1);
      startRun(sim, g, a.id, a.s);
      return;
    case 'tubing': {
      const b = sim.state.buildings.find((x) => x.id === a.id);
      if (!b || !tubingOpen(sim, b)) return decide(sim, g, -1);
      g.state = 'tubing';
      g.buildingId = b.id;
      g.seat = -1;
      g.s = 0;
      g.waited = 0;
      return;
    }
    case 'building': {
      const b = sim.state.buildings.find((x) => x.id === a.id);
      if (!b) return decide(sim, g, -1);
      enterBuilding(sim, g, b, a.use);
    }
  }
}

function ski(sim: Sim, g: Guest, dt: number): void {
  const info = sim.net.runs.get(g.runId)!;
  const run = sim.runById.get(g.runId)!;
  const at = samplePath(info.path, g.s);
  const ideal = idealDifficulty(g.skill);
  const over = info.difficulty - ideal;
  const density = info.skiers / Math.max(1, (info.length * run.width) / 1000);
  let speed = 15 + 18 * g.skill + clamp(at.grade, 0, 35) * 0.4;
  if (over > 0.4) speed *= Math.max(0.5, 1 - (over - 0.4) * 0.35);
  speed *= 1 - Math.min(0.35, Math.max(0, density - 2) * 0.06);
  const prev = g.s;
  g.s += speed * dt;
  g.phase += dt * (2 + g.skill * 1.1);
  const sway = Math.sin(g.phase);
  const lane = (((g.id * 37) % 100) / 100 - 0.5) * run.width * 0.36;
  const fade = clamp(Math.min(g.s, info.length - g.s) / 14, 0, 1);
  let offset = (sway * run.width * (0.24 - 0.08 * g.skill) + lane) * fade;
  const ride = rideFeatures(sim, g, run, prev);
  g.air = 0;
  if (ride) {
    offset = lerp(offset, ride.off, ride.pull);
    g.air = ride.air * ride.pull;
  }
  g.x = at.x - at.dz * offset;
  g.z = at.z + at.dx * offset;
  const turn = Math.cos(g.phase) * 0.75 * fade * (ride ? 1 - ride.pull * 0.85 : 1);
  g.heading = Math.atan2(at.dx - at.dz * turn, at.dz + at.dx * turn);

  if (ride?.landed) {
    if (sim.rng.chance(crashChance(ride.landed, g.skill, run.quality))) {
      g.hit = undefined;
      g.air = 0;
      injure(sim, g, run, info);
      return;
    }
    const type = FEATURES[ride.landed.type];
    g.happy += Math.min(1.4, type.fun * 0.4);
    if (type.fun >= 3 && sim.rng.chance(0.12)) think(sim, g, 'bigTrick', `Landed the ${type.name.toLowerCase()} on ${run.name}`);
  }
  if (rollInjury(sim, g, run, info, over, density, dt)) return;

  for (const stop of info.stops) {
    if (stop.s > prev && stop.s <= g.s && g.goal === 'ski' && g.cooldown <= 0) {
      const want = need(g);
      const b = sim.state.buildings.find((x) => x.id === stop.buildingId);
      if (!want || !b) continue;
      const c = capacity(b);
      if (want === 'toilet' ? c.stalls === 0 : c.seats === 0) continue;
      g.returnRun = run.id;
      g.returnS = stop.s + 4;
      walkTo(g, b, { kind: 'building', id: b.id, use: want }, BUILDING_TYPES[b.type].radius * 0.6);
      return;
    }
  }
  for (const branch of info.branches) {
    if (branch.s <= prev || branch.s > g.s || g.lastBranch === branch.runId) continue;
    const other = sim.runById.get(branch.runId);
    const otherInfo = sim.net.runs.get(branch.runId);
    if (!other || !otherInfo || !sim.runOpen(other, otherInfo)) continue;
    g.lastBranch = branch.runId;
    let take: boolean;
    if (g.goal === 'home' || g.goal === 'base') {
      take = otherInfo.homeCost < info.homeCost - branch.s / 28 - 1;
    } else {
      const a = runAppeal(sim, other, g.skill) - g.recent.filter((r) => r === other.id).length * 0.08;
      const b = Math.max(0.05, runAppeal(sim, run, g.skill));
      take = sim.rng.gauss() * 0.22 + a > b - 0.02;
    }
    if (take) {
      finishRun(sim, g, run, g.s / info.length);
      startRun(sim, g, other.id, 0);
      return;
    }
  }
  if (g.s >= info.length) {
    const last = info.path[info.path.length - 1];
    g.x = last.x;
    g.z = last.z;
    finishRun(sim, g, run, 1);
    if (info.endRun && sim.net.runs.has(info.endRun.id)) startRun(sim, g, info.endRun.id, info.endRun.s);
    else decide(sim, g, -1);
  }
}

/** Scores the descent. share is how much of the run was skied. */
function finishRun(sim: Sim, g: Guest, run: Run, share: number): void {
  const info = sim.net.runs.get(run.id)!;
  wearRun(sim, run.id);
  run.descentsToday++;
  run.descentsTotal++;
  g.laps++;
  const d = info.difficulty - idealDifficulty(g.skill);
  let fun = d > 0 ? 1 - 0.75 * Math.max(0, d - 0.25) : 1 - 0.26 * Math.max(0, -d - 0.35);
  const q = run.quality / 100;
  const powder = (Math.min(30, run.powder) / 30) * Math.max(0, g.skill - 0.4);
  if (run.wild) {
    const fresh = smoothstep(2, 18, run.powder);
    fun *= 0.28 + 0.95 * fresh;
    if (fresh > 0.6 && sim.rng.chance(0.35)) think(sim, g, 'stash', `Found untouched snow in ${run.name}`);
    else if (fresh < 0.15 && sim.rng.chance(0.4)) think(sim, g, 'trackedOut', `${run.name} is tracked out`);
  } else fun *= 0.42 + 0.62 * Math.pow(q, 0.8);
  fun += powder * 0.7;
  if (run.lights && sim.state.eveningToday && sim.state.minute > 17 * 60) {
    fun += 0.06;
    if (sim.rng.chance(0.08)) think(sim, g, 'nightRun');
  }
  const density = info.skiers / Math.max(1, (info.length * run.width) / 1000);
  fun -= Math.max(0, density - 2.4) * 0.07;
  if (run.park && g.skill > 0.35) {
    const score = parkScore(run);
    fun += parkPull(run, g.skill) * 0.6;
    if (score > 0.4 && sim.rng.chance(0.12)) think(sim, g, 'parkFun');
    else if (score < 0.05 && sim.rng.chance(0.12)) think(sim, g, 'emptyPark');
  }
  const seen = g.recent.filter((r) => r === run.id).length;
  fun -= Math.min(0.24, seen * 0.06);
  fun += Math.min(0.1, (info.length - 250) / 4500);
  if (sim.state.weather.kind === 'sunny') fun += 0.04;
  if (sim.state.weather.kind === 'fog' || sim.state.weather.kind === 'storm') fun -= 0.1;
  fun = clamp(fun, 0, 1.12);
  g.happy += (fun * 100 - g.happy) * 0.14 * clamp(share, 0.3, 1);
  run.enjoySum += clamp(fun, 0, 1);
  run.enjoyCount++;
  g.recent.push(run.id);
  if (g.recent.length > 6) g.recent.shift();

  const signGap = info.difficulty - (run.rating + 0.5);
  if (d > 0.75) {
    if (signGap > 0.7) {
      g.happy -= 4;
      think(sim, g, 'mislabel', `${run.name} is much harder than its ${RATINGS[run.rating].short.toLowerCase()} sign`);
    } else if (sim.rng.chance(0.5)) think(sim, g, 'tooHard', `${run.name} was too hard for me`);
  } else if (d < -1.4 && sim.rng.chance(0.18)) think(sim, g, 'tooEasy');
  else if (powder > 0.25 && sim.rng.chance(0.4)) think(sim, g, 'powder');
  else if (q < 0.4 && sim.rng.chance(0.35)) think(sim, g, 'badSnow', `${run.name} is scraped and icy`);
  else if (density > 4 && sim.rng.chance(0.3)) think(sim, g, 'crowded', `${run.name} is packed`);
  else if (fun > 0.86 && sim.rng.chance(0.22)) think(sim, g, 'greatRun', `Loved ${run.name}`);
  else if (q > 0.9 && run.groomedLastNight && sim.rng.chance(0.06)) think(sim, g, 'goodSnow');
  if (seen >= 4 && sim.rng.chance(0.14)) think(sim, g, 'sameRuns');
  if (g.recent.length >= 5 && new Set(g.recent).size >= 5 && sim.rng.chance(0.2)) think(sim, g, 'variety');
}
