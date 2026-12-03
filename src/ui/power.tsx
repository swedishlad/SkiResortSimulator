import { demolish, salvage } from '../sim/actions';
import { CABLE_COST } from '../sim/config';
import {
  COVER_NEEDED, buildingDemand, cableLength, connect, gunsDemand, liftDemand, lightsDemand, peakDemand, planCable, sourceKind,
  sourceOutput, suggestCable, type CableTarget, type Grid, type SourceKind,
} from '../sim/power';
import type { PowerLine } from '../sim/types';
import { money, type Game } from '../game';
import { Meter } from './charts';
import { Icon } from './icons';
import { Panel, Tile } from './panels';

const SOURCE: Record<SourceKind, string> = { utility: 'Utility', diesel: 'Diesel', wind: 'Wind', solar: 'Solar', battery: 'Battery' };
export const kw = (n: number): string => `${Math.round(n)} kW`;

/** Everything without power, worst first. */
export function outages(game: Game): { key: string; text: string; focus: { x: number; z: number } }[] {
  const sim = game.sim;
  const out: { key: string; text: string; focus: { x: number; z: number } }[] = [];
  for (const l of sim.state.lifts) if (sim.unpowered.has(`l${l.id}`)) out.push({ key: `l${l.id}`, text: l.name, focus: l.base });
  for (const b of sim.state.buildings) if (sim.unpowered.has(`b${b.id}`)) out.push({ key: `b${b.id}`, text: b.name, focus: b });
  for (const r of sim.state.runs) {
    const mid = sim.net.runs.get(r.id)?.path;
    if (!mid) continue;
    const focus = mid[Math.floor(mid.length / 2)];
    if (sim.unpowered.has(`r${r.id}`)) out.push({ key: `r${r.id}`, text: `Lights on ${r.name}`, focus });
    if (sim.unpowered.has(`g${r.id}`)) out.push({ key: `g${r.id}`, text: `Snow guns on ${r.name}`, focus });
  }
  return out;
}

export function PowerPanel({ game }: { game: Game }) {
  const sim = game.sim;
  const s = sim.state;
  const live = sim.power.grids.filter((g) => g.hasSource);
  const demand = live.reduce((a, g) => a + g.demand, 0);
  const capacity = live.reduce((a, g) => a + g.capacity, 0);
  const dark = outages(game);
  return (
    <Panel title="Electricity" onClose={() => game.openPanel(null)}>
      <div class="tiles">
        <Tile label="In use" value={kw(demand)} tone={demand > capacity + 0.5 ? 'bad' : undefined} />
        <Tile label="Available" value={kw(capacity)} />
        <Tile label="Cost today" value={money(-s.ledger.energy)} />
      </div>
      <p class="muted small">If everything ran at once you would need about {kw(peakDemand(sim))}. Yellow grids are fine, orange ones are short, red ones have no source.</p>
      <div class="row">
        <button class="btn primary" onClick={() => game.startCable()}><Icon name="bolt" /> Lay a cable</button>
        <button class="btn" onClick={() => game.openPowerShelf()}>Build a source</button>
      </div>
      {dark.length > 0 && (
        <>
          <h3>Without power</h3>
          <ul class="thoughts bad">
            {dark.slice(0, 8).map((d) => <li key={d.key}><button class="link" onClick={() => game.world.rig.flyTo(d.focus, 260)}>{d.text}</button></li>)}
          </ul>
        </>
      )}
      {live.map((g, i) => <GridCard key={g.id} game={game} grid={g} name={live.length > 1 ? `Grid ${i + 1}` : 'Your grid'} />)}
    </Panel>
  );
}

function GridCard({ game, grid, name }: { game: Game; grid: Grid; name: string }) {
  const sim = game.sim;
  const s = sim.state;
  const sources = s.buildings.filter((b) => grid.buildings.includes(b.id) && sourceKind(b));
  const buildings = s.buildings.filter((b) => grid.buildings.includes(b.id)).reduce((a, b) => a + buildingDemand(b), 0);
  const lifts = s.lifts.filter((l) => grid.lifts.includes(l.id) && sim.liftWanted(l)).reduce((a, l) => a + liftDemand(sim, l), 0);
  let lights = 0;
  let guns = 0;
  for (const r of s.runs) {
    const c = sim.power.run.get(r.id);
    if (c?.grid !== grid) continue;
    if (r.lights && sim.lightsWanted(r)) lights += lightsDemand(sim, r);
    if (r.snowmaking && sim.gunsWanted(r)) guns += gunsDemand(sim, r);
  }
  const uses: [string, number][] = [['Buildings', s.phase === 'night' ? buildings * 0.4 : buildings], ['Lifts', lifts], ['Floodlights', lights], ['Snow guns', guns]];
  return (
    <>
      <h3>{name}</h3>
      <Meter label="Load" value={grid.capacity > 0 ? (grid.demand / grid.capacity) * 100 : 100} invert note={`${Math.round(grid.demand)} of ${kw(grid.capacity)}`} />
      {grid.storage > 0 && <Meter label="Stored" value={(grid.stored / grid.storage) * 100} note={`${Math.round(grid.stored)} of ${Math.round(grid.storage)} kWh${batteryFlow(grid)}`} />}
      <dl class="facts">
        {sources.map((b) => {
          const kind = sourceKind(b)!;
          return [<dt key={`${b.id}t`}>{b.name} <span class="muted small">{SOURCE[kind].toLowerCase()}</span></dt>, <dd key={`${b.id}d`}>{kind === 'battery' ? `${Math.round(b.charge ?? 0)} kWh` : kw(sourceOutput(sim, b))}</dd>];
        })}
      </dl>
      <dl class="facts">
        {uses.filter(([, v]) => v > 0).map(([k, v]) => [<dt key={`${k}t`}>{k}</dt>, <dd key={`${k}d`}>{kw(v)}</dd>])}
      </dl>
    </>
  );
}

function batteryFlow(grid: Grid): string {
  if (grid.charging > 0.5) return `, charging ${kw(grid.charging)}`;
  if (grid.from.battery > 0.5) return `, giving ${kw(grid.from.battery)}`;
  return '';
}

/** Power status for something in the inspector, with a one-click cable when it has none. */
export function PowerNote({ game, target, powered, need }: { game: Game; target: CableTarget; powered: boolean; need: number }) {
  const sim = game.sim;
  const run = target.kind === 'run' ? sim.power.run.get(target.id) : null;
  const grid = target.kind === 'run' ? run?.grid ?? null : target.kind === 'lift' ? sim.power.lift.get(target.id) : sim.power.building.get(target.id);
  const reached = !!grid?.hasSource && (target.kind !== 'run' || (run?.share ?? 0) >= COVER_NEEDED);
  if (reached) {
    if (powered) return null;
    return <p class="callout bad">Not enough power: this grid needs {kw(grid!.demand)} and has {kw(grid!.capacity)}. Build or upgrade a source.</p>;
  }
  const points = suggestCable(sim, target);
  const plan = points ? planCable(sim, points) : null;
  return (
    <>
      <p class="callout bad">
        {target.kind === 'run' && grid?.hasSource
          ? `A cable reaches only ${Math.round((run?.share ?? 0) * 100)}% of this run. Lights and snow guns need one alongside.`
          : `No cable reaches this. It needs ${kw(need)}.`}
      </p>
      {plan && (
        <button
          class="btn primary" disabled={!plan.ok}
          onClick={() => {
            const done = connect(sim, target);
            if (done.ok) game.say('Cable laid');
            else game.say(done.reason, 'bad');
            game.notify();
          }}
        >
          <Icon name="bolt" /> Run a cable to it for {money(plan.cost)}
        </button>
      )}
    </>
  );
}

export function CableTool({ game }: { game: Game }) {
  const t = game.tool;
  if (t.kind !== 'cable') return null;
  const plan = t.points.length >= 2 ? planCable(game.sim, t.points) : null;
  return (
    <section class="panel" aria-label="Power cable">
      <header>
        <h2>Power cable</h2>
        <button class="icon-btn" aria-label="Cancel" onClick={() => game.setTool({ kind: 'none' })}><Icon name="close" /></button>
      </header>
      <div class="panel-body">
        <p>{t.points.length === 0 ? 'Click near something that already has power, shown in yellow.' : 'Click your way to whatever needs power, then build.'}</p>
        <p class="muted small">A cable powers structures it passes close to. Lights and snow guns run off the shaded band, so lay it alongside the run. {money(CABLE_COST)} a metre.</p>
        {plan && (
          <dl class="facts">
            <dt>Length</dt><dd>{Math.round(plan.length)} m</dd>
            <dt>Cost</dt><dd>{money(plan.cost)}</dd>
            <dt>Joins</dt><dd>{plan.touches.length ? plan.touches.slice(0, 3).join(', ') : 'Nothing yet'}</dd>
          </dl>
        )}
        {plan && !plan.live && <p class="callout">This does not touch a live grid yet.</p>}
        {plan && !plan.ok && <p class="callout">{plan.reason}</p>}
        <button class="btn" disabled={t.points.length === 0} onClick={() => game.undoPoint()}><Icon name="undo" /> Undo</button>
        <button class="btn primary wide" disabled={!plan?.ok} onClick={() => game.confirmCable()}>Build cable{plan?.ok ? ` for ${money(plan.cost)}` : ''}</button>
      </div>
    </section>
  );
}

export function CableCard({ game, line }: { game: Game; line: PowerLine }) {
  const grid = game.sim.power.line.get(line.id);
  return (
    <Panel title="Power cable" onClose={() => game.select(null)}>
      <p>{!grid?.hasSource ? <span class="bad">Not connected to any source</span> : grid.served < grid.demand - 0.5 ? <span class="bad">This grid is short of power</span> : <span class="good">Live</span>}</p>
      <dl class="facts">
        <dt>Length</dt><dd>{Math.round(cableLength(line.points))} m</dd>
        {grid?.hasSource ? <><dt>Grid load</dt><dd>{Math.round(grid.demand)} of {kw(grid.capacity)}</dd></> : null}
      </dl>
      <button
        class="btn danger" onClick={() => {
          demolish(game.sim, 'cable', line.id);
          game.select(null);
          game.say('Cable removed');
        }}
      >
        Remove cable{line.invested > 0 ? ` (get back ${money(salvage(line.invested))})` : ''}
      </button>
    </Panel>
  );
}
