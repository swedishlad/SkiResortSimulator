import { LAST_CHAIR, LIFT_TYPES, MAINTENANCE } from './config';
import type { Vec2 } from './geometry';
import { leaveQueue } from './guests';
import type { Sim } from './sim';
import type { Lift } from './types';

export function ropeMoves(sim: Sim, lift: Lift): boolean {
  const m = sim.state.minute;
  return lift.broken <= 0 && !lift.windHold && sim.state.phase === 'day' && m > 8 * 60 && m < 17 * 60 + 50;
}

/** Guests carried per second when full. */
export function liftCapacity(lift: Lift): number {
  const t = LIFT_TYPES[lift.type];
  return (t.seats * t.speed) / t.spacing;
}

export function estimateWait(lift: Lift): number {
  return lift.queue.length / liftCapacity(lift);
}

/** Where the nth guest in line stands: rows as wide as the chair, snaking back from the terminal. */
export function queueSpot(sim: Sim, lift: Lift, index: number): Vec2 {
  const dir = sim.net.lifts.get(lift.id)!.dir;
  const lanes = Math.max(2, Math.min(6, LIFT_TYPES[lift.type].seats));
  const perFold = lanes * 12;
  const fold = Math.floor(index / perFold);
  const rest = index % perFold;
  const row = Math.floor(rest / lanes);
  const lane = rest % lanes;
  const back = 9 + row * 3.1;
  const side = (lane - (lanes - 1) / 2) * 2.6 + fold * (lanes * 2.6 + 3) * (fold % 2 === 0 ? 1 : -1);
  return {
    x: lift.base.x - dir.x * back - dir.z * side,
    z: lift.base.z - dir.z * back + dir.x * side,
  };
}

/** Lifts stop when the wind is past what their type can take. */
export function updateWindHold(sim: Sim): void {
  const s = sim.state;
  let changed = false;
  for (const lift of s.lifts) {
    const hold = s.weather.wind > LIFT_TYPES[lift.type].windLimit;
    if (hold === lift.windHold) continue;
    lift.windHold = hold;
    changed = true;
    if (hold) sim.alert('warn', `${lift.name} is on wind hold (${s.weather.wind} km/h)`, lift.base);
  }
  if (changed) sim.refreshRoutes();
}

export function stepLifts(sim: Sim, dt: number): void {
  const s = sim.state;
  const wear = MAINTENANCE[s.maintenance].wear;
  updateWindHold(sim);
  for (const lift of s.lifts) {
    const type = LIFT_TYPES[lift.type];
    if (lift.broken > 0) {
      lift.broken = Math.max(0, lift.broken - dt);
      if (lift.broken === 0) {
        sim.alert('info', `${lift.name} is running again`, lift.base);
        lift.condition = Math.min(100, lift.condition + 6);
        sim.refreshRoutes();
      }
    }
    if (!ropeMoves(sim, lift)) {
      if (lift.queue.length > 0 && (lift.windHold || lift.broken > 25 || !lift.open)) flushQueue(sim, lift, false);
      continue;
    }

    const before = Math.floor(lift.travel / type.spacing);
    lift.travel += type.speed * dt;
    const chairs = Math.floor(lift.travel / type.spacing) - before;
    for (let c = 0; c < chairs; c++) {
      const boardTravel = (before + c + 1) * type.spacing;
      for (let seat = 0; seat < type.seats && lift.queue.length > 0; seat++) {
        const g = sim.guestById.get(lift.queue.shift()!);
        if (!g || g.state !== 'queue' || g.liftId !== lift.id) continue;
        g.state = 'riding';
        g.seat = seat;
        g.boardTravel = boardTravel;
        lift.ridesToday++;
        lift.ridesTotal++;
        lift.waitSum += g.waited;
        lift.waitCount++;
        if (g.waited < 5) g.happy += 0.5;
        g.waited = 0;
      }
    }

    lift.condition = Math.max(5, lift.condition - 0.0075 * wear * dt);
    const risk = Math.max(0, (70 - lift.condition) / 70);
    if (risk > 0 && sim.rng.next() < risk * risk * 0.006 * dt) {
      lift.broken = sim.rng.range(14, 40);
      const cost = Math.round(120 + lift.invested * 0.012);
      sim.spend('repairs', cost);
      sim.alert('bad', `${lift.name} broke down. Emergency repair cost $${cost.toLocaleString('en-US')}`, lift.base);
      sim.refreshRoutes();
    }
    if (s.minute > LAST_CHAIR && lift.queue.length > 0) flushQueue(sim, lift, true);
  }
}

/** Sends waiting guests off to choose again. With keepHomebound, those who need the lift to get home stay. */
function flushQueue(sim: Sim, lift: Lift, keepHomebound: boolean): void {
  for (const id of lift.queue.slice()) {
    const g = sim.guestById.get(id);
    if (!g) {
      lift.queue.splice(lift.queue.indexOf(id), 1);
    } else if (!(keepHomebound && g.goal === 'home')) {
      leaveQueue(sim, g);
    }
  }
}
