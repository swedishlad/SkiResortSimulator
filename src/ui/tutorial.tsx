import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { BUILDING_TYPES, SEASON_DAYS, type BuildingTypeId } from '../sim/config';
import { money, type Game } from '../game';
import { Icon, TrailMark } from './icons';

// A guided first game for players who have never been to a ski resort. Each step explains one idea and,
// where it can, waits for the player to try it. Progress is saved with the game.

interface Step {
  title: string;
  body: (game: Game) => ComponentChildren;
  /** True once the player has done what the step asks. Steps without one only have a Next button. */
  done?: (game: Game) => boolean;
  /** data-tut names of the controls to point at. */
  glow?: (game: Game) => string[];
  /** Runs once when the step comes up. */
  enter?: (game: Game) => void;
}

/** Where the camera was when the current step began. */
let view = { x: 0, z: 0, yaw: 0, distance: 0 };

function has(game: Game, type: BuildingTypeId): boolean {
  return game.sim.state.buildings.some((b) => b.type === type);
}

function services(game: Game, type: BuildingTypeId): string[] {
  if (game.tool.kind === 'building' && game.tool.type === type) return [];
  return game.buildMenu === 'services' ? [`build-${type}`] : ['services'];
}

function afford(game: Game, type: BuildingTypeId): ComponentChildren {
  if (game.tool.kind === 'building' && game.tool.type === type) {
    return <p class="muted small">Now click a spot beside a run or near the lift. The see-through preview turns green where it fits.</p>;
  }
  const cost = BUILDING_TYPES[type].tiers[0].cost;
  return game.sim.state.cash < cost ? <p class="muted small">It costs {money(cost)}. Skip ahead and come back once you have saved up.</p> : null;
}

const STEPS: Step[] = [
  {
    title: 'Welcome to the mountain',
    body: () => (
      <>
        <p>A ski resort sells a day on the mountain. Guests buy a lift ticket, ride lifts up the slope and ski back down on marked runs.</p>
        <p>You build the lifts and runs, keep guests fed, warm and safe, and try to turn a profit. This tour covers the basics.</p>
      </>
    ),
  },
  {
    title: 'Look around',
    body: () => <p>Drag the ground to move, scroll to zoom, and drag with the right mouse button (or press Q and E) to turn the view.</p>,
    done: (game) => {
      const r = game.world.rig;
      return Math.hypot(r.target.x - view.x, r.target.z - view.z) > 30 || Math.abs(r.distance - view.distance) > 40 || Math.abs(r.yaw - view.yaw) > 0.25;
    },
  },
  {
    title: 'Your chairlift',
    body: () => (
      <p>
        That line of towers is a single chair: one seat on each chair. Guests line up at the bottom station, ride to the top, and then need a
        way back down. Click the lift to see its details.
      </p>
    ),
    enter: (game) => {
      const l = game.sim.state.lifts[0];
      if (l) game.world.rig.flyTo({ x: (l.base.x + l.top.x) / 2, z: (l.base.z + l.top.z) / 2 }, 380);
    },
    done: (game) => game.selection?.kind === 'lift',
  },
  {
    title: 'How steep is it?',
    body: () => (
      <>
        <p>Every run has a sign at the top that tells guests how hard it is. Steepness decides which sign is honest:</p>
        <ul class="tut-marks">
          <li><TrailMark rating={0} /><span><b>Green circle</b>: gentle, for beginners</span></li>
          <li><TrailMark rating={1} /><span><b>Blue square</b>: intermediate</span></li>
          <li><TrailMark rating={2} /><span><b>Black diamond</b>: steep, advanced</span></li>
          <li><TrailMark rating={3} /><span><b>Double black</b>: experts only</span></li>
        </ul>
        <p>Turn on <b>Slopes</b> to colour the mountain by steepness.</p>
      </>
    ),
    glow: (game) => (game.slopeView ? [] : ['slopes']),
    done: (game) => game.slopeView,
  },
  {
    title: 'Build your first run',
    body: (game) => {
      const t = game.tool;
      if (t.kind !== 'run') {
        return <p>Your first guests will be beginners, so give them a gentle green run from the top of the lift back down to the hut. Click <b>Run</b> below.</p>;
      }
      if (t.points.length === 0) {
        return <p>Click inside the orange ring at the top of the lift to start the run there. Or let the game draw one: press <b>Find a route</b>.</p>;
      }
      if (game.runPlan?.ok) {
        return <p>The run reaches the bottom. Check it has the <TrailMark rating={0} /> green sign, then press <b>Build run</b>.</p>;
      }
      return (
        <p>
          Now click your way downhill over green ground, and finish beside the hut or the bottom of the lift. Stuck? Press <b>Find a route</b>.
          Then choose the green sign and press <b>Build run</b>.
        </p>
      );
    },
    glow: (game) => {
      const t = game.tool;
      if (t.kind !== 'run') return ['run'];
      return game.runPlan?.ok ? ['build-run'] : ['find-route'];
    },
    done: (game) => game.sim.state.runs.length > 0,
  },
  {
    title: 'The sign is a promise',
    body: () => (
      <p>
        You chose that run's rating, and guests believe it. A green that is really steep gets beginners hurt; a black that is really gentle
        bores experts. Each rating draws a different crowd, so a mix of runs brings in more guests.
      </p>
    ),
  },
  {
    title: 'Open the lifts',
    body: () => (
      <p>
        The clock at the top is running. Lifts open at 8:30 and guests arrive through the morning. Pause with the first button or Space, and
        speed time up with 2×, 4× or 8×. Try a faster speed now.
      </p>
    ),
    glow: () => ['speeds'],
    done: (game) => game.speed >= 2,
  },
  {
    title: 'Meet a guest',
    body: (game) => (game.sim.state.guests.length === 0
      ? <p>Guests are on their way. Once the first ones arrive, click one to see how their day is going.</p>
      : <p>Each little figure is a guest. Click one to see how they feel: tired, hungry, looking for a bathroom, or having a great day.</p>),
    done: (game) => game.selection?.kind === 'guest',
  },
  {
    title: 'Lift lines',
    body: () => (
      <p>
        Nobody likes waiting. A single chair is slow, so its line grows with the crowd. Click a lift to see the wait. To fix a long one, upgrade
        the lift to a faster chair or build another lift from the <b>Lifts</b> menu.
      </p>
    ),
    glow: () => ['lifts'],
  },
  {
    title: 'Bathrooms',
    body: (game) => (
      <>
        <p>Skiers need bathrooms, and a long line spoils their day. Open <b>Services</b> and place <b>Bathrooms</b> where runs end or where guests wait for a lift.</p>
        {afford(game, 'bathroom')}
      </>
    ),
    glow: (game) => services(game, 'bathroom'),
    done: (game) => has(game, 'bathroom'),
  },
  {
    title: 'Grooming',
    body: (game) => (
      <>
        <p>
          Every turn scrapes the snow, so runs get icy and bumpy by the afternoon. At night, snowcats (big tracked machines) smooth them out
          again. Build a <b>Snowcat garage</b> from Services on fairly flat ground.
        </p>
        {afford(game, 'garage')}
      </>
    ),
    glow: (game) => services(game, 'garage'),
    done: (game) => has(game, 'garage'),
  },
  {
    title: 'Ski patrol',
    body: (game) => (
      <>
        <p>
          People fall, and some get hurt. Ski patrollers rush to help, and the faster they arrive the safer guests feel. Your hut has one
          patroller. A <b>Ski patrol</b> hut higher up the mountain adds two more.
        </p>
        {afford(game, 'patrol')}
      </>
    ),
    glow: (game) => services(game, 'patrol'),
    done: (game) => has(game, 'patrol'),
  },
  {
    title: 'Where the money goes',
    body: () => (
      <p>
        Open <b>Finances</b>. Money comes in from tickets, food, rentals and lessons. It goes out on wages, running the lifts, upkeep and
        electricity, mostly paid each evening.
      </p>
    ),
    glow: (game) => (game.panel === 'finance' ? [] : ['tab-finance']),
    done: (game) => game.panel === 'finance',
  },
  {
    title: 'Setting prices',
    body: () => (
      <p>
        Prices live in <b>Operations</b>. Cheap tickets bring more guests but less money from each; dear ones keep people away unless the
        resort is worth it. A fair price is shown as a guide.
      </p>
    ),
    glow: (game) => (game.panel === 'operations' ? [] : ['tab-operations']),
    done: (game) => game.panel === 'operations',
  },
  {
    title: 'Reputation',
    body: () => (
      <p>
        Happy, safe guests raise your reputation, shown as stars at the top. More stars bring more guests and unlock bigger lifts and buildings.
        Unhappy guests tell their friends too.
      </p>
    ),
    glow: () => ['stars'],
  },
  {
    title: 'Something for everyone',
    body: () => (
      <p>
        Intermediate skiers are the biggest crowd of all. When you can, draw a <TrailMark rating={1} /> blue run on steeper ground from the top
        of the lift. Use Slopes to find blue terrain.
      </p>
    ),
    glow: (game) => (game.tool.kind === 'run' ? [] : ['run']),
    done: (game) => game.sim.state.runs.some((r) => r.rating >= 1),
  },
  {
    title: 'Power',
    body: () => (
      <p>
        Lifts, lodges and lights run on electricity. The top bar shows how much you use and how much you have. Your hut has a small grid
        connection; before a big lift, build a <b>Substation</b> (Services, then Electricity) and run cables to anything far away.
      </p>
    ),
    glow: () => ['power-stat'],
  },
  {
    title: 'Days and seasons',
    body: () => (
      <p>
        The lifts close in the late afternoon. Overnight, snowcats groom and snow guns make snow. A season lasts {SEASON_DAYS} days and ends
        with a report card. Fresh snow brings crowds; thaws and storms keep them home. Hover over the weather for the forecast.
      </p>
    ),
    glow: () => ['weather'],
  },
  {
    title: 'Over to you',
    body: () => (
      <p>
        The goals on the left give you targets with cash rewards, and the <b>?</b> button explains everything else. Grow carefully, keep
        guests happy, and enjoy your mountain.
      </p>
    ),
  },
];

export function tutorialActive(game: Game): boolean {
  const i = game.sim.state.tutorial ?? -1;
  return i >= 0 && i < STEPS.length;
}

export function startTutorial(game: Game): void {
  game.sim.state.tutorial = 0;
  game.notify();
}

/** The coach card. Shown in place of the goals while the tour runs. */
export function Tutorial({ game }: { game: Game }) {
  const s = game.sim.state;
  const i = s.tutorial ?? -1;
  const step = STEPS[i];
  const done = step?.done?.(game) ?? false;
  const last = i === STEPS.length - 1;

  const go = (next: number): void => {
    s.tutorial = next >= STEPS.length ? -1 : Math.max(0, next);
    // Keep the place in the tour if the page is closed.
    game.save('auto');
    game.notify();
  };

  // Remember the view and run the step's opening move.
  useEffect(() => {
    if (!step) return;
    const r = game.world.rig;
    view = { x: r.target.x, z: r.target.z, yaw: r.yaw, distance: r.distance };
    step.enter?.(game);
  }, [i, game]);

  // Move on by itself shortly after the player does what was asked, unless it was already done.
  const doneAtStart = useDoneAtStart(i, done);
  useEffect(() => {
    if (!done || doneAtStart) return undefined;
    const t = setTimeout(() => {
      if ((game.sim.state.tutorial ?? -1) === i) go(i + 1);
    }, 1400);
    return () => clearTimeout(t);
  }, [done, doneAtStart, i]);

  // Point at the controls this step is about.
  const glow = step?.glow?.(game) ?? [];
  useEffect(() => {
    document.querySelectorAll('.tut-glow').forEach((el) => el.classList.remove('tut-glow'));
    for (const name of glow) document.querySelectorAll(`[data-tut="${name}"]`).forEach((el) => el.classList.add('tut-glow'));
  });
  useEffect(() => () => document.querySelectorAll('.tut-glow').forEach((el) => el.classList.remove('tut-glow')), []);

  if (!step) return null;
  return (
    <section class="tutorial" aria-label="Tutorial" aria-live="polite">
      <div class="row between">
        <small class="muted">Step {i + 1} of {STEPS.length}</small>
        <button class="link small" onClick={() => go(STEPS.length)}>End tour</button>
      </div>
      <div class="tut-progress"><i style={{ width: `${((i + 1) / STEPS.length) * 100}%` }} /></div>
      <h3>{step.title}</h3>
      <div class="tut-body">{step.body(game)}</div>
      {done && <p class="tut-done"><Icon name="shield" size={15} /> {doneAtStart ? 'Already done' : 'Nicely done'}</p>}
      <div class="row">
        {i > 0 && <button class="btn" onClick={() => go(i - 1)}>Back</button>}
        {!step.done || done
          ? <button class="btn primary" onClick={() => go(i + 1)}>{last ? 'Start playing' : 'Next'}</button>
          : <button class="btn" onClick={() => go(i + 1)}>Skip</button>}
      </div>
    </section>
  );
}

/** Whether the current step was already complete when it came up. */
const started = { step: -2, done: false };
function useDoneAtStart(step: number, done: boolean): boolean {
  if (started.step !== step) {
    started.step = step;
    started.done = done;
  }
  return started.done;
}
