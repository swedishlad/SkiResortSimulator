import { describe, expect, it } from 'vitest';
import { addPark, demolish, extendLift, extensionTop, planExtension } from '../src/sim/actions';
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

  it('turns the old top into a mid-station whose runs stay open', () => {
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
