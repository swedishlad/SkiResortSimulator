import type { BuildingTypeId, LiftTypeId, Rating } from './config';
import type { Vec2 } from './geometry';
import type { ParkFeature } from './park';

// Everything in GameState is plain JSON so a save is just a serialised copy.

export interface Lift {
  id: number;
  name: string;
  type: LiftTypeId;
  base: Vec2;
  top: Vec2;
  /** Former tops, lowest first: midway stations to get on or off at. Absent on lifts that were never extended. */
  mids?: Vec2[];
  /** Lines at each midway station. */
  midQueues?: number[][];
  /** Fractions of seats owed to people waiting further up. */
  held?: number[];
  open: boolean;
  condition: number;
  /** Total distance the haul rope has moved. */
  travel: number;
  /** Seconds until a breakdown is fixed; 0 when running. */
  broken: number;
  windHold: boolean;
  queue: number[];
  ridesToday: number;
  ridesTotal: number;
  waitSum: number;
  waitCount: number;
  lastWait: number;
  invested: number;
}

export interface Run {
  id: number;
  name: string;
  rating: Rating;
  width: number;
  points: Vec2[];
  open: boolean;
  /** 0 never groom, 1 when a cat is free, 2 first. */
  grooming: 0 | 1 | 2;
  snowmaking: boolean;
  park: boolean;
  features?: ParkFeature[];
  /** Floodlights for night skiing. */
  lights?: boolean;
  /** Glade or off-piste: never cut, groomed or lit. */
  wild?: boolean;
  /** Hours its snow guns ran last night. */
  gunHours?: number;
  depth: number;
  quality: number;
  powder: number;
  avalanche: number;
  avalancheClosed: boolean;
  groomedLastNight: boolean;
  descentsToday: number;
  descentsTotal: number;
  injuriesToday: number;
  injuriesTotal: number;
  enjoySum: number;
  enjoyCount: number;
  invested: number;
}

export interface Building {
  id: number;
  type: BuildingTypeId;
  name: string;
  tier: number;
  x: number;
  z: number;
  rot: number;
  seated: number;
  inStalls: number;
  visitsToday: number;
  turnedAwayToday: number;
  soldToday: number;
  invested: number;
  /** kWh held, for batteries. */
  charge?: number;
}

/** A run of power cable on poles. */
export interface PowerLine {
  id: number;
  points: Vec2[];
  invested: number;
}

export type GuestState =
  | 'walking' | 'queue' | 'riding' | 'skiing' | 'inside' | 'injured' | 'rescued' | 'downloading' | 'tubing';

export type GuestGoal = 'ski' | 'base' | 'home';

export type Arrival =
  | { kind: 'hub' }
  | { kind: 'lift'; id: number; at: number }
  | { kind: 'building'; id: number; use: 'food' | 'toilet' | 'rest' | 'ticket' }
  | { kind: 'run'; id: number; s: number }
  | { kind: 'tubing'; id: number }
  | { kind: 'exit' };

export interface Guest {
  id: number;
  /** 0 first-timer to 1 expert. */
  skill: number;
  wealth: number;
  patience: number;
  jacket: number;
  lodger: boolean;
  lesson: boolean;
  happy: number;
  energy: number;
  hunger: number;
  bladder: number;
  state: GuestState;
  goal: GuestGoal;
  x: number;
  z: number;
  y: number;
  heading: number;
  /** Walk target and what happens there. */
  tx: number;
  tz: number;
  arrive: Arrival;
  liftId: number;
  runId: number;
  s: number;
  seat: number;
  boardTravel: number;
  /** Which station to get off at: an index into the lift's mids, or past the end for the top. */
  stop?: number;
  /** Where they line up for a lift: -1 at the bottom, otherwise a midway index. */
  boardAt?: number;
  phase: number;
  timer: number;
  waited: number;
  cooldown: number;
  returnRun: number;
  returnS: number;
  buildingId: number;
  use: 'food' | 'toilet' | 'rest' | 'ticket';
  laps: number;
  leaveAt: number;
  /** Runs skied recently, newest last. */
  recent: number[];
  lastBranch: number;
  thoughts: string[];
  severity: number;
  /** Park feature being ridden, and height above the snow. */
  hit?: number;
  air?: number;
  /** Visitors who came for the tubing hill: slides left. Absent on skiers. */
  tubes?: number;
}

export interface Patroller {
  id: number;
  buildingId: number;
  x: number;
  z: number;
  state: 'idle' | 'responding' | 'treating' | 'returning';
  guestId: number;
  timer: number;
}

export type WeatherKind = 'sunny' | 'cloudy' | 'snow' | 'storm' | 'fog' | 'thaw';

export interface Weather {
  kind: WeatherKind;
  temp: number;
  wind: number;
  /** Centimetres that will fall over the day. */
  snowfall: number;
}

export type LedgerKey =
  | 'tickets' | 'food' | 'rentals' | 'lessons' | 'lodging' | 'parking' | 'night' | 'tubing' | 'bonuses'
  | 'wages' | 'lifts' | 'upkeep' | 'grooming' | 'snowmaking' | 'marketing' | 'insurance' | 'interest'
  | 'energy' | 'lease' | 'claims' | 'construction' | 'repairs';

export type Ledger = Record<LedgerKey, number>;

export interface DayRecord {
  day: number;
  season: number;
  guests: number;
  turnedAway: number;
  satisfaction: number;
  safety: number;
  reputation: number;
  injuries: number;
  cash: number;
  netWorth: number;
  ledger: Ledger;
}

export interface Alert {
  id: number;
  tone: 'good' | 'info' | 'warn' | 'bad';
  text: string;
  day: number;
  minute: number;
  focus?: Vec2;
}

export interface PendingEvent {
  key: string;
  title: string;
  body: string;
  choices: { label: string; detail: string }[];
}

export interface Effect {
  key: string;
  label: string;
  daysLeft: number;
  demand: number;
  happy: number;
}

export interface GameState {
  version: number;
  /** Step of the guided tour, or -1 (or missing) when it is not running. */
  tutorial?: number;
  seed: string;
  resortName: string;
  rngState: number;
  nextId: number;
  season: number;
  /** 1-based day within the season. */
  day: number;
  totalDays: number;
  minute: number;
  phase: 'day' | 'night';
  cash: number;
  loan: number;
  overdraftDays: number;
  bankrupt: boolean;
  ticketPrice: number;
  foodPrice: number;
  rentalPrice: number;
  lessonPrice: number;
  parkingFee: number;
  marketing: number;
  maintenance: number;
  wages: number;
  avalancheControl: boolean;
  /** kW included with the base lodge. */
  hookup: number;
  powerLines: PowerLine[];
  /** kWh delivered today. */
  energyToday: number;
  nightSkiing: boolean;
  nightPrice: number;
  /** Whether today has an evening session; decided in the afternoon. */
  eveningToday: boolean;
  eveningGuests: number;
  tubingPrice: number;
  /** Minutes tubers will turn up, sorted. */
  tubers: number[];
  tubersToday: number;
  reputation: number;
  safety: number;
  satisfaction: number;
  lifts: Lift[];
  runs: Run[];
  buildings: Building[];
  guests: Guest[];
  patrollers: Patroller[];
  /** Minutes of the day guests will turn up, sorted. Negative marks a hotel guest. */
  arrivals: number[];
  arrivalsPlanned: number;
  weather: Weather;
  forecast: Weather[];
  /** Natural snow depth at mid-mountain, cm. */
  snowpack: number;
  guestsToday: number;
  turnedAwayToday: number;
  injuriesToday: number;
  happySum: number;
  happyCount: number;
  incidentScore: number;
  thoughtsToday: Record<string, number>;
  lastThoughts: Record<string, number>;
  lessonsToday: number;
  rentalsToday: number;
  parkedToday: number;
  ledger: Ledger;
  history: DayRecord[];
  alerts: Alert[];
  objectivesDone: string[];
  pendingEvent: PendingEvent | null;
  seasonSummary: SeasonSummary | null;
  effects: Effect[];
  lifetimeProfit: number;
  bestDay: number;
  totalGuests: number;
}

export interface SeasonSummary {
  season: number;
  guests: number;
  revenue: number;
  profit: number;
  bestDay: number;
  satisfaction: number;
  injuries: number;
  netWorth: number;
  grade: string;
}
