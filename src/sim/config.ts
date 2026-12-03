export type Rating = 0 | 1 | 2 | 3;

export const RATINGS: { name: string; short: string; color: string; audience: string }[] = [
  { name: 'Green circle', short: 'Green', color: '#2f9e5b', audience: 'Beginners' },
  { name: 'Blue square', short: 'Blue', color: '#2176c7', audience: 'Intermediates' },
  { name: 'Black diamond', short: 'Black', color: '#1b1f27', audience: 'Advanced' },
  { name: 'Double black', short: 'Double', color: '#1b1f27', audience: 'Experts' },
];

/** Sustained steepness, in degrees, where each rating ends. */
export const RATING_LIMITS = [12.5, 19.5, 28.5];

// --- Clock -------------------------------------------------------------------------------------

export const DAY_START = 7 * 60;
export const OPEN = 8 * 60 + 30;
export const LAST_CHAIR = 16 * 60;
export const DAY_END = 18 * 60;
/** Real seconds per game hour at 1x. */
export const HOUR_SECONDS = 24;
export const NIGHT_SECONDS = 12;
export const SEASON_DAYS = 40;
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const MONTHS = ['December', 'January', 'February', 'March'];

// --- Lifts -------------------------------------------------------------------------------------

export type LiftTypeId = 'carpet' | 'single' | 'double' | 'quad' | 'express' | 'six' | 'gondola';

export interface LiftType {
  id: LiftTypeId;
  name: string;
  blurb: string;
  seats: number;
  speed: number;
  spacing: number;
  baseCost: number;
  costPerUnit: number;
  upkeep: number;
  /** Motor draw, kW, for a line of about 300 m. */
  power: number;
  minStars: number;
  minLength: number;
  maxLength: number;
  /** Wind it can run in, km/h. */
  windLimit: number;
  comfort: number;
  tier: number;
}

export const LIFT_TYPES: Record<LiftTypeId, LiftType> = {
  carpet: {
    id: 'carpet', name: 'Magic carpet', blurb: 'Conveyor for first-timers. Cheap, short, very safe.',
    seats: 1, speed: 6, spacing: 8, baseCost: 2500, costPerUnit: 14, upkeep: 35, power: 5, minStars: 0,
    minLength: 40, maxLength: 150, windLimit: 200, comfort: 0.55, tier: 0,
  },
  single: {
    id: 'single', name: 'Single chair', blurb: 'One seat at a time. Where every resort starts.',
    seats: 1, speed: 13, spacing: 19, baseCost: 4500, costPerUnit: 16, upkeep: 70, power: 15, minStars: 0,
    minLength: 90, maxLength: 480, windLimit: 62, comfort: 0.4, tier: 1,
  },
  double: {
    id: 'double', name: 'Double chair', blurb: 'Twice the seats for modest money.',
    seats: 2, speed: 14, spacing: 20, baseCost: 10500, costPerUnit: 34, upkeep: 140, power: 24, minStars: 0,
    minLength: 90, maxLength: 620, windLimit: 64, comfort: 0.5, tier: 2,
  },
  quad: {
    id: 'quad', name: 'Fixed quad', blurb: 'The workhorse. High capacity, still slow.',
    seats: 4, speed: 16, spacing: 24, baseCost: 32000, costPerUnit: 74, upkeep: 310, power: 52, minStars: 2,
    minLength: 90, maxLength: 760, windLimit: 66, comfort: 0.6, tier: 3,
  },
  express: {
    id: 'express', name: 'Express quad', blurb: 'Detachable and fast. Guests get more laps.',
    seats: 4, speed: 28, spacing: 37, baseCost: 88000, costPerUnit: 140, upkeep: 680, power: 120, minStars: 2.5,
    minLength: 140, maxLength: 980, windLimit: 68, comfort: 0.8, tier: 4,
  },
  six: {
    id: 'six', name: 'Bubble six', blurb: 'Six heated seats under a bubble. Queue killer.',
    seats: 6, speed: 30, spacing: 40, baseCost: 165000, costPerUnit: 215, upkeep: 1200, power: 185, minStars: 3.2,
    minLength: 140, maxLength: 1050, windLimit: 76, comfort: 0.95, tier: 5,
  },
  gondola: {
    id: 'gondola', name: 'Gondola', blurb: 'Eight-seat cabins that run in almost any wind.',
    seats: 8, speed: 28, spacing: 46, baseCost: 290000, costPerUnit: 300, upkeep: 1900, power: 260, minStars: 3.8,
    minLength: 200, maxLength: 1250, windLimit: 98, comfort: 1, tier: 6,
  },
};

export const LIFT_ORDER: LiftTypeId[] = ['carpet', 'single', 'double', 'quad', 'express', 'six', 'gondola'];

// --- Buildings ---------------------------------------------------------------------------------

export type BuildingTypeId =
  | 'baseLodge' | 'lodge' | 'bathroom' | 'patrol' | 'garage' | 'school' | 'rental' | 'parking' | 'hotel' | 'tubing'
  | 'substation' | 'generator' | 'windTurbine' | 'solar' | 'battery';

export interface BuildingTier {
  name: string;
  cost: number;
  upkeep: number;
  minStars: number;
  seats?: number;
  stalls?: number;
  patrollers?: number;
  cats?: number;
  lessons?: number;
  rentals?: number;
  spaces?: number;
  beds?: number;
  lanes?: number;
  /** kW used while the resort is open. */
  power?: number;
  /** kW it can deliver, and kWh it can hold. */
  supply?: number;
  store?: number;
}

export interface BuildingType {
  id: BuildingTypeId;
  name: string;
  blurb: string;
  group: 'lodging' | 'services' | 'power';
  radius: number;
  maxSlope: number;
  /** Only buildable in the valley, near the base. */
  valley: boolean;
  tiers: BuildingTier[];
}

export const BUILDING_TYPES: Record<BuildingTypeId, BuildingType> = {
  baseLodge: {
    id: 'baseLodge', name: 'Base lodge', blurb: 'Tickets, food, warmth and the way home.', group: 'lodging',
    radius: 15, maxSlope: 10, valley: true,
    tiers: [
      { name: 'Warming hut', cost: 0, upkeep: 60, minStars: 0, power: 8, seats: 14, stalls: 3, patrollers: 1, spaces: 60 },
      { name: 'Day lodge', cost: 13000, upkeep: 160, minStars: 0, power: 18, seats: 44, stalls: 6, patrollers: 1, spaces: 60 },
      { name: 'Grand lodge', cost: 46000, upkeep: 420, minStars: 2.4, power: 50, seats: 130, stalls: 14, patrollers: 2, spaces: 60 },
      { name: 'Alpine village', cost: 150000, upkeep: 1200, minStars: 3.4, power: 120, seats: 320, stalls: 26, patrollers: 2, spaces: 60 },
    ],
  },
  lodge: {
    id: 'lodge', name: 'Mountain lodge', blurb: 'Food and warmth. Place beside a run or near a lift.', group: 'lodging',
    radius: 12, maxSlope: 20, valley: false,
    tiers: [
      { name: 'Snack cabin', cost: 12000, upkeep: 110, minStars: 0, power: 7, seats: 22, stalls: 2 },
      { name: 'Mountain lodge', cost: 28000, upkeep: 280, minStars: 2.2, power: 18, seats: 70, stalls: 5 },
      { name: 'Summit restaurant', cost: 80000, upkeep: 700, minStars: 3.2, power: 50, seats: 180, stalls: 10 },
    ],
  },
  hotel: {
    id: 'hotel', name: 'Hotel', blurb: 'Overnight guests pay well and need no parking.', group: 'lodging',
    radius: 18, maxSlope: 13, valley: true,
    tiers: [
      { name: 'Guesthouse', cost: 42000, upkeep: 300, minStars: 2.4, power: 16, beds: 20 },
      { name: 'Ski hotel', cost: 80000, upkeep: 800, minStars: 3, power: 48, beds: 70 },
      { name: 'Grand hotel', cost: 190000, upkeep: 2100, minStars: 3.8, power: 130, beds: 190 },
    ],
  },
  bathroom: {
    id: 'bathroom', name: 'Bathrooms', blurb: 'Nobody praises them. Everybody notices when they are missing.', group: 'services',
    radius: 6, maxSlope: 22, valley: false,
    tiers: [
      { name: 'Outhouses', cost: 2400, upkeep: 25, minStars: 0, power: 0, stalls: 4 },
      { name: 'Heated restrooms', cost: 6000, upkeep: 70, minStars: 0, power: 4, stalls: 12 },
    ],
  },
  patrol: {
    id: 'patrol', name: 'Ski patrol', blurb: 'Reaches injured guests. Closer huts mean faster rescues.', group: 'services',
    radius: 8, maxSlope: 24, valley: false,
    tiers: [
      { name: 'Patrol hut', cost: 5500, upkeep: 60, minStars: 0, power: 2, patrollers: 2 },
      { name: 'Patrol station', cost: 13000, upkeep: 120, minStars: 1.8, power: 4, patrollers: 4 },
      { name: 'Rescue centre', cost: 38000, upkeep: 260, minStars: 3, power: 12, patrollers: 8 },
    ],
  },
  garage: {
    id: 'garage', name: 'Snowcat garage', blurb: 'Snowcats groom runs overnight.', group: 'services',
    radius: 11, maxSlope: 16, valley: false,
    tiers: [
      { name: 'One snowcat', cost: 8500, upkeep: 70, minStars: 0, power: 3, cats: 1 },
      { name: 'Three snowcats', cost: 19000, upkeep: 170, minStars: 0, power: 7, cats: 3 },
      { name: 'Seven snowcats', cost: 52000, upkeep: 380, minStars: 2.6, power: 16, cats: 7 },
    ],
  },
  school: {
    id: 'school', name: 'Ski school', blurb: 'Lessons earn money and make beginners safer.', group: 'services',
    radius: 9, maxSlope: 12, valley: true,
    tiers: [
      { name: 'Two instructors', cost: 7000, upkeep: 90, minStars: 0, power: 3, lessons: 14 },
      { name: 'Ski school', cost: 17000, upkeep: 240, minStars: 2, power: 8, lessons: 48 },
      { name: 'Academy', cost: 46000, upkeep: 620, minStars: 3, power: 20, lessons: 140 },
    ],
  },
  rental: {
    id: 'rental', name: 'Rental shop', blurb: 'Without skis to hire, many beginners stay home.', group: 'services',
    radius: 9, maxSlope: 12, valley: true,
    tiers: [
      { name: 'Rental shack', cost: 5500, upkeep: 50, minStars: 0, power: 3, rentals: 24 },
      { name: 'Rental shop', cost: 14000, upkeep: 140, minStars: 0, power: 7, rentals: 90 },
      { name: 'Demo centre', cost: 36000, upkeep: 360, minStars: 2.8, power: 18, rentals: 320 },
    ],
  },
  parking: {
    id: 'parking', name: 'Parking lot', blurb: 'When the lots fill up, cars turn around.', group: 'services',
    radius: 20, maxSlope: 9, valley: true,
    tiers: [
      { name: 'Gravel lot', cost: 4000, upkeep: 20, minStars: 0, power: 1, spaces: 70 },
      { name: 'Paved lot', cost: 9000, upkeep: 50, minStars: 0, power: 3, spaces: 190 },
      { name: 'Multi-storey', cost: 42000, upkeep: 180, minStars: 2.6, power: 12, spaces: 520 },
    ],
  },
  tubing: {
    id: 'tubing', name: 'Tubing hill', blurb: 'Snow tubes for families who do not ski. Needs a gentle slope near the base.', group: 'services',
    radius: 38, maxSlope: 17, valley: true,
    tiers: [
      { name: 'Two lanes', cost: 8000, upkeep: 70, minStars: 0, lanes: 2, power: 6 },
      { name: 'Four lanes', cost: 14000, upkeep: 130, minStars: 0, lanes: 4, power: 11 },
      { name: 'Eight lanes', cost: 34000, upkeep: 280, minStars: 2.6, lanes: 8, power: 22 },
    ],
  },
  substation: {
    id: 'substation', name: 'Substation', blurb: 'Buys power from the utility. Steady and simple, but you pay for every unit.', group: 'power',
    radius: 11, maxSlope: 12, valley: true,
    tiers: [
      { name: 'Small substation', cost: 5500, upkeep: 25, minStars: 0, supply: 100 },
      { name: 'Substation', cost: 15000, upkeep: 60, minStars: 0, supply: 320 },
      { name: 'Grid intertie', cost: 48000, upkeep: 150, minStars: 2.4, supply: 1000 },
    ],
  },
  generator: {
    id: 'generator', name: 'Diesel generator', blurb: 'Goes anywhere and starts at once. Fuel is dear, so keep it as backup.', group: 'power',
    radius: 6, maxSlope: 24, valley: false,
    tiers: [
      { name: 'Generator', cost: 3200, upkeep: 20, minStars: 0, supply: 45 },
      { name: 'Generator bank', cost: 8500, upkeep: 50, minStars: 0, supply: 150 },
    ],
  },
  windTurbine: {
    id: 'windTurbine', name: 'Wind turbine', blurb: 'Free power when it blows. Ridges and summits are windiest.', group: 'power',
    radius: 8, maxSlope: 30, valley: false,
    tiers: [
      { name: 'Wind turbine', cost: 19000, upkeep: 45, minStars: 0, supply: 120 },
      { name: 'Tall turbine', cost: 34000, upkeep: 80, minStars: 2.2, supply: 290 },
    ],
  },
  solar: {
    id: 'solar', name: 'Solar field', blurb: 'Free power on bright days. Nothing at night, so pair it with a battery.', group: 'power',
    radius: 15, maxSlope: 22, valley: false,
    tiers: [
      { name: 'Solar rows', cost: 12000, upkeep: 15, minStars: 0, supply: 85 },
      { name: 'Solar field', cost: 26000, upkeep: 35, minStars: 0, supply: 230 },
    ],
  },
  battery: {
    id: 'battery', name: 'Battery bank', blurb: 'Stores spare wind, sun and cheap night power for later.', group: 'power',
    radius: 7, maxSlope: 18, valley: false,
    tiers: [
      { name: 'Battery bank', cost: 9000, upkeep: 15, minStars: 0, supply: 80, store: 420 },
      { name: 'Battery hall', cost: 24000, upkeep: 40, minStars: 0, supply: 260, store: 1600 },
    ],
  },
};

export const BUILDING_ORDER: BuildingTypeId[] = [
  'lodge', 'hotel', 'bathroom', 'patrol', 'garage', 'rental', 'school', 'parking', 'tubing',
  'substation', 'generator', 'windTurbine', 'solar', 'battery',
];

export const HOOKUP_KW = 70;
export const CABLE_COST = 6;
export const LIGHTS_COST_PER_UNIT = 15;

// --- Runs --------------------------------------------------------------------------------------

export const RUN_WIDTHS = [
  { label: 'Narrow', width: 15 },
  { label: 'Standard', width: 22 },
  { label: 'Wide', width: 32 },
];
export const RUN_COST_PER_AREA = 0.42;
export const SNOWMAKING_COST_PER_UNIT = 17;
export const SNOWMAKING_NIGHT_COST_PER_UNIT = 0.42;
export const PARK_COST = 4000;
export const MAX_MIDWAYS = 2;
export const START_SNAP = 46;
export const JUNCTION_SNAP = 16;
export const END_SNAP = 62;
export const WALK_RANGE = 110;
/** How far from a lodge's wall a run can stop and still count as ending there. */
export const LODGE_SNAP = 34;
export const BUILDING_RANGE = 130;
export const RUN_STOP_RANGE = 52;

// --- Operations --------------------------------------------------------------------------------

export const MARKETING = [
  { name: 'Word of mouth', cost: 0, boost: 1 },
  { name: 'Local flyers', cost: 120, boost: 1.1 },
  { name: 'Regional radio', cost: 550, boost: 1.24 },
  { name: 'National campaign', cost: 2400, boost: 1.42 },
];

export const MAINTENANCE = [
  { name: 'Bare minimum', mult: 0.5, wear: 1.7 },
  { name: 'Standard', mult: 1, wear: 1 },
  { name: 'Meticulous', mult: 1.7, wear: 0.5 },
];

export const WAGES = [
  { name: 'Low', mult: 0.8, service: 0.84 },
  { name: 'Fair', mult: 1, service: 1 },
  { name: 'Generous', mult: 1.3, service: 1.16 },
];

export const PATROLLER_WAGE = 95;
/** The landowner's share of each day's takings: nothing up to the first limit, then a growing cut. */
export const LEASE_BANDS: readonly [upTo: number, share: number][] = [[14000, 0], [32000, 0.2], [Infinity, 0.4]];
/** Property tax, a share of what lifts, runs and buildings are worth, every day. */
export const PROPERTY_TAX = 0.0015;
export const CAT_AREA_PER_NIGHT = 15000;
export const CAT_COST_PER_NIGHT = 80;
export const START_CASH = 26000;
export const LOAN_STEP = 10000;
export const LOAN_RATE = 0.0022;
export const OVERDRAFT_DAYS = 5;

export const MIN_DEPTH = 12;
/** Off-piste needs enough snow to cover the stumps and rocks. */
export const WILD_DEPTH = 34;
export const WILD_WIDTH = 34;
export const WALK_SPEED = 10;
