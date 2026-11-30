import { describe, expect, it } from 'vitest';
import {
  buildLift, buildRun, demolish, planBuilding, planLift, planRun, setRunRating, suggestRoute, upgradeLift,
} from '../src/sim/actions';
import { RUN_WIDTHS } from '../src/sim/config';
import { demand, fairPrice } from '../src/sim/economy';
import { dist, type Vec2 } from '../src/sim/geometry';
import { difficultyFromDegrees } from '../src/sim/network';
import { loadGame, newGame, serialize, type Sim } from '../src/sim/sim';
import { connect } from '../src/sim/power';
import { workNight } from '../src/sim/snow';
import { botBuilding, botRun, playDays } from './bot';

const idle = (): void => {};

function opened(seed = 'alpha'): Sim {
  const sim = newGame(seed);
  expect(botRun(sim, sim.state.lifts[0], 0) || botRun(sim, sim.state.lifts[0], 1)).toBe(true);
  return sim;
}

/** Adds a double chair above the given spot, in the first legal direction. */
function liftAbove(sim: Sim, at: Vec2, length: number): void {
  const want = sim.state.lifts.length + 1;
  for (let a = -8; a <= 8 && sim.state.lifts.length < want; a++) {
    const top = { x: at.x + Math.sin(a * 0.16) * length, z: at.z - Math.cos(a * 0.16) * length };
    if (planLift(sim, 'double', at, top).ok) buildLift(sim, 'double', at, top);
  }
  expect(sim.state.lifts).toHaveLength(want);
  const lift = sim.state.lifts[want - 1];
  if (!sim.power.lift.get(lift.id)?.hasSource) expect(connect(sim, { kind: 'lift', id: lift.id }).ok).toBe(true);
}

describe('starting out', () => {
  it('begins with one lodge, one single chair and no runs', () => {
    const { state } = newGame('start');
    expect(state.buildings.map((b) => b.type)).toEqual(['baseLodge']);
    expect(state.lifts.map((l) => l.type)).toEqual(['single']);
    expect(state.runs).toEqual([]);
  });

  it('has no guests until there is something to ski', () => {
    const sim = newGame('start');
    expect(demand(sim).total).toBe(0);
    playDays(sim, 1, undefined, idle);
    expect(sim.state.history[0].guests).toBe(0);
  });

  it('can open a first run on every mountain', () => {
    for (let i = 0; i < 10; i++) {
      const sim = newGame(`first-run-${i}`);
      const lift = sim.state.lifts[0];
      expect(botRun(sim, lift, 0) || botRun(sim, lift, 1), sim.state.seed).toBe(true);
      expect(sim.net.runs.get(sim.state.runs[0].id)!.connected).toBe(true);
    }
  });
});

describe('runs', () => {
  it('must start at a lift or run, go downhill, and end somewhere useful', () => {
    const sim = newGame('alpha');
    const { base, top } = sim.state.lifts[0];
    const mid = { x: (base.x + top.x) / 2 + 60, z: (base.z + top.z) / 2 };
    expect(planRun(sim, [{ x: top.x + 300, z: top.z }, base], 22).reason).toContain('Start at');
    expect(planRun(sim, [top, { x: top.x, z: top.z - 80 }], 22).reason).toContain('downhill');
    expect(planRun(sim, [top, mid], 22).reason).toContain('End at');
  });

  it('cost money and are refused without it', () => {
    const sim = newGame('alpha');
    const { base, top } = sim.state.lifts[0];
    const route = suggestRoute(sim, { x: top.x + 20, z: top.z }, { x: base.x + 30, z: base.z }, 0)!;
    sim.state.cash = 10;
    const result = buildRun(sim, route, 0, RUN_WIDTHS[1].width);
    expect('reason' in result && result.reason).toBe('Not enough cash');
    expect(sim.state.runs).toHaveLength(0);
  });

  it('are graded by how steep they really are', () => {
    expect(difficultyFromDegrees(6)).toBeLessThan(1);
    expect(difficultyFromDegrees(16)).toBeGreaterThan(1);
    expect(difficultyFromDegrees(24)).toBeGreaterThan(2);
    expect(difficultyFromDegrees(35)).toBeGreaterThan(3);
  });

  it('hurt more people when the sign understates them', () => {
    const injuryRate = (rating: 0 | 3): number => {
      let hurt = 0;
      let guests = 0;
      for (const seed of ['alpha', 'beta', 'gamma']) {
        const sim = newGame(seed);
        sim.state.cash = 1e6;
        const lift = sim.state.lifts[0];
        liftAbove(sim, { x: lift.top.x + 30, z: lift.top.z }, 360);
        botRun(sim, lift, 0);
        botRun(sim, sim.state.lifts[1], 2);
        for (const r of sim.state.runs) {
          if (sim.net.runs.get(r.id)!.difficulty > 1.6) setRunRating(sim, r, rating);
        }
        playDays(sim, 14, () => {
          sim.state.satisfaction = 65;
          sim.state.reputation = 60;
        }, idle);
        for (const d of sim.state.history) {
          hurt += d.injuries;
          guests += d.guests;
        }
      }
      return hurt / guests;
    };
    expect(injuryRate(0)).toBeGreaterThan(injuryRate(3) * 1.5);
  });
});

describe('lifts', () => {
  it('can be chained: a lift starting at the top of another still leads home', () => {
    const sim = opened('gamma');
    sim.state.cash = 1e6;
    const low = sim.state.lifts[0];
    liftAbove(sim, { x: low.top.x + 34, z: low.top.z + 10 }, 320);
    const high = sim.state.lifts[1];
    expect(botRun(sim, high, 2) || botRun(sim, high, 1) || botRun(sim, high, 3)).toBe(true);
    const run = sim.state.runs[sim.state.runs.length - 1];
    expect(sim.net.runs.get(run.id)!.connected).toBe(true);
    playDays(sim, 3, undefined, idle);
    expect(high.ridesTotal).toBeGreaterThan(0);
  });

  it('upgrade in place and keep their riders', () => {
    const sim = opened();
    sim.state.cash = 1e6;
    for (let i = 0; i < 90; i++) sim.step(1);
    const before = sim.state.guests.length;
    expect(before).toBeGreaterThan(0);
    expect(upgradeLift(sim, sim.state.lifts[0], 'double').ok).toBe(true);
    expect(sim.state.guests).toHaveLength(before);
    playDays(sim, 1, undefined, idle);
  });

  it('can be demolished mid-day without stranding the simulation', () => {
    const sim = opened();
    for (let i = 0; i < 110; i++) sim.step(1);
    demolish(sim, 'lift', sim.state.lifts[0].id);
    playDays(sim, 2, undefined, idle);
    expect(sim.state.guests.every((g) => Number.isFinite(g.x) && Number.isFinite(g.z))).toBe(true);
  });
});

describe('buildings', () => {
  it('cannot overlap runs, lifts or each other', () => {
    const sim = opened();
    const run = sim.net.runs.get(sim.state.runs[0].id)!;
    const mid = run.path[Math.floor(run.path.length / 2)];
    const lodge = sim.state.buildings[0];
    expect(planBuilding(sim, 'bathroom', mid).ok).toBe(false);
    expect(planBuilding(sim, 'bathroom', sim.state.lifts[0].base).ok).toBe(false);
    expect(planBuilding(sim, 'bathroom', { x: lodge.x + 4, z: lodge.z }).ok).toBe(false);
  });

  it('keep valley services near the base', () => {
    const sim = newGame('alpha');
    expect(planBuilding(sim, 'parking', sim.terrain.summit).ok).toBe(false);
  });

  it('snowcats restore the surface overnight', () => {
    const sim = opened();
    sim.state.cash = 1e6;
    const run = sim.state.runs[0];
    run.quality = 30;
    run.grooming = 2;
    workNight(sim);
    expect(run.quality).toBeLessThan(50);
    expect(botBuilding(sim, 'garage', sim.net.home)).toBe(true);
    workNight(sim);
    expect(run.quality).toBeGreaterThan(85);
  });

  it('patrol huts bring more patrollers', () => {
    const sim = opened();
    const before = sim.state.patrollers.length;
    expect(botBuilding(sim, 'patrol', sim.state.lifts[0].top)).toBe(true);
    expect(sim.state.patrollers.length).toBe(before + 2);
  });
});

describe('business', () => {
  it('loses guests as the ticket price climbs', () => {
    const sim = opened();
    sim.state.ticketPrice = Math.round(fairPrice(sim));
    const fair = demand(sim).total;
    sim.state.ticketPrice *= 2;
    expect(demand(sim).total).toBeLessThan(fair * 0.5);
  });

  it('loses guests when they are unhappy', () => {
    const sim = opened();
    sim.state.satisfaction = 70;
    const happy = demand(sim).total;
    sim.state.satisfaction = 25;
    expect(demand(sim).total).toBeLessThan(happy * 0.4);
  });

  it('draws nobody when wind stops every lift', () => {
    const sim = opened();
    for (const l of sim.state.lifts) l.windHold = true;
    expect(demand(sim).total).toBe(0);
  });

  it('explains every dollar in the ledger', () => {
    const sim = opened();
    playDays(sim, 1, undefined, idle);
    const start = sim.state.cash;
    playDays(sim, 1, undefined, idle);
    const day = sim.state.history[sim.state.history.length - 1];
    const booked = Object.values(day.ledger).reduce((a, b) => a + b, 0);
    const since = Object.values(sim.state.ledger).reduce((a, b) => a + b, 0);
    expect(Math.abs(sim.state.cash - start - booked - since)).toBeLessThan(14);
  });

  it('goes bankrupt after too many days overdrawn', () => {
    const sim = newGame('alpha');
    sim.state.cash = -500;
    playDays(sim, 8, undefined, idle);
    expect(sim.state.bankrupt).toBe(true);
  });

  it('rewards a sensible player on many different mountains', () => {
    for (const seed of ['alpha', 'beta', 'gamma', 'delta', 'epsilon']) {
      const sim = newGame(seed);
      const start = sim.netWorth;
      playDays(sim, 45);
      expect(sim.state.bankrupt, seed).toBe(false);
      expect(sim.netWorth, seed).toBeGreaterThan(start * 1.4);
      expect(sim.state.satisfaction, seed).toBeGreaterThan(30);
    }
  });

  it('does not make an idle player rich', () => {
    const sim = opened();
    const start = sim.netWorth;
    playDays(sim, 40, undefined, idle);
    expect(sim.netWorth).toBeLessThan(start * 2.2);
  });
});

describe('saving', () => {
  it('restores the same resort, mid-day, and carries on identically', () => {
    const a = opened('alpha');
    for (let i = 0; i < 100; i++) a.step(1);
    const b = loadGame(serialize(a));
    expect(b.state.guests.length).toBe(a.state.guests.length);
    expect(Array.from(b.terrain.heights)).toEqual(Array.from(a.terrain.heights));
    b.appealTimer = a.appealTimer;
    b.liftAppeal = new Map(a.liftAppeal);
    for (let i = 0; i < 60; i++) {
      a.step(0.5);
      b.step(0.5);
    }
    expect(Math.round(b.state.cash)).toBe(Math.round(a.state.cash));
    expect(b.state.guests.map((g) => g.id)).toEqual(a.state.guests.map((g) => g.id));
  });

  it('keeps every guest on the map', () => {
    const sim = newGame('alpha');
    playDays(sim, 2);
    for (let i = 0; i < 130; i++) sim.step(1);
    for (const g of sim.state.guests) {
      expect(Number.isFinite(g.x + g.z)).toBe(true);
      expect(dist(g, { x: 0, z: 0 })).toBeLessThan(1100);
    }
  });
});
