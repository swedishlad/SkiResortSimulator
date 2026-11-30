import {
  buildBuilding, buildLift, buildRun, liftUpgrades, overhaulCost, overhaulLift, planLift, planRun, suggestRoute,
  upgradeBuilding, upgradeLift, upgradePlan,
} from '../src/sim/actions';
import type { BuildingTypeId, LiftTypeId, Rating } from '../src/sim/config';
import { fairPrice } from '../src/sim/economy';
import { resolveEvent } from '../src/sim/events';
import { dist, type Vec2 } from '../src/sim/geometry';
import { buildingDemand, connect, peakDemand } from '../src/sim/power';
import type { Sim } from '../src/sim/sim';
import type { Lift } from '../src/sim/types';

const ok = (r: object): boolean => !('reason' in r);

/** Draws a legal run from a lift top, trying several routes. */
export function botRun(sim: Sim, lift: Lift, want: Rating): boolean {
  const targets: Vec2[] = [
    ...sim.state.lifts.map((l) => ({ x: l.base.x - 24, z: l.base.z + 8 })),
    ...sim.state.lifts.map((l) => ({ x: l.base.x + 24, z: l.base.z + 8 })),
  ].filter((p) => sim.height(p) < sim.height(lift.top) - 12);
  targets.sort((a, b) => dist(a, lift.base) - dist(b, lift.base));
  for (const side of [1, -1, 0]) {
    const dir = sim.net.lifts.get(lift.id)!.dir;
    const from = {
      x: lift.top.x - dir.z * 22 * side + dir.x * 8,
      z: lift.top.z + dir.x * 22 * side + dir.z * 8,
    };
    for (const to of targets.slice(0, 4)) {
      const route = suggestRoute(sim, from, to, want);
      if (!route) continue;
      const plan = planRun(sim, route, 22);
      if (!plan.ok) continue;
      if (sim.state.runs.some((r) => dist(r.points[1], route[1]) < 24)) continue;
      return ok(buildRun(sim, route, plan.profile.suggested, 22));
    }
  }
  return false;
}

export function botBuilding(sim: Sim, type: BuildingTypeId, near: Vec2): boolean {
  for (let r = 34; r < 260; r += 14) {
    for (let a = 0; a < 16; a++) {
      const p = { x: near.x + Math.cos((a / 16) * 6.283) * r, z: near.z + Math.sin((a / 16) * 6.283) * r };
      if (ok(buildBuilding(sim, type, p, 0))) return true;
    }
  }
  return false;
}

export function botLift(sim: Sim, type: LiftTypeId): boolean {
  const anchors: Vec2[] = [...sim.state.lifts.map((l) => l.top), sim.state.lifts[0].base];
  let best: { base: Vec2; top: Vec2; v: number } | null = null;
  for (const a of anchors) {
    for (let k = -5; k <= 5; k++) {
      const ang = Math.atan2(sim.terrain.summit.x - a.x, -(sim.terrain.summit.z - a.z)) + k * 0.16;
      const base = { x: a.x + Math.cos(k) * 34, z: a.z + 22 };
      for (const len of [220, 300, 400]) {
        const top = { x: base.x + Math.sin(ang) * len, z: base.z - Math.cos(ang) * len };
        const plan = planLift(sim, type, base, top);
        if (!plan.ok) continue;
        if (sim.state.lifts.some((l) => dist(l.top, top) < 110)) continue;
        const v = plan.vertical / plan.cost + sim.rng.next() * 0.0003;
        if (!best || v > best.v) best = { base, top, v };
      }
    }
  }
  if (!best) return false;
  const built = buildLift(sim, type, best.base, best.top);
  if ('reason' in built) return false;
  if (!sim.power.lift.get(built.id)?.hasSource) connect(sim, { kind: 'lift', id: built.id });
  return true;
}

/** Keeps everything wired and buys utility power ahead of need. */
export function botPower(sim: Sim): void {
  const s = sim.state;
  for (const l of s.lifts) if (!sim.power.lift.get(l.id)?.hasSource) connect(sim, { kind: 'lift', id: l.id });
  for (const b of s.buildings) {
    if (buildingDemand(b) > 0 && !sim.power.building.get(b.id)?.hasSource) connect(sim, { kind: 'building', id: b.id });
  }
  const stations = s.buildings.filter((b) => b.type === 'substation');
  const supply = s.hookup + stations.reduce((a, b) => a + [100, 320, 1000][b.tier], 0);
  if (peakDemand(sim) < supply * 0.9) return;
  for (const b of stations) if (upgradePlan(sim, b)?.ok && upgradeBuilding(sim, b).ok) return;
  botBuilding(sim, 'substation', sim.net.home);
}

/** A plain, sensible player. Not clever; if it thrives, people will too. */
export function botMorning(sim: Sim, reserve = 3500): void {
  const s = sim.state;
  if (s.pendingEvent) resolveEvent(sim, 0);
  s.seasonSummary = null;
  if (s.runs.length === 0) {
    if (!botRun(sim, s.lifts[0], 0) && !botRun(sim, s.lifts[0], 1)) throw new Error(`no first run on ${s.seed}`);
  }
  s.ticketPrice = Math.round(fairPrice(sim) * 1.02);
  botPower(sim);
  const home = sim.net.home;
  const count = (t: BuildingTypeId) => s.buildings.filter((b) => b.type === t).length;
  for (const l of s.lifts) if (l.condition < 60 && s.cash > overhaulCost(l) + 1000) overhaulLift(sim, l);

  for (let guard = 0; guard < 4; guard++) {
    if (guard > 0) botPower(sim);
    const budget = s.cash - reserve - s.lifts.length * 600;
    if (budget < 2400) return;
    const last = s.history[s.history.length - 1];
    const guests = last?.guests ?? 0;
    const lifts = s.lifts;
    const newest = lifts[lifts.length - 1];
    const wait = Math.max(0, ...lifts.map((l) => l.lastWait));
    const lodge = s.buildings[0];
    const wish: [boolean, () => boolean][] = [
      [s.runs.length < 2, () => botRun(sim, lifts[0], 1)],
      [count('bathroom') < 1, () => botBuilding(sim, 'bathroom', home)],
      [count('garage') < 1, () => botBuilding(sim, 'garage', home)],
      [count('patrol') < 1, () => botBuilding(sim, 'patrol', lifts[0].top)],
      [count('rental') < 1, () => botBuilding(sim, 'rental', home)],
      [
        wait > 12,
        () => {
          const worst = lifts.slice().sort((a, b) => b.lastWait - a.lastWait)[0];
          const up = liftUpgrades(sim, worst).find((o) => o.plan.cost < s.cash - 1500 && o.plan.ok);
          return !!up && upgradeLift(sim, worst, up.type).ok;
        },
      ],
      [
        guests > 40 * (lodge.tier + 1) ** 1.6,
        () => {
          const p = upgradePlan(sim, lodge);
          return !!p?.ok && p.cost < budget && upgradeBuilding(sim, lodge).ok;
        },
      ],
      [!!last && last.turnedAway > 3, () => botBuilding(sim, 'parking', home)],
      [count('school') < 1 && guests > 40, () => botBuilding(sim, 'school', home)],
      [s.runs.length < lifts.length * 2, () => botRun(sim, newest, 2)],
      [s.runs.length < lifts.length * 3 && sim.rng.chance(0.4), () => botRun(sim, newest, 1)],
      [
        budget > 19000 && lifts.length < 9,
        () => botLift(sim, budget > 60000 && sim.stars >= 2 ? 'quad' : 'double') && botRun(sim, s.lifts[s.lifts.length - 1], 1),
      ],
      [budget > 20000 && count('lodge') < (lifts.length - 1) / 2, () => botBuilding(sim, 'lodge', newest.top)],
      [budget > 12000 && count('patrol') < lifts.length / 2, () => botBuilding(sim, 'patrol', newest.top)],
      [budget > 60000 && sim.stars >= 2.4 && count('hotel') < 2, () => botBuilding(sim, 'hotel', home)],
      [
        budget > (lifts.length < 3 ? 40000 : 15000),
        () => s.buildings.some((b) => {
          const p = upgradePlan(sim, b);
          return !!p?.ok && p.cost < budget * 0.6 && upgradeBuilding(sim, b).ok;
        }),
      ],
      [
        budget > (lifts.length < 3 ? 40000 : 18000),
        () => lifts.slice().sort((a, b) => b.lastWait - a.lastWait).some((l) => {
          const up = liftUpgrades(sim, l).find((o) => o.plan.ok && o.plan.cost < budget * 0.7);
          return !!up && upgradeLift(sim, l, up.type).ok;
        }),
      ],
    ];
    if (!wish.some(([when, act]) => when && act())) return;
  }
}

export function playDays(sim: Sim, days: number, each?: (sim: Sim) => void, morning = botMorning): void {
  for (let d = 0; d < days && !sim.state.bankrupt; d++) {
    morning(sim);
    const start = sim.state.totalDays;
    for (let guard = 0; guard < 10000 && sim.state.totalDays === start && !sim.state.bankrupt; guard++) {
      if (sim.state.pendingEvent) resolveEvent(sim, 0);
      sim.state.seasonSummary = null;
      sim.step(1);
    }
    each?.(sim);
  }
}
