import { useEffect, useReducer, useState } from 'preact/hooks';
import {
  BUILDING_ORDER, BUILDING_TYPES, CABLE_COST, LIFT_ORDER, LIFT_TYPES, MAX_MIDWAYS, MONTHS, OPEN, RATINGS, RUN_WIDTHS, SEASON_DAYS, WEEKDAYS,
} from '../sim/config';
import { operatingProfit } from '../sim/days';
import { dayOfWeek, holiday } from '../sim/economy';
import { resolveEvent } from '../sim/events';
import { activeObjectives } from '../sim/objectives';
import { FEATURES, FEATURE_ORDER, MAX_FEATURES, parkScore } from '../sim/park';
import { ARCHETYPE_LABEL } from '../sim/terrain';
import type { GameState } from '../sim/types';
import { WEATHER_LABEL } from '../sim/weather';
import { money, randomSeed, shortMoney, type Game, type PanelId } from '../game';
import { Icon, Stars, TrailMark, WeatherIcon } from './icons';
import { Inspector, RatingPicker, gains } from './inspector';
import { FinancePanel, GuestsPanel, HelpPanel, OperationsPanel, TrailsPanel } from './panels';
import { CableTool, PowerPanel, kw, outages } from './power';
import { Tutorial, tutorialActive } from './tutorial';

export function App({ game }: { game: Game }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const off = game.subscribe(() => tick(0));
    const t = setInterval(() => tick(0), 220);
    return () => {
      off();
      clearInterval(t);
    };
  }, [game]);
  return (
    <>
      {game.screen === 'menu' ? <Menu game={game} /> : <Hud game={game} />}
      {game.toast && <div class={`toast ${game.toast.tone}`} role="status">{game.toast.text}</div>}
    </>
  );
}

// --- Menu --------------------------------------------------------------------------------------

function Menu({ game }: { game: Game }) {
  const t = game.sim.terrain;
  const [seed, setSeed] = useState(t.seed);
  const [name, setName] = useState('');
  const saves = game.saves();
  const [tour, setTour] = useState(saves.length === 0);
  const roll = (next: string) => {
    setSeed(next);
    game.survey(next);
  };
  const shares = t.stats.shares;
  const bands: [string, string, number][] = [
    ['Green', '#2f9e5b', shares[0]], ['Blue', '#2176c7', shares[1]], ['Black', '#2b313b', shares[2]],
    ['Double black', '#8b1a5c', shares[3]], ['Cliff', '#a9a3a0', shares[4]],
  ];
  return (
    <div class="menu">
      <div class="menu-card">
        <h1>Ski Resort Simulator</h1>
        <div class="survey">
          <div class="row between">
            <h2>{game.busy ? 'Surveying…' : t.name}</h2>
            <span class="muted">{ARCHETYPE_LABEL[t.archetype]}</span>
          </div>
          <p class="muted">{t.stats.vertical} m of vertical above the base</p>
          <div class="bands" role="img" aria-label={bands.map(([k, , v]) => `${k} ${Math.round(v * 100)} percent`).join(', ')}>
            {bands.map(([k, c, v]) => <i key={k} style={{ background: c, flexGrow: v }} />)}
          </div>
          <ul class="band-key">
            {bands.map(([k, c, v]) => <li key={k}><i style={{ background: c }} />{k} {Math.round(v * 100)}%</li>)}
          </ul>
          <div class="row">
            <input class="text" value={seed} aria-label="Mountain seed" spellcheck={false} onInput={(e) => setSeed(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && seed.trim()) roll(seed.trim()); }} />
            <button class="btn" disabled={game.busy || !seed.trim() || seed.trim() === t.seed} onClick={() => roll(seed.trim())}>Go</button>
          </div>
          <button class="btn wide" disabled={game.busy} onClick={() => roll(randomSeed())}><Icon name="dice" /> Different mountain</button>
        </div>
        <input class="text" value={name} placeholder={`Resort name (${t.name})`} maxLength={28} aria-label="Resort name" onInput={(e) => setName(e.currentTarget.value)} />
        <label class="check">
          <input type="checkbox" checked={tour} onChange={() => setTour(!tour)} />
          <span>Show me how to play <small class="muted">A short guided tour for first-time resort owners</small></span>
        </label>
        <button class="btn primary wide big" disabled={game.busy} onClick={() => game.start(name, tour)}>Build here</button>
        {saves.length > 0 && (
          <div class="saves">
            <h3>Continue</h3>
            {saves.slice(0, 4).map((m) => (
              <button key={m.slot} class="save" disabled={game.busy} onClick={() => game.load(m.slot)}>
                <span><b>{m.resort}</b><small>{m.slot === 'auto' ? 'Autosave' : 'Saved game'}, season {m.season} day {m.day}</small></span>
                <span>{shortMoney(m.cash)}</span>
              </button>
            ))}
          </div>
        )}
        <p class="credit">Created by Johan Svensson</p>
      </div>
    </div>
  );
}

// --- In game -----------------------------------------------------------------------------------

function Hud({ game }: { game: Game }) {
  const s = game.sim.state;
  const panels: Record<Exclude<PanelId, null>, preact.JSX.Element> = {
    finance: <FinancePanel game={game} />, operations: <OperationsPanel game={game} />, guests: <GuestsPanel game={game} />,
    trails: <TrailsPanel game={game} />, power: <PowerPanel game={game} />, help: <HelpPanel game={game} />,
  };
  return (
    <>
      <TopBar game={game} />
      <div class={`left ${tutorialActive(game) ? 'touring' : ''}`}>
        {tutorialActive(game) ? <Tutorial game={game} /> : <Goals game={game} />}
        <Alerts game={game} />
      </div>
      <div class="right">
        {game.tool.kind === 'run' ? <RunTool game={game} /> : game.tool.kind === 'park' ? <ParkTool game={game} /> : game.tool.kind === 'cable' ? <CableTool game={game} /> : game.tool.kind !== 'none' ? <PlaceTool game={game} />
          : game.selection ? <Inspector game={game} /> : game.panel ? panels[game.panel] : null}
      </div>
      <BuildBar game={game} />
      {game.slopeView && <SlopeKey />}
      {game.tip && game.tip.lines.length > 0 && (
        <div class={`tip ${game.tip.tone}`} style={{ left: `${game.tip.x + 18}px`, top: `${game.tip.y + 14}px` }}>
          {game.tip.lines.map((l, i) => <div key={i}>{l}</div>)}
        </div>
      )}
      {s.runs.length === 0 && game.tool.kind === 'none' && !game.panel && !s.pendingEvent && !tutorialActive(game) && <Welcome game={game} />}
      {s.pendingEvent && <EventDialog game={game} />}
      {s.seasonSummary && <SeasonDialog game={game} />}
      {s.bankrupt && <BankruptDialog game={game} />}
    </>
  );
}

function clock(minute: number): string {
  const m = Math.floor(minute % 1440);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor((m % 60) / 5) * 5).padStart(2, '0')}`;
}

function dateText(s: GameState): string {
  const day = Math.max(1, s.day);
  const per = SEASON_DAYS / MONTHS.length;
  const month = MONTHS[Math.min(MONTHS.length - 1, Math.floor((day - 1) / per))];
  return `${WEEKDAYS[dayOfWeek(s)]}, ${month}, day ${day} of ${SEASON_DAYS}`;
}

function TopBar({ game }: { game: Game }) {
  const sim = game.sim;
  const s = sim.state;
  const today = operatingProfit(s.ledger);
  const live = sim.power.grids.filter((g) => g.hasSource);
  const draw = live.reduce((a, g) => a + g.demand, 0);
  const supply = live.reduce((a, g) => a + g.capacity, 0);
  const dark = outages(game).length;
  const speeds: [number, string][] = [[1, '1×'], [2, '2×'], [4, '4×'], [8, '8×']];
  return (
    <header class="top">
      <div class="brand">
        <b>{s.resortName}</b>
        <span>Season {s.season}. {dateText(s)}{holiday(s) ? `, ${holiday(s)!.toLowerCase()}` : ''}{s.eveningToday ? ', open late' : ''}</span>
      </div>
      <div class="time">
        <b class="clock">{clock(s.minute)}</b>
        <div class="speeds" data-tut="speeds">
          <button class={game.speed === 0 ? 'on' : ''} onClick={() => game.setSpeed(game.speed === 0 ? game.lastSpeed : 0)} aria-label={game.speed === 0 ? 'Resume' : 'Pause'}>
            <Icon name={game.speed === 0 ? 'play' : 'pause'} size={14} fill />
          </button>
          {speeds.map(([v, label]) => <button key={v} class={game.speed === v ? 'on' : ''} onClick={() => game.setSpeed(v)}>{label}</button>)}
        </div>
      </div>
      <div class="weather" tabIndex={0} data-tut="weather">
        <WeatherIcon kind={s.weather.kind} />
        <span>{WEATHER_LABEL[s.weather.kind]} {s.weather.temp}°</span>
        <div class="forecast">
          <p>Wind {s.weather.wind} km/h{s.weather.snowfall ? `, ${s.weather.snowfall} cm of snow` : ''}</p>
          {s.forecast.slice(0, 4).map((w, i) => (
            <div key={i}>
              <span>{i === 0 ? 'Tomorrow' : WEEKDAYS[(dayOfWeek(s) + 1 + i) % 7]}</span>
              <WeatherIcon kind={w.kind} size={17} />
              <span>{w.temp}°</span>
              <span>{w.snowfall ? `${w.snowfall} cm` : ''}</span>
            </div>
          ))}
        </div>
      </div>
      <div class="stats">
        <button class="stat" onClick={() => game.openPanel('finance')} title="Cash and today's operating result">
          <b class={s.cash < 0 ? 'bad' : ''}>{shortMoney(s.cash)}</b>
          <span>{today >= 0 ? '+' : ''}{shortMoney(today)} today</span>
        </button>
        <button class="stat" data-tut="power-stat" onClick={() => game.openPanel('power')} title={dark > 0 ? `${dark} without power` : 'Electricity in use and available'}>
          <b class={dark > 0 || draw > supply * 0.95 ? 'bad' : ''}>{Math.round(draw)}<small>/{kw(supply)}</small></b><span>{dark > 0 ? `${dark} without power` : 'power'}</span>
        </button>
        <button class="stat" onClick={() => game.openPanel('guests')} title="Guests on the mountain">
          <b>{s.guests.length}</b><span>guests</span>
        </button>
        <button class="stat" data-tut="stars" onClick={() => game.openPanel('guests')} title={`Reputation ${sim.stars.toFixed(1)} stars`}>
          <Stars value={sim.stars} /><span>reputation</span>
        </button>
        <button class="stat" onClick={() => game.openPanel('guests')} title="Guest satisfaction">
          <b class={s.satisfaction < 40 ? 'bad' : ''}>{Math.round(s.satisfaction)}%</b><span>satisfied</span>
        </button>
        <button class="stat" onClick={() => game.openPanel('guests')} title="Safety rating">
          <b class={s.safety < 60 ? 'bad' : ''}>{Math.round(s.safety)}</b><span>safety</span>
        </button>
      </div>
      <div class="sys">
        <button class="icon-btn" title="Save" aria-label="Save" onClick={() => { if (game.save(`game-${s.seed}`)) game.say('Game saved'); }}><Icon name="save" /></button>
        <button class="icon-btn" title="How to play" aria-label="How to play" onClick={() => game.openPanel('help')}><Icon name="help" /></button>
        <button class="icon-btn" title="Save and leave" aria-label="Save and leave" onClick={() => game.quit()}><Icon name="door" /></button>
      </div>
    </header>
  );
}

function Goals({ game }: { game: Game }) {
  const list = activeObjectives(game.sim, 3);
  if (list.length === 0) return null;
  return (
    <section class="goals" aria-label="Goals">
      {list.map((o) => {
        const p = o.progress?.(game.sim);
        return (
          <div class="goal" key={o.id}>
            <div class="row between"><b>{o.title}</b><span class="reward">{shortMoney(o.reward)}</span></div>
            <p>{o.detail}</p>
            {p && p[0] > 0 && <div class="goal-bar"><i style={{ width: `${Math.min(100, (p[0] / p[1]) * 100)}%` }} /></div>}
          </div>
        );
      })}
    </section>
  );
}

function Alerts({ game }: { game: Game }) {
  const s = game.sim.state;
  const list = s.alerts.filter((a) => a.day >= s.totalDays - 1).slice(0, 5);
  return (
    <section class="alerts" aria-label="News" aria-live="polite">
      {list.map((a) => (
        <button key={a.id} class={`alert ${a.tone}`} disabled={!a.focus} onClick={() => a.focus && game.world.rig.flyTo(a.focus, 240)}>
          <small>{a.day === s.totalDays ? clock(a.minute) : 'Yesterday'}</small> {a.text}
        </button>
      ))}
    </section>
  );
}

function BuildBar({ game }: { game: Game }) {
  const sim = game.sim;
  const menu = game.buildMenu;
  const toggle = (m: typeof menu) => {
    game.buildMenu = menu === m ? null : m;
    if (game.tool.kind !== 'none') game.setTool({ kind: 'none' });
    game.notify();
  };
  const tabs: [Exclude<PanelId, null>, string, string][] = [['finance', 'money', 'Finances'], ['operations', 'gear', 'Operations'], ['guests', 'guests', 'Guests'], ['trails', 'list', 'Trails'], ['power', 'bolt', 'Power']];
  return (
    <nav class="dock" aria-label="Build and manage">
      {menu && (
        <div class="shelf-wrap">
        {menu === 'services' && (
          <div class="choice shelf-tabs" role="tablist">
            <button role="tab" aria-selected={game.serviceTab === 'services'} class={game.serviceTab === 'services' ? 'on' : ''} onClick={() => { game.serviceTab = 'services'; game.notify(); }}>Guest services</button>
            <button role="tab" aria-selected={game.serviceTab === 'power'} class={game.serviceTab === 'power' ? 'on' : ''} onClick={() => { game.serviceTab = 'power'; game.notify(); }}>Electricity</button>
          </div>
        )}
        <div class="shelf">
          {menu === 'services' && game.serviceTab === 'power' && (
            <button class="card extend" onClick={() => game.startCable()}>
              <b>Power cable</b>
              <small>Carries power uphill to lifts, lodges, lights and snow guns.</small>
              <span class="price">{money(CABLE_COST)} a metre</span>
            </button>
          )}
          {menu === 'lifts' && (
            <button class="card extend" onClick={() => game.startExtend(null)}>
              <b>Extend a lift</b>
              <small>Carry a line further uphill. Its top becomes a midway station to get on and off at.</small>
              <span class="price">Up to {MAX_MIDWAYS} per lift</span>
            </button>
          )}
          {menu === 'lifts'
            ? LIFT_ORDER.map((id) => {
              const t = LIFT_TYPES[id];
              const locked = sim.stars < t.minStars;
              return (
                <button key={id} class={`card ${game.tool.kind === 'lift' && game.tool.type === id ? 'on' : ''}`} disabled={locked} onClick={() => game.startLift(id)}>
                  <b>{t.name}</b>
                  <small>{t.blurb}</small>
                  <small class="draw"><Icon name="bolt" size={11} /> about {kw(t.power)}</small>
                  <span class="price">{locked ? `Needs ${t.minStars} stars` : `${money(t.baseCost)} + ${money(t.costPerUnit)} a metre`}</span>
                </button>
              );
            })
            : BUILDING_ORDER.filter((id) => BUILDING_TYPES[id].group === (menu === 'services' ? game.serviceTab : menu)).map((id) => {
              const t = BUILDING_TYPES[id];
              const locked = sim.stars < t.tiers[0].minStars;
              return (
                <button key={id} data-tut={`build-${id}`} class={`card ${game.tool.kind === 'building' && game.tool.type === id ? 'on' : ''}`} disabled={locked} onClick={() => game.startBuilding(id)}>
                  <b>{t.name}</b>
                  <small>{t.blurb} {gains(null, t.tiers[0])}.</small>
                  {t.tiers[0].power ? <small class="draw"><Icon name="bolt" size={11} /> uses {kw(t.tiers[0].power)}</small> : null}
                  <span class="price">{locked ? `Needs ${t.tiers[0].minStars} stars` : money(t.tiers[0].cost)}</span>
                </button>
              );
            })}
          {menu === 'lodging' && (
            <button class="card" onClick={() => { game.buildMenu = null; game.select({ kind: 'building', id: sim.state.buildings.find((b) => b.type === 'baseLodge')!.id }); }}>
              <b>Base lodge</b><small>Upgrade the lodge you started with.</small><span class="price">Open</span>
            </button>
          )}
        </div>
        </div>
      )}
      <div class="bar">
        <button data-tut="run" class={`tool ${game.tool.kind === 'run' ? 'on' : ''}`} onClick={() => (game.tool.kind === 'run' ? game.setTool({ kind: 'none' }) : game.startRun())}><Icon name="run" size={22} />Run</button>
        <button data-tut="lifts" class={`tool ${menu === 'lifts' ? 'on' : ''}`} onClick={() => toggle('lifts')}><Icon name="lift" size={22} />Lifts</button>
        <button class={`tool ${menu === 'lodging' ? 'on' : ''}`} onClick={() => toggle('lodging')}><Icon name="lodge" size={22} />Lodges</button>
        <button data-tut="services" class={`tool ${menu === 'services' ? 'on' : ''}`} onClick={() => toggle('services')}><Icon name="service" size={22} />Services</button>
        <i class="sep" />
        {tabs.map(([id, icon, label]) => (
          <button key={id} data-tut={`tab-${id}`} class={`tool ${game.panel === id ? 'on' : ''}`} onClick={() => game.openPanel(id)}><Icon name={icon} size={22} />{label}</button>
        ))}
        <i class="sep" />
        <button data-tut="slopes" class={`tool ${game.slopeView ? 'on' : ''}`} aria-pressed={game.slopeView} onClick={() => game.setSlope(!game.slopeView)}><Icon name="slope" size={22} />Slopes</button>
        <button class={`tool ${game.edges ? 'on' : ''}`} aria-pressed={game.edges} title="Outline every polygon of the ground (P)" onClick={() => game.setEdges(!game.edges)}><Icon name="edges" size={22} />Polygons</button>
        <button class={`tool ${game.trailMap ? 'on' : ''}`} aria-pressed={game.trailMap} onClick={() => game.setTrailMap(!game.trailMap)}><Icon name="map" size={22} />Trail map</button>
        <button class={`tool ${game.labels ? 'on' : ''}`} aria-pressed={game.labels} onClick={() => { game.labels = !game.labels; game.notify(); }}><Icon name="label" size={22} />Labels</button>
      </div>
    </nav>
  );
}

function SlopeKey() {
  return (
    <ul class="slope-key" aria-label="Slope colours">
      <li><i style={{ background: '#2f9e5b' }} />Green</li>
      <li><i style={{ background: '#2176c7' }} />Blue</li>
      <li><i style={{ background: '#2b313b' }} />Black</li>
      <li><i style={{ background: '#8b1a5c' }} />Double</li>
      <li><i style={{ background: '#b8301a' }} />Cliff</li>
    </ul>
  );
}

function RunTool({ game }: { game: Game }) {
  const t = game.tool;
  if (t.kind !== 'run') return null;
  const plan = game.runPlan;
  const suggested = plan?.profile.suggested ?? null;
  const rating = t.rating ?? suggested;
  const gap = plan && rating !== null ? plan.profile.difficulty - (rating + 0.5) : 0;
  return (
    <section class="panel" aria-label="New run">
      <header>
        <h2>New run</h2>
        <button class="icon-btn" aria-label="Cancel" onClick={() => game.setTool({ kind: 'none' })}><Icon name="close" /></button>
      </header>
      <div class="panel-body">
        <p>{t.points.length === 0 ? 'Click inside an orange ring at the top of a lift, or on an existing run.' : plan?.endsAt ? `Ends at ${plan.endsAt}.` : 'Click your way downhill to a lift, any lodge or another run.'}</p>
        <div class="choice" role="radiogroup" aria-label="Kind of run">
          <button role="radio" aria-checked={!t.wild} class={t.wild ? '' : 'on'} onClick={() => { t.wild = false; t.rating = null; game.refreshRun(); }}>Trail<small>Cut and groomed</small></button>
          <button role="radio" aria-checked={t.wild} class={t.wild ? 'on' : ''} onClick={() => { t.wild = true; t.rating = null; game.refreshRun(); }}>Off-piste<small>Free, for experts</small></button>
        </div>
        {t.wild && <p class="muted small">Nothing is cut: trees stay, and above the treeline it is open bowl. Superb on fresh snow, poor once tracked out, and always riskier. No grooming, lights or snow guns.</p>}
        <RatingPicker value={rating} suggested={suggested} min={t.wild ? 2 : 0} onPick={(r) => { t.rating = r; game.notify(); }} />
        {rating !== null && <p class="muted small">{RATINGS[rating].name}: attracts {RATINGS[rating].audience.toLowerCase()}.</p>}
        {gap > 0.75 && <p class="callout bad">Much harder than the sign says. Expect injuries.</p>}
        {gap < -0.95 && <p class="callout">Much easier than the sign says. Expect bored guests.</p>}
        <div class="choice" style={{ display: t.wild ? 'none' : undefined }}>
          {RUN_WIDTHS.map((w) => <button key={w.label} class={t.width === w.width ? 'on' : ''} onClick={() => { t.width = w.width; game.refreshRun(); }}>{w.label}</button>)}
        </div>
        {plan && (
          <dl class="facts">
            <dt>Length</dt><dd>{Math.round(plan.profile.length)} m, {Math.round(plan.profile.vertical)} m drop</dd>
            <dt>Steepness</dt><dd>{Math.round(plan.profile.avg)}° average, {Math.round(plan.profile.steep)}° at worst</dd>
            <dt>Cost</dt><dd>{money(plan.cost)}</dd>
          </dl>
        )}
        {plan && !plan.ok && <p class="callout">{plan.reason}</p>}
        {plan?.ok && plan.deadEnd && <p class="callout bad">Guests have no way on from {plan.deadEnd} yet, so nobody will ski this. Put a lift nearby, or another run going past it.</p>}
        <div class="row">
          <button class="btn" disabled={t.points.length === 0} onClick={() => game.undoPoint()}><Icon name="undo" /> Undo</button>
          <button class="btn" data-tut="find-route" onClick={() => game.autoRoute()}><Icon name="route" /> Find a route</button>
        </div>
        <button class="btn primary wide" data-tut="build-run" disabled={!plan?.ok} onClick={() => game.confirmRun()}>{t.wild ? 'Open off-piste' : 'Build run'}{plan?.ok && plan.cost > 0 ? ` for ${money(plan.cost)}` : ''}</button>
      </div>
    </section>
  );
}

function ParkTool({ game }: { game: Game }) {
  const t = game.tool;
  if (t.kind !== 'park') return null;
  const run = game.sim.runById.get(t.runId);
  if (!run) return null;
  const pick = (feature: typeof t.feature) => {
    t.feature = feature;
    game.world.clearPreview();
    game.notify();
  };
  const done = () => {
    game.setTool({ kind: 'none' });
    game.select({ kind: 'run', id: run.id });
  };
  return (
    <section class="panel" aria-label="Terrain park">
      <header>
        <h2>{run.name} park</h2>
        <button class="icon-btn" aria-label="Done" onClick={done}><Icon name="close" /></button>
      </header>
      <div class="panel-body">
        <p>Pick a feature, then click on the run. Variety counts for more than repeats.</p>
        <p class="muted small">{run.features?.length ?? 0} of {MAX_FEATURES} features, park rating {Math.round(parkScore(run) * 100)}%. Press R to turn boxes and rails.</p>
        <div class="upgrades" role="radiogroup" aria-label="Feature">
          {FEATURE_ORDER.map((id) => {
            const f = FEATURES[id];
            return (
              <button key={id} role="radio" aria-checked={t.feature === id} class={`upgrade ${t.feature === id ? 'picked' : ''}`} onClick={() => pick(id)}>
                <span><b>{f.name}</b><small>{f.blurb}</small></span>
                <span class="price">{money(f.cost)}</span>
              </button>
            );
          })}
          <button role="radio" aria-checked={t.feature === 'remove'} class={`upgrade ${t.feature === 'remove' ? 'picked' : ''}`} disabled={!run.features?.length} onClick={() => pick('remove')}>
            <span><b>Remove a feature</b><small>Get back 30% of its price.</small></span>
          </button>
        </div>
        <button class="btn primary wide" onClick={done}>Done</button>
      </div>
    </section>
  );
}

function PlaceTool({ game }: { game: Game }) {
  const t = game.tool;
  if (t.kind === 'extend') {
    const lift = t.liftId === null ? null : game.sim.liftById.get(t.liftId);
    if (!lift) {
      return (
        <section class="panel" aria-label="Extend a lift">
          <header>
            <h2>Extend a lift</h2>
            <button class="icon-btn" aria-label="Cancel" onClick={() => game.setTool({ kind: 'none' })}><Icon name="close" /></button>
          </header>
          <div class="panel-body">
            <p>Click a lift on the mountain, or choose one here.</p>
            <div class="upgrades">
              {game.sim.state.lifts.map((l) => {
                const mids = l.mids?.length ?? 0;
                const full = mids >= MAX_MIDWAYS;
                return (
                  <button key={l.id} class="upgrade" disabled={full} onClick={() => game.startExtend(l.id)}>
                    <span><b>{l.name}</b><small>{LIFT_TYPES[l.type].name}, {Math.round(game.sim.net.lifts.get(l.id)!.length)} of {LIFT_TYPES[l.type].maxLength} m</small></span>
                    <span class="price">{full ? 'Fully extended' : `${mids} of ${MAX_MIDWAYS} midways`}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      );
    }
    const max = LIFT_TYPES[lift.type].maxLength;
    return (
      <section class="panel" aria-label="Extend lift">
        <header>
          <h2>Extend {lift.name}</h2>
          <button class="icon-btn" aria-label="Cancel" onClick={() => game.setTool({ kind: 'none' })}><Icon name="close" /></button>
        </header>
        <div class="panel-body">
          <p>Click further uphill. The line carries straight on to that point.</p>
          <p>Today's top becomes a midway station where skiers get on and off. Its runs keep working, and new runs can end there too.</p>
          <p class="muted small">A {LIFT_TYPES[lift.type].name.toLowerCase()} can be up to {max} m. This one is {Math.round(game.sim.net.lifts.get(lift.id)!.length)} m.</p>
          <button class="btn" onClick={() => game.setTool({ kind: 'none' })}>Cancel</button>
        </div>
      </section>
    );
  }
  if (t.kind !== 'lift' && t.kind !== 'building') return null;
  const title = t.kind === 'lift' ? LIFT_TYPES[t.type].name : BUILDING_TYPES[t.type].name;
  const tier = t.kind === 'building' ? BUILDING_TYPES[t.type].tiers[0] : null;
  return (
    <section class="panel" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button class="icon-btn" aria-label="Cancel" onClick={() => game.setTool({ kind: 'none' })}><Icon name="close" /></button>
      </header>
      <div class="panel-body">
        {t.kind === 'lift' ? (
          <>
            <p>{LIFT_TYPES[t.type].blurb}</p>
            <p>{t.base ? 'Now click where it should unload, higher up the mountain.' : 'Click where guests should get on. Close to where runs end works best.'}</p>
            <p class="muted small">{LIFT_TYPES[t.type].minLength} to {LIFT_TYPES[t.type].maxLength} m long. Runs about {money(LIFT_TYPES[t.type].upkeep)} a day plus crew, and draws about {kw(LIFT_TYPES[t.type].power)}. Its bottom station needs power.</p>
          </>
        ) : (
          <>
            <p>{BUILDING_TYPES[t.type].blurb}</p>
            <p class="muted small">{tier ? gains(null, tier) : ''}. Costs {money(tier!.cost)} and about {money(tier!.upkeep * 1.55)} a day. {t.kind === 'building' && t.type !== 'tubing' ? 'Press R to turn it.' : 'It faces downhill by itself.'}</p>
          </>
        )}
        <button class="btn" onClick={() => game.setTool({ kind: 'none' })}>Cancel</button>
      </div>
    </section>
  );
}

// --- Dialogs -----------------------------------------------------------------------------------

function Welcome({ game }: { game: Game }) {
  return (
    <div class="dialog-wrap soft">
      <div class="dialog" role="dialog" aria-label="Welcome">
        <h2>Welcome to {game.sim.state.resortName}</h2>
        <p>You own a warming hut, a single chairlift and {money(game.sim.state.cash)}. The lift goes up, but nothing comes down yet. Lifts open at {clock(OPEN)} and time is paused, so take a moment.</p>
        <p>Draw your first run from the top of the lift back to the hut. A gentle green suits the beginners who will find you first.</p>
        <div class="row">
          <button class="btn primary" onClick={() => game.startRun()}><TrailMark rating={0} /> Draw the first run</button>
          <button class="btn" onClick={() => { game.startRun(); game.autoRoute(); }}>Find one for me</button>
        </div>
      </div>
    </div>
  );
}

function EventDialog({ game }: { game: Game }) {
  const e = game.sim.state.pendingEvent!;
  return (
    <div class="dialog-wrap">
      <div class="dialog" role="dialog" aria-label={e.title}>
        <h2>{e.title}</h2>
        <p>{e.body}</p>
        {e.choices.map((c, i) => (
          <button key={c.label} class="option" onClick={() => { resolveEvent(game.sim, i); game.notify(); }}>
            <b>{c.label}</b><small>{c.detail}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

function SeasonDialog({ game }: { game: Game }) {
  const r = game.sim.state.seasonSummary!;
  const rows: [string, string][] = [
    ['Guests', r.guests.toLocaleString('en-US')], ['Revenue', money(r.revenue)], ['Operating profit', money(r.profit)],
    ['Best day', money(r.bestDay)], ['Average satisfaction', `${r.satisfaction}%`], ['Injuries', String(r.injuries)], ['Net worth', money(r.netWorth)],
  ];
  return (
    <div class="dialog-wrap">
      <div class="dialog" role="dialog" aria-label="Season report">
        <div class="row between"><h2>Season {r.season} is over</h2><span class="grade">{r.grade}</span></div>
        <dl class="facts">{rows.map(([k, v]) => [<dt key={`${k}-t`}>{k}</dt>, <dd key={`${k}-d`}>{v}</dd>])}</dl>
        <p class="muted">Over the summer the lifts were serviced. Fresh snow is on the way.</p>
        <button class="btn primary wide" onClick={() => { game.sim.state.seasonSummary = null; game.notify(); }}>Start season {r.season + 1}</button>
      </div>
    </div>
  );
}

function BankruptDialog({ game }: { game: Game }) {
  const s = game.sim.state;
  return (
    <div class="dialog-wrap">
      <div class="dialog" role="dialog" aria-label="Bankrupt">
        <h2>The bank has taken over</h2>
        <p>{s.resortName} ran out of money on day {s.day} of season {s.season}, after welcoming {s.totalGuests.toLocaleString('en-US')} guests.</p>
        <button class="btn primary wide" onClick={() => game.quit()}>Back to the menu</button>
      </div>
    </div>
  );
}
