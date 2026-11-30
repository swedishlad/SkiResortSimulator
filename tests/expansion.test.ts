import { describe, expect, it } from 'vitest';
import { addPark, buildRun, demolish, extendLift, extensionTop, planExtension, planRun, suggestRoute, upgradeLift } from '../src/sim/actions';
import { LIFT_TYPES } from '../src/sim/config';
import { dist, type Vec2 } from '../src/sim/geometry';
import { runAppeal } from '../src/sim/guests';
import { FEATURE_ORDER, addFeature, crashChance, parkScore, planFeature, removeFeature, snapFeature } from '../src/sim/park';
import { loadGame, newGame, serialize, type Sim } from '../src/sim/sim';
import type { Lift, Run } from '../src/sim/types';
import { botRun, playDays } from './bot';

const idle = (): void => {};

function opened(seed = 'alpha'): Sim {
  const sim = newGame(seed);
  sim.state.cash = 1e6;
  expect(botRun(sim, sim.state.lifts[0], 0) || botRun(sim, sim.state.lifts[0], 1)).toBe(true);
  return sim;
}

/** The furthest legal new top within the lift's limit. */
function furthest(sim: Sim, lift: Lift): Vec2 | null {
  const info = sim.net.lifts.get(lift.id)!;
  for (let s = LIFT_TYPES[lift.type].maxLength - 2; s > info.length + 40; s -= 8) {
    const top = { x: lift.base.x + info.dir.x * s, z: lift.base.z + info.dir.z * s };
    if (planExtension(sim, lift, top).ok) return top;
  }
  return null;
}

function extendable(): { sim: Sim; top: Vec2 } {
  for (const seed of ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'vale']) {
    const sim = opened(seed);
    const top = furthest(sim, sim.state.lifts[0]);
    if (top) return { sim, top };
  }
  throw new Error('no mountain allows an extension');
}

/** A lift with a run from its new top that ends at the midway, so people can lap the upper half. */
function midwayLap(): { sim: Sim; lift: Lift; upper: Run } {
  for (const seed of ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'vale', 'k1', 'k2']) {
    const sim = opened(seed);
    const lift = sim.state.lifts[0];
    const top = furthest(sim, lift);
    if (!top || !extendLift(sim, lift, top).ok) continue;
    const dir = sim.net.lifts.get(lift.id)!.dir;
    const mid = lift.mids![0];
    for (const k of [24, -24, 34, -34]) {
      const from = { x: top.x - dir.z * k + dir.x * 6, z: top.z + dir.x * k + dir.z * 6 };
      const to = { x: mid.x - dir.z * k, z: mid.z + dir.x * k };
      for (const rating of [0, 1, 2, 3] as const) {
        const route = suggestRoute(sim, from, to, rating);
        if (!route || !planRun(sim, route, 22).ok) continue;
        const run = buildRun(sim, route, planRun(sim, route, 22).profile.suggested, 22);
        if ('reason' in run) continue;
        sim.state.reputation = 75;
        sim.state.satisfaction = 75;
        return { sim, lift, upper: run };
      }
    }
  }
  throw new Error('no mountain allowed a midway lap');
}

describe('extending a lift', () => {
  it('is possible on most starter lifts', () => {
    const seeds = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'vale'];
    const ok = seeds.filter((s) => {
      const sim = opened(s);
      return furthest(sim, sim.state.lifts[0]) !== null;
    });
    expect(ok.length).toBeGreaterThanOrEqual(4);
  });

  it('keeps the line straight whatever the cursor does', () => {
    const { sim, top } = extendable();
    const lift = sim.state.lifts[0];
    const got = extensionTop(sim, lift, { x: top.x + 70, z: top.z });
    const dir = sim.net.lifts.get(lift.id)!.dir;
    const cross = (got.x - lift.base.x) * dir.z - (got.z - lift.base.z) * dir.x;
    expect(Math.abs(cross)).toBeLessThan(1e-6);
  });

  it('turns the old top into a midway station whose runs stay open', () => {
    const { sim, top } = extendable();
    const lift = sim.state.lifts[0];
    const oldTop = { ...lift.top };
    const cash = sim.state.cash;
    expect(extendLift(sim, lift, top).ok).toBe(true);
    expect(sim.state.cash).toBeLessThan(cash);
    expect(lift.mids).toEqual([oldTop]);
    const info = sim.net.lifts.get(lift.id)!;
    expect(info.stations).toHaveLength(2);
    expect(info.stations[0].runs).toContain(sim.state.runs[0].id);
    expect(sim.net.runs.get(sim.state.runs[0].id)!.connected).toBe(true);
    playDays(sim, 2, undefined, idle);
    expect(sim.state.runs[0].descentsTotal).toBeGreaterThan(0);
  });

  it('sends guests to whichever station has something for them', () => {
    const { sim, top } = extendable();
    const lift = sim.state.lifts[0];
    extendLift(sim, lift, top);
    const low = sim.state.runs[0];
    // Draw from the new top only.
    const before = sim.state.runs.length;
    expect(botRun(sim, lift, 1) || botRun(sim, lift, 2) || botRun(sim, lift, 3)).toBe(true);
    const high = sim.state.runs[before];
    expect(sim.net.lifts.get(lift.id)!.stations[1].runs).toContain(high.id);
    playDays(sim, 6, undefined, idle);
    expect(low.descentsTotal).toBeGreaterThan(0);
    expect(high.descentsTotal).toBeGreaterThan(0);
  });

  it('lets skiers get on at the midway as well as off', () => {
    const { sim, lift, upper } = midwayLap();
    expect(sim.net.runs.get(upper.id)!.endMids).toHaveLength(1);
    expect(sim.net.runs.get(upper.id)!.connected).toBe(true);
    let waited = 0;
    let boardedMidway = 0;
    const seen = new Set<number>();
    for (let d = 0; d < 3; d++) {
      for (let i = 0; i < 1400; i++) {
        sim.state.pendingEvent = null;
        sim.step(0.2);
        waited = Math.max(waited, lift.midQueues?.[0]?.length ?? 0);
        for (const g of sim.state.guests) {
          if (g.state === 'riding' && g.boardAt === 0 && !seen.has(g.id)) {
            seen.add(g.id);
            boardedMidway++;
            // They join above the bottom and always ride to something higher.
            const s = dist(g, lift.base);
            expect(s).toBeGreaterThan(sim.net.lifts.get(lift.id)!.stations[0].s - 6);
            expect(g.stop).toBeGreaterThan(0);
          }
        }
      }
    }
    expect(boardedMidway).toBeGreaterThan(5);
    expect(waited).toBeGreaterThan(0);
  });

  it('never seats more people on a chair than it has seats, and starves neither line', () => {
    const { sim, lift } = midwayLap();
    const spacing = LIFT_TYPES[lift.type].spacing;
    const seats = LIFT_TYPES[lift.type].seats;
    const from = { bottom: 0, midway: 0 };
    // Crowd both lines and watch who gets on.
    playDays(sim, 1, undefined, idle);
    for (let i = 0; i < 90; i++) sim.step(1);
    const crowd = sim.state.guests.filter((g) => g.state !== 'riding').slice(0, 40);
    expect(crowd.length).toBeGreaterThan(12);
    lift.queue = [];
    lift.midQueues = [[]];
    crowd.forEach((g, i) => {
      g.state = 'queue';
      g.goal = 'ski';
      g.liftId = lift.id;
      g.boardAt = i % 2 ? 0 : -1;
      g.stop = 1;
      g.waited = 0;
      (i % 2 ? lift.midQueues![0] : lift.queue).push(g.id);
    });
    const counted = new Set<number>();
    for (let i = 0; i < 250; i++) {
      sim.step(0.1);
      const chairs = new Map<number, number>();
      for (const g of sim.state.guests) {
        if (g.state !== 'riding') continue;
        const k = Math.round(g.boardTravel / spacing);
        chairs.set(k, (chairs.get(k) ?? 0) + 1);
        if (crowd.includes(g) && !counted.has(g.id)) {
          counted.add(g.id);
          from[g.boardAt === 0 ? 'midway' : 'bottom']++;
        }
      }
      for (const n of chairs.values()) expect(n).toBeLessThanOrEqual(seats);
    }
    expect(from.bottom).toBeGreaterThan(2);
    expect(from.midway).toBeGreaterThan(2);
  });

  it('stops at two midway stations', () => {
    for (const seed of ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'vale']) {
      const sim = opened(seed);
      sim.state.reputation = 100;
      const lift = sim.state.lifts[0];
      expect(upgradeLift(sim, lift, 'quad').ok).toBe(true);
      const dir = sim.net.lifts.get(lift.id)!.dir;
      const next = (added: number): Vec2 => ({ x: lift.top.x + dir.x * added, z: lift.top.z + dir.z * added });
      const grow = (): boolean => [48, 60, 75, 90, 110, 130].some((a) => extendLift(sim, lift, next(a)).ok);
      if (!grow() || !grow()) continue;
      expect(lift.mids).toHaveLength(2);
      expect(planExtension(sim, lift, next(60)).reason).toContain('at most 2 midway');
      playDays(sim, 2, undefined, idle);
      expect(loadGame(serialize(sim)).state.lifts[0].mids).toHaveLength(2);
      return;
    }
    throw new Error('no mountain allowed two extensions');
  });

  it('works with people on the chairs, and survives a save', () => {
    const { sim, top } = extendable();
    for (let i = 0; i < 95; i++) sim.step(1);
    expect(sim.state.guests.length).toBeGreaterThan(0);
    extendLift(sim, sim.state.lifts[0], top);
    for (let i = 0; i < 20; i++) sim.step(1);
    const copy = loadGame(serialize(sim));
    expect(copy.net.lifts.get(copy.state.lifts[0].id)!.stations).toHaveLength(2);
    for (let i = 0; i < 20; i++) copy.step(1);
    expect(copy.state.guests.every((g) => Number.isFinite(g.x + g.z))).toBe(true);
    demolish(copy, 'lift', copy.state.lifts[0].id);
    playDays(copy, 1, undefined, idle);
  });

  it('refuses lines that are too short, too long or unaffordable', () => {
    const { sim, top } = extendable();
    const lift = sim.state.lifts[0];
    const dir = sim.net.lifts.get(lift.id)!.dir;
    expect(planExtension(sim, lift, { x: lift.top.x + dir.x * 10, z: lift.top.z + dir.z * 10 }).reason).toContain('at least');
    const far = LIFT_TYPES[lift.type].maxLength + 30;
    expect(planExtension(sim, lift, { x: lift.base.x + dir.x * far, z: lift.base.z + dir.z * far }).reason).toContain('at most');
    sim.state.cash = 10;
    expect(planExtension(sim, lift, top).reason).toBe('Not enough cash');
    expect(dist(lift.base, top)).toBeGreaterThan(sim.net.lifts.get(lift.id)!.length);
  });
});

function park(): { sim: Sim; run: Run; length: number } {
  const sim = opened();
  const run = sim.state.runs[0];
  expect(addPark(sim, run).ok).toBe(true);
  return { sim, run, length: sim.net.runs.get(run.id)!.length };
}

/** First legal position for a feature, scanning down the run. */
function place(sim: Sim, run: Run, type: (typeof FEATURE_ORDER)[number]): boolean {
  const length = sim.net.runs.get(run.id)!.length;
  for (let s = 15; s < length - 10; s += 3) {
    const off = snapFeature(run, type, 0);
    if (planFeature(sim, run, type, s, off).ok) return addFeature(sim, run, type, s, off, 0).ok;
  }
  return false;
}

describe('terrain parks', () => {
  it('start empty and can hold rails, jumps and a half pipe', () => {
    const { sim, run } = park();
    expect(run.features).toEqual([]);
    expect(parkScore(run)).toBe(0);
    const cash = sim.state.cash;
    expect(place(sim, run, 'halfpipe')).toBe(true);
    expect(place(sim, run, 'rail')).toBe(true);
    expect(place(sim, run, 'kicker')).toBe(true);
    expect(run.features).toHaveLength(3);
    expect(sim.state.cash).toBeLessThan(cash - 14000);
    expect(parkScore(run)).toBeGreaterThan(0.5);
  });

  it('only accept features on a park run, inside its edges and apart from each other', () => {
    const { sim, run, length } = park();
    expect(planFeature(sim, run, 'rail', 2, 0).ok).toBe(false);
    expect(planFeature(sim, run, 'rail', length - 2, 0).ok).toBe(false);
    expect(planFeature(sim, run, 'rail', 100, run.width).ok).toBe(false);
    addFeature(sim, run, 'rail', 100, 0, 0);
    expect(planFeature(sim, run, 'box', 104, 0).reason).toContain('Too close');
    expect(planFeature(sim, run, 'box', 100, run.width / 2 - 2).ok).toBe(true);
    run.park = false;
    expect(planFeature(sim, run, 'rail', 160, 0).ok).toBe(false);
  });

  it('reward variety over repeats', () => {
    const { run } = park();
    const list = (types: string[]) => types.map((type, id) => ({ id, type, s: 0, off: 0, rot: 0 })) as NonNullable<Run['features']>;
    const same = parkScore({ ...run, features: list(['rail', 'rail', 'rail', 'rail']) });
    const mixed = parkScore({ ...run, features: list(['rail', 'kink', 'rainbow', 'kicker']) });
    expect(mixed).toBeGreaterThan(same);
  });

  it('draw skilled guests and leave beginners cold', () => {
    const { sim, run } = park();
    const keen = runAppeal(sim, run, 0.6);
    const novice = runAppeal(sim, run, 0.1);
    for (const t of FEATURE_ORDER) place(sim, run, t);
    expect(runAppeal(sim, run, 0.6)).toBeGreaterThan(keen + 0.1);
    expect(runAppeal(sim, run, 0.1)).toBeCloseTo(novice, 5);
  });

  it('are ridden: guests leave the ground, stay on the run and come back down', () => {
    const { sim, run } = park();
    for (const t of FEATURE_ORDER) place(sim, run, t);
    let flew = 0;
    let highest = 0;
    for (let d = 0; d < 3; d++) {
      for (let i = 0; i < 1400; i++) {
        sim.step(0.2);
        for (const g of sim.state.guests) {
          if (g.state !== 'skiing') continue;
          const air = g.air ?? 0;
          expect(air).toBeGreaterThanOrEqual(0);
          expect(air).toBeLessThan(16);
          if (air > 1) flew++;
          highest = Math.max(highest, air);
        }
        if (sim.state.pendingEvent) sim.state.pendingEvent = null;
      }
    }
    expect(flew).toBeGreaterThan(20);
    expect(highest).toBeGreaterThan(3);
  });

  it('are riskier for those who are not ready', () => {
    const pipe = { id: 1, type: 'halfpipe' as const, s: 0, off: 0, rot: 0 };
    expect(crashChance(pipe, 0.4, 90)).toBeGreaterThan(crashChance(pipe, 0.9, 90) * 1.5);
  });

  it('can have features removed for part of the price', () => {
    const { sim, run } = park();
    place(sim, run, 'box');
    const cash = sim.state.cash;
    expect(removeFeature(sim, run, run.features![0].id)).toBe(105);
    expect(sim.state.cash).toBe(cash + 105);
    expect(run.features).toHaveLength(0);
  });

  it('from old saves are furnished instead of left bare', () => {
    const { sim, run } = park();
    delete run.features;
    const copy = loadGame(serialize(sim));
    expect(copy.state.runs[0].features!.length).toBeGreaterThan(0);
  });
});
