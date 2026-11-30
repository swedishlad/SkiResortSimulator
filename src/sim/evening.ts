import { DAY_END, LAST_CHAIR, LIGHTS_COST_PER_UNIT } from './config';
import { calendarFactor, demand, fairPrice, offer, priceFactor } from './economy';
import { clamp } from './geometry';
import type { Plan } from './actions';
import { COVER_NEEDED } from './power';
import type { Sim } from './sim';
import type { Run } from './types';

// Night skiing: floodlit runs, an evening ticket and a later closing time.

/** Once the sun is behind the ridge only lit runs stay open. */
export const DUSK = 16 * 60 + 30;
export const EVENING_LAST_CHAIR = 20 * 60 + 30;
export const EVENING_END = 21 * 60 + 30;
/** When the resort decides whether tonight's session goes ahead. */
export const EVENING_CALL = 15 * 60 + 45;

export function dayEnd(sim: Sim): number {
  return sim.state.eveningToday ? EVENING_END : DAY_END;
}

export function lastChair(sim: Sim): number {
  return sim.state.eveningToday ? EVENING_LAST_CHAIR : LAST_CHAIR;
}

export function afterDusk(sim: Sim): boolean {
  return sim.state.eveningToday && sim.state.phase === 'day' && sim.state.minute >= DUSK;
}

/** Lit, wired and otherwise fit to ski tonight. */
export function canLight(sim: Sim, run: Run): boolean {
  const cover = sim.power.run.get(run.id);
  return !!run.lights && run.open && !!sim.net.runs.get(run.id)?.connected && !!cover?.grid?.hasSource && cover.share >= COVER_NEEDED;
}

export function litRuns(sim: Sim): Run[] {
  return sim.state.runs.filter((r) => canLight(sim, r));
}

export function lightsCost(sim: Sim, run: Run): number {
  return Math.round(((sim.net.runs.get(run.id)?.length ?? 0) * LIGHTS_COST_PER_UNIT) / 10) * 10;
}

export function addLights(sim: Sim, run: Run): Plan {
  const cost = lightsCost(sim, run);
  if (run.wild) return { ok: false, reason: 'Off-piste runs stay wild', cost };
  if (run.lights) return { ok: false, reason: 'Already lit', cost };
  if (cost > sim.state.cash) return { ok: false, reason: 'Not enough cash', cost };
  sim.spend('construction', cost);
  run.lights = true;
  run.invested += cost;
  sim.rebuild();
  return { ok: true, reason: '', cost };
}

/** Share of the resort's open terrain that is lit. */
export function litShare(sim: Sim): number {
  const length = litRuns(sim).reduce((a, r) => a + (sim.net.runs.get(r.id)?.length ?? 0), 0);
  return clamp(length / 300 / Math.max(0.8, offer(sim).terrain * 0.6), 0, 1);
}

export function fairNightPrice(sim: Sim): number {
  return fairPrice(sim) * (0.32 + 0.3 * litShare(sim));
}

export function eveningDemand(sim: Sim): number {
  const s = sim.state;
  const share = litShare(sim);
  if (share <= 0) return 0;
  const d = demand(sim);
  // Undo the day's own price effect; evenings are sold on their own ticket.
  const base = d.price > 0 ? d.total / d.price : 0;
  const weekend = calendarFactor(s) > 1 ? 1.2 : 0.85;
  return base * 0.42 * (0.35 + 0.65 * share) * weekend * priceFactor(s.nightPrice / Math.max(4, fairNightPrice(sim)));
}

/** Called once in the afternoon: opens the session and books the evening crowd. */
export function callEvening(sim: Sim): void {
  const s = sim.state;
  s.eveningToday = s.nightSkiing && litRuns(sim).length > 0 && s.weather.kind !== 'storm';
  if (!s.eveningToday) {
    if (s.nightSkiing && s.weather.kind === 'storm') sim.alert('info', 'Night skiing is cancelled because of the blizzard');
    return;
  }
  const n = Math.round(eveningDemand(sim) * sim.rng.range(0.9, 1.1));
  for (let i = 0; i < n; i++) s.arrivals.push(Math.min(18.7 * 60, 16 * 60 + 5 + Math.abs(sim.rng.gauss()) * 60));
  s.arrivals.sort((a, b) => Math.abs(a) - Math.abs(b));
}
