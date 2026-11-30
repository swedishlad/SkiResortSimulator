import { BUILDING_TYPES } from './config';
import { clamp, dist, smoothstep } from './geometry';
import { afterDusk } from './evening';
import { removeGuest, think } from './guests';
import type { RunInfo } from './network';
import type { Sim } from './sim';
import type { Guest, Patroller, Run } from './types';
import { visibility } from './weather';

const PATROL_SPEED = 34;

/** Matches the patrol roster to the huts that exist. */
export function syncPatrollers(sim: Sim): void {
  const s = sim.state;
  const keep: Patroller[] = [];
  for (const b of s.buildings) {
    const want = BUILDING_TYPES[b.type].tiers[b.tier].patrollers ?? 0;
    const have = s.patrollers.filter((p) => p.buildingId === b.id);
    for (let i = 0; i < want; i++) {
      keep.push(have[i] ?? { id: sim.nextId(), buildingId: b.id, x: b.x, z: b.z, state: 'idle', guestId: -1, timer: 0 });
    }
  }
  s.patrollers = keep;
}

/** Chance of a fall bad enough to need help. Returns true if it happened. */
export function rollInjury(
  sim: Sim, g: Guest, run: Run, info: RunInfo, over: number, density: number, dt: number,
): boolean {
  const s = sim.state;
  const q = run.quality / 100;
  let hazard = 0.00013;
  hazard *= Math.exp(1.55 * clamp(over - 0.25, 0, 2.6));
  hazard *= 1 + 1.6 * (1 - q) * (1 - q);
  hazard *= 1 + 0.5 * Math.max(0, density - 2.4);
  hazard *= 1 / Math.max(0.35, visibility(s.weather.kind));
  hazard *= 1 + 0.9 * Math.max(0, 0.35 - g.energy) / 0.35;
  hazard *= run.width < 18 ? 1.3 : run.width > 28 ? 0.8 : 1;
  hazard *= 1 + 0.9 * smoothstep(26, 14, run.depth);
  if (run.park) hazard *= 1.12;
  // Trees, stumps and tracked-out crud.
  if (run.wild) hazard *= 2.1 + 0.9 * (1 - smoothstep(4, 16, run.powder));
  if (afterDusk(sim)) hazard *= run.lights && !sim.unpowered.has(`r${run.id}`) ? 1.15 : 2.6;
  if (g.lesson) hazard *= 0.55;
  if (sim.rng.next() >= hazard * dt) return false;
  injure(sim, g, run, info);
  return true;
}

export function injure(sim: Sim, g: Guest, run: Run, info: RunInfo): void {
  const s = sim.state;
  const roll = sim.rng.next() + clamp(info.difficulty - 2, 0, 2) * 0.06;
  g.severity = roll < 0.7 ? 1 : roll < 0.95 ? 2 : 3;
  g.state = 'injured';
  g.waited = 0;
  s.injuriesToday++;
  run.injuriesToday++;
  run.injuriesTotal++;
  s.incidentScore += g.severity === 1 ? 0.5 : g.severity === 2 ? 1 : 2;
  const label = ['', 'A minor injury', 'An injury', 'A serious injury'][g.severity];
  if (g.severity > 1) sim.alert(g.severity === 3 ? 'bad' : 'warn', `${label} on ${run.name}`, g);
  for (const other of s.guests) {
    if (other !== g && other.state === 'skiing' && other.runId === run.id && dist(other, g) < 55 && sim.rng.chance(0.4)) {
      other.happy -= g.severity * 1.5;
      think(sim, other, 'accident');
    }
  }
}

export function stepSafety(sim: Sim, dt: number): void {
  const s = sim.state;
  for (const g of s.guests) {
    if (g.state !== 'injured') continue;
    g.waited += dt;
    g.happy = Math.max(0, g.happy - dt * 0.6);
    if (!s.patrollers.some((p) => p.guestId === g.id)) {
      let best: Patroller | null = null;
      for (const p of s.patrollers) {
        if (p.state !== 'idle' && p.state !== 'returning') continue;
        if (!best || dist(p, g) < dist(best, g)) best = p;
      }
      if (best) {
        best.state = 'responding';
        best.guestId = g.id;
      }
    }
  }
  for (const g of s.guests.filter((x) => x.state === 'injured' && x.waited > 75)) {
    s.incidentScore += 1.5;
    s.reputation = Math.max(0, s.reputation - 0.6);
    sim.alert('bad', 'An injured guest gave up waiting for patrol and was helped down by strangers', g);
    g.happy = Math.min(g.happy, 8);
    for (const p of s.patrollers) {
      if (p.guestId === g.id) {
        p.guestId = -1;
        p.state = 'returning';
      }
    }
    removeGuest(sim, g);
  }

  for (const p of s.patrollers) {
    const hut = s.buildings.find((b) => b.id === p.buildingId);
    if (!hut) continue;
    const speed = PATROL_SPEED * (hut.type === 'patrol' ? 1 + hut.tier * 0.22 : 0.72);
    switch (p.state) {
      case 'idle':
        p.x = hut.x;
        p.z = hut.z;
        break;
      case 'responding': {
        const g = sim.guestById.get(p.guestId);
        if (!g) {
          p.state = 'returning';
          p.guestId = -1;
        } else if (moveToward(p, g.x, g.z, speed * dt)) {
          p.state = 'treating';
          p.timer = 2 + g.severity * 1.5;
        }
        break;
      }
      case 'treating': {
        p.timer -= dt;
        if (p.timer > 0) break;
        const g = sim.guestById.get(p.guestId);
        if (g) {
          const slow = g.waited > 30;
          think(sim, g, slow ? 'slowRescue' : 'rescued');
          if (slow) {
            s.incidentScore += 0.5;
            s.reputation = Math.max(0, s.reputation - 0.12 * g.severity);
          } else g.happy += 12;
          considerClaim(sim, g, slow);
          g.state = 'rescued';
        }
        p.state = 'returning';
        break;
      }
      case 'returning': {
        const home = moveToward(p, hut.x, hut.z, speed * 0.85 * dt);
        const g = p.guestId >= 0 ? sim.guestById.get(p.guestId) : undefined;
        if (g && g.state === 'rescued') {
          g.x = p.x;
          g.z = p.z;
        }
        if (home) {
          if (g && g.state === 'rescued') removeGuest(sim, g);
          p.guestId = -1;
          p.state = 'idle';
        }
      }
    }
  }
}

function moveToward(p: Patroller, x: number, z: number, step: number): boolean {
  const dx = x - p.x;
  const dz = z - p.z;
  const d = Math.hypot(dx, dz);
  if (d <= step) {
    p.x = x;
    p.z = z;
    return true;
  }
  p.x += (dx / d) * step;
  p.z += (dz / d) * step;
  return false;
}

/** Serious or badly handled injuries can end in a lawsuit. */
function considerClaim(sim: Sim, g: Guest, slow: boolean): void {
  const s = sim.state;
  const run = sim.runById.get(g.runId);
  const info = sim.net.runs.get(g.runId);
  const misleading = run && info ? Math.max(0, info.difficulty - (run.rating + 1)) : 0;
  const chance = (g.severity === 3 ? 0.22 : g.severity === 2 ? 0.05 : 0.005) * (slow ? 1.8 : 1) * (1 + misleading * 2.4);
  if (!sim.rng.chance(chance)) return;
  const scale = 1 + Math.min(4, s.guestsToday / 250);
  const amount = Math.round((sim.rng.range(700, 2200) * g.severity * scale * (1 + misleading)) / 50) * 50;
  sim.spend('claims', amount);
  const why = misleading > 0.2 && run ? `: the ${run.name} sign understated its difficulty` : slow ? ': patrol was slow to arrive' : '';
  sim.alert('bad', `Injury claim settled for $${amount.toLocaleString('en-US')}${why}`, g);
}

// --- Avalanches --------------------------------------------------------------------------------

/** Only steep runs can slide. */
export function slidePotential(info: RunInfo): number {
  return smoothstep(25, 36, info.steep);
}

/** Overnight: new snow loads the steep runs, settling and control work unload them. */
export function updateAvalancheHazard(sim: Sim, newSnow: number): void {
  const s = sim.state;
  const level = Math.max(-1, ...s.buildings.filter((b) => b.type === 'patrol').map((b) => b.tier));
  for (const run of s.runs) {
    const info = sim.net.runs.get(run.id)!;
    const p = Math.min(1, slidePotential(info) * (run.wild ? 1.35 : 1));
    run.avalancheClosed = false;
    if (p <= 0) {
      run.avalanche = 0;
      continue;
    }
    run.avalanche = clamp(run.avalanche * 0.7 + newSnow * 2.1 * p, 0, 100);
    if (s.avalancheControl && level >= 1 && run.avalanche > 22) {
      sim.spend('wages', 90 + Math.round(info.length * 0.2));
      run.avalanche *= level >= 2 ? 0.08 : 0.22;
    }
  }
}

/** Hourly roll for each loaded run. */
export function rollAvalanches(sim: Sim): void {
  for (const run of sim.state.runs) {
    if (run.avalanche < 34 || run.avalancheClosed) continue;
    const chance = ((run.avalanche - 30) / 70) ** 2 * 0.11;
    if (!sim.rng.chance(chance)) continue;
    const info = sim.net.runs.get(run.id)!;
    run.avalancheClosed = true;
    run.avalanche = 5;
    run.quality = Math.min(run.quality, 35);
    const mid = info.path[Math.floor(info.path.length / 2)];
    const caught = sim.state.guests.filter((g) => g.state === 'skiing' && g.runId === run.id);
    for (const g of caught) if (sim.rng.chance(0.45)) injure(sim, g, run, info);
    if (caught.length > 0) sim.state.reputation = Math.max(0, sim.state.reputation - 2.5);
    sim.alert('bad', `Avalanche on ${run.name}! Closed for the day${caught.length ? `, ${caught.length} ${caught.length === 1 ? 'guest was' : 'guests were'} on it` : ''}`, mid);
    sim.refreshRoutes();
  }
}
