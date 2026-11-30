import { calendarFactor } from './economy';
import { clamp } from './geometry';
import type { Sim } from './sim';

interface EventDef {
  key: string;
  title: string;
  body: (sim: Sim) => string;
  when: (sim: Sim) => boolean;
  choices: { label: string; detail: (sim: Sim) => string; run: (sim: Sim) => void }[];
}

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const scale = (sim: Sim) => 1 + sim.state.totalGuests / Math.max(1, sim.state.totalDays) / 60;
const rep = (sim: Sim, by: number) => {
  sim.state.reputation = clamp(sim.state.reputation + by, 2, 100);
};
const effect = (sim: Sim, key: string, label: string, days: number, demand: number, happy = 0) => {
  sim.state.effects = sim.state.effects.filter((e) => e.key !== key);
  // Expires at the start of the day after the last one it covers.
  sim.state.effects.push({ key, label, daysLeft: days, demand, happy });
};

const EVENTS: EventDef[] = [
  {
    key: 'school', title: 'School trip',
    body: () => 'A local school wants to bring its ski club for three days, at a group rate.',
    when: (sim) => sim.state.runs.some((r) => r.rating <= 1),
    choices: [
      { label: 'Welcome them', detail: () => 'Crowds up 25% for 3 days, +1.5 reputation', run: (sim) => { effect(sim, 'school', 'School trip', 3, 1.25); rep(sim, 1.5); } },
      { label: 'Politely decline', detail: () => 'Nothing changes', run: () => {} },
    ],
  },
  {
    key: 'race', title: 'Race league',
    body: () => 'A regional race league is looking for a hill for this weekend\'s slalom.',
    when: (sim) => sim.state.runs.some((r) => r.rating >= 2) && sim.stars > 1.8,
    choices: [
      { label: 'Host the race', detail: (sim) => `Earn ${money(900 * scale(sim))}. Guests grumble about closed lanes`, run: (sim) => { sim.earn('bonuses', Math.round(900 * scale(sim))); effect(sim, 'race', 'Race weekend', 2, 1.12, -3); rep(sim, 1); } },
      { label: 'Keep the hill open', detail: () => 'Nothing changes', run: () => {} },
    ],
  },
  {
    key: 'film', title: 'Film crew',
    body: () => 'A ski film crew wants to shoot your steepest lines in fresh snow.',
    when: (sim) => sim.state.runs.some((r) => r.rating >= 2 && r.powder > 8),
    choices: [
      { label: 'Let them shoot', detail: () => 'Demand up 15% for 6 days', run: (sim) => effect(sim, 'film', 'Film release', 6, 1.15) },
      { label: 'Charge a location fee', detail: (sim) => `Earn ${money(700 * scale(sim))}`, run: (sim) => sim.earn('bonuses', Math.round(700 * scale(sim))) },
    ],
  },
  {
    key: 'review', title: 'Magazine review',
    body: () => 'An inspector from a ski magazine is on the mountain today, unannounced.',
    when: (sim) => sim.state.totalDays > 6,
    choices: [
      {
        label: 'Carry on as normal', detail: (sim) => sim.state.satisfaction > 62 ? 'Guests seem happy. Likely a good write-up' : 'Guests seem unhappy. Likely a poor write-up',
        run: (sim) => {
          const good = sim.state.satisfaction + sim.rng.gauss() * 8 > 60;
          rep(sim, good ? 3 : -3);
          sim.alert(good ? 'good' : 'bad', good ? 'The magazine loved the place' : 'The magazine was not impressed');
        },
      },
      { label: 'Roll out the red carpet', detail: (sim) => `Costs ${money(600 * scale(sim))}, +2 reputation`, run: (sim) => { sim.spend('marketing', Math.round(600 * scale(sim))); rep(sim, 2); } },
    ],
  },
  {
    key: 'inspection', title: 'Safety inspector',
    body: (sim) => `The lift and slope inspector has arrived. Your safety rating is ${Math.round(sim.state.safety)}.`,
    when: (sim) => sim.state.totalDays > 8,
    choices: [
      {
        label: 'Open the books', detail: (sim) => sim.state.safety >= 75 ? 'You should pass' : `You may be fined ${money(1200 * scale(sim))}`,
        run: (sim) => {
          const worn = sim.state.lifts.some((l) => l.condition < 45);
          if (sim.state.safety >= 75 && !worn) {
            rep(sim, 2);
            sim.alert('good', 'Passed inspection with a commendation');
          } else {
            sim.spend('claims', Math.round(1200 * scale(sim)));
            rep(sim, -1.5);
            sim.alert('bad', worn ? 'Fined over a badly worn lift' : 'Fined over slope safety');
          }
        },
      },
      { label: 'Pay for a safety audit first', detail: (sim) => `Costs ${money(500 * scale(sim))}. Safety +6, no fine`, run: (sim) => { sim.spend('wages', Math.round(500 * scale(sim))); sim.state.safety = clamp(sim.state.safety + 6, 0, 100); } },
    ],
  },
  {
    key: 'power', title: 'Power failure',
    body: () => 'A line came down overnight. The lifts can run on rented generators, or wait for the utility.',
    when: (sim) => sim.state.lifts.length > 1 && sim.state.totalDays > 5,
    choices: [
      { label: 'Rent generators', detail: (sim) => `Costs ${money(260 * sim.state.lifts.length)}`, run: (sim) => sim.spend('lifts', 260 * sim.state.lifts.length) },
      {
        label: 'Wait for the utility', detail: () => 'Half the lifts start the day stopped',
        run: (sim) => {
          sim.state.lifts.forEach((l, i) => { if (i % 2 === 1) l.broken = Math.max(l.broken, 95); });
          sim.refreshRoutes();
        },
      },
    ],
  },
  {
    key: 'celebrity', title: 'Famous guest',
    body: () => 'A well-known actor wants a private morning on the mountain. Their followers will hear all about it.',
    when: (sim) => sim.stars > 2.6,
    choices: [
      { label: 'Close a lift for them', detail: () => 'Other guests notice. Demand up 22% for 5 days', run: (sim) => { effect(sim, 'celebrity', 'Celebrity buzz', 5, 1.22, -2); } },
      { label: 'Offer a guided tour', detail: () => 'Demand up 8% for 5 days', run: (sim) => effect(sim, 'celebrity', 'Celebrity visit', 5, 1.08) },
    ],
  },
  {
    key: 'staff', title: 'Staff request',
    body: () => 'Your crew has been working long days. They are asking for a bonus before the weekend.',
    when: (sim) => sim.state.totalDays > 10 && sim.state.wages < 2,
    choices: [
      { label: 'Pay the bonus', detail: (sim) => `Costs ${money(420 * scale(sim))}. Cheerful service for 5 days`, run: (sim) => { sim.spend('wages', Math.round(420 * scale(sim))); effect(sim, 'staff', 'Cheerful staff', 5, 1, 3); } },
      { label: 'Not this time', detail: () => 'Grumpy service for 4 days', run: (sim) => effect(sim, 'staff', 'Grumpy staff', 4, 1, -4) },
    ],
  },
  {
    key: 'bus', title: 'City bus line',
    body: () => 'The regional bus company will run a ski bus if you underwrite it.',
    when: (sim) => sim.state.totalDays > 4,
    choices: [
      { label: 'Underwrite it', detail: (sim) => `Costs ${money(650 * scale(sim))}. Demand up 14% for 8 days`, run: (sim) => { sim.spend('marketing', Math.round(650 * scale(sim))); effect(sim, 'bus', 'Ski bus', 8, 1.14); } },
      { label: 'Pass', detail: () => 'Nothing changes', run: () => {} },
    ],
  },
  {
    key: 'rival', title: 'Rival discount',
    body: () => 'The resort down the valley has cut its ticket price in half for the week.',
    when: (sim) => sim.state.totalDays > 12,
    choices: [
      { label: 'Run a counter campaign', detail: (sim) => `Costs ${money(800 * scale(sim))}. Demand unchanged`, run: (sim) => sim.spend('marketing', Math.round(800 * scale(sim))) },
      { label: 'Ride it out', detail: () => 'Demand down 14% for 5 days', run: (sim) => effect(sim, 'rival', 'Rival discount', 5, 0.86) },
    ],
  },
];

export function maybeStartEvent(sim: Sim): void {
  const s = sim.state;
  if (s.totalDays < 4 || s.runs.length === 0) return;
  if (!sim.rng.chance(0.15 * Math.min(1.3, calendarFactor(s)))) return;
  const options = EVENTS.filter((e) => e.when(sim) && !s.effects.some((x) => x.key === e.key));
  if (options.length === 0) return;
  const e = sim.rng.pick(options);
  s.pendingEvent = {
    key: e.key, title: e.title, body: e.body(sim),
    choices: e.choices.map((c) => ({ label: c.label, detail: c.detail(sim) })),
  };
}

export function resolveEvent(sim: Sim, choice: number): void {
  const pending = sim.state.pendingEvent;
  if (!pending) return;
  sim.state.pendingEvent = null;
  EVENTS.find((e) => e.key === pending.key)?.choices[choice]?.run(sim);
}
