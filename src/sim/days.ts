import {
  BUILDING_TYPES, LEASE_BANDS, LIFT_TYPES, LOAN_RATE, MAINTENANCE, MARKETING, OVERDRAFT_DAYS, PATROLLER_WAGE, PROPERTY_TAX,
  SEASON_DAYS, WAGES,
} from './config';
import {
  demand, fairPrice, holiday, hotelBeds, lessonSlots, parkingSpaces, rentalSets, skillDemand,
} from './economy';
import { maybeStartEvent } from './events';
import { clamp } from './geometry';
import { removeGuest, spawnGuest, think } from './guests';
import { updateWindHold } from './lifts';
import { rollAvalanches, updateAvalancheHazard } from './safety';
import { emptyLedger, type Sim } from './sim';
import { EVENING_CALL, callEvening, fairNightPrice, litRuns } from './evening';
import { fairTubingPrice, planTubers } from './tubing';
import { runPower } from './power';
import { finishSnowmaking, heightFactor, workNight } from './snow';
import type { DayRecord, SeasonSummary } from './types';
import { rollForecast, rollWeather } from './weather';

export const INCOME_KEYS = ['tickets', 'food', 'rentals', 'lessons', 'lodging', 'parking', 'night', 'tubing', 'bonuses'] as const;

/** Spending that buys assets rather than running the day. */
const CAPITAL = new Set(['construction']);

export function operatingProfit(ledger: DayRecord['ledger']): number {
  let sum = 0;
  for (const [k, v] of Object.entries(ledger)) if (!CAPITAL.has(k)) sum += v;
  return sum;
}

export function revenue(ledger: DayRecord['ledger']): number {
  return INCOME_KEYS.reduce((a, k) => a + ledger[k], 0);
}

// --- Morning -----------------------------------------------------------------------------------

export function openDay(sim: Sim, first = false): void {
  const s = sim.state;
  if (!first) {
    s.totalDays++;
    s.day++;
    s.weather = s.forecast.shift()!;
    const last = s.forecast[s.forecast.length - 1]?.kind ?? s.weather.kind;
    while (s.forecast.length < 5) s.forecast.push(rollWeather(sim, last, s.day + s.forecast.length + 1));
  }
  finishSnowmaking(sim);
  s.eveningToday = false;
  s.eveningGuests = 0;
  s.tubersToday = 0;
  s.energyToday = 0;
  s.guestsToday = 0;
  s.turnedAwayToday = 0;
  s.injuriesToday = 0;
  s.happySum = 0;
  s.happyCount = 0;
  s.incidentScore = 0;
  s.lastThoughts = s.thoughtsToday;
  s.thoughtsToday = {};
  s.lessonsToday = 0;
  s.rentalsToday = 0;
  s.parkedToday = 0;
  for (const l of s.lifts) {
    l.ridesToday = 0;
    l.waitSum = 0;
    l.waitCount = 0;
    l.queue = [];
    l.midQueues = [];
  }
  for (const r of s.runs) {
    r.descentsToday = 0;
    r.injuriesToday = 0;
  }
  for (const b of s.buildings) {
    b.seated = 0;
    b.inStalls = 0;
    b.visitsToday = 0;
    b.turnedAwayToday = 0;
    b.soldToday = 0;
  }

  const overnight = s.weather.snowfall * 0.4;
  s.snowpack += overnight;
  for (const run of s.runs) {
    const f = heightFactor(sim, run.points[Math.floor(run.points.length / 2)]);
    run.depth += overnight * f;
    run.powder = clamp(run.powder + overnight * f, 0, 60);
  }
  updateAvalancheHazard(sim, s.weather.snowfall * 0.7);
  for (const e of s.effects) e.daysLeft--;
  s.effects = s.effects.filter((e) => e.daysLeft > 0);

  updateWindHold(sim);
  runPower(sim, 0);
  sim.refreshRoutes();
  if (!first) {
    const h = holiday(s);
    if (h && (s.day === 16 || s.day === 31)) sim.alert('info', `${h} begins. Expect crowds`);
    if (s.weather.kind === 'storm') sim.alert('warn', `Blizzard: ${s.weather.snowfall} cm expected, winds ${s.weather.wind} km/h`);
    else if (s.weather.snowfall >= 12) sim.alert('good', `Powder day: ${s.weather.snowfall} cm of new snow`);
    const loaded = s.runs.filter((r) => r.open && r.avalanche > 45);
    if (loaded.length > 0) {
      const mid = loaded[0].points[Math.floor(loaded[0].points.length / 2)];
      sim.alert('warn', `High avalanche danger on ${loaded.map((r) => r.name).join(', ')}`, mid);
    }
    const thin = s.runs.filter((r) => r.open && r.depth < 18);
    if (thin.length > 0) sim.alert('warn', `Thin snow on ${thin.map((r) => r.name).join(', ')}`);
  }
  planArrivals(sim);
  planTubers(sim);
  if (!first) warnAboutPower(sim);
  if (!first) maybeStartEvent(sim);
}

function warnAboutPower(sim: Sim): void {
  const dead = sim.state.lifts.filter((l) => l.open && !sim.power.lift.get(l.id)?.hasSource);
  if (dead.length > 0) sim.alert('warn', `No cable reaches ${dead.map((l) => l.name).join(', ')}`, dead[0].base);
  const short = sim.state.lifts.filter((l) => sim.unpowered.has(`l${l.id}`) && sim.power.lift.get(l.id)?.hasSource);
  if (short.length > 0) {
    const g = sim.power.lift.get(short[0].id)!;
    sim.alert('bad', `Not enough power for ${short.map((l) => l.name).join(', ')}: ${Math.round(g.demand)} kW needed, ${Math.round(g.capacity)} available. Add a source`, short[0].base);
  }
  const dark = sim.state.buildings.find((b) => sim.unpowered.has(`b${b.id}`));
  if (dark) sim.alert('warn', `${dark.name} has no power`, dark);
}

/** Decides how many guests will come today and when. */
export function planArrivals(sim: Sim): void {
  const s = sim.state;
  const rng = sim.rng;
  const want = demand(sim).total * rng.range(0.92, 1.08);
  const beds = hotelBeds(sim);
  const lodgers = Math.min(beds, Math.round(want * 0.34));
  const drivers = Math.round(Math.max(0, want - lodgers * 0.6));
  const from = Math.max(s.minute, 8 * 60);
  const times: number[] = [];
  for (let i = 0; i < drivers; i++) {
    times.push(Math.min(13 * 60, from + 10 + Math.abs(rng.gauss()) * 72 + rng.range(0, 20)));
  }
  for (let i = 0; i < lodgers; i++) times.push(-(from + rng.range(5, 80)));
  s.arrivals = times.sort((a, b) => Math.abs(a) - Math.abs(b));
  s.arrivalsPlanned = times.length;
  if (lodgers > 0) sim.earn('lodging', Math.round(lodgers * (34 + s.reputation * 0.55)));
}

export function stepDay(sim: Sim, minutes: number): void {
  const s = sim.state;
  while (s.arrivals.length > 0 && Math.abs(s.arrivals[0]) <= s.minute) {
    const t = s.arrivals.shift()!;
    admit(sim, t < 0);
  }
  while (s.tubers.length > 0 && s.tubers[0] <= s.minute) {
    s.tubers.shift();
    admitTuber(sim);
  }
  if (s.minute - minutes < EVENING_CALL && s.minute >= EVENING_CALL) callEvening(sim);
  if (Math.floor((s.minute - minutes) / 60) !== Math.floor(s.minute / 60) && s.minute > 9 * 60 && s.minute < 16 * 60) {
    rollAvalanches(sim);
  }
}

function admit(sim: Sim, lodger: boolean): void {
  const s = sim.state;
  const rng = sim.rng;
  if (!lodger) {
    const parked = s.guests.reduce((a, g) => a + (g.lodger ? 0 : 1), 0);
    if (parked >= parkingSpaces(sim)) {
      if (s.turnedAwayToday === 0) sim.alert('warn', 'The parking lots are full. Cars are turning around');
      s.turnedAwayToday++;
      return;
    }
  }
  const group = rng.weighted(skillDemand(sim), (m) => m.weight);
  const g = spawnGuest(sim, rng.range(group.lo, group.hi), lodger);
  s.guestsToday++;
  s.totalGuests++;
  if (s.minute >= 16 * 60) {
    s.eveningGuests++;
    sim.earn('night', s.nightPrice);
    g.leaveAt = clamp(20 * 60 + rng.gauss() * 30, 18.5 * 60, 20 * 60 + 35);
    g.happy = 62 + clamp((1 - s.nightPrice / Math.max(4, fairNightPrice(sim))) * 22, -16, 9) + rng.gauss() * 4;
  } else sim.earn('tickets', s.ticketPrice * (s.minute > 12.5 * 60 ? 0.6 : 1));
  if (!lodger && s.parkingFee > 0) {
    s.parkedToday++;
    sim.earn('parking', s.parkingFee / 2.5);
    g.happy -= s.parkingFee * 0.28;
  }
  const needsGear = rng.chance(g.skill < 0.26 ? 0.6 : g.skill < 0.55 ? 0.28 : 0.06);
  if (needsGear && s.rentalsToday < rentalSets(sim)) {
    const fair = 20 + g.wealth * 14;
    if (s.rentalPrice <= fair * 1.4) {
      s.rentalsToday++;
      sim.earn('rentals', s.rentalPrice * 0.85);
      if (s.rentalPrice > fair) g.happy -= 3;
    } else g.happy -= 6;
  }
  const wantsLesson = g.skill < 0.3 && rng.chance(0.55);
  if (wantsLesson && s.lessonsToday < lessonSlots(sim)) {
    const fair = 42 + g.wealth * 40;
    if (s.lessonPrice <= fair) {
      s.lessonsToday++;
      sim.earn('lessons', s.lessonPrice * 0.62);
      g.lesson = true;
      g.skill = Math.min(0.34, g.skill + 0.08);
      g.happy += 6;
      if (rng.chance(0.4)) think(sim, g, 'lesson');
    }
  }
}

function admitTuber(sim: Sim): void {
  const s = sim.state;
  const rng = sim.rng;
  const hills = s.buildings.filter((b) => b.type === 'tubing');
  if (hills.length === 0) return;
  const parked = s.guests.reduce((a, g) => a + (g.lodger ? 0 : 1), 0);
  if (parked >= parkingSpaces(sim)) {
    s.turnedAwayToday++;
    return;
  }
  const g = spawnGuest(sim, 0.02, false);
  g.tubes = rng.int(4, 8);
  g.hunger = rng.range(0.25, 0.6);
  g.leaveAt = 24 * 60;
  g.thoughts = [];
  g.happy = 64 + clamp((1 - s.tubingPrice / fairTubingPrice(sim)) * 22, -16, 8) + rng.gauss() * 4;
  s.tubersToday++;
  s.totalGuests++;
  sim.earn('tubing', s.tubingPrice);
  if (s.parkingFee > 0) sim.earn('parking', s.parkingFee / 2.5);
}

// --- Evening -----------------------------------------------------------------------------------

/** The landowner's cut of a day's takings. */
export function leaseFor(takings: number): number {
  let owed = 0;
  let from = 0;
  for (const [upTo, share] of LEASE_BANDS) {
    owed += Math.max(0, Math.min(takings, upTo) - from) * share;
    from = upTo;
  }
  return owed;
}

export interface DailyCosts {
  wages: number;
  lifts: number;
  upkeep: number;
  insurance: number;
  lease: number;
  interest: number;
  marketing: number;
}

export function dailyCosts(sim: Sim): DailyCosts {
  const s = sim.state;
  // Office and snow clearing on the access road.
  let wages = 60;
  let lifts = 0;
  let upkeep = 0;
  for (const l of s.lifts) {
    const t = LIFT_TYPES[l.type];
    wages += 40 + 28 * t.tier;
    // Power is billed separately.
    lifts += t.upkeep * 0.8 * (l.open ? 1 : 0.3);
  }
  for (const b of s.buildings) {
    const t = BUILDING_TYPES[b.type].tiers[b.tier];
    wages += t.upkeep * 0.95;
    upkeep += t.upkeep * 0.6;
  }
  wages += s.patrollers.length * PATROLLER_WAGE;
  // Ticket clerks, cleaners, cooks and lifties scale with the crowd, and big crowds need more of them for each
  // guest: supervisors, shuttle drivers, traffic and security.
  wages += s.guestsToday * (9 + 0.016 * s.guestsToday) + s.tubersToday * 3.5;
  // A second shift for the evening session.
  if (s.eveningToday || (s.phase === 'day' && s.nightSkiing && litRuns(sim).length > 0)) wages += 50 + s.lifts.length * 22 + s.patrollers.length * 25;
  for (const r of s.runs) upkeep += (sim.net.runs.get(r.id)?.length ?? 0) * (r.wild ? 0.03 : 0.16);
  for (const line of s.powerLines) upkeep += line.points.length;
  return {
    wages: Math.round(wages * WAGES[s.wages].mult),
    lifts: Math.round(lifts * MAINTENANCE[s.maintenance].mult),
    upkeep: Math.round(upkeep),
    insurance: Math.round(20 + s.guestsToday * 1.5 * (1 + (100 - s.safety) / 28)),
    lease: Math.round(leaseFor(revenue(s.ledger) - s.ledger.bonuses) + sim.assetValue * PROPERTY_TAX),
    interest: Math.round(s.loan * LOAN_RATE),
    marketing: MARKETING[s.marketing].cost,
  };
}

export function closeDay(sim: Sim): void {
  const s = sim.state;
  for (const g of s.guests.slice()) removeGuest(sim, g);
  for (const p of s.patrollers) {
    p.state = 'idle';
    p.guestId = -1;
  }
  for (const l of s.lifts) {
    l.queue = [];
    l.midQueues = [];
    l.lastWait = l.waitCount > 0 ? l.waitSum / l.waitCount : 0;
  }
  s.arrivals = [];

  const c = dailyCosts(sim);
  sim.spend('wages', c.wages);
  sim.spend('lifts', c.lifts);
  sim.spend('upkeep', c.upkeep);
  sim.spend('insurance', c.insurance);
  if (c.lease) sim.spend('lease', c.lease);
  if (c.interest) sim.spend('interest', c.interest);
  if (c.marketing) sim.spend('marketing', c.marketing);

  if (s.happyCount >= 3) {
    const avg = s.happySum / s.happyCount + s.effects.reduce((a, e) => a + e.happy, 0);
    s.satisfaction = clamp(s.satisfaction * 0.35 + avg * 0.65, 0, 100);
    const target = avg * 1.03 + (s.safety - 78) * 0.16;
    s.reputation = clamp(s.reputation + clamp((target - s.reputation) * 0.11, -4, 2.2), 2, 100);
    const rate = (s.incidentScore / Math.max(24, s.guestsToday)) * 100;
    s.safety = clamp(s.safety + (clamp(100 - rate * 9, 0, 100) - s.safety) * 0.2, 0, 100);
  }

  const night = workNight(sim);
  if (night.skipped.length > 0 && night.groomed.length > 0) {
    const names = night.skipped.map((id) => sim.runById.get(id)!.name);
    sim.alert('info', `Snowcats ran out of night before reaching ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`);
  }

  const ledger = { ...s.ledger };
  for (const k of Object.keys(ledger) as (keyof typeof ledger)[]) ledger[k] = Math.round(ledger[k]);
  const profit = operatingProfit(ledger);
  s.lifetimeProfit += profit;
  s.bestDay = Math.max(s.bestDay, profit);
  s.cash = Math.round(s.cash);
  s.history.push({
    day: s.totalDays, season: s.season, guests: s.guestsToday, turnedAway: s.turnedAwayToday,
    satisfaction: Math.round(s.satisfaction), safety: Math.round(s.safety), reputation: Math.round(s.reputation * 10) / 10,
    injuries: s.injuriesToday, cash: s.cash, netWorth: sim.netWorth, ledger,
  });
  if (s.history.length > SEASON_DAYS * 4) s.history.shift();
  s.ledger = emptyLedger();

  if (s.cash < 0) {
    s.overdraftDays++;
    const left = OVERDRAFT_DAYS - s.overdraftDays;
    if (left <= 0) {
      s.bankrupt = true;
      sim.alert('bad', 'The bank has called in the overdraft');
    } else {
      sim.alert('bad', `The resort is overdrawn. ${left} ${left === 1 ? 'day' : 'days'} to get back above zero`);
    }
  } else s.overdraftDays = 0;

  if (s.day >= SEASON_DAYS && !s.bankrupt) endSeason(sim);
}

function endSeason(sim: Sim): void {
  const s = sim.state;
  const days = s.history.filter((d) => d.season === s.season);
  const profit = days.reduce((a, d) => a + operatingProfit(d.ledger), 0);
  const avg = days.reduce((a, d) => a + d.satisfaction, 0) / Math.max(1, days.length);
  const injuries = days.reduce((a, d) => a + d.injuries, 0);
  const guests = days.reduce((a, d) => a + d.guests, 0);
  const points = clamp(profit / (22000 * s.season * s.season), 0, 2) * 2 + avg / 40 + s.safety / 100;
  const summary: SeasonSummary = {
    season: s.season, guests, profit,
    revenue: days.reduce((a, d) => a + revenue(d.ledger), 0),
    bestDay: Math.max(0, ...days.map((d) => operatingProfit(d.ledger))),
    satisfaction: Math.round(avg), injuries, netWorth: sim.netWorth,
    grade: points > 5.6 ? 'A' : points > 4.4 ? 'B' : points > 3.2 ? 'C' : points > 2 ? 'D' : 'F',
  };
  s.seasonSummary = summary;
  s.season++;
  s.day = 0;
  s.snowpack = sim.rng.range(46, 74);
  for (const r of s.runs) {
    r.depth = s.snowpack * heightFactor(sim, r.points[Math.floor(r.points.length / 2)]);
    r.quality = 88;
    r.powder = 0;
    r.avalanche = 0;
    r.avalancheClosed = false;
    r.enjoyCount = 0;
    r.enjoySum = 0;
  }
  for (const l of s.lifts) l.condition = Math.min(100, l.condition + 18);
  s.effects = [];
  s.weather = { kind: 'cloudy', temp: -4, wind: 10, snowfall: 0 };
  s.forecast = rollForecast(sim, 5);
}

/** The price the panel suggests; exported for the interface. */
export function suggestedPrice(sim: Sim): number {
  return Math.round(fairPrice(sim));
}
