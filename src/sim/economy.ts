import { BUILDING_TYPES, LIFT_TYPES, MARKETING, WEEKDAYS } from './config';
import { clamp, smoothstep } from './geometry';
import type { Sim } from './sim';
import type { GameState } from './types';

/** Average waits reported by the network of open runs. */
export interface Offer {
  /** Open run length, where 300 units is one unit of terrain. */
  terrain: number;
  ratings: Set<number>;
  /** Share of the mountain's height the lifts reach. */
  reach: number;
  amenity: number;
  snow: number;
  /** Fresh off-piste terrain, same units as terrain. */
  wild: number;
}

export function offer(sim: Sim): Offer {
  const s = sim.state;
  let terrain = 0;
  let snow = 0;
  let length = 0;
  let wild = 0;
  const ratings = new Set<number>();
  // Only runs that some running lift can deliver people to are on offer.
  const served = new Set<number>();
  for (const l of s.lifts) if (sim.liftRunning(l)) for (const id of sim.net.lifts.get(l.id)!.reach) served.add(id);
  for (const run of s.runs) {
    const info = sim.net.runs.get(run.id);
    if (!info?.connected || !served.has(run.id) || !sim.runOpen(run, info)) continue;
    if (run.wild) {
      // Only worth the trip when there is something fresh in there.
      const fresh = smoothstep(3, 18, run.powder);
      terrain += (info.length / 300) * (0.08 + 0.4 * fresh);
      wild += (info.length / 300) * fresh;
      if (fresh > 0.3) ratings.add(run.rating);
      continue;
    }
    terrain += info.length / 300;
    length += info.length;
    snow += run.quality * info.length;
    ratings.add(run.rating);
  }
  let top = sim.terrain.baseHeight;
  for (const l of s.lifts) if (l.open) top = Math.max(top, sim.net.lifts.get(l.id)!.topY);
  let amenity = 0;
  for (const b of s.buildings) {
    if (b.type !== 'parking' && b.type !== 'garage' && BUILDING_TYPES[b.type].group !== 'power') amenity += 0.035 * (b.tier + 1);
  }
  for (const l of s.lifts) amenity += LIFT_TYPES[l.type].tier * 0.02;
  return {
    terrain, ratings, wild,
    reach: (top - sim.terrain.baseHeight) / (sim.terrain.maxHeight - sim.terrain.baseHeight),
    amenity: Math.min(1.6, amenity),
    snow: length > 0 ? snow / length / 100 : 0.8,
  };
}

/** What guests think a day here is worth. */
export function fairPrice(sim: Sim): number {
  const o = offer(sim);
  const size = Math.pow(Math.max(0.4, o.terrain), 0.5);
  const base = 23 + 7 * size * (1 + 0.06 * (o.ratings.size - 1)) * (1 + 0.25 * o.reach) + o.amenity * 11;
  return base * (0.72 + sim.state.reputation / 180);
}

export function priceFactor(ratio: number): number {
  return clamp(Math.exp(1.35 * (1 - ratio)), 0.04, 1.55);
}

export function dayOfWeek(s: GameState): number {
  return (s.totalDays - 1) % 7;
}

export function holiday(s: GameState): string | null {
  if (s.day >= 16 && s.day <= 21) return 'Holiday week';
  if (s.day >= 31 && s.day <= 33) return 'Long weekend';
  return null;
}

export function calendarFactor(s: GameState): number {
  const name = WEEKDAYS[dayOfWeek(s)];
  let f = name === 'Sat' || name === 'Sun' ? 1.32 : name === 'Fri' ? 1.08 : 0.9;
  if (holiday(s)) f *= 1.3;
  return f;
}

/** Skill mix of people who would consider coming, before checking there is anything for them to ski. */
const SKILL_MIX = [
  { name: 'Beginners', lo: 0.02, hi: 0.26, weight: 0.3 },
  { name: 'Intermediates', lo: 0.26, hi: 0.55, weight: 0.38 },
  { name: 'Advanced', lo: 0.55, hi: 0.8, weight: 0.22 },
  { name: 'Experts', lo: 0.8, hi: 0.99, weight: 0.1 },
];

export function skillDemand(sim: Sim): { name: string; lo: number; hi: number; weight: number }[] {
  const o = offer(sim);
  const school = sim.state.buildings.some((b) => b.type === 'school');
  const rental = sim.state.buildings.some((b) => b.type === 'rental');
  return SKILL_MIX.map((m, i) => {
    const exact = o.ratings.has(i);
    const near = o.ratings.has(i - 1) || o.ratings.has(i + 1);
    let pull = exact ? 1 : near ? 0.42 : 0.1;
    if (i === 0) pull *= (rental ? 1 : 0.6) * (school ? 1.25 : 1);
    if (i === 1) pull *= rental ? 1 : 0.85;
    // Word of untouched snow travels fast among people who can ski it.
    if (i >= 2) pull *= 1 + Math.min(0.9, o.wild * 0.4);
    return { ...m, weight: m.weight * pull };
  });
}

export interface DemandBreakdown {
  total: number;
  attraction: number;
  reputation: number;
  price: number;
  weather: number;
  calendar: number;
  marketing: number;
  events: number;
  safety: number;
  mouth: number;
}

export function demand(sim: Sim): DemandBreakdown {
  const s = sim.state;
  const o = offer(sim);
  if (o.ratings.size === 0) {
    return { total: 0, attraction: 0, reputation: 1, price: 1, weather: 1, calendar: 1, marketing: 1, events: 1, safety: 1, mouth: 1 };
  }
  const variety = 1 + 0.1 * (o.ratings.size - 1);
  const audience = skillDemand(sim).reduce((a, m) => a + m.weight, 0);
  const attraction = (20 + 15 * Math.pow(o.terrain, 0.76) * variety * (1 + 0.4 * o.reach)) * (1 + o.amenity * 0.6) * (0.35 + 0.65 * audience);
  const reputation = 0.25 + 0.85 * Math.pow(s.reputation / 50, 1.5);
  const price = priceFactor(s.ticketPrice / fairPrice(sim));
  const kinds = { sunny: 1.1, cloudy: 1, snow: 1.02, storm: 0.6, fog: 0.8, thaw: 0.78 };
  const weather = kinds[s.weather.kind] * (0.62 + 0.42 * o.snow);
  const calendar = calendarFactor(s);
  const marketing = MARKETING[s.marketing].boost;
  const events = s.effects.reduce((a, e) => a * e.demand, 1);
  const safety = 0.72 + 0.28 * (s.safety / 100);
  // Word of mouth: a miserable crowd tells its friends to stay home long before the star rating catches up.
  const mouth = 0.12 + 0.88 * smoothstep(18, 62, s.satisfaction) + 0.12 * smoothstep(62, 90, s.satisfaction);
  return {
    total: attraction * reputation * price * weather * calendar * marketing * events * safety * mouth,
    attraction, reputation, price, weather, calendar, marketing, events, safety, mouth,
  };
}

export function parkingSpaces(sim: Sim): number {
  return sim.state.buildings.reduce((a, b) => a + (BUILDING_TYPES[b.type].tiers[b.tier].spaces ?? 0), 0);
}

export function hotelBeds(sim: Sim): number {
  return sim.state.buildings.reduce((a, b) => a + (sim.unpowered.has(`b${b.id}`) ? 0 : BUILDING_TYPES[b.type].tiers[b.tier].beds ?? 0), 0);
}

export function lessonSlots(sim: Sim): number {
  return sim.state.buildings.reduce((a, b) => a + (sim.unpowered.has(`b${b.id}`) ? 0 : BUILDING_TYPES[b.type].tiers[b.tier].lessons ?? 0), 0);
}

export function rentalSets(sim: Sim): number {
  return sim.state.buildings.reduce((a, b) => a + (sim.unpowered.has(`b${b.id}`) ? 0 : BUILDING_TYPES[b.type].tiers[b.tier].rentals ?? 0), 0);
}
