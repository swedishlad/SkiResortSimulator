import { describe, expect, it } from 'vitest';
import { buildBuilding, buildLift, buildRun, demolish, doorstep, planLift, planRun, suggestRoute } from '../src/sim/actions';
import { BUILDING_TYPES, type BuildingTypeId, type Rating } from '../src/sim/config';
import { dist, type Vec2 } from '../src/sim/geometry';
import { connect } from '../src/sim/power';
import { Sim, loadGame, newGame, serialize } from '../src/sim/sim';
import type { Building, Run } from '../src/sim/types';
import { botRun, playDays } from './bot';

const idle = (): void => {};
const SEEDS = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'vale', 'k1', 'k2'];

const prepared = new Map<string, Sim>();

/** A fresh copy of a resort with one run, reusing the mountain. */
function opened(seed: string): Sim {
  let base = prepared.get(seed);
  if (!base) {
    base = newGame(seed);
    base.state.cash = 1e6;
    base.state.reputation = 70;
    base.state.satisfaction = 72;
    expect(botRun(base, base.state.lifts[0], 0) || botRun(base, base.state.lifts[0], 1)).toBe(true);
    prepared.set(seed, base);
  }
  return new Sim(JSON.parse(serialize(base)), base.terrain);
}

function tryBuild(sim: Sim, type: BuildingTypeId, p: Vec2): Building | null {
  const b = buildBuilding(sim, type, p, 0);
  return 'reason' in b ? null : b;
}

/** A run from the first lift's top to the lodge's doorstep. */
function runTo(sim: Sim, b: Building): Run | null {
  const lift = sim.state.lifts[0];
  const dir = sim.net.lifts.get(lift.id)!.dir;
  for (const k of [24, -24, 38, -38]) {
    const from = { x: lift.top.x - dir.z * k, z: lift.top.z + dir.x * k };
    const to = doorstep(sim, b, from, 22);
    for (const rating of [0, 1, 2] as Rating[]) {
      const route = suggestRoute(sim, from, to, rating);
      if (!route) continue;
      route[route.length - 1] = doorstep(sim, b, route[route.length - 2], 22);
      const plan = planRun(sim, route, 22);
      if (!plan.ok) continue;
      const run = buildRun(sim, route, plan.profile.suggested, 22);
      if (!('reason' in run) && sim.net.runs.get(run.id)!.endLodges.includes(b.id)) return run;
    }
  }
  return null;
}

/** Finds a mountain and a spot where a run can end at a lodge that meets a condition. */
function find(type: BuildingTypeId, spots: (sim: Sim) => Vec2[], want: (sim: Sim, run: Run, b: Building) => boolean): { sim: Sim; run: Run; b: Building } {
  for (const seed of SEEDS) {
    for (const spot of spots(opened(seed))) {
      const sim = opened(seed);
      const b = tryBuild(sim, type, spot);
      const run = b && runTo(sim, b);
      if (b && run && want(sim, run, b)) return { sim, run, b };
    }
  }
  throw new Error(`no mountain offers that for a ${type}`);
}

/** Spots beside the first run, part way down. */
const besideRun = (sim: Sim): Vec2[] => {
  const info = sim.net.runs.get(sim.state.runs[0].id)!;
  const out: Vec2[] = [];
  for (const f of [0.35, 0.45, 0.55, 0.65]) {
    const i = Math.floor(info.path.length * f);
    const a = info.path[i];
    const c = info.path[i + 1];
    const len = dist(a, c) || 1;
    for (const off of [36, -36, 48, -48]) out.push({ x: a.x - ((c.z - a.z) / len) * off, z: a.z + ((c.x - a.x) / len) * off });
  }
  return out;
};

/** Spots well away from everything. */
const farAway = (sim: Sim): Vec2[] => {
  const top = sim.state.lifts[0].top;
  const out: Vec2[] = [];
  for (let a = 0; a < 16; a++) {
    for (const r of [190, 240]) out.push({ x: top.x + Math.cos((a / 16) * 6.283) * r, z: top.z + Math.sin((a / 16) * 6.283) * r });
  }
  return out;
};

describe('ending runs at lodges', () => {
  it('works at the base lodge', () => {
    const sim = opened('alpha');
    const home = sim.net.home;
    expect(planRun(sim, [sim.state.lifts[0].top, { x: home.x - 40, z: home.z - 10 }], 22).endsAt).toBe('base lodge');
  });

  it('works at a mountain lodge beside another run, and guests ski on from it', () => {
    const { sim, run, b } = find('lodge', besideRun, (s, r) => s.net.runs.get(r.id)!.connected && s.net.runs.get(r.id)!.endLifts.length === 0);
    const info = sim.net.runs.get(run.id)!;
    expect(info.endHome).toBe(false);
    expect(info.homeCost).toBeLessThan(Infinity);
    expect(planRun(sim, run.points, run.width).deadEnd).toBeNull();
    const onward = sim.state.runs[0];
    playDays(sim, 4, undefined, idle);
    expect(run.descentsTotal).toBeGreaterThan(0);
    expect(onward.descentsTotal).toBeGreaterThan(0);
    expect(sim.state.satisfaction).toBeGreaterThan(40);
    const copy = loadGame(serialize(sim));
    expect(copy.net.runs.get(run.id)!.endLodges).toContain(b.id);
  });

  it('warns about a lodge with no way on, and opens once a lift is there', () => {
    const { sim, run, b } = find('lodge', farAway, (s, r) => !s.net.runs.get(r.id)!.connected);
    expect(planRun(sim, run.points, run.width).deadEnd).toBe(b.name);
    expect(sim.runOpen(run)).toBe(false);
    playDays(sim, 1, undefined, idle);
    expect(run.descentsTotal).toBe(0);
    let built = false;
    for (let a = 0; a < 24 && !built; a++) {
      const at = { x: b.x + Math.cos((a / 24) * 6.283) * 45, z: b.z + Math.sin((a / 24) * 6.283) * 45 };
      const top = { x: at.x + (sim.state.lifts[0].top.x - at.x) * 0.8, z: at.z + (sim.state.lifts[0].top.z - at.z) * 0.8 };
      if (!planLift(sim, 'double', at, top).ok) continue;
      const lift = buildLift(sim, 'double', at, top);
      if ('reason' in lift) continue;
      connect(sim, { kind: 'lift', id: lift.id });
      built = true;
    }
    expect(built).toBe(true);
    expect(sim.net.runs.get(run.id)!.connected).toBe(true);
  });

  it('works at a hotel', () => {
    const spots = (sim: Sim): Vec2[] => {
      const out: Vec2[] = [];
      for (let a = 0; a < 24; a++) for (const r of [120, 160, 200]) out.push({ x: sim.net.home.x + Math.cos((a / 24) * 6.283) * r, z: sim.net.home.z + Math.sin((a / 24) * 6.283) * r });
      return out;
    };
    const { sim, run, b } = find('hotel', spots, (s, r) => s.net.runs.get(r.id)!.connected && s.net.runs.get(r.id)!.endLifts.length === 0);
    connect(sim, { kind: 'building', id: b.id });
    playDays(sim, 3, undefined, idle);
    expect(run.descentsTotal).toBeGreaterThan(0);
    expect(sim.state.guests.every((g) => Number.isFinite(g.x + g.z))).toBe(true);
  });

  it('pulls a point clicked on the roof out to the door', () => {
    const sim = opened('alpha');
    const lodge = sim.state.buildings[0];
    const p = doorstep(sim, { x: lodge.x + 2, z: lodge.z }, { x: lodge.x, z: lodge.z - 200 }, 22);
    expect(dist(p, lodge)).toBeGreaterThan(BUILDING_TYPES.baseLodge.radius + 22 * 0.3);
    expect(p.z).toBeLessThan(lodge.z);
    expect(doorstep(sim, { x: lodge.x + 90, z: lodge.z }, { x: 0, z: 0 }, 22)).toEqual({ x: lodge.x + 90, z: lodge.z });
  });

  it('closes the run if its lodge is torn down', () => {
    const { sim, run, b } = find('lodge', besideRun, (s, r) => s.net.runs.get(r.id)!.connected && s.net.runs.get(r.id)!.endLifts.length === 0);
    for (let i = 0; i < 120; i++) sim.step(0.5);
    demolish(sim, 'building', b.id);
    expect(sim.net.runs.get(run.id)!.endLodges).toHaveLength(0);
    playDays(sim, 1, undefined, idle);
  });

  it('still merges when a run finishes right on another one', () => {
    const { sim } = find('lodge', besideRun, (s, r) => s.net.runs.get(r.id)!.connected);
    const main = sim.net.runs.get(sim.state.runs[0].id)!;
    const lift = sim.state.lifts[0];
    const onto = main.path[Math.floor(main.path.length * 0.5)];
    expect(planRun(sim, [{ x: lift.top.x + 20, z: lift.top.z }, onto], 22).endsAt).toContain('merges');
  });
});
