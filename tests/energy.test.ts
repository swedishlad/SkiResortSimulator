import { describe, expect, it } from 'vitest';
import {
  addPark, addSnowmaking, buildBuilding, buildLift, buildRun, demolish, planBuilding, planLift, planRun, suggestRoute, upgradeLift,
} from '../src/sim/actions';
import { BUILDING_TYPES, WILD_DEPTH, type Rating } from '../src/sim/config';
import { addLights, afterDusk, dayEnd, eveningDemand, litRuns } from '../src/sim/evening';
import { dist, type Vec2 } from '../src/sim/geometry';
import { runAppeal } from '../src/sim/guests';
import { BATTERY_RESERVE, buildCable, connect, liftDemand, planCable, runPower, sourceOutput } from '../src/sim/power';
import { loadGame, newGame, serialize, type Sim } from '../src/sim/sim';
import { wearRun, workNight } from '../src/sim/snow';
import { tubingDemand, tubingLine } from '../src/sim/tubing';
import type { Building, Lift, Run } from '../src/sim/types';
import { botBuilding, botRun, playDays } from './bot';

const idle = (): void => {};

function opened(seed = 'alpha'): Sim {
  const sim = newGame(seed);
  sim.state.cash = 1e6;
  expect(botRun(sim, sim.state.lifts[0], 0) || botRun(sim, sim.state.lifts[0], 1)).toBe(true);
  return sim;
}

/** A lift far enough up the mountain that only a cable can reach it. */
function farLift(sim: Sim): Lift {
  const low = sim.state.lifts[0];
  for (const up of [60, 110, 160]) {
    for (let a = -8; a <= 8; a++) {
      const at = { x: low.top.x + 30, z: low.top.z - up };
      const top = { x: at.x + Math.sin(a * 0.16) * 260, z: at.z - Math.cos(a * 0.16) * 260 };
      if (!planLift(sim, 'double', at, top).ok) continue;
      const lift = buildLift(sim, 'double', at, top);
      if (!('reason' in lift) && !sim.power.lift.get(lift.id)?.hasSource) return lift;
    }
  }
  throw new Error('no spot for a far lift');
}

function place(sim: Sim, type: Parameters<typeof buildBuilding>[1], near: Vec2): Building {
  expect(botBuilding(sim, type, near), type).toBe(true);
  return sim.state.buildings[sim.state.buildings.length - 1];
}

describe('electricity', () => {
  it('gives the base lodge enough to run the first lift', () => {
    const sim = opened();
    const lift = sim.state.lifts[0];
    expect(sim.power.lift.get(lift.id)?.hasSource).toBe(true);
    expect(sim.liftRunning(lift)).toBe(true);
    playDays(sim, 1, undefined, idle);
    expect(lift.ridesTotal).toBeGreaterThan(0);
    expect(sim.state.history[0].ledger.energy).toBeLessThan(0);
  });

  it('does not reach a lift up the mountain until a cable does', () => {
    const sim = opened();
    const far = farLift(sim);
    sim.state.minute = 600;
    runPower(sim, 0);
    expect(sim.liftRunning(far)).toBe(false);
    const cash = sim.state.cash;
    expect(connect(sim, { kind: 'lift', id: far.id }).ok).toBe(true);
    expect(sim.state.cash).toBeLessThan(cash);
    expect(sim.liftRunning(far)).toBe(true);
    expect(demolish(sim, 'cable', sim.state.powerLines[0].id)).toBe(true);
    expect(sim.liftRunning(far)).toBe(false);
  });

  it('lets cables join end to end', () => {
    const sim = opened();
    const far = farLift(sim);
    const from = sim.state.lifts[0].base;
    const mid = { x: (from.x + far.base.x) / 2, z: (from.z + far.base.z) / 2 };
    expect('reason' in buildCable(sim, [from, mid])).toBe(false);
    expect(sim.power.lift.get(far.id)?.hasSource).toBe(false);
    expect('reason' in buildCable(sim, [mid, far.base])).toBe(false);
    expect(sim.power.lift.get(far.id)?.hasSource).toBe(true);
  });

  it('refuses cables nobody can pay for', () => {
    const sim = opened();
    const a = sim.state.lifts[0].base;
    sim.state.cash = 5;
    expect(planCable(sim, [a, { x: a.x, z: a.z - 100 }]).reason).toBe('Not enough cash');
    expect(planCable(sim, [a]).ok).toBe(false);
  });

  it('sheds load when a grid is short, and recovers with another source', () => {
    const sim = opened();
    sim.state.reputation = 80;
    sim.state.minute = 600;
    const lift = sim.state.lifts[0];
    expect(upgradeLift(sim, lift, 'express').ok).toBe(true);
    expect(liftDemand(sim, lift)).toBeGreaterThan(sim.state.hookup);
    runPower(sim, 0);
    expect(sim.liftRunning(lift)).toBe(false);
    // Buildings outrank lifts.
    expect(sim.unpowered.has(`b${sim.state.buildings[0].id}`)).toBe(false);
    place(sim, 'substation', sim.net.home);
    expect(sim.liftRunning(lift)).toBe(true);
  });

  it('keeps the base lift on and drops the far one when both cannot run', () => {
    const sim = opened();
    const far = farLift(sim);
    connect(sim, { kind: 'lift', id: far.id });
    const low = sim.state.lifts[0];
    sim.state.hookup = 8 + Math.ceil(liftDemand(sim, low)) + 2;
    sim.rebuild();
    expect(sim.liftRunning(low)).toBe(true);
    expect(sim.liftRunning(far)).toBe(false);
  });

  it('books nobody for a day when no lift can run', () => {
    const sim = opened();
    sim.state.hookup = 9;
    sim.rebuild();
    playDays(sim, 2, undefined, idle);
    expect(sim.state.history[1].guests).toBe(0);
    expect(sim.state.lastThoughts.nowhere ?? 0).toBe(0);
    expect(sim.state.alerts.some((x) => x.text.startsWith('Not enough power'))).toBe(true);
  });

  it('never delivers more than its sources can make', () => {
    const sim = opened();
    for (const t of ['rental', 'school', 'patrol', 'garage', 'bathroom'] as const) place(sim, t, sim.net.home);
    sim.state.reputation = 80;
    upgradeLift(sim, sim.state.lifts[0], 'quad');
    sim.state.minute = 600;
    runPower(sim, 0.1);
    for (const g of sim.power.grids) expect(g.served).toBeLessThanOrEqual(g.capacity + 0.01);
  });

  it('makes wind and sun depend on the weather', () => {
    const sim = opened();
    sim.state.minute = 12 * 60;
    const turbine = place(sim, 'windTurbine', sim.net.home);
    const solar = place(sim, 'solar', sim.net.home);
    sim.state.weather = { kind: 'sunny', temp: -4, wind: 30, snowfall: 0 };
    const breezy = sourceOutput(sim, turbine);
    const bright = sourceOutput(sim, solar);
    sim.state.weather = { kind: 'storm', temp: -4, wind: 3, snowfall: 20 };
    expect(sourceOutput(sim, turbine)).toBeLessThan(breezy);
    expect(sourceOutput(sim, solar)).toBeLessThan(bright * 0.3);
    sim.state.weather.kind = 'sunny';
    sim.state.minute = 20 * 60;
    expect(sourceOutput(sim, solar)).toBeCloseTo(0, 6);
  });

  it('stores spare power and gives it back', () => {
    const sim = opened();
    const battery = place(sim, 'battery', sim.net.home);
    for (let i = 0; i < 2; i++) place(sim, 'windTurbine', sim.net.home);
    sim.state.weather = { kind: 'sunny', temp: -4, wind: 45, snowfall: 0 };
    sim.state.minute = 12 * 60;
    for (let i = 0; i < 20; i++) runPower(sim, 0.25);
    const full = battery.charge!;
    expect(full).toBeGreaterThan(50);
    sim.state.weather.wind = 0;
    for (let i = 0; i < 4; i++) runPower(sim, 0.25);
    expect(battery.charge!).toBeLessThan(full);
    expect(battery.charge!).toBeGreaterThanOrEqual(0);
  });

  it('fills a battery from the grid overnight and uses it the next day', () => {
    const sim = opened();
    const battery = place(sim, 'battery', sim.net.home);
    const store = BUILDING_TYPES.battery.tiers[0].store!;
    sim.state.phase = 'night';
    sim.state.minute = 20 * 60;
    sim.state.ledger.energy = 0;
    for (let i = 0; i < 40; i++) runPower(sim, 0.25);
    expect(battery.charge!).toBeGreaterThan(store * 0.95);
    // Night power is bought at the cheap rate.
    expect(-sim.state.ledger.energy / (store + 40 * 0.25 * 3)).toBeLessThan(0.12);

    const dayCost = (charge: number): number => {
      battery.charge = charge;
      sim.state.phase = 'day';
      sim.state.minute = 10 * 60;
      sim.state.ledger.energy = 0;
      for (let i = 0; i < 8; i++) runPower(sim, 0.25);
      return -sim.state.ledger.energy;
    };
    const empty = dayCost(0);
    const full = dayCost(store);
    expect(empty).toBeGreaterThan(0);
    expect(full).toBeLessThan(empty * 0.5);
    // A share is held back for shortages.
    dayCost(store);
    for (let i = 0; i < 200; i++) runPower(sim, 0.25);
    expect(battery.charge!).toBeGreaterThan(store * (BATTERY_RESERVE - 0.02));
  });

  it('batteries cover a shortage from their reserve', () => {
    const sim = opened();
    const battery = place(sim, 'battery', sim.net.home);
    sim.state.hookup = 1;
    battery.charge = BUILDING_TYPES.battery.tiers[0].store!;
    sim.state.minute = 10 * 60;
    runPower(sim, 0.25);
    const lift = sim.state.lifts[0];
    expect(sim.unpowered.has(`l${lift.id}`)).toBe(false);
    expect(sim.power.lift.get(lift.id)!.from.battery).toBeGreaterThan(0);
  });

  it('free power saves money', () => {
    const cost = (turbines: number): number => {
      const sim = opened();
      for (let i = 0; i < turbines; i++) place(sim, 'windTurbine', sim.net.home);
      sim.state.weather = { kind: 'cloudy', temp: -4, wind: 40, snowfall: 0 };
      sim.state.minute = 600;
      sim.state.ledger.energy = 0;
      for (let i = 0; i < 10; i++) runPower(sim, 0.2);
      return -sim.state.ledger.energy;
    };
    expect(cost(2)).toBeLessThan(cost(0) * 0.2);
  });

  it('makes no snow without a cable along the run', () => {
    const make = (wired: boolean): number => {
      const sim = opened();
      const run = sim.state.runs[0];
      addSnowmaking(sim, run);
      place(sim, 'substation', sim.net.home);
      sim.state.reputation = 60;
      place(sim, 'substation', sim.net.home);
      if (wired) expect(connect(sim, { kind: 'run', id: run.id }).ok).toBe(true);
      else for (const b of sim.state.buildings.slice()) if (b.type === 'substation') demolish(sim, 'building', b.id);
      if (!wired) sim.state.hookup = 1;
      sim.state.weather = { kind: 'cloudy', temp: -8, wind: 8, snowfall: 0 };
      sim.state.forecast = sim.state.forecast.map(() => ({ kind: 'cloudy' as const, temp: -8, wind: 8, snowfall: 0 }));
      run.depth = 30;
      playDays(sim, 1, undefined, idle);
      return run.depth;
    };
    expect(make(true)).toBeGreaterThan(make(false) + 4);
  });

  it('wires up resorts saved before electricity', () => {
    const sim = opened();
    const far = farLift(sim);
    sim.state.runs[0].snowmaking = true;
    const old = JSON.parse(serialize(sim));
    for (const k of ['hookup', 'powerLines', 'energyToday', 'nightSkiing', 'nightPrice', 'eveningToday', 'eveningGuests', 'tubingPrice', 'tubers', 'tubersToday']) delete old[k];
    for (const k of ['energy', 'night', 'tubing']) delete old.ledger[k];
    const copy = loadGame(JSON.stringify(old));
    const cash = copy.state.cash;
    expect(cash).toBe(sim.state.cash);
    copy.state.minute = 600;
    runPower(copy, 0);
    expect(copy.state.lifts.every((l) => copy.liftRunning(l))).toBe(true);
    expect(copy.power.lift.get(far.id)?.hasSource).toBe(true);
    playDays(copy, 2, undefined, idle);
    expect(Number.isFinite(copy.state.cash)).toBe(true);
  });
});

function litResort(): { sim: Sim; run: Run } {
  const sim = opened('gamma');
  const run = sim.state.runs[0];
  place(sim, 'substation', sim.net.home);
  expect(addLights(sim, run).ok).toBe(true);
  connect(sim, { kind: 'run', id: run.id });
  sim.state.nightSkiing = true;
  sim.state.reputation = 65;
  sim.state.satisfaction = 72;
  const fair = { kind: 'sunny' as const, temp: -5, wind: 8, snowfall: 0 };
  sim.state.weather = { ...fair };
  sim.state.forecast = sim.state.forecast.map(() => ({ ...fair }));
  return { sim, run };
}

describe('night skiing', () => {
  it('needs lights, a cable alongside and the switch', () => {
    const sim = opened('gamma');
    const run = sim.state.runs[0];
    sim.state.nightSkiing = true;
    expect(litRuns(sim)).toHaveLength(0);
    expect(eveningDemand(sim)).toBe(0);
    playDays(sim, 1, undefined, idle);
    expect(sim.state.history[0].ledger.night).toBe(0);
    addLights(sim, run);
    if (litRuns(sim).length === 0) connect(sim, { kind: 'run', id: run.id });
    expect(litRuns(sim)).toEqual([run]);
    expect(eveningDemand(sim)).toBeGreaterThan(0);
  });

  it('stays open late, sells evening tickets and then closes', () => {
    const { sim, run } = litResort();
    let latest = 0;
    let skiedInTheDark = 0;
    const day = sim.state.totalDays;
    for (let i = 0; i < 9000 && sim.state.totalDays === day; i++) {
      sim.state.pendingEvent = null;
      sim.step(0.1);
      if (sim.state.phase !== 'day') continue;
      latest = Math.max(latest, sim.state.minute);
      if (afterDusk(sim) && sim.state.minute > 18 * 60) skiedInTheDark += sim.state.guests.filter((g) => g.state === 'skiing' && g.runId === run.id).length;
    }
    const h = sim.state.history[sim.state.history.length - 1];
    expect(latest).toBeGreaterThan(21 * 60);
    expect(h.ledger.night).toBeGreaterThan(0);
    expect(skiedInTheDark).toBeGreaterThan(5);
    expect(sim.state.guests).toHaveLength(0);
    expect(dayEnd(sim)).toBe(18 * 60);
  });

  it('closes unlit runs after dark', () => {
    const { sim, run } = litResort();
    expect(botRun(sim, sim.state.lifts[0], 1) || botRun(sim, sim.state.lifts[0], 2) || botRun(sim, sim.state.lifts[0], 0)).toBe(true);
    const other = sim.state.runs[1];
    sim.state.eveningToday = true;
    sim.state.minute = 18 * 60;
    runPower(sim, 0);
    expect(sim.runOpen(run)).toBe(true);
    expect(sim.runOpen(other)).toBe(false);
  });

  it('goes dark if the power fails', () => {
    const { sim, run } = litResort();
    sim.state.eveningToday = true;
    sim.state.minute = 18 * 60;
    for (const b of sim.state.buildings.slice()) if (b.type === 'substation') demolish(sim, 'building', b.id);
    sim.state.hookup = 9;
    sim.rebuild();
    expect(sim.runOpen(run)).toBe(false);
  });
});

function wildRun(seed = 'gamma'): { sim: Sim; run: Run } {
  for (const s of [seed, 'alpha', 'beta', 'delta', 'epsilon', 'vale']) {
    const sim = opened(s);
    let lift: Lift;
    try {
      lift = farLift(sim);
    } catch {
      continue;
    }
    connect(sim, { kind: 'lift', id: lift.id });
    const dir = sim.net.lifts.get(lift.id)!.dir;
    for (const k of [26, -26, 40, -40]) {
      for (const rating of [3, 2] as Rating[]) {
        const route = suggestRoute(sim, { x: lift.top.x - dir.z * k, z: lift.top.z + dir.x * k }, { x: lift.base.x - dir.z * k, z: lift.base.z + dir.x * k }, rating);
        if (!route || !planRun(sim, route, 34, true).ok) continue;
        const spent = sim.state.ledger.construction;
        const run = buildRun(sim, route, 0, 34, true);
        if ('reason' in run) continue;
        expect(sim.state.ledger.construction).toBe(spent);
        run.depth = 90;
        return { sim, run };
      }
    }
  }
  throw new Error('no wild run possible');
}

describe('off-piste', () => {
  it('is free, at least black, and cannot be groomed, lit or built on', () => {
    const { sim, run } = wildRun();
    expect(run.wild).toBe(true);
    expect(run.rating).toBeGreaterThanOrEqual(2);
    expect(sim.net.runs.get(run.id)!.difficulty).toBeGreaterThanOrEqual(2);
    expect(addPark(sim, run).ok).toBe(false);
    expect(addLights(sim, run).ok).toBe(false);
    run.grooming = 2;
    botBuilding(sim, 'garage', sim.net.home);
    workNight(sim);
    expect(run.groomedLastNight).toBe(false);
  });

  it('is for experts, on fresh snow', () => {
    const { sim, run } = wildRun();
    run.powder = 22;
    const fresh = runAppeal(sim, run, 0.9);
    expect(runAppeal(sim, run, 0.3)).toBe(0);
    run.powder = 0;
    expect(runAppeal(sim, run, 0.9)).toBeLessThan(fresh * 0.25);
  });

  it('gets tracked out, and fills in again when it snows', () => {
    const { sim, run } = wildRun();
    run.powder = 20;
    for (let i = 0; i < 120; i++) wearRun(sim, run.id);
    const tracked = run.powder;
    expect(tracked).toBeLessThan(10);
    sim.state.weather = { kind: 'snow', temp: -8, wind: 5, snowfall: 30 };
    for (let i = 0; i < 400; i++) {
      sim.state.pendingEvent = null;
      sim.step(0.5);
      if (sim.state.phase === 'night') break;
    }
    expect(run.powder).toBeGreaterThan(tracked);
  });

  it('needs a deep base', () => {
    const { sim, run } = wildRun();
    run.depth = WILD_DEPTH - 5;
    expect(sim.runOpen(run)).toBe(false);
    run.depth = WILD_DEPTH + 5;
    expect(sim.runOpen(run)).toBe(true);
  });
});

function tubingResort(): { sim: Sim; hill: Building } {
  for (const seed of ['alpha', 'beta', 'gamma', 'delta']) {
    const sim = opened(seed);
    if (!botBuilding(sim, 'tubing', { x: sim.net.home.x, z: sim.net.home.z - 60 })) continue;
    sim.state.weather = { kind: 'sunny', temp: -5, wind: 8, snowfall: 0 };
    return { sim, hill: sim.state.buildings[sim.state.buildings.length - 1] };
  }
  throw new Error('nowhere for a tubing hill');
}

describe('tubing hill', () => {
  it('fits near the base on most mountains and always faces downhill', () => {
    let found = 0;
    for (const seed of ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'vale', 'k1', 'k2']) {
      const sim = opened(seed);
      if (!botBuilding(sim, 'tubing', { x: sim.net.home.x, z: sim.net.home.z - 60 })) continue;
      found++;
      const b = sim.state.buildings[sim.state.buildings.length - 1];
      expect(tubingLine(sim, b).drop).toBeGreaterThanOrEqual(6);
      expect(dist(b, sim.net.home)).toBeLessThan(331);
    }
    expect(found).toBeGreaterThanOrEqual(6);
  });

  it('is refused on the flat and on cliffs', () => {
    const sim = opened();
    expect(planBuilding(sim, 'tubing', { x: sim.terrain.base.x - 120, z: sim.terrain.base.z + 40 }).ok).toBe(false);
    expect(planBuilding(sim, 'tubing', sim.terrain.summit).ok).toBe(false);
  });

  it('brings visitors who never ski, and earns from them', () => {
    const { sim, hill } = tubingResort();
    expect(tubingDemand(sim)).toBeGreaterThan(3);
    const ids = new Set<number>();
    for (let i = 0; i < 2400 && sim.state.phase === 'day'; i++) {
      sim.state.pendingEvent = null;
      sim.step(0.15);
      for (const g of sim.state.guests) {
        if (g.tubes === undefined) continue;
        ids.add(g.id);
        expect(['skiing', 'queue', 'riding', 'downloading']).not.toContain(g.state);
      }
    }
    expect(ids.size).toBeGreaterThan(3);
    expect(hill.visitsToday).toBeGreaterThan(ids.size);
    expect(sim.state.history[sim.state.history.length - 1].ledger.tubing).toBeGreaterThan(0);
  });

  it('stops without power', () => {
    const { sim, hill } = tubingResort();
    sim.state.minute = 12 * 60;
    sim.state.hookup = 1;
    sim.rebuild();
    expect(sim.unpowered.has(`b${hill.id}`)).toBe(true);
    for (let i = 0; i < 200; i++) sim.step(0.2);
    expect(hill.visitsToday).toBe(0);
  });
});

describe('a resort with everything', () => {
  it('runs for a season and saves mid-evening', () => {
    const { sim } = litResort();
    botBuilding(sim, 'tubing', { x: sim.net.home.x, z: sim.net.home.z - 60 });
    botBuilding(sim, 'windTurbine', sim.net.home);
    botBuilding(sim, 'battery', sim.net.home);
    playDays(sim, 12);
    sim.state.nightSkiing = true;
    for (let i = 0; i < 3000 && !(sim.state.phase === 'day' && sim.state.minute > 18 * 60 + 30); i++) {
      sim.state.pendingEvent = null;
      sim.step(0.2);
      if (sim.state.phase === 'night') break;
    }
    const copy = loadGame(serialize(sim));
    expect(copy.state.eveningToday).toBe(sim.state.eveningToday);
    playDays(copy, 3, undefined, idle);
    expect(Number.isFinite(copy.state.cash)).toBe(true);
    expect(copy.state.guests.every((g) => Number.isFinite(g.x + g.z))).toBe(true);
  });
});
