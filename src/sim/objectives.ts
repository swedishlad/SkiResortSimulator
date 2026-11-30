import { BUILDING_TYPES } from './config';
import type { Sim } from './sim';

export interface Objective {
  id: string;
  title: string;
  detail: string;
  reward: number;
  done: (sim: Sim) => boolean;
  progress?: (sim: Sim) => [number, number];
}

const has = (sim: Sim, type: string, tier = 0) => sim.state.buildings.some((b) => b.type === type && b.tier >= tier);
const openRatings = (sim: Sim) =>
  new Set(sim.state.runs.filter((r) => r.open && !r.wild && sim.net.runs.get(r.id)?.connected).map((r) => r.rating));
const guestsBest = (sim: Sim) => Math.max(sim.state.guestsToday, ...sim.state.history.map((d) => d.guests), 0);

export const OBJECTIVES: Objective[] = [
  { id: 'firstRun', title: 'Cut your first run', detail: 'Draw a run from the top of the lift back to the lodge.', reward: 1000, done: (sim) => openRatings(sim).size > 0 },
  { id: 'twoRuns', title: 'Give guests a choice', detail: 'Open two runs with different ratings.', reward: 1500, done: (sim) => openRatings(sim).size >= 2 },
  { id: 'bathroom', title: 'A basic courtesy', detail: 'Build bathrooms.', reward: 800, done: (sim) => has(sim, 'bathroom') },
  { id: 'groom', title: 'Corduroy', detail: 'Build a snowcat garage.', reward: 1500, done: (sim) => has(sim, 'garage') },
  { id: 'patrol', title: 'Someone to call', detail: 'Build a ski patrol hut.', reward: 1500, done: (sim) => has(sim, 'patrol') },
  { id: 'upgradeLift', title: 'Take two', detail: 'Own a double chair or better.', reward: 2500, done: (sim) => sim.state.lifts.some((l) => !['single', 'carpet'].includes(l.type)) },
  { id: 'guests60', title: 'Word gets around', detail: 'Welcome 60 guests in one day.', reward: 2500, done: (sim) => guestsBest(sim) >= 60, progress: (sim) => [guestsBest(sim), 60] },
  { id: 'secondLift', title: 'Branching out', detail: 'Run two lifts.', reward: 3000, done: (sim) => sim.state.lifts.length >= 2, progress: (sim) => [sim.state.lifts.length, 2] },
  { id: 'lodge2', title: 'Room to sit down', detail: 'Upgrade the base lodge.', reward: 2500, done: (sim) => has(sim, 'baseLodge', 1) },
  { id: 'allColors', title: 'Something for everyone', detail: 'Open green, blue and black runs.', reward: 5000, done: (sim) => { const r = openRatings(sim); return r.has(0) && r.has(1) && (r.has(2) || r.has(3)); } },
  { id: 'power', title: 'Lights on', detail: 'Build a power source and bring a cable up the mountain.', reward: 3000, done: (sim) => sim.state.powerLines.some((l) => l.invested > 0) && sim.state.buildings.some((b) => ['substation', 'generator', 'windTurbine', 'solar'].includes(b.type)) },
  { id: 'tubing', title: 'Fun for everyone', detail: 'Open a tubing hill.', reward: 2500, done: (sim) => has(sim, 'tubing') },
  { id: 'wild', title: 'Off the map', detail: 'Open a glade or off-piste run.', reward: 2000, done: (sim) => sim.state.runs.some((r) => r.wild && sim.net.runs.get(r.id)?.connected) },
  { id: 'night', title: 'After hours', detail: 'Welcome 25 evening guests in one night.', reward: 6000, done: (sim) => sim.state.eveningGuests >= 25, progress: (sim) => [sim.state.eveningGuests, 25] },
  { id: 'rep3', title: 'Three stars', detail: 'Reach a 3-star reputation.', reward: 6000, done: (sim) => sim.stars >= 3, progress: (sim) => [Math.round(sim.stars * 10) / 10, 3] },
  { id: 'guests200', title: 'A proper resort', detail: 'Welcome 200 guests in one day.', reward: 8000, done: (sim) => guestsBest(sim) >= 200, progress: (sim) => [guestsBest(sim), 200] },
  { id: 'summit', title: 'Top of the world', detail: 'Build a lift to within 30 m of the summit.', reward: 12000, done: (sim) => [...sim.net.lifts.values()].some((l) => l.topY > sim.terrain.maxHeight - 30) },
  { id: 'cleanWeek', title: 'Nobody gets hurt', detail: 'Hold a safety rating of 92.', reward: 6000, done: (sim) => sim.state.safety >= 92 && sim.state.totalDays > 10 && guestsBest(sim) >= 60, progress: (sim) => [Math.round(sim.state.safety), 92] },
  { id: 'hotel', title: 'Stay the night', detail: 'Build a hotel.', reward: 10000, done: (sim) => has(sim, 'hotel') },
  { id: 'express', title: 'High speed', detail: 'Own an express quad, bubble six or gondola.', reward: 12000, done: (sim) => sim.state.lifts.some((l) => ['express', 'six', 'gondola'].includes(l.type)) },
  { id: 'guests600', title: 'Destination', detail: 'Welcome 600 guests in one day.', reward: 25000, done: (sim) => guestsBest(sim) >= 600, progress: (sim) => [guestsBest(sim), 600] },
  { id: 'rep4', title: 'Four stars', detail: 'Reach a 4-star reputation.', reward: 25000, done: (sim) => sim.stars >= 4, progress: (sim) => [Math.round(sim.stars * 10) / 10, 4] },
  { id: 'profit20k', title: 'Cash machine', detail: 'Clear $20,000 profit in one day.', reward: 20000, done: (sim) => sim.state.bestDay >= 20000, progress: (sim) => [Math.round(sim.state.bestDay), 20000] },
  { id: 'million', title: 'Millionaire', detail: 'Reach a net worth of $1,000,000.', reward: 50000, done: (sim) => sim.netWorth >= 1_000_000, progress: (sim) => [sim.netWorth, 1_000_000] },
  { id: 'maxed', title: 'Alpine village', detail: 'Upgrade the base lodge all the way.', reward: 40000, done: (sim) => has(sim, 'baseLodge', BUILDING_TYPES.baseLodge.tiers.length - 1) },
];

export function activeObjectives(sim: Sim, count = 3): Objective[] {
  return OBJECTIVES.filter((o) => !sim.state.objectivesDone.includes(o.id)).slice(0, count);
}

export function checkObjectives(sim: Sim): void {
  const s = sim.state;
  for (const o of OBJECTIVES) {
    if (s.objectivesDone.includes(o.id) || !o.done(sim)) continue;
    s.objectivesDone.push(o.id);
    sim.earn('bonuses', o.reward);
    sim.alert('good', `${o.title}: earned $${o.reward.toLocaleString('en-US')}`);
  }
}
