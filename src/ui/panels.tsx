import type { ComponentChildren } from 'preact';
import { borrow, repay, setLiftOpen, setRunOpen } from '../sim/actions';
import { LEASE_BANDS, LIFT_TYPES, LOAN_RATE, LOAN_STEP, MAINTENANCE, MARKETING, MIN_DEPTH, PROPERTY_TAX, WAGES, WILD_DEPTH } from '../sim/config';
import { dailyCosts, operatingProfit, revenue } from '../sim/days';
import { eveningDemand, fairNightPrice, litRuns } from '../sim/evening';
import { fairTubingPrice, tubingDemand } from '../sim/tubing';
import { demand, fairPrice, hotelBeds, lessonSlots, parkingSpaces, rentalSets } from '../sim/economy';
import { THOUGHTS, skillLabel, type ThoughtKey } from '../sim/guests';
import { lineLength } from '../sim/lifts';
import { catCount } from '../sim/snow';
import type { LedgerKey } from '../sim/types';
import { money, shortMoney, type Game } from '../game';
import { startTutorial } from './tutorial';
import { BarChart, LineChart, Meter } from './charts';
import { Icon, TrailMark } from './icons';

export function Panel({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  return (
    <section class={`panel ${wide ? 'wide' : ''}`} aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button class="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
      </header>
      <div class="panel-body">{children}</div>
    </section>
  );
}

export function Tile({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'bad' }) {
  return (
    <div class="tile">
      <span>{label}</span>
      <b class={tone ?? ''}>{value}</b>
    </div>
  );
}

const LABELS: Record<LedgerKey, string> = {
  tickets: 'Lift tickets', food: 'Food', rentals: 'Rentals', lessons: 'Lessons', lodging: 'Hotel rooms', parking: 'Parking',
  night: 'Evening tickets', tubing: 'Tubing', energy: 'Electricity',
  bonuses: 'Goals and events', wages: 'Wages', lifts: 'Lift operation', upkeep: 'Building and run upkeep', grooming: 'Grooming',
  snowmaking: 'Snowmaking', marketing: 'Marketing', insurance: 'Insurance', lease: 'Mountain lease and tax', interest: 'Loan interest', claims: 'Claims and fines',
  construction: 'Construction', repairs: 'Repairs',
};

export function FinancePanel({ game }: { game: Game }) {
  const sim = game.sim;
  const s = sim.state;
  const days = s.history.slice(-30);
  const last = s.history[s.history.length - 1];
  const due = dailyCosts(sim);
  const owed = due.wages + due.lifts + due.upkeep + due.insurance + due.lease + due.interest + due.marketing;
  const keys = (Object.keys(LABELS) as LedgerKey[]).filter((k) => Math.round(s.ledger[k]) !== 0 || (last && last.ledger[k] !== 0));
  return (
    <Panel title="Finances" onClose={() => game.openPanel(null)}>
      <div class="tiles">
        <Tile label="Cash" value={shortMoney(s.cash)} tone={s.cash < 0 ? 'bad' : undefined} />
        <Tile label="Net worth" value={shortMoney(sim.netWorth)} />
        <Tile label="Best day" value={shortMoney(s.bestDay)} />
      </div>
      <BarChart title="Daily operating profit" points={days.map((d) => ({ label: `Day ${d.day}`, value: operatingProfit(d.ledger) }))} />
      <table class="ledger">
        <thead>
          <tr><th>Line</th><th>Today</th><th>Yesterday</th></tr>
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k} class={k === 'construction' ? 'capital' : ''}>
              <td>{LABELS[k]}</td>
              <td class="num">{Math.round(s.ledger[k]) ? money(s.ledger[k]) : ''}</td>
              <td class="num">{last && last.ledger[k] ? money(last.ledger[k]) : ''}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Operating profit</td>
            <td class="num">{money(operatingProfit(s.ledger))}</td>
            <td class="num">{last ? money(operatingProfit(last.ledger)) : ''}</td>
          </tr>
        </tfoot>
      </table>
      <p class="muted small">Wages, upkeep, insurance and the lease are paid at closing: about {money(owed)} tonight. Construction is not counted in operating profit.</p>
      <p class="muted small">The landowner's lease takes nothing on the first {money(LEASE_BANDS[0][0])} of a day's takings, {LEASE_BANDS[1][1] * 100}% up to {money(LEASE_BANDS[1][0])} and {LEASE_BANDS[2][1] * 100}% beyond. Property tax is {(PROPERTY_TAX * 100).toFixed(2)}% of what the resort is worth, every day.</p>
      <h3>Bank</h3>
      <div class="row between">
        <span>Loan {money(s.loan)} of {money(sim.loanLimit)}</span>
        <span class="muted small">{(LOAN_RATE * 100).toFixed(2)}% a day</span>
      </div>
      <div class="row">
        <button class="btn" disabled={s.loan + LOAN_STEP > sim.loanLimit} onClick={() => { borrow(sim); game.notify(); }}>Borrow {money(LOAN_STEP)}</button>
        <button class="btn" disabled={s.loan <= 0 || s.cash < Math.min(LOAN_STEP, s.loan)} onClick={() => { repay(sim); game.notify(); }}>Repay {money(Math.min(LOAN_STEP, s.loan || LOAN_STEP))}</button>
      </div>
    </Panel>
  );
}

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onInput: (v: number) => void;
  note?: string;
  mark?: number;
}

function Slider({ label, value, min, max, onInput, note, mark }: SliderProps) {
  return (
    <label class="slider">
      <span class="row between">
        <span>{label}</span>
        <b>{money(value)}</b>
      </span>
      <span class="slider-track">
        <input type="range" min={min} max={max} step={1} value={value} onInput={(e) => onInput(Number(e.currentTarget.value))} />
        {mark !== undefined && mark >= min && mark <= max && (
          <span class="slider-mark" style={{ left: `calc(8px + (100% - 16px) * ${(mark - min) / (max - min)})` }} />
        )}
      </span>
      {note && <span class="muted small">{note}</span>}
    </label>
  );
}

export function Choice({ options, value, onPick }: { options: { name: string; sub?: string }[]; value: number; onPick: (i: number) => void }) {
  return (
    <div class="choice" role="radiogroup">
      {options.map((o, i) => (
        <button key={o.name} role="radio" aria-checked={i === value} class={i === value ? 'on' : ''} onClick={() => onPick(i)}>
          {o.name}
          {o.sub && <small>{o.sub}</small>}
        </button>
      ))}
    </div>
  );
}

export function OperationsPanel({ game }: { game: Game }) {
  const sim = game.sim;
  const s = sim.state;
  const fair = fairPrice(sim);
  const d = demand(sim);
  const ratio = s.ticketPrice / fair;
  const set = (fn: () => void) => {
    fn();
    game.notify();
  };
  const factors: [string, number][] = [
    ['Reputation', d.reputation], ['Ticket price', d.price], ['Weather and snow', d.weather], ['Calendar', d.calendar],
    ['Marketing', d.marketing], ['Safety record', d.safety], ['Word of mouth', d.mouth], ['Events', d.events],
  ];
  return (
    <Panel title="Operations" onClose={() => game.openPanel(null)}>
      <h3>Prices</h3>
      <Slider
        label="Day ticket" value={s.ticketPrice} min={5} max={Math.max(120, Math.ceil((fair * 2) / 10) * 10)} mark={fair}
        onInput={(v) => set(() => { s.ticketPrice = v; })}
        note={`Guests think a day here is worth about ${money(fair)}. ${ratio > 1.2 ? 'Yours feels expensive.' : ratio < 0.8 ? 'Yours is a bargain.' : 'Yours feels fair.'}`}
      />
      <p class="estimate">At today's prices and conditions, about <b>{Math.round(d.total)}</b> guests a day.</p>
      <Slider label="Meal" value={s.foodPrice} min={4} max={45} onInput={(v) => set(() => { s.foodPrice = v; })} note="Better lodges can charge more." />
      {rentalSets(sim) > 0 && (
        <Slider label="Rental" value={s.rentalPrice} min={5} max={60} onInput={(v) => set(() => { s.rentalPrice = v; })} note={`${s.rentalsToday} of ${rentalSets(sim)} sets out today`} />
      )}
      {lessonSlots(sim) > 0 && (
        <Slider label="Lesson" value={s.lessonPrice} min={10} max={110} onInput={(v) => set(() => { s.lessonPrice = v; })} note={`${s.lessonsToday} of ${lessonSlots(sim)} places taken today`} />
      )}
      <Slider label="Parking, per car" value={s.parkingFee} min={0} max={30} onInput={(v) => set(() => { s.parkingFee = v; })} note={`Room for ${parkingSpaces(sim)} driving guests. Nobody likes a parking fee.`} />
      {s.buildings.some((b) => b.type === 'tubing') && (
        <Slider label="Tubing" value={s.tubingPrice} min={4} max={45} mark={fairTubingPrice(sim)} onInput={(v) => set(() => { s.tubingPrice = v; })} note={`About ${Math.round(tubingDemand(sim))} tubers a day. ${s.tubersToday} so far today.`} />
      )}
      <h3>Night skiing</h3>
      <label class="check">
        <input type="checkbox" checked={s.nightSkiing} onChange={() => set(() => { s.nightSkiing = !s.nightSkiing; })} />
        <span>Stay open until 21:30 on lit runs <small class="muted">Needs floodlights and a cable along at least one run. Decided each day at 15:45</small></span>
      </label>
      {litRuns(sim).length > 0 ? (
        <>
          <Slider label="Evening ticket" value={s.nightPrice} min={4} max={80} mark={fairNightPrice(sim)} onInput={(v) => set(() => { s.nightPrice = v; })} note={`Worth about ${money(fairNightPrice(sim))} to guests.`} />
          <p class="estimate">{litRuns(sim).length} {litRuns(sim).length === 1 ? 'run is' : 'runs are'} ready. {s.eveningToday ? `${s.eveningGuests} evening guests so far.` : `Expect about ${Math.round(eveningDemand(sim))} guests tonight.`}</p>
        </>
      ) : <p class="muted small">No run has working floodlights yet. Add them from a run's panel.</p>}
      <h3>Marketing</h3>
      <Choice options={MARKETING.map((m) => ({ name: m.name, sub: m.cost ? `${money(m.cost)} a day` : 'Free' }))} value={s.marketing} onPick={(i) => set(() => { s.marketing = i; })} />
      <h3>Staff pay</h3>
      <Choice options={WAGES.map((w) => ({ name: w.name, sub: w.service === 1 ? 'Normal service' : w.service > 1 ? 'Faster service' : 'Slower service' }))} value={s.wages} onPick={(i) => set(() => { s.wages = i; })} />
      <h3>Lift maintenance</h3>
      <Choice options={MAINTENANCE.map((m) => ({ name: m.name, sub: m.wear === 1 ? 'Normal wear' : m.wear > 1 ? 'Wears out fast' : 'Half the wear' }))} value={s.maintenance} onPick={(i) => set(() => { s.maintenance = i; })} />
      <label class="check">
        <input type="checkbox" checked={s.avalancheControl} onChange={() => set(() => { s.avalancheControl = !s.avalancheControl; })} />
        <span>Clear avalanche slopes each morning <small class="muted">Needs a patrol station or better</small></span>
      </label>
      <h3>What is driving demand</h3>
      <table class="ledger">
        <tbody>
          <tr><td>Terrain, variety and facilities</td><td class="num">{Math.round(d.attraction)} guests</td></tr>
          {factors.map(([k, v]) => <tr key={k}><td>{k}</td><td class="num">× {v.toFixed(2)}</td></tr>)}
        </tbody>
      </table>
    </Panel>
  );
}

export function GuestsPanel({ game }: { game: Game }) {
  const sim = game.sim;
  const s = sim.state;
  const today = Object.keys(s.thoughtsToday).length > 2;
  const ranked = (Object.entries(today ? s.thoughtsToday : s.lastThoughts) as [ThoughtKey, number][]).sort((a, b) => b[1] - a[1]);
  const bad = ranked.filter(([k]) => !THOUGHTS[k].good).slice(0, 6);
  const good = ranked.filter(([k]) => THOUGHTS[k].good).slice(0, 5);
  const mix = new Map<string, number>();
  for (const g of s.guests) mix.set(skillLabel(g.skill), (mix.get(skillLabel(g.skill)) ?? 0) + 1);
  const mood = s.guests.length ? s.guests.reduce((a, g) => a + g.happy, 0) / s.guests.length : s.satisfaction;
  const season = s.history.filter((d) => d.season === s.season).reduce((a, d) => a + revenue(d.ledger), 0);
  return (
    <Panel title="Guests" onClose={() => game.openPanel(null)}>
      <div class="tiles">
        <Tile label="On the mountain" value={String(s.guests.length)} />
        <Tile label="Today so far" value={String(s.guestsToday)} />
        <Tile label="Turned away" value={String(s.turnedAwayToday)} tone={s.turnedAwayToday > 0 ? 'bad' : undefined} />
      </div>
      <Meter label="Mood right now" value={mood} />
      <Meter label="Satisfaction, recent days" value={s.satisfaction} />
      <Meter label="Safety rating" value={s.safety} />
      <div class="row mix">
        {['Beginner', 'Intermediate', 'Advanced', 'Expert'].map((k) => (
          <div key={k}><b>{mix.get(k) ?? 0}</b><span>{k}</span></div>
        ))}
      </div>
      <h3>{today ? 'What they are saying today' : 'What they said yesterday'}</h3>
      {ranked.length === 0 && <p class="muted">Nothing yet. Opinions come in as guests ski.</p>}
      {bad.length > 0 && <ThoughtList items={bad} tone="bad" />}
      {good.length > 0 && <ThoughtList items={good} tone="good" />}
      <LineChart title="Guests per day" format={(v) => String(Math.round(v))} points={s.history.slice(-30).map((d) => ({ label: `Day ${d.day}`, value: d.guests }))} />
      <p class="muted small">Click any skier on the mountain to follow them and read their thoughts.</p>
      <p class="muted small">Hotel beds {hotelBeds(sim)}. Season revenue {money(season)}.</p>
    </Panel>
  );
}

function ThoughtList({ items, tone }: { items: [ThoughtKey, number][]; tone: 'good' | 'bad' }) {
  return (
    <ul class={`thoughts ${tone}`}>
      {items.map(([k, n]) => <li key={k}><span>{THOUGHTS[k].text}</span><b>{n}</b></li>)}
    </ul>
  );
}

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: () => void }) {
  return (
    <label class="switch">
      <input type="checkbox" checked={on} onChange={onChange} aria-label={label} />
      <span />
    </label>
  );
}

export { Switch };

export function TrailsPanel({ game }: { game: Game }) {
  const sim = game.sim;
  const s = sim.state;
  return (
    <Panel title="Trails and lifts" wide onClose={() => game.openPanel(null)}>
      <p class="muted small">Snow on the ground {Math.round(s.snowpack)} cm at mid-mountain. {catCount(sim)} {catCount(sim) === 1 ? 'snowcat' : 'snowcats'}. Runs need {MIN_DEPTH} cm to open.</p>
      <table class="grid">
        <thead>
          <tr><th>Run</th><th>Surface</th><th>Depth</th><th>Descents</th><th>Hurt</th><th>Open</th></tr>
        </thead>
        <tbody>
          {s.runs.slice().sort((a, b) => a.rating - b.rating).map((r) => (
            <tr key={r.id}>
              <td><button class="link" onClick={() => focusRun(game, r.id)}><TrailMark rating={r.rating} /> {r.name}</button></td>
              <td class="num">{Math.round(r.quality)}%</td>
              <td class="num">{Math.round(r.depth)} cm</td>
              <td class="num">{r.descentsToday}</td>
              <td class="num">{r.injuriesToday}</td>
              <td>
                <Switch on={r.open} label={`${r.name} open`} onChange={() => { setRunOpen(sim, r, !r.open); game.notify(); }} />
                {!sim.net.runs.get(r.id)!.connected && <small class="bad">no way out</small>}
                {r.avalancheClosed && <small class="bad">slide</small>}
                {r.depth < (r.wild ? WILD_DEPTH : MIN_DEPTH) && <small class="bad">thin</small>}
                {sim.unpowered.has(`r${r.id}`) && <small class="bad">dark</small>}
              </td>
            </tr>
          ))}
          {s.runs.length === 0 && <tr><td colSpan={6} class="muted">No runs yet.</td></tr>}
        </tbody>
      </table>
      <table class="grid">
        <thead>
          <tr><th>Lift</th><th>Type</th><th>Avg wait</th><th>In line</th><th>Condition</th><th>Open</th></tr>
        </thead>
        <tbody>
          {s.lifts.map((l) => (
            <tr key={l.id}>
              <td><button class="link" onClick={() => { game.select({ kind: 'lift', id: l.id }); game.world.rig.flyTo(l.base, 300); }}>{l.name}</button></td>
              <td>{LIFT_TYPES[l.type].name}</td>
              <td class="num">{waitLabel(l.waitCount ? l.waitSum / l.waitCount : l.lastWait)}</td>
              <td class="num">{lineLength(l)}</td>
              <td class="num">{Math.round(l.condition)}%</td>
              <td>
                <Switch on={l.open} label={`${l.name} open`} onChange={() => { setLiftOpen(sim, l, !l.open); game.notify(); }} />
                {l.broken > 0 && <small class="bad">broken</small>}
                {l.windHold && <small class="bad">wind</small>}
                {sim.unpowered.has(`l${l.id}`) && <small class="bad">no power</small>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

export function focusRun(game: Game, id: number): void {
  const info = game.sim.net.runs.get(id);
  if (!info) return;
  game.select({ kind: 'run', id });
  game.world.rig.flyTo(info.path[Math.floor(info.path.length / 2)], Math.max(260, info.length * 0.95));
}

/** Simulation seconds read better as minutes on the game clock. */
export function waitLabel(seconds: number): string {
  return `${Math.round(seconds * 0.6)} min`;
}

export function HelpPanel({ game }: { game: Game }) {
  return (
    <Panel title="How to play" onClose={() => game.openPanel(null)}>
      <button class="btn wide" onClick={() => { startTutorial(game); game.openPanel(null); }}>Take the guided tour</button>
      <h3>The loop</h3>
      <p>Lifts carry guests up, runs bring them down. Every run starts at the top of a lift (or branches off another run) and ends at a lift, any lodge or another run. Happy guests raise your reputation, and reputation fills the parking lot.</p>
      <h3>Ratings matter</h3>
      <p>You choose each run's sign, and guests trust it. Put a green circle on a steep slope and beginners will get hurt; put a double black on a gentle one and experts will yawn. The slope view shows what each rating suits:</p>
      <ul class="legend">
        <li><i style={{ background: '#39b26c' }} /> up to 12°, green</li>
        <li><i style={{ background: '#2f86dd' }} /> 12 to 19°, blue</li>
        <li><i style={{ background: '#2b313b' }} /> 19 to 28°, black</li>
        <li><i style={{ background: '#8b1a5c' }} /> 28 to 44°, double black</li>
        <li><i style={{ background: '#b8301a' }} /> cliffs</li>
      </ul>
      <h3>Watch for</h3>
      <ul class="plain">
        <li>Lift lines. Upgrade the lift or build a second way up.</li>
        <li>Scraped snow. Buy snowcats and set grooming on each run.</li>
        <li>Hungry guests and bathroom lines. Build where they ski, not only at the base.</li>
        <li>Slow rescues. Patrol huts high on the mountain cut response times.</li>
        <li>Steep runs after a big storm. Close them, or buy a patrol station to clear slides.</li>
        <li>Thaws. Snowmaking keeps low runs open, if it has power.</li>
        <li>Growing pains. Big crowds need more staff for each guest, and the landowner takes a bigger share of busy days. Raise prices and improve the experience rather than only packing more people in.</li>
        <li>Power. Lifts, lodges, lights and snow guns all need it. Things close together share a grid; anything further needs a cable. Short grids shut down snow guns first, then lights, lifts and buildings.</li>
        <li>Evenings. Floodlight a run, lay a cable beside it and turn on night skiing in Operations.</li>
        <li>Powder days. Off-piste runs are free and draw experts after a storm.</li>
        <li>Outgrown lifts. Extend one uphill from the Lifts menu; the old top becomes a midway station to get on and off at.</li>
        <li>Empty parks. Open a terrain park on a run, then fill it with rails, jumps and a half pipe.</li>
      </ul>
      <h3>Controls</h3>
      <table class="keys">
        <tbody>
          <tr><td>Drag, or W A S D</td><td>Move</td></tr>
          <tr><td>Right drag, or Q E</td><td>Rotate and tilt</td></tr>
          <tr><td>Wheel</td><td>Zoom</td></tr>
          <tr><td>Space, 1 to 4</td><td>Pause, speed</td></tr>
          <tr><td>R</td><td>New run, or turn a building or rail</td></tr>
          <tr><td>Backspace, Enter</td><td>Undo a point, build the run</td></tr>
          <tr><td>G, P, T, L</td><td>Slopes, polygons, trail map, labels</td></tr>
          <tr><td>Esc or right click</td><td>Cancel</td></tr>
        </tbody>
      </table>
      <p class="credit">Created by Johan Svensson</p>
    </Panel>
  );
}
