// Prints a day-by-day report of the bot playing:
//   npm run balance            (settings come from SEED and DAYS)
import { it } from 'vitest';
import { operatingProfit, revenue } from '../src/sim/days';
import { newGame } from '../src/sim/sim';
import { playDays } from './bot';

it('balance report', () => {
  const seed = process.env.SEED ?? 'alpha';
  const days = Number(process.env.DAYS ?? 40);
  const t0 = performance.now();
  const sim = newGame(seed);
  const rows = [`${seed}: ${sim.terrain.name}, ${sim.terrain.archetype}, vertical ${sim.terrain.stats.vertical}`];
  playDays(sim, days, () => {
    const h = sim.state.history[sim.state.history.length - 1];
    if (h.day > 8 && h.day % Math.max(1, Math.floor(days / 24)) !== 0) return;
    const top = Object.entries(sim.state.lastThoughts)
      .sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k}:${v}`).join(' ');
    const wait = Math.max(...sim.state.lifts.map((l) => l.lastWait)).toFixed(0);
    rows.push(
      `d${String(h.day).padStart(3)} g${String(h.guests).padStart(4)} away${h.turnedAway} sat${h.satisfaction} safe${h.safety} ` +
      `rep${h.reputation} inj${h.injuries} rev${Math.round(revenue(h.ledger))} op${Math.round(operatingProfit(h.ledger))} ` +
      `cash${h.cash} nw${h.netWorth} L${sim.state.lifts.length} R${sim.state.runs.length} B${sim.state.buildings.length} ` +
      `wait${wait} $${sim.state.ticketPrice} | ${top}`,
    );
    if (process.env.DETAIL) {
      rows.push(`      ${Object.entries(h.ledger).filter(([, v]) => v !== 0).map(([k, v]) => `${k}${v}`).join(' ')}`);
    }
  });
  rows.push(`bankrupt=${sim.state.bankrupt} ms/day=${((performance.now() - t0) / days).toFixed(0)} ratings=${sim.state.runs.map((r) => r.rating).join('')}`);
  process.stdout.write(`${rows.join('\n')}\n`);
});
