import { LIFT_TYPES, MAINTENANCE } from './config';
import { dayEnd, lastChair } from './evening';
import type { Vec2 } from './geometry';
import { leaveQueue } from './guests';
import type { Sim } from './sim';
import type { Guest, Lift } from './types';

export function ropeMoves(sim: Sim, lift: Lift): boolean {
  const m = sim.state.minute;
  return lift.broken <= 0 && !lift.windHold && sim.state.phase === 'day' && m > 8 * 60 && m < dayEnd(sim) - 10
    && !sim.unpowered.has(`l${lift.id}`);
}

/** Guests carried per second when full. */
export function liftCapacity(lift: Lift): number {
  const t = LIFT_TYPES[lift.type];
  return (t.seats * t.speed) / t.spacing;
}

/** The line at a boarding point: -1 is the bottom, otherwise a midway index. */
export function queueAt(lift: Lift, at: number): number[] {
  if (at < 0) return lift.queue;
  lift.midQueues ??= [];
  while (lift.midQueues.length <= at) lift.midQueues.push([]);
  return lift.midQueues[at];
}

export function allQueues(lift: Lift): number[][] {
  return [lift.queue, ...(lift.midQueues ?? [])];
}

export function lineLength(lift: Lift): number {
  return allQueues(lift).reduce((a, q) => a + q.length, 0);
}

export function estimateWait(lift: Lift, at = -1): number {
  const here = queueAt(lift, at).length;
  const ahead = (lift.midQueues ?? []).reduce((a, q, i) => a + (i > at ? q.length : 0), 0);
  // Seats are shared with those waiting further up; at a midway, with those who boarded below.
  return (at < 0 ? here + Math.min(here, ahead) : here * 2) / liftCapacity(lift);
}

/** Seats on this chair to leave empty for people waiting further up. */
function seatsHeld(lift: Lift, level: number, here: number, seats: number): number {
  const ahead = (lift.midQueues ?? []).reduce((a, q, i) => a + (i >= level ? q.length : 0), 0);
  if (ahead === 0) return 0;
  lift.held ??= [0, 0, 0];
  lift.held[level] = (lift.held[level] ?? 0) + seats * Math.min(0.5, ahead / (ahead + here));
  const n = Math.min(seats, Math.floor(lift.held[level]));
  lift.held[level] -= n;
  return n;
}

function seatGuest(lift: Lift, g: Guest, seat: number, boardTravel: number): void {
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

function nextInLine(sim: Sim, lift: Lift, queue: number[]): Guest | null {
  while (queue.length > 0) {
    const g = sim.guestById.get(queue.shift()!);
    if (g && g.state === 'queue' && g.liftId === lift.id) return g;
  }
  return null;
}

/** Fills whatever seats are free on chair k as it passes a midway station. */
function boardMidway(sim: Sim, lift: Lift, mid: number, k: number): void {
  const type = LIFT_TYPES[lift.type];
  const queue = queueAt(lift, mid);
  if (queue.length === 0) return;
  const taken = new Set<number>();
  let riders = 0;
  for (const g of sim.state.guests) {
    if (g.state !== 'riding' || g.liftId !== lift.id || Math.round(g.boardTravel / type.spacing) !== k) continue;
    // Those getting off here leave their seat.
    if ((g.stop ?? 99) <= mid) continue;
    riders++;
    taken.add(g.seat);
  }
  let free = type.seats - riders - seatsHeld(lift, mid + 1, queue.length, type.seats);
  for (let seat = 0; seat < type.seats && free > 0; seat++) {
    if (taken.has(seat)) continue;
    const g = nextInLine(sim, lift, queue);
    if (!g) return;
    seatGuest(lift, g, seat, k * type.spacing);
    free--;
  }
}

/** Where the nth guest in line stands: rows as wide as the chair, snaking back from the terminal. */
export function queueSpot(sim: Sim, lift: Lift, index: number, at = -1): Vec2 {
  const dir = sim.net.lifts.get(lift.id)!.dir;
  if (at >= 0) {
    // Midway lines form beside the deck, clear of the rope and of people getting off.
    const p = lift.mids![at];
    const perRow = 3;
    const back = 5 + Math.floor((index % 36) / perRow) * 3.1;
    const side = -(8 + (index % perRow) * 2.6 + Math.floor(index / 36) * 9);
    return { x: p.x - dir.x * back - dir.z * side, z: p.z - dir.z * back + dir.x * side };
  }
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
      if (lineLength(lift) > 0 && (lift.windHold || lift.broken > 25 || !lift.open || sim.unpowered.has(`l${lift.id}`))) flushQueue(sim, lift, false);
      continue;
    }

    const before = Math.floor(lift.travel / type.spacing);
    const from = lift.travel;
    lift.travel += type.speed * dt;
    const chairs = Math.floor(lift.travel / type.spacing) - before;
    for (let c = 0; c < chairs; c++) {
      const boardTravel = (before + c + 1) * type.spacing;
      const room = type.seats - seatsHeld(lift, 0, lift.queue.length, type.seats);
      for (let seat = 0; seat < room; seat++) {
        const g = nextInLine(sim, lift, lift.queue);
        if (!g) break;
        seatGuest(lift, g, seat, boardTravel);
      }
    }
    for (let mid = 0; mid < (lift.mids?.length ?? 0); mid++) {
      const at = sim.net.lifts.get(lift.id)!.stations[mid].s;
      const last = Math.floor((lift.travel - at) / type.spacing);
      for (let k = Math.floor((from - at) / type.spacing) + 1; k <= last; k++) boardMidway(sim, lift, mid, k);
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
    if (s.minute > lastChair(sim) && lineLength(lift) > 0) flushQueue(sim, lift, true);
  }
}

/** Sends waiting guests off to choose again. With keepHomebound, those who need the lift to get home stay. */
function flushQueue(sim: Sim, lift: Lift, keepHomebound: boolean): void {
  for (const queue of allQueues(lift)) {
    for (const id of queue.slice()) {
      const g = sim.guestById.get(id);
      if (!g) queue.splice(queue.indexOf(id), 1);
      else if (!(keepHomebound && g.goal === 'home')) leaveQueue(sim, g);
    }
  }
}
