import {
  BUILDING_TYPES, DAY_START, HOOKUP_KW, HOUR_SECONDS, LIFT_TYPES, MIN_DEPTH, NIGHT_SECONDS, START_CASH, WILD_DEPTH,
} from './config';
import { closeDay, openDay, stepDay } from './days';
import { afterDusk, dayEnd, litRuns } from './evening';
import { buildPowerMap, emptyPower, runPower, wireOldResort, type PowerMap } from './power';
import { heightFactor, stepSnow } from './snow';
import { stepGuests, rehomeLostGuests } from './guests';
import { stepLifts } from './lifts';
import { buildNetwork, solveHomeCosts, type Network, type RunInfo } from './network';
import { checkObjectives } from './objectives';
import { furnishOldPark } from './park';
import { Rng, hashString } from './rng';
import { stepSafety, syncPatrollers } from './safety';
import { generateTerrain, heightAt, type Terrain } from './terrain';
import type { Alert, GameState, Guest, Ledger, LedgerKey, Lift, Run } from './types';
import { rollForecast } from './weather';
import type { Vec2 } from './geometry';

export const SAVE_VERSION = 1;
export const LEDGER_KEYS: LedgerKey[] = [
  'tickets', 'night', 'food', 'rentals', 'lessons', 'lodging', 'parking', 'tubing', 'bonuses',
  'wages', 'lifts', 'upkeep', 'grooming', 'snowmaking', 'marketing', 'energy', 'insurance', 'lease', 'interest', 'claims',
  'construction', 'repairs',
];

export type SimEvent = 'layout' | 'surface' | 'alert' | 'dayStart' | 'dayEnd';

export function emptyLedger(): Ledger {
  return Object.fromEntries(LEDGER_KEYS.map((k) => [k, 0])) as Ledger;
}

/** Owns one game: the saved state, the mountain it is built on and everything derived from the two. */
export class Sim {
  state: GameState;
  terrain: Terrain;
  rng: Rng;
  net!: Network;
  guestById = new Map<number, Guest>();
  liftById = new Map<number, Lift>();
  runById = new Map<number, Run>();
  /** Per lift and boarding point, how attractive a ride is to each of 8 skill bands. Refreshed every couple of seconds. */
  liftAppeal = new Map<number, number[][]>();
  appealTimer = 0;
  private listeners = new Map<SimEvent, Set<() => void>>();
  power: PowerMap = emptyPower();
  /** Keys of things without power: b building, l lift, r run lights, g snow guns. */
  unpowered = new Set<string>();
  private powerMinutes = 0;
  private objectiveTimer = 0;

  constructor(state: GameState, terrain: Terrain) {
    this.state = state;
    this.terrain = terrain;
    this.rng = new Rng(state.rngState);
    for (const g of state.guests) this.guestById.set(g.id, g);
    this.rebuild();
    for (const run of state.runs) furnishOldPark(this, run);
    if (state.hookup === 0) {
      state.hookup = HOOKUP_KW;
      wireOldResort(this);
    }
  }

  on(event: SimEvent, fn: () => void): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
    return () => this.listeners.get(event)!.delete(fn);
  }

  emit(event: SimEvent): void {
    this.listeners.get(event)?.forEach((fn) => fn());
  }

  nextId(): number {
    return this.state.nextId++;
  }

  height(p: Vec2): number {
    return heightAt(this.terrain, p.x, p.z);
  }

  /** Call after anything is built, moved or removed. */
  rebuild(): void {
    this.liftById = new Map(this.state.lifts.map((l) => [l.id, l]));
    this.runById = new Map(this.state.runs.map((r) => [r.id, r]));
    this.net = buildNetwork(this.state, this.terrain);
    this.appealTimer = 0;
    this.power = buildPowerMap(this);
    runPower(this, 0);
    syncPatrollers(this);
    rehomeLostGuests(this);
    this.emit('layout');
  }

  /** Opening or closing things changes the best way home without changing the layout. */
  refreshRoutes(): void {
    solveHomeCosts(this.state, this.net.runs, this.net.lifts, this.net.home);
    this.appealTimer = 0;
    this.emit('surface');
  }

  runOpen(run: Run, info: RunInfo | undefined = this.net.runs.get(run.id)): boolean {
    if (afterDusk(this) && (!run.lights || this.unpowered.has(`r${run.id}`))) return false;
    return run.open && !run.avalancheClosed && run.depth >= (run.wild ? WILD_DEPTH : MIN_DEPTH) && !!info?.connected;
  }

  liftRunning(lift: Lift): boolean {
    return lift.open && lift.broken <= 0 && !lift.windHold && !this.unpowered.has(`l${lift.id}`);
  }

  /** Whether a lift's motor should be drawing power now. */
  liftWanted(lift: Lift): boolean {
    const s = this.state;
    if (!lift.open || lift.broken > 0 || lift.windHold || s.phase !== 'day') return false;
    // Motors warm up from first thing, so a shortage shows before anyone has driven over.
    if (s.minute > dayEnd(this) - 10) return false;
    if (!afterDusk(this) || lift.queue.length > 0) return true;
    // In the evening only lifts with something lit to ski keep turning, or ones with people still on them.
    const lit = new Set(litRuns(this).map((r) => r.id));
    return this.net.lifts.get(lift.id)!.reach.some((id) => lit.has(id)) || s.guests.some((g) => g.liftId === lift.id && (g.state === 'riding' || g.state === 'downloading'));
  }

  lightsWanted(run: Run): boolean {
    const s = this.state;
    return s.eveningToday && s.phase === 'day' && s.minute >= 16 * 60 && run.open;
  }

  gunsWanted(run: Run): boolean {
    const s = this.state;
    return s.phase === 'night' && run.depth < 85 && (s.weather.temp <= -2 || (s.forecast[0]?.temp ?? 0) <= -2);
  }

  get stars(): number {
    return this.state.reputation / 20;
  }

  get netWorth(): number {
    const s = this.state;
    let assets = 0;
    for (const l of s.lifts) assets += l.invested * (0.45 + 0.35 * (l.condition / 100));
    for (const r of s.runs) assets += r.invested * 0.6;
    for (const b of s.buildings) assets += b.invested * 0.75;
    return Math.round(s.cash + assets - s.loan);
  }

  get assetValue(): number {
    return this.netWorth - this.state.cash + this.state.loan;
  }

  get loanLimit(): number {
    return Math.max(20000, Math.floor((15000 + this.assetValue * 0.6) / 10000) * 10000);
  }

  earn(key: LedgerKey, amount: number): void {
    this.state.cash += amount;
    this.state.ledger[key] += amount;
  }

  spend(key: LedgerKey, amount: number): void {
    this.state.cash -= amount;
    this.state.ledger[key] -= amount;
  }

  alert(tone: Alert['tone'], text: string, focus?: Vec2): void {
    const s = this.state;
    s.alerts.unshift({ id: this.nextId(), tone, text, day: s.totalDays, minute: s.minute, focus: focus && { x: focus.x, z: focus.z } });
    if (s.alerts.length > 40) s.alerts.length = 40;
    this.emit('alert');
  }

  get paused(): boolean {
    const s = this.state;
    return s.bankrupt || s.pendingEvent !== null || s.seasonSummary !== null;
  }

  /** Advance the world by real seconds (already multiplied by game speed). */
  step(seconds: number): void {
    let left = seconds;
    while (left > 1e-6 && !this.paused) {
      const dt = Math.min(0.1, left);
      left -= dt;
      this.tick(dt);
    }
    this.state.rngState = this.rng.state;
  }

  private stepPower(minutes: number): void {
    this.powerMinutes += minutes;
    if (this.powerMinutes < 2.5) return;
    runPower(this, this.powerMinutes / 60);
    this.powerMinutes = 0;
  }

  private tick(dt: number): void {
    const s = this.state;
    if (s.phase === 'day') {
      const minutes = (dt / HOUR_SECONDS) * 60;
      s.minute += minutes;
      stepDay(this, minutes);
      this.stepPower(minutes);
      stepSnow(this, minutes / 60);
      stepLifts(this, dt);
      stepGuests(this, dt);
      stepSafety(this, dt);
      this.objectiveTimer -= dt;
      if (this.objectiveTimer <= 0) {
        this.objectiveTimer = 1;
        checkObjectives(this);
      }
      const end = dayEnd(this);
      if (s.minute >= end) {
        closeDay(this);
        s.phase = 'night';
        s.minute = end;
        this.emit('dayEnd');
      }
    } else {
      const minutes = (dt / NIGHT_SECONDS) * (24 * 60 - dayEnd(this) + DAY_START);
      s.minute += minutes;
      this.stepPower(minutes);
      if (s.minute >= 24 * 60 + DAY_START) {
        s.minute = DAY_START;
        s.phase = 'day';
        openDay(this);
        this.emit('dayStart');
      }
    }
  }
}

export function newGame(seed: string, resortName?: string): Sim {
  const terrain = generateTerrain(seed);
  const rng = new Rng(hashString(`${seed}/game`));
  const state: GameState = {
    version: SAVE_VERSION,
    seed,
    resortName: resortName?.trim() || terrain.name,
    rngState: rng.state,
    nextId: 1,
    season: 1,
    day: 1,
    totalDays: 1,
    minute: DAY_START,
    phase: 'day',
    cash: START_CASH,
    loan: 0,
    overdraftDays: 0,
    bankrupt: false,
    ticketPrice: 32,
    foodPrice: 12,
    rentalPrice: 18,
    lessonPrice: 40,
    parkingFee: 0,
    marketing: 0,
    maintenance: 1,
    wages: 1,
    avalancheControl: true,
    hookup: HOOKUP_KW,
    powerLines: [],
    energyToday: 0,
    nightSkiing: false,
    nightPrice: 16,
    eveningToday: false,
    eveningGuests: 0,
    tubingPrice: 16,
    tubers: [],
    tubersToday: 0,
    reputation: 40,
    safety: 85,
    satisfaction: 60,
    lifts: [],
    runs: [],
    buildings: [],
    guests: [],
    patrollers: [],
    arrivals: [],
    arrivalsPlanned: 0,
    weather: { kind: 'sunny', temp: -5, wind: 8, snowfall: 0 },
    forecast: [],
    snowpack: 62,
    guestsToday: 0,
    turnedAwayToday: 0,
    injuriesToday: 0,
    happySum: 0,
    happyCount: 0,
    incidentScore: 0,
    thoughtsToday: {},
    lastThoughts: {},
    lessonsToday: 0,
    rentalsToday: 0,
    parkedToday: 0,
    ledger: emptyLedger(),
    history: [],
    alerts: [],
    objectivesDone: [],
    pendingEvent: null,
    seasonSummary: null,
    effects: [],
    lifetimeProfit: 0,
    bestDay: 0,
    totalGuests: 0,
  };

  const base = BUILDING_TYPES.baseLodge;
  state.buildings.push({
    id: state.nextId++, type: 'baseLodge', name: base.name, tier: 0, x: terrain.base.x + 34, z: terrain.base.z - 14,
    rot: 0, seated: 0, inStalls: 0, visitsToday: 0, turnedAwayToday: 0, soldToday: 0, invested: 9000,
  });
  const starter = terrain.starterLift;
  const length = Math.hypot(starter.top.x - starter.base.x, starter.top.z - starter.base.z);
  const type = LIFT_TYPES.single;
  state.lifts.push({
    id: state.nextId++, name: 'Pioneer', type: 'single', base: { ...starter.base }, top: { ...starter.top },
    open: true, condition: 92, travel: 0, broken: 0, windHold: false, queue: [], ridesToday: 0, ridesTotal: 0,
    waitSum: 0, waitCount: 0, lastWait: 0, invested: Math.round(type.baseCost + type.costPerUnit * length),
  });

  const sim = new Sim(state, terrain);
  state.forecast = rollForecast(sim, 5);
  openDay(sim, true);
  return sim;
}

export function serialize(sim: Sim): string {
  return JSON.stringify(sim.state);
}

export function loadGame(json: string): Sim {
  const state = JSON.parse(json) as GameState;
  if (state.version !== SAVE_VERSION) throw new Error(`Save version ${state.version} is not supported`);
  upgradeState(state);
  return new Sim(state, generateTerrain(state.seed));
}

/** Fills in whatever did not exist when a save was made. */
function upgradeState(state: GameState): void {
  const fresh: Partial<GameState> = {
    // Zero marks a resort from before electricity; the Sim wires it up once its layout is known.
    hookup: 0, powerLines: [], energyToday: 0, nightSkiing: false, nightPrice: 16, eveningToday: false, eveningGuests: 0,
    tubingPrice: 16, tubers: [], tubersToday: 0,
  };
  for (const [k, v] of Object.entries(fresh)) {
    const all = state as unknown as Record<string, unknown>;
    if (all[k] === undefined) all[k] = v;
  }
  state.ledger = { ...emptyLedger(), ...state.ledger };
  for (const d of state.history) d.ledger = { ...emptyLedger(), ...d.ledger };
}

export function newRunDepth(sim: Sim, points: readonly Vec2[]): number {
  const mid = points[Math.floor(points.length / 2)];
  return sim.state.snowpack * heightFactor(sim, mid);
}
