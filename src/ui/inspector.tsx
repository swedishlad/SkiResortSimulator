import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import {
  addPark, addSnowmaking, demolish, liftUpgrades, overhaulCost, overhaulLift, salvage, setLiftOpen, setRunOpen,
  setRunRating, snowmakingCost, upgradeBuilding, upgradeLift, upgradePlan, type Plan,
} from '../sim/actions';
import {
  BUILDING_TYPES, LIFT_TYPES, MAX_MIDWAYS, MIN_DEPTH, PARK_COST, WILD_DEPTH, RATINGS, type BuildingTier, type Rating,
} from '../sim/config';
import { skillLabel } from '../sim/guests';
import { lineLength, liftCapacity } from '../sim/lifts';
import { guestName } from '../sim/names';
import { buildingsNear, stationsOf } from '../sim/network';
import { FEATURES, parkScore } from '../sim/park';
import { addLights, lightsCost } from '../sim/evening';
import { buildingDemand, gunsDemand, liftDemand, lightsDemand, sourceKind, sourceOutput } from '../sim/power';
import { CableCard, PowerNote, kw } from './power';
import { slidePotential } from '../sim/safety';
import type { Building, Guest, Lift, Run } from '../sim/types';
import { money, type Game } from '../game';
import { Meter } from './charts';
import { TrailMark } from './icons';
import { Choice, Panel, Switch, Tile, waitLabel } from './panels';

export function Inspector({ game }: { game: Game }) {
  const sel = game.selection;
  if (!sel) return null;
  const s = game.sim.state;
  if (sel.kind === 'lift') {
    const lift = s.lifts.find((l) => l.id === sel.id);
    return lift ? <LiftCard key={lift.id} game={game} lift={lift} /> : null;
  }
  if (sel.kind === 'run') {
    const run = s.runs.find((r) => r.id === sel.id);
    return run ? <RunCard key={run.id} game={game} run={run} /> : null;
  }
  if (sel.kind === 'building') {
    const b = s.buildings.find((x) => x.id === sel.id);
    return b ? <BuildingCard key={b.id} game={game} b={b} /> : null;
  }
  if (sel.kind === 'cable') {
    const line = s.powerLines.find((l) => l.id === sel.id);
    return line ? <CableCard key={line.id} game={game} line={line} /> : null;
  }
  const g = game.sim.guestById.get(sel.id);
  return g ? <GuestCard key={g.id} game={game} g={g} /> : null;
}

function act(game: Game, plan: Plan, done: string): void {
  if (plan.ok) game.say(done);
  else game.say(plan.reason, 'bad');
  game.notify();
}

function NameField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      class="name-field" value={text} maxLength={26} aria-label="Name" onInput={(e) => setText(e.currentTarget.value)}
      onBlur={() => (text.trim() ? onChange(text.trim()) : setText(value))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

/** Two clicks, so nobody loses a lift to a stray one. */
function Demolish({ game, kind, id, refund }: { game: Game; kind: 'lift' | 'run' | 'building'; id: number; refund: number }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3500);
    return () => clearTimeout(t);
  }, [armed]);
  const word = kind === 'run' ? 'Remove run' : 'Demolish';
  const click = () => {
    if (!armed) {
      setArmed(true);
      return;
    }
    demolish(game.sim, kind, id);
    game.select(null);
    game.say(kind === 'run' ? 'Run removed' : 'Demolished');
  };
  return (
    <button class={`btn danger ${armed ? 'armed' : ''}`} onClick={click}>
      {armed ? 'Click again to confirm' : refund > 0 ? `${word} (get back ${money(refund)})` : word}
    </button>
  );
}

const priceText = (plan: Plan): string => (plan.ok || plan.reason === 'Not enough cash' ? money(plan.cost) : plan.reason);

function LiftCard({ game, lift }: { game: Game; lift: Lift }) {
  const sim = game.sim;
  const type = LIFT_TYPES[lift.type];
  const info = sim.net.lifts.get(lift.id)!;
  const wait = lift.waitCount ? lift.waitSum / lift.waitCount : lift.lastWait;
  const ups = liftUpgrades(sim, lift);
  const dark = sim.unpowered.has(`l${lift.id}`);
  const status = dark ? 'No power' : lift.broken > 0 ? 'Broken down' : lift.windHold ? 'On wind hold' : !lift.open ? 'Closed' : 'Running';
  return (
    <Panel title={type.name} onClose={() => game.select(null)}>
      <NameField value={lift.name} onChange={(v) => { lift.name = v; game.notify(); }} />
      <div class="row between">
        <span class={status === 'Running' ? 'good' : 'bad'}>{status}</span>
        <Switch on={lift.open} label="Open" onChange={() => { setLiftOpen(sim, lift, !lift.open); game.notify(); }} />
      </div>
      <PowerNote game={game} target={{ kind: 'lift', id: lift.id }} powered={!dark} need={liftDemand(sim, lift)} />
      <div class="tiles">
        <Tile label="In line" value={String(lineLength(lift))} tone={lineLength(lift) > liftCapacity(lift) * 25 ? 'bad' : undefined} />
        <Tile label="Average wait" value={waitLabel(wait)} tone={wait > 22 ? 'bad' : undefined} />
        <Tile label="Rides today" value={String(lift.ridesToday)} />
      </div>
      <dl class="facts">
        <dt>Capacity</dt><dd>{Math.round(liftCapacity(lift) * 100)} guests an hour</dd>
        <dt>Ride</dt><dd>{waitLabel(info.length / type.speed)}, {Math.round(info.topY - info.baseY)} m up</dd>
        <dt>Midway stations</dt><dd>{info.stations.length - 1} of {MAX_MIDWAYS}</dd>
        {(lift.mids ?? []).map((_, i) => <Fragment key={i}><dt>Waiting at midway {i + 1}</dt><dd>{lift.midQueues?.[i]?.length ?? 0}</dd></Fragment>)}
        <dt>Runs reached</dt><dd>{info.reach.length}</dd>
        <dt>Power</dt><dd>{kw(liftDemand(sim, lift))}</dd>
        <dt>Wind limit</dt><dd>{type.windLimit} km/h (now {sim.state.weather.wind})</dd>
      </dl>
      <Meter label="Condition" value={lift.condition} />
      {info.stations[info.stations.length - 1].runs.length === 0 && <p class="callout">No run starts at the top yet, so nobody will ride that far unless another lift begins there.</p>}
      <button class="btn" disabled={info.stations.length > MAX_MIDWAYS} onClick={() => game.startExtend(lift.id)}>{info.stations.length > MAX_MIDWAYS ? 'Fully extended' : 'Extend this lift uphill'}</button>
      <button class="btn" disabled={lift.condition > 97} onClick={() => act(game, overhaulLift(sim, lift), 'Overhauled')}>Overhaul {money(overhaulCost(lift))}</button>
      {ups.length > 0 && <h3>Upgrade</h3>}
      <div class="upgrades">
        {ups.map(({ type: id, plan }) => {
          const t = LIFT_TYPES[id];
          return (
            <button key={id} class="upgrade" disabled={!plan.ok} onClick={() => act(game, upgradeLift(sim, lift, id), `${lift.name} is now a ${t.name.toLowerCase()}`)}>
              <span><b>{t.name}</b><small>{Math.round(((t.seats * t.speed) / t.spacing) * 100)} an hour, {waitLabel(info.length / t.speed)} ride</small></span>
              <span class="price">{priceText(plan)}</span>
            </button>
          );
        })}
      </div>
      <Demolish game={game} kind="lift" id={lift.id} refund={salvage(lift.invested)} />
    </Panel>
  );
}

function RunCard({ game, run }: { game: Game; run: Run }) {
  const sim = game.sim;
  const info = sim.net.runs.get(run.id)!;
  const gap = info.difficulty - (run.rating + 0.5);
  const fun = run.enjoyCount ? (run.enjoySum / run.enjoyCount) * 100 : null;
  const status = !info.connected ? 'Not connected' : run.avalancheClosed ? 'Closed by avalanche'
    : run.depth < (run.wild ? WILD_DEPTH : MIN_DEPTH) ? 'Not enough snow' : run.open ? (sim.runOpen(run, info) ? 'Open' : 'Closed after dark') : 'Closed';
  const kind = run.wild ? (info.path[Math.floor(info.path.length / 3)].y > sim.terrain.treeline ? 'Off-piste bowl' : 'Glade') : 'Run';
  return (
    <Panel title={kind} onClose={() => game.select(null)}>
      <NameField value={run.name} onChange={(v) => { run.name = v; game.notify(); }} />
      <div class="row between">
        <span class={status === 'Open' ? 'good' : 'bad'}>{status}</span>
        <Switch on={run.open} label="Open" onChange={() => { setRunOpen(sim, run, !run.open); game.notify(); }} />
      </div>
      {!info.connected && info.endLodges.length > 0 && <p class="callout bad">It ends at a lodge with no way on. Put a lift nearby, or another run going past.</p>}
      <RatingPicker value={run.rating} suggested={Math.min(3, Math.floor(info.difficulty)) as Rating} min={run.wild ? 2 : 0} onPick={(r) => { setRunRating(sim, run, r); game.notify(); }} />
      {gap > 0.75 && <p class="callout bad">This skis like a {RATINGS[Math.min(3, Math.floor(info.difficulty)) as Rating].name.toLowerCase()}. Guests who trust the sign will get hurt, and may sue.</p>}
      {gap < -0.95 && <p class="callout">This is much easier than its sign. The skiers it attracts will be bored.</p>}
      <div class="tiles">
        <Tile label="Skiing now" value={String(info.skiers)} />
        <Tile label="Descents" value={String(run.descentsToday)} />
        <Tile label="Hurt, all time" value={String(run.injuriesTotal)} />
      </div>
      <Meter label="Surface" value={run.quality} note={`${Math.round(run.quality)}%`} />
      <Meter label="Snow depth" value={Math.min(100, run.depth)} note={`${Math.round(run.depth)} cm${run.powder > 4 ? `, ${Math.round(run.powder)} cm powder` : ''}`} />
      {fun !== null && <Meter label="Guests enjoy it" value={fun} note={`${Math.round(fun)}%`} />}
      {slidePotential(info) > 0 && <Meter label="Avalanche danger" value={run.avalanche} invert note={run.avalanche > 60 ? 'High' : run.avalanche > 30 ? 'Moderate' : 'Low'} />}
      <dl class="facts">
        <dt>Length</dt><dd>{Math.round(info.length)} m, {Math.round(info.vertical)} m drop</dd>
        <dt>Steepness</dt><dd>{Math.round(info.avg)}° average, {Math.round(info.steep)}° at worst</dd>
      </dl>
      {run.wild && <Meter label="Fresh snow" value={Math.min(100, (run.powder / 18) * 100)} note={run.powder < 2 ? 'Tracked out' : `${Math.round(run.powder)} cm`} />}
      {run.wild && <p class="muted small">Only experts come, and only for fresh snow. Nothing can be groomed, lit or built here.</p>}
      {!run.wild && (<>
      <h3>Grooming</h3>
      <Choice options={[{ name: 'Never', sub: 'Keep powder' }, { name: 'If free' }, { name: 'First' }]} value={run.grooming} onPick={(i) => { run.grooming = i as 0 | 1 | 2; game.notify(); }} />
      <div class="row wrap">
        <button class="btn" disabled={run.snowmaking} onClick={() => act(game, addSnowmaking(sim, run), 'Snow guns installed')}>{run.snowmaking ? 'Snow guns installed' : `Snow guns ${money(snowmakingCost(sim, run))}`}</button>
        <button class="btn" disabled={run.lights} onClick={() => act(game, addLights(sim, run), 'Floodlights installed')}>{run.lights ? `Floodlights, ${kw(lightsDemand(sim, run))}` : `Floodlights ${money(lightsCost(sim, run))}`}</button>
        {!run.park && <button class="btn" onClick={() => act(game, addPark(sim, run), 'Terrain park opened. Now fill it')}>Terrain park {money(PARK_COST)}</button>}
      </div>
      {run.park && (
        <>
          <h3>Terrain park</h3>
          <Meter label="Park rating" value={parkScore(run) * 100} note={`${Math.round(parkScore(run) * 100)}%`} />
          <p class="muted small">{parkSummary(run)}</p>
          <button class="btn primary" onClick={() => game.startPark(run.id)}>Add rails, jumps and a half pipe</button>
        </>
      )}
      </>)}
      {(run.lights || run.snowmaking) && (
        <PowerNote
          game={game} target={{ kind: 'run', id: run.id }} powered={!sim.unpowered.has(`r${run.id}`) && !sim.unpowered.has(`g${run.id}`)}
          need={Math.max(run.lights ? lightsDemand(sim, run) : 0, run.snowmaking ? gunsDemand(sim, run) : 0)}
        />
      )}
      <Demolish game={game} kind="run" id={run.id} refund={0} />
    </Panel>
  );
}

function parkSummary(run: Run): string {
  const count = new Map<string, number>();
  for (const f of run.features ?? []) count.set(FEATURES[f.type].name, (count.get(FEATURES[f.type].name) ?? 0) + 1);
  if (count.size === 0) return 'Empty so far. Guests will notice.';
  return [...count].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(', ');
}

export function RatingPicker({ value, suggested, onPick, min = 0 }: { value: Rating | null; suggested: Rating | null; onPick: (r: Rating) => void; min?: number }) {
  return (
    <div class="ratings" role="radiogroup" aria-label="Difficulty">
      {([0, 1, 2, 3] as Rating[]).map((r) => (
        <button key={r} role="radio" aria-checked={value === r} class={value === r ? 'on' : ''} disabled={r < min} onClick={() => onPick(r)} title={RATINGS[r].audience}>
          <TrailMark rating={r} size={18} />
          <span>{RATINGS[r].short}</span>
          {suggested === r && <small>skis like</small>}
        </button>
      ))}
    </div>
  );
}

function BuildingCard({ game, b }: { game: Game; b: Building }) {
  const sim = game.sim;
  const s = sim.state;
  const type = BUILDING_TYPES[b.type];
  const tier = type.tiers[b.tier];
  const next = type.tiers[b.tier + 1];
  const plan = upgradePlan(sim, b);
  const needsAccess = b.type === 'lodge' || b.type === 'bathroom';
  const reachable = !needsAccess
    || buildingsNear(s, sim.net.home).includes(b)
    || s.lifts.some((l) => [l.base, ...stationsOf(l)].some((q) => buildingsNear(s, q).includes(b)))
    || [...sim.net.runs.values()].some((r) => r.stops.some((x) => x.buildingId === b.id));
  const facts: [string, string][] = [];
  if (tier.seats) facts.push(['Seats', `${b.seated} of ${tier.seats} taken`]);
  if (tier.stalls) facts.push(['Bathroom stalls', `${b.inStalls} of ${tier.stalls} in use`]);
  if (tier.patrollers) facts.push(['Patrollers', `${s.patrollers.filter((p) => p.buildingId === b.id && p.state !== 'idle').length} of ${tier.patrollers} out`]);
  if (tier.cats) facts.push(['Snowcats', String(tier.cats)]);
  if (tier.lessons) facts.push(['Lessons a day', String(tier.lessons)]);
  if (tier.rentals) facts.push(['Rental sets', String(tier.rentals)]);
  if (tier.spaces) facts.push(['Parking for', `${tier.spaces} guests`]);
  if (tier.beds) facts.push(['Beds', String(tier.beds)]);
  const kind = sourceKind(b);
  if (kind === 'battery') {
    const g = sim.power.building.get(b.id);
    const now = g && g.charging > 0.5 ? `Charging at ${kw(g.charging)}` : g && g.from.battery > 0.5 ? `Giving ${kw(g.from.battery)}` : 'Idle';
    facts.push(['Batteries now', now], ['Fastest rate', kw(tier.supply ?? 0)]);
  } else if (kind) facts.push(['Output now', `${kw(sourceOutput(sim, b))} of ${kw(b.type === 'baseLodge' ? s.hookup : tier.supply ?? 0)}`]);
  if (tier.store) facts.push(['Stored', `${Math.round(b.charge ?? 0)} of ${tier.store} kWh`]);
  if (tier.lanes) facts.push(['Lanes', String(tier.lanes)], ['Tubing now', String(s.guests.filter((g) => g.state === 'tubing' && g.buildingId === b.id).length)], ['Tubers today', String(s.tubersToday)]);
  if (buildingDemand(b) > 0) facts.push(['Power', kw(buildingDemand(b))]);
  facts.push(['Running cost', `${money(tier.upkeep * 1.55)} a day`]);
  return (
    <Panel title={tier.name} onClose={() => game.select(null)}>
      <NameField value={b.name} onChange={(v) => { b.name = v; game.notify(); }} />
      <p class="muted">{type.blurb}</p>
      {(buildingDemand(b) > 0 || kind) && <PowerNote game={game} target={{ kind: 'building', id: b.id }} powered={!sim.unpowered.has(`b${b.id}`)} need={buildingDemand(b)} />}
      {!reachable && <p class="callout bad">Guests cannot reach this. Build it beside a run or near a lift station.</p>}
      {needsAccess || b.type === 'baseLodge' ? (
        <div class="tiles">
          <Tile label="Visits today" value={String(b.visitsToday)} />
          <Tile label="Found it full" value={String(b.turnedAwayToday)} tone={b.turnedAwayToday > 0 ? 'bad' : undefined} />
          {tier.seats ? <Tile label="Food sold" value={money(b.soldToday)} /> : null}
        </div>
      ) : null}
      <dl class="facts">
        {facts.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}
      </dl>
      {next && plan ? (
        <>
          <h3>Upgrade</h3>
          <button class="upgrade" disabled={!plan.ok} onClick={() => act(game, upgradeBuilding(sim, b), `Upgraded to ${next.name.toLowerCase()}`)}>
            <span><b>{next.name}</b><small>{gains(tier, next)}</small></span>
            <span class="price">{priceText(plan)}</span>
          </button>
        </>
      ) : <p class="muted">Fully upgraded.</p>}
      {b.type !== 'baseLodge' && <Demolish game={game} kind="building" id={b.id} refund={salvage(b.invested)} />}
    </Panel>
  );
}

/** What a tier offers that the previous one did not. */
export function gains(a: BuildingTier | null, b: BuildingTier): string {
  const out: string[] = [];
  const add = (label: string, x: number | undefined, y: number | undefined): void => {
    if (y && y !== x) out.push(`${y} ${label}`);
  };
  add('seats', a?.seats, b.seats);
  add('stalls', a?.stalls, b.stalls);
  add('patrollers', a?.patrollers, b.patrollers);
  add(b.cats === 1 ? 'snowcat' : 'snowcats', a?.cats, b.cats);
  add('lessons a day', a?.lessons, b.lessons);
  add('rental sets', a?.rentals, b.rentals);
  add('guests parked', a?.spaces, b.spaces);
  add('beds', a?.beds, b.beds);
  add(b.store ? 'kW out' : 'kW', a?.supply, b.supply);
  add('kWh stored', a?.store, b.store);
  add('lanes', a?.lanes, b.lanes);
  return out.join(', ');
}

const STATE_TEXT: Record<Guest['state'], string> = {
  walking: 'Walking', queue: 'Waiting in line', riding: 'Riding up', skiing: 'Skiing', inside: 'Indoors',
  injured: 'Hurt, waiting for patrol', rescued: 'With patrol', downloading: 'Riding down', tubing: 'Tubing',
};

function GuestCard({ game, g }: { game: Game; g: Guest }) {
  const sim = game.sim;
  const where = g.state === 'skiing' ? sim.runById.get(g.runId)?.name
    : g.state === 'queue' || g.state === 'riding' ? sim.liftById.get(g.liftId)?.name : null;
  return (
    <Panel title={guestName(g.id)} onClose={() => game.select(null)}>
      <p class="muted">{skillLabel(g.skill)}{g.lodger ? ', staying at the hotel' : ''}{g.lesson ? ', took a lesson' : ''}</p>
      <p><b>{STATE_TEXT[g.state]}</b>{where ? ` on ${where}` : ''}{g.goal === 'home' ? ', heading home' : ''}</p>
      <Meter label="Happiness" value={g.happy} />
      <Meter label="Energy" value={g.energy * 100} />
      <Meter label="Hunger" value={g.hunger * 100} invert />
      <Meter label="Needs the bathroom" value={g.bladder * 100} invert />
      <p class="muted small">{g.laps} {g.laps === 1 ? 'run' : 'runs'} so far today</p>
      <h3>Thoughts</h3>
      {g.thoughts.length === 0 && <p class="muted">Nothing on their mind yet.</p>}
      <ul class="plain">{g.thoughts.slice().reverse().map((t, i) => <li key={i}>{t}</li>)}</ul>
      <button class="btn" onClick={() => game.world.rig.flyTo(g, 130)}>Show on the mountain</button>
    </Panel>
  );
}
