import {
  buildBuilding, buildLift, buildRun, doorstep, extendLift, extensionTop, planBuilding, planExtension, planLift, planRun, suggestRoute,
  type Plan, type RunPlan,
} from './sim/actions';
import {
  BUILDING_TYPES, LIFT_TYPES, MAX_MIDWAYS, RATINGS, RUN_WIDTHS, type BuildingTypeId, type LiftTypeId, type Rating,
} from './sim/config';
import { dist, nearestOnPath, segmentDistance, type Vec2 } from './sim/geometry';
import { FEATURES, addFeature, planFeature, removeFeature, snapFeature, type FeatureTypeId, type ParkFeature } from './sim/park';
import { samplePath, stationsOf } from './sim/network';
import { buildCable, planCable } from './sim/power';
import { tubingLine } from './sim/tubing';
import { loadGame, newGame, serialize, type Sim } from './sim/sim';
import type { Lift } from './sim/types';
import type { World, Selection } from './render/world';

export type Tool =
  | { kind: 'none' }
  | { kind: 'run'; points: Vec2[]; rating: Rating | null; width: number; wild: boolean }
  | { kind: 'cable'; points: Vec2[] }
  | { kind: 'lift'; type: LiftTypeId; base: Vec2 | null }
  | { kind: 'extend'; liftId: number | null }
  | { kind: 'park'; runId: number; feature: FeatureTypeId | 'remove'; rot: number }
  | { kind: 'building'; type: BuildingTypeId; rot: number };

export type PanelId = 'finance' | 'operations' | 'guests' | 'trails' | 'power' | 'help' | null;
export type BuildMenu = 'lifts' | 'lodging' | 'services' | null;

export interface Tip {
  x: number;
  y: number;
  lines: string[];
  tone: 'ok' | 'bad' | 'info';
}

export interface SaveMeta {
  slot: string;
  resort: string;
  season: number;
  day: number;
  cash: number;
  savedAt: number;
}

const PREFIX = 'ski-resort-simulator';
const SPEEDS = [0, 1, 2, 4, 8];

/** Glue between the simulation, the 3D world and the interface. */
export class Game {
  sim: Sim;
  screen: 'menu' | 'game' = 'menu';
  speed = 1;
  lastSpeed = 1;
  tool: Tool = { kind: 'none' };
  selection: Selection = null;
  panel: PanelId = null;
  buildMenu: BuildMenu = null;
  /** Which half of the services shelf is showing. */
  serviceTab: 'services' | 'power' = 'services';
  slopeView = false;
  trailMap = false;
  edges = false;
  labels = true;
  tip: Tip | null = null;
  toast: { text: string; tone: 'good' | 'bad' } | null = null;
  runPlan: RunPlan | null = null;
  busy = false;
  private toastTimer = 0;
  private hover: Vec2 | null = null;
  private subs = new Set<() => void>();
  private pointer = { x: 0, y: 0, down: false, button: 0, moved: 0, startX: 0, startY: 0 };
  private touches = new Map<number, { x: number; y: number }>();
  private touching = false;
  /** On touch screens the first tap previews and the second one builds. */
  private pendingTap: Vec2 | null = null;

  constructor(public world: World, seed: string) {
    this.sim = newGame(seed);
    world.load(this.sim);
    this.frameMenu();
    this.bind();
  }

  subscribe(fn: () => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  notify(): void {
    this.subs.forEach((f) => f());
  }

  // --- Sessions --------------------------------------------------------------------------------

  private frameMenu(): void {
    this.world.showcase = true;
    this.world.rig.jump({ x: -190, z: -60 }, 1320, 0.52, 0.2);
  }

  /** Generates a fresh mountain behind the menu. */
  survey(seed: string): void {
    this.busy = true;
    this.notify();
    // Let the "surveying" state paint before the heavy work blocks.
    setTimeout(() => {
      this.sim = newGame(seed);
      this.world.load(this.sim);
      this.frameMenu();
      this.busy = false;
      this.notify();
    }, 30);
  }

  start(name: string, tutorial = false): void {
    if (name.trim()) this.sim.state.resortName = name.trim();
    if (tutorial) this.sim.state.tutorial = 0;
    this.enter();
    this.save('auto');
  }

  private enter(): void {
    this.screen = 'game';
    this.setEdges(this.edges);
    this.world.showcase = false;
    this.speed = 1;
    this.setTool({ kind: 'none' });
    this.select(null);
    this.panel = null;
    const b = this.sim.terrain.base;
    const top = this.sim.terrain.starterLift.top;
    this.world.rig.jump({ x: (b.x * 2 + top.x) / 3, z: (b.z * 2 + top.z) / 3 + 10 }, 400, 0.76, 0);
    this.sim.on('dayStart', () => this.save('auto'));
    // Nobody can ski yet, so do not waste the morning.
    if (this.sim.state.runs.length === 0) this.speed = 0;
    this.notify();
  }

  quit(): void {
    this.save('auto');
    this.screen = 'menu';
    this.world.setEdges(false);
    this.setTool({ kind: 'none' });
    this.select(null);
    this.frameMenu();
    this.notify();
  }

  save(slot: string): boolean {
    const s = this.sim.state;
    const meta: SaveMeta = { slot, resort: s.resortName, season: s.season, day: s.day, cash: s.cash, savedAt: Date.now() };
    try {
      localStorage.setItem(`${PREFIX}.data.${slot}`, serialize(this.sim));
      localStorage.setItem(`${PREFIX}.meta.${slot}`, JSON.stringify(meta));
      return true;
    } catch {
      this.say('Could not save: browser storage is full or blocked', 'bad');
      return false;
    }
  }

  saves(): SaveMeta[] {
    const out: SaveMeta[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        if (k.startsWith(`${PREFIX}.meta.`)) out.push(JSON.parse(localStorage.getItem(k)!) as SaveMeta);
      }
    } catch {
      return [];
    }
    return out.sort((a, b) => b.savedAt - a.savedAt);
  }

  load(slot: string): void {
    this.busy = true;
    this.notify();
    setTimeout(() => {
      try {
        this.sim = loadGame(localStorage.getItem(`${PREFIX}.data.${slot}`) ?? '');
        this.world.load(this.sim);
        this.enter();
      } catch {
        this.say('That save could not be opened', 'bad');
      }
      this.busy = false;
      this.notify();
    }, 30);
  }

  say(text: string, tone: 'good' | 'bad' = 'good'): void {
    this.toast = { text, tone };
    this.toastTimer = 3.2;
    this.notify();
  }

  // --- Frame -----------------------------------------------------------------------------------

  frame(dt: number): void {
    if (this.screen === 'menu') this.world.rig.orbit(Math.cos(performance.now() / 9000) * dt * 5, 0);
    else if (this.speed > 0) this.sim.step(dt * this.speed);
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toast = null;
        this.notify();
      }
    }
    if (this.selection?.kind === 'guest' && !this.sim.guestById.has(this.selection.id)) this.select(null);
    this.world.update(dt);
  }

  setSpeed(v: number): void {
    if (v > 0) this.lastSpeed = v;
    this.speed = v;
    this.notify();
  }

  // --- Tools -----------------------------------------------------------------------------------

  setTool(tool: Tool): void {
    this.tool = tool;
    this.runPlan = null;
    this.tip = null;
    this.hover = null;
    this.pendingTap = null;
    this.world.clearPreview();
    if (tool.kind !== 'none') this.select(null);
    this.world.selection = this.selection;
    if (tool.kind === 'run') {
      this.setSlope(true);
      this.refreshRun();
    } else if (tool.kind === 'none' || tool.kind === 'building') this.setSlope(false);
    this.syncPowerView();
    this.notify();
  }

  /** The grid overlay shows whenever it helps. */
  private syncPowerView(): void {
    const building = this.tool.kind === 'building' && BUILDING_TYPES[this.tool.type].group === 'power';
    this.world.setPowerView(this.screen === 'game' && (this.panel === 'power' || this.tool.kind === 'cable' || building));
  }

  setSlope(on: boolean): void {
    this.slopeView = on;
    this.world.setSlopeView(on);
    this.notify();
  }

  setEdges(on: boolean): void {
    this.edges = on;
    this.world.setEdges(on);
    this.notify();
  }

  setTrailMap(on: boolean): void {
    this.trailMap = on;
    this.world.setTrailMap(on);
    this.notify();
  }

  startRun(): void {
    this.buildMenu = null;
    this.setTool({ kind: 'run', points: [], rating: null, width: RUN_WIDTHS[1].width, wild: false });
    // Bring a lift that still needs a run fully into view.
    const bare = this.sim.state.lifts.find((l) => this.sim.net.lifts.get(l.id)!.stations.some((st) => st.runs.length === 0));
    if (bare) this.world.rig.flyTo({ x: (bare.base.x + bare.top.x) / 2, z: (bare.base.z + bare.top.z) / 2 }, Math.max(520, dist(bare.base, bare.top) * 2.1));
  }

  startCable(): void {
    this.buildMenu = null;
    this.panel = null;
    this.setTool({ kind: 'cable', points: [] });
  }

  openPowerShelf(): void {
    this.panel = null;
    this.serviceTab = 'power';
    this.buildMenu = 'services';
    this.syncPowerView();
    this.notify();
  }

  private refreshCable(): void {
    const t = this.tool;
    if (t.kind !== 'cable') return;
    const shown = this.hover ? [...t.points, this.hover] : t.points;
    const plan = shown.length >= 2 ? planCable(this.sim, shown) : null;
    this.world.previewCable(shown, !plan || plan.ok);
    if (this.hover && this.tip) {
      this.tip = plan
        ? { ...this.tip, lines: [`${Math.round(plan.length)} m, ${money(plan.cost)}`, plan.ok ? (plan.touches.length ? `Joins ${plan.touches.slice(0, 2).join(', ')}` : 'Joins nothing yet') : plan.reason], tone: plan.ok ? 'ok' : 'bad' }
        : { ...this.tip, lines: ['Start near something with power'], tone: 'info' };
    }
    this.notify();
  }

  confirmCable(): void {
    const t = this.tool;
    if (t.kind !== 'cable') return;
    const result = buildCable(this.sim, t.points);
    if ('reason' in result) {
      this.say(result.reason, 'bad');
      return;
    }
    const live = this.sim.power.line.get(result.id)?.hasSource;
    this.say(live ? 'Cable is live' : 'Cable laid, but it touches no power source yet', live ? 'good' : 'bad');
    this.setTool({ kind: 'none' });
    this.select({ kind: 'cable', id: result.id });
  }

  startLift(type: LiftTypeId): void {
    this.buildMenu = null;
    this.setTool({ kind: 'lift', type, base: null });
  }

  /** Without a lift, the next click chooses one. */
  startExtend(liftId: number | null): void {
    this.buildMenu = null;
    if (liftId === null) {
      this.setTool({ kind: 'extend', liftId: null });
      return;
    }
    const lift = this.sim.liftById.get(liftId);
    if (!lift) return;
    if ((lift.mids?.length ?? 0) >= MAX_MIDWAYS) {
      this.say(`${lift.name} already has ${MAX_MIDWAYS} midway stations`, 'bad');
      return;
    }
    this.setTool({ kind: 'extend', liftId });
    const info = this.sim.net.lifts.get(liftId)!;
    this.world.rig.flyTo({ x: lift.top.x + info.dir.x * 60, z: lift.top.z + info.dir.z * 60 }, 480);
  }

  private liftUnder(x: number, y: number, p: Vec2): Lift | null {
    const sel = this.world.pick(this.sim, x, y);
    if (sel?.kind === 'lift') return this.sim.liftById.get(sel.id) ?? null;
    let best: Lift | null = null;
    let bestD = 26;
    for (const l of this.sim.state.lifts) {
      const d = segmentDistance(p, l.base, l.top).d;
      if (d < bestD) {
        bestD = d;
        best = l;
      }
    }
    return best;
  }

  startPark(runId: number): void {
    const info = this.sim.net.runs.get(runId);
    if (!info) return;
    this.setTool({ kind: 'park', runId, feature: 'box', rot: 0 });
    this.world.rig.flyTo(info.path[Math.floor(info.path.length * 0.4)], 230);
  }

  /** The spot on the park run under the cursor, or null when pointing elsewhere. */
  private parkSpot(p: Vec2): { s: number; off: number } | null {
    const t = this.tool;
    if (t.kind !== 'park') return null;
    const run = this.sim.runById.get(t.runId);
    const info = this.sim.net.runs.get(t.runId);
    if (!run || !info) return null;
    const hit = nearestOnPath(p, info.path);
    if (hit.d > run.width / 2 + 12) return null;
    const at = samplePath(info.path, hit.s);
    return { s: hit.s, off: (p.x - at.x) * -at.dz + (p.z - at.z) * at.dx };
  }

  private featureAt(spot: { s: number; off: number }): ParkFeature | null {
    const t = this.tool;
    if (t.kind !== 'park') return null;
    const list = this.sim.runById.get(t.runId)?.features ?? [];
    return list.find((f) => Math.abs(f.s - spot.s) < FEATURES[f.type].length / 2 + 2 && Math.abs(f.off - spot.off) < FEATURES[f.type].width / 2 + 2) ?? null;
  }

  private hoverPark(p: Vec2): void {
    const t = this.tool;
    if (t.kind !== 'park' || !this.tip) return;
    const run = this.sim.runById.get(t.runId);
    const info = this.sim.net.runs.get(t.runId);
    const spot = this.parkSpot(p);
    if (!run || !info || !spot) {
      this.world.clearPreview();
      this.tip.lines = [t.feature === 'remove' ? 'Point at a feature to remove' : `Point at ${run?.name ?? 'the run'}`];
      return;
    }
    if (t.feature === 'remove') {
      const f = this.featureAt(spot);
      if (f) this.world.previewFeature(f, info.path, false);
      else this.world.clearPreview();
      this.tip.lines = f ? [`Remove ${FEATURES[f.type].name.toLowerCase()}`, `Get back ${money(FEATURES[f.type].cost * 0.3)}`] : ['Point at a feature to remove'];
      this.tip.tone = f ? 'bad' : 'info';
      return;
    }
    const off = snapFeature(run, t.feature, spot.off);
    const plan = planFeature(this.sim, run, t.feature, spot.s, off);
    this.world.previewFeature({ id: -1, type: t.feature, s: spot.s, off, rot: FEATURES[t.feature].turns ? t.rot : 0 }, info.path, plan.ok);
    this.tip.lines = [FEATURES[t.feature].name, plan.ok ? money(plan.cost) : plan.reason];
    this.tip.tone = plan.ok ? 'ok' : 'bad';
  }

  private clickPark(p: Vec2): void {
    const t = this.tool;
    if (t.kind !== 'park') return;
    const run = this.sim.runById.get(t.runId);
    const spot = this.parkSpot(p);
    if (!run || !spot) return;
    if (t.feature === 'remove') {
      const f = this.featureAt(spot);
      if (!f) return;
      removeFeature(this.sim, run, f.id);
      this.say(`${FEATURES[f.type].name} removed`);
      this.tip = null;
      this.world.clearPreview();
      return;
    }
    const plan = addFeature(this.sim, run, t.feature, spot.s, snapFeature(run, t.feature, spot.off), t.rot);
    if (plan.ok) this.say(`${FEATURES[t.feature].name} added`);
    else this.say(plan.reason, 'bad');
    this.tip = null;
    this.world.clearPreview();
    this.notify();
  }

  startBuilding(type: BuildingTypeId): void {
    this.buildMenu = null;
    this.setTool({ kind: 'building', type, rot: 0 });
  }

  select(sel: Selection): void {
    this.selection = sel;
    this.world.selection = sel;
    if (sel) {
      this.panel = null;
      this.syncPowerView();
    }
    this.notify();
  }

  openPanel(id: PanelId): void {
    this.panel = this.panel === id ? null : id;
    if (this.panel) {
      this.select(null);
      if (this.tool.kind !== 'none') this.setTool({ kind: 'none' });
    }
    this.syncPowerView();
    this.notify();
  }

  /** Redraws the run under construction, including the stretch to the cursor. */
  refreshRun(): void {
    const t = this.tool;
    if (t.kind !== 'run') return;
    this.runPlan = t.points.length >= 2 ? planRun(this.sim, t.points, t.width, t.wild) : null;
    const finished = this.runPlan?.endsAt && this.runPlan.profile.vertical > 6;
    const shown = this.hover && !finished ? [...t.points, this.hover] : t.points;
    const live = shown.length >= 2 ? planRun(this.sim, shown, t.width, t.wild) : null;
    const sites = t.points.length === 0 ? this.sim.state.lifts.flatMap(stationsOf) : [];
    this.world.previewRun(live?.profile.path ?? [], t.width, t.points, !!live && (live.ok || live.reason.startsWith('End at')), sites);
    if (this.hover && this.tip) {
      if (t.points.length === 0) {
        const start = planRun(this.sim, [this.hover], t.width).startsAt;
        this.tip = { ...this.tip, lines: start ? ['Start here', start] : ['Start at the top of a lift', 'or branch off another run'], tone: start ? 'ok' : 'info' };
      } else if (live && !finished) {
        const p = live.profile;
        this.tip = {
          ...this.tip,
          lines: [
            `${Math.round(p.length)} m, ${Math.round(p.vertical)} m drop`,
            `Steepest ${Math.round(p.steep)}°, rides like a ${RATINGS[p.suggested].short.toLowerCase()}`,
            live.ok ? (live.deadEnd ? `Ends at ${live.deadEnd}, with no way on yet` : `Ends at ${live.endsAt}`) : live.reason,
          ],
          tone: live.ok ? 'ok' : live.reason.startsWith('End at') ? 'info' : 'bad',
        };
      } else this.tip = null;
    }
    this.notify();
  }

  undoPoint(): void {
    if (this.tool.kind === 'cable') {
      this.tool.points.pop();
      this.refreshCable();
      return;
    }
    if (this.tool.kind !== 'run') return;
    this.tool.points.pop();
    this.refreshRun();
  }

  /** Finds a path home from the last point (or the nearest lift top) at the chosen rating. */
  autoRoute(): void {
    const t = this.tool;
    if (t.kind !== 'run') return;
    const s = this.sim.state;
    const lift = t.points.length === 0
      ? s.lifts.find((l) => this.sim.net.lifts.get(l.id)!.stations.some((st) => st.runs.length === 0)) ?? s.lifts[s.lifts.length - 1]
      : s.lifts.slice().sort((a, b) => dist(a.top, t.points[0]) - dist(b.top, t.points[0]))[0];
    const line = this.sim.net.lifts.get(lift.id)!;
    const from = (line.stations.find((st) => st.runs.length === 0) ?? line.stations[line.stations.length - 1]).p;
    const rating = t.rating ?? (t.wild ? 2 : 0);
    const starts = t.points.length > 0
      ? [t.points[t.points.length - 1]]
      : [20, -20, 36, -36].map((k) => ({ x: from.x - line.dir.z * k + line.dir.x * 8, z: from.z + line.dir.x * k + line.dir.z * 8 }));
    const ends = s.lifts.flatMap((l) => [26, -26, 46, -46].map((k) => {
      const d = this.sim.net.lifts.get(l.id)!.dir;
      return { x: l.base.x - d.z * k, z: l.base.z + d.x * k };
    })).filter((p) => this.sim.height(p) < this.sim.height(starts[0]) - 10)
      .sort((a, b) => dist(a, lift.base) - dist(b, lift.base)).slice(0, 6);
    // A run can also end at a midway station lower on the same lift.
    for (const mid of lift.mids ?? []) {
      if (this.sim.height(mid) > this.sim.height(starts[0]) - 10) continue;
      for (const k of [24, -24]) ends.unshift({ x: mid.x - line.dir.z * k, z: mid.z + line.dir.x * k });
    }
    let best: { points: Vec2[]; score: number } | null = null;
    for (const start of starts) {
      for (const to of ends) {
        const route = suggestRoute(this.sim, start, to, rating);
        if (!route) continue;
        const points = [...t.points.slice(0, -1), ...route];
        const plan = planRun(this.sim, points, t.width, t.wild);
        if (!plan.ok && plan.reason !== 'Not enough cash') continue;
        // Prefer routes that match the rating and do not retrace an existing run.
        const overlap = s.runs.some((r) => dist(r.points[1] ?? r.points[0], route[1] ?? route[0]) < 24) ? 2 : 0;
        const score = -Math.abs(plan.profile.difficulty - (rating + 0.5)) - overlap - plan.profile.length / 4000;
        if (!best || score > best.score) best = { points, score };
      }
    }
    if (!best) {
      this.say('No legal route found from there. Try drawing it by hand', 'bad');
      return;
    }
    t.points = best.points;
    if (t.rating === null) t.rating = planRun(this.sim, best.points, t.width, t.wild).profile.suggested;
    this.hover = null;
    this.refreshRun();
  }

  confirmRun(): void {
    const t = this.tool;
    if (t.kind !== 'run' || !this.runPlan) return;
    const rating = t.rating ?? this.runPlan.profile.suggested;
    const result = buildRun(this.sim, t.points, rating, t.width, t.wild);
    if ('reason' in result) {
      this.say(result.reason, 'bad');
      return;
    }
    this.say(`${result.name} is open`);
    const first = this.sim.state.runs.length === 1;
    this.setTool({ kind: 'none' });
    this.select({ kind: 'run', id: result.id });
    if (first && this.speed === 0) this.setSpeed(1);
  }

  // --- Input -----------------------------------------------------------------------------------

  private bind(): void {
    const el = this.world.canvas;
    window.addEventListener('resize', () => this.world.resize());
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => this.touches.delete(e.pointerId));
    el.addEventListener('dblclick', () => {
      if (this.tool.kind === 'run' && this.runPlan?.ok) this.confirmRun();
      if (this.tool.kind === 'cable' && this.tool.points.length >= 2) this.confirmCable();
    });
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.screen === 'menu') return;
      this.world.rig.zoom(Math.exp(Math.sign(e.deltaY) * Math.min(120, Math.abs(e.deltaY)) * 0.0014), this.world.pickGround(e.clientX, e.clientY));
    }, { passive: false });
    window.addEventListener('keydown', (e) => this.key(e));
    window.addEventListener('keyup', (e) => this.world.rig.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.world.rig.keys.clear());
  }

  private down(e: PointerEvent): void {
    if (this.screen === 'menu') return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    this.touching = e.pointerType === 'touch';
    if (this.touching) this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.pointer = { x: e.clientX, y: e.clientY, down: true, button: e.button, moved: 0, startX: e.clientX, startY: e.clientY };
  }

  private move(e: PointerEvent): void {
    if (this.screen === 'menu') return;
    if (e.pointerType === 'touch' && this.touches.size === 2 && this.touches.has(e.pointerId)) {
      const before = [...this.touches.values()];
      const d0 = Math.hypot(before[0].x - before[1].x, before[0].y - before[1].y);
      const a0 = Math.atan2(before[1].y - before[0].y, before[1].x - before[0].x);
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const after = [...this.touches.values()];
      const d1 = Math.hypot(after[0].x - after[1].x, after[0].y - after[1].y);
      const a1 = Math.atan2(after[1].y - after[0].y, after[1].x - after[0].x);
      if (d1 > 1) this.world.rig.zoom(d0 / d1);
      this.world.rig.orbit(((a1 - a0) * 180) / Math.PI * 3, 0);
      this.pointer.moved = 99;
      return;
    }
    const dx = e.clientX - this.pointer.x;
    const dy = e.clientY - this.pointer.y;
    this.pointer.x = e.clientX;
    this.pointer.y = e.clientY;
    if (this.pointer.down) {
      this.pointer.moved += Math.abs(dx) + Math.abs(dy);
      if (this.pointer.moved > 5) {
        if (this.pointer.button === 2 || this.pointer.button === 1) this.world.rig.orbit(dx, dy);
        else this.world.rig.pan(dx, dy);
      }
      return;
    }
    if (e.target === this.world.canvas) this.hoverAt(e.clientX, e.clientY);
    else if (this.tip) {
      this.tip = null;
      this.notify();
    }
  }

  private up(e: PointerEvent): void {
    this.touches.delete(e.pointerId);
    if (!this.pointer.down) return;
    this.pointer.down = false;
    if (this.screen === 'menu' || this.pointer.moved > 5) return;
    if (this.pointer.button === 2) {
      this.cancel();
      return;
    }
    if (this.pointer.button === 0) this.click(e.clientX, e.clientY);
  }

  private hoverAt(x: number, y: number): void {
    if (this.tool.kind === 'none') {
      if (this.tip) {
        this.tip = null;
        this.notify();
      }
      return;
    }
    const g = this.world.pickGround(x, y);
    if (!g) return;
    this.hover = { x: g.x, z: g.z };
    this.tip = { x, y, lines: [], tone: 'info' };
    const t = this.tool;
    if (t.kind === 'run') {
      if (t.points.length > 0) this.hover = doorstep(this.sim, this.hover, t.points[t.points.length - 1], t.width);
      this.refreshRun();
      return;
    }
    if (t.kind === 'cable') {
      this.refreshCable();
      return;
    }
    if (t.kind === 'park') this.hoverPark(this.hover);
    if (t.kind === 'lift') this.hoverLift(t);
    if (t.kind === 'extend' && t.liftId === null) {
      const lift = this.liftUnder(x, y, this.hover);
      this.world.selection = lift && { kind: 'lift', id: lift.id };
      const full = lift && (lift.mids?.length ?? 0) >= MAX_MIDWAYS;
      this.tip.lines = lift ? [lift.name, full ? `Already has ${MAX_MIDWAYS} midway stations` : 'Click to extend it'] : ['Click the lift to extend'];
      this.tip.tone = full ? 'bad' : lift ? 'ok' : 'info';
    } else if (t.kind === 'extend') {
      const lift = this.sim.liftById.get(t.liftId!);
      if (!lift) return;
      const top = extensionTop(this.sim, lift, this.hover);
      const plan = planExtension(this.sim, lift, top);
      this.world.previewExtension(lift.base, [...(lift.mids ?? []), lift.top], top, lift.type, plan.ok);
      this.tip.lines = [`${Math.round(plan.added)} m longer, ${Math.round(plan.vertical)} m higher`, plan.ok || plan.reason === 'Not enough cash' ? `${plan.ok ? '' : 'Not enough cash: '}${money(plan.cost)}` : plan.reason];
      this.tip.tone = plan.ok ? 'ok' : 'bad';
    }
    if (t.kind === 'building') {
      const plan = planBuilding(this.sim, t.type, this.hover);
      this.world.previewBuilding(t.type, this.hover, t.rot, plan.ok);
      this.tip.lines = [BUILDING_TYPES[t.type].tiers[0].name, plan.ok ? money(plan.cost) : plan.reason];
      if (t.type === 'tubing' && plan.ok) this.tip.lines.splice(1, 0, `${Math.round(tubingLine(this.sim, this.hover).drop)} m drop`);
      this.tip.tone = plan.ok ? 'ok' : 'bad';
    }
    this.notify();
  }

  private hoverLift(t: Extract<Tool, { kind: 'lift' }>): void {
    if (!this.hover || !this.tip) return;
    if (!t.base) {
      this.world.previewLift(this.hover, null, t.type, true);
      this.tip.lines = [`${LIFT_TYPES[t.type].name}`, 'Click to place the bottom station'];
      return;
    }
    const plan = planLift(this.sim, t.type, t.base, this.hover);
    this.world.previewLift(t.base, this.hover, t.type, plan.ok);
    this.tip.lines = [`${Math.round(plan.length)} m long, ${Math.round(plan.vertical)} m up`, plan.ok ? money(plan.cost) : `${plan.reason}${plan.reason === 'Not enough cash' ? ` (${money(plan.cost)})` : ''}`];
    this.tip.tone = plan.ok ? 'ok' : 'bad';
  }

  private click(x: number, y: number): void {
    const t = this.tool;
    if (t.kind === 'none') {
      this.buildMenu = null;
      this.select(this.world.pick(this.sim, x, y));
      return;
    }
    const g = this.world.pickGround(x, y);
    if (!g) return;
    let p: Vec2 = { x: g.x, z: g.z };
    if (this.touching && (t.kind === 'building' || (t.kind === 'extend' && t.liftId !== null) || t.kind === 'park' || (t.kind === 'lift' && t.base))) {
      const last = this.pendingTap;
      const at = last && this.world.project(last.x, this.world.terrain.surface(last.x, last.z), last.z);
      if (!last || !at || Math.hypot(at.x - x, at.y - y) > 40) {
        this.pendingTap = p;
        this.hoverAt(x, y);
        this.say('Tap the same spot again to build');
        return;
      }
      p = last;
      this.pendingTap = null;
    }
    if (t.kind === 'run') {
      if (t.points.length === 0) {
        if (!planRun(this.sim, [p], t.width).startsAt) {
          this.say('Start at the top of a lift or on another run', 'bad');
          return;
        }
      } else {
        if (this.runPlan?.endsAt && this.runPlan.ok) return;
        p = doorstep(this.sim, p, t.points[t.points.length - 1], t.width);
        if (dist(t.points[t.points.length - 1], p) < 8) return;
      }
      t.points.push(p);
      this.hover = p;
      this.refreshRun();
    } else if (t.kind === 'lift') {
      if (!t.base) {
        t.base = p;
        this.hover = p;
        this.notify();
        return;
      }
      const result = buildLift(this.sim, t.type, t.base, p);
      if ('reason' in result) {
        this.say(result.reason, 'bad');
        return;
      }
      this.say(`${result.name} is turning. Now give it a run`);
      this.setTool({ kind: 'none' });
      this.select({ kind: 'lift', id: result.id });
    } else if (t.kind === 'cable') {
      if (t.points.length > 0 && dist(t.points[t.points.length - 1], p) < 5) return;
      t.points.push(p);
      this.hover = null;
      this.refreshCable();
    } else if (t.kind === 'park') {
      this.clickPark(p);
    } else if (t.kind === 'extend' && t.liftId === null) {
      const lift = this.liftUnder(x, y, p);
      if (lift) this.startExtend(lift.id);
    } else if (t.kind === 'extend') {
      const lift = this.sim.liftById.get(t.liftId!);
      if (!lift) return;
      const plan = extendLift(this.sim, lift, extensionTop(this.sim, lift, p));
      if (!plan.ok) {
        this.say(plan.reason, 'bad');
        return;
      }
      this.say(`${lift.name} extended. Its old top is now a midway station`);
      this.setTool({ kind: 'none' });
      this.select({ kind: 'lift', id: lift.id });
    } else {
      const result: Plan | object = buildBuilding(this.sim, t.type, p, t.rot);
      if ('reason' in result) {
        this.say((result as Plan).reason, 'bad');
        return;
      }
      this.say(`${BUILDING_TYPES[t.type].tiers[0].name} built`);
      this.setTool({ kind: 'none' });
    }
  }

  /** Steps back one level: undo a placement, then drop the tool, then close what is open. */
  cancel(): void {
    const t = this.tool;
    if ((t.kind === 'run' || t.kind === 'cable') && t.points.length > 0) this.undoPoint();
    else if (t.kind === 'lift' && t.base) {
      t.base = null;
      this.world.clearPreview();
      this.notify();
    } else if (t.kind !== 'none') this.setTool({ kind: 'none' });
    else {
      this.panel = null;
      this.buildMenu = null;
      this.select(null);
      this.syncPowerView();
    }
  }

  private key(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || this.screen === 'menu' || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    switch (k) {
      case ' ':
        e.preventDefault();
        this.setSpeed(this.speed === 0 ? this.lastSpeed : 0);
        return;
      case 'escape':
        this.cancel();
        return;
      case 'enter':
        if (this.tool.kind === 'run' && this.runPlan?.ok) this.confirmRun();
        if (this.tool.kind === 'cable' && this.tool.points.length >= 2) this.confirmCable();
        return;
      case 'backspace':
        this.undoPoint();
        return;
      case 'r':
        if (this.tool.kind === 'building' || this.tool.kind === 'park') {
          this.tool.rot += this.tool.kind === 'park' ? Math.PI / 12 : Math.PI / 8;
          this.hoverAt(this.pointer.x, this.pointer.y);
        } else this.startRun();
        return;
      case 'l':
        this.labels = !this.labels;
        this.notify();
        return;
      case 'g':
        this.setSlope(!this.slopeView);
        return;
      case 'p':
        this.setEdges(!this.edges);
        return;
      case 't':
        this.setTrailMap(!this.trailMap);
        return;
    }
    if (k >= '1' && k <= '4') {
      this.setSpeed(SPEEDS[Number(k)]);
      return;
    }
    this.world.rig.keys.add(k);
  }
}

export function money(n: number): string {
  const r = Math.round(n);
  return `${r < 0 ? '-' : ''}$${Math.abs(r).toLocaleString('en-US')}`;
}

export function shortMoney(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a >= 1_000_000) return `${sign}$${(a / 1_000_000).toFixed(2)}M`;
  if (a >= 100_000) return `${sign}$${Math.round(a / 1000)}k`;
  return money(n);
}

const SEED_WORDS = ['alder', 'birch', 'cedar', 'drift', 'ember', 'frost', 'glade', 'hollow', 'iris', 'juniper', 'kestrel', 'larch', 'moss', 'north', 'otter', 'pine', 'quartz', 'raven', 'slate', 'tarn', 'umber', 'vale', 'willow', 'yarrow', 'zephyr'];

export function randomSeed(): string {
  const w = () => SEED_WORDS[Math.floor(Math.random() * SEED_WORDS.length)];
  return `${w()}-${w()}-${Math.floor(Math.random() * 900 + 100)}`;
}
