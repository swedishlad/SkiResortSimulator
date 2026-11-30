import * as THREE from 'three';
import { BUILDING_TYPES } from '../sim/config';
import { dist, type Vec2 } from '../sim/geometry';
import { LIFT_SIZE, RUN_REACH, type Grid } from '../sim/power';
import type { Sim } from '../sim/sim';
import { HALF, WORLD } from '../sim/terrain';
import { LowPoly, solid } from './lowpoly';

type Surface = (x: number, z: number) => number;
const POLE = 6.4;
const SPAN = 26;

const LIVE = '#ffc531';
const SHORT = '#f2672a';
const DEAD = '#e0503f';

/** Evenly spaced pole positions along a cable, always including its corners. */
function poles(points: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const n = Math.max(1, Math.round(dist(a, b) / SPAN));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  return out;
}

export function cableModel(points: readonly Vec2[], surface: Surface): THREE.BufferGeometry {
  const m = new LowPoly();
  let prev: THREE.Vector3 | null = null;
  for (const p of poles(points)) {
    const y = surface(p.x, p.z);
    m.box(0.55, POLE + 1.2, 0.55, p.x, y - 1.2, p.z, '#6f4a30');
    m.box(2.2, 0.28, 0.28, p.x, y + POLE - 0.5, p.z, '#59391f');
    const top = new THREE.Vector3(p.x, y + POLE - 0.1, p.z);
    if (prev) {
      const mid = prev.clone().lerp(top, 0.5);
      // The wire sags, but never into the snow.
      mid.y = Math.max(mid.y - 0.9, surface(mid.x, mid.z) + 2.5);
      m.bar(prev, mid, 0.11, '#20262e').bar(mid, top, 0.11, '#20262e');
    }
    prev = top;
  }
  return m.build();
}

/** Power cables, and the overlay that shows which grid is which. */
export class PowerViews {
  group = new THREE.Group();
  overlay = new THREE.Group();
  private views = new Map<number, THREE.Mesh>();
  private overlayKey = '';

  constructor(private surface: Surface) {
    this.overlay.visible = false;
  }

  sync(sim: Sim): void {
    const alive = new Set<number>();
    for (const line of sim.state.powerLines) {
      alive.add(line.id);
      if (this.views.has(line.id)) continue;
      const mesh = new THREE.Mesh(cableModel(line.points, this.surface), solid);
      mesh.castShadow = true;
      this.group.add(mesh);
      this.views.set(line.id, mesh);
    }
    for (const [id, mesh] of [...this.views]) {
      if (alive.has(id)) continue;
      this.group.remove(mesh);
      mesh.geometry.dispose();
      this.views.delete(id);
    }
    this.overlayKey = '';
  }

  /** Redraws the overlay when grids change state. Cheap to call every second. */
  updateOverlay(sim: Sim): void {
    if (!this.overlay.visible) return;
    const key = sim.power.grids.map((g) => `${colorOf(g)}${g.lines.length}${g.buildings.length}${g.lifts.length}`).join('|') + sim.state.powerLines.length;
    if (key === this.overlayKey) return;
    this.overlayKey = key;
    this.overlay.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.overlay.clear();
    for (const g of sim.power.grids) {
      const color = colorOf(g);
      for (const line of sim.state.powerLines) if (g.lines.includes(line.id)) this.overlay.add(...cableGlow(line.points, this.surface, color));
      const spot = (p: Vec2, r: number): void => {
        const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + 1.6, 36).rotateX(-Math.PI / 2), glowMaterial(color, 0.9));
        ring.position.set(p.x, this.surface(p.x, p.z) + 2, p.z);
        ring.renderOrder = 9;
        this.overlay.add(ring);
      };
      for (const b of sim.state.buildings) if (g.buildings.includes(b.id)) spot(b, BUILDING_TYPES[b.type].radius + 3);
      for (const l of sim.state.lifts) if (g.lifts.includes(l.id)) spot(l.base, LIFT_SIZE + 4);
    }
  }
}

function colorOf(g: Grid): string {
  return !g.hasSource ? DEAD : g.served < g.demand - 0.5 ? SHORT : LIVE;
}

function glowMaterial(color: string, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, fog: false, side: THREE.DoubleSide });
}

/** A bright line with the band of ground it serves. */
export function cableGlow(points: readonly Vec2[], surface: Surface, color: string): THREE.Mesh[] {
  const wire = new LowPoly();
  const band: number[] = [];
  const list = poles(points);
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1];
    const b = list[i];
    wire.bar(new THREE.Vector3(a.x, surface(a.x, a.z) + 4, a.z), new THREE.Vector3(b.x, surface(b.x, b.z) + 4, b.z), 0.8, color);
    const len = dist(a, b) || 1;
    const nx = (-(b.z - a.z) / len) * RUN_REACH;
    const nz = ((b.x - a.x) / len) * RUN_REACH;
    const v = (p: Vec2, k: number): [number, number, number] => [p.x + nx * k, surface(p.x + nx * k, p.z + nz * k) + 1.5, p.z + nz * k];
    for (const [lo, hi] of [[-1, 0], [0, 1]]) {
      band.push(...v(a, lo), ...v(b, lo), ...v(b, hi), ...v(a, lo), ...v(b, hi), ...v(a, hi));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(band, 3));
  const ground = new THREE.Mesh(geo, glowMaterial(color, 0.1));
  const line = new THREE.Mesh(wire.build(), glowMaterial(color, 0.95));
  ground.renderOrder = 8;
  line.renderOrder = 9;
  return [ground, line];
}

// --- Floodlights ---------------------------------------------------------------------------------

const MAP = 1024;
const LAMPS = 1600;

/** Lamp posts along lit runs, and the pools of light they throw on the snow. */
export class NightLights {
  group = new THREE.Group();
  texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D;
  private posts: THREE.InstancedMesh;
  private lamps: THREE.InstancedMesh;
  private lampRuns: number[] = [];
  private key = '';

  constructor(private surface: Surface) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = MAP;
    this.ctx = canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.flipY = false;
    this.texture.colorSpace = THREE.NoColorSpace;
    const post = new LowPoly().box(0.5, 13, 0.5, 0, -1.5, 0, '#4a5461').box(0.35, 0.35, 3, 0, 11, 1.2, '#4a5461').box(1.5, 0.5, 1.2, 0, 10.6, 2.6, '#39434f').build();
    const lamp = new LowPoly().box(1.3, 0.35, 1, 0, 10.3, 2.6, '#ffffff').build();
    this.posts = new THREE.InstancedMesh(post, solid, LAMPS);
    this.lamps = new THREE.InstancedMesh(lamp, new THREE.MeshBasicMaterial({ color: '#ffffff', fog: false }), LAMPS);
    for (const m of [this.posts, this.lamps]) {
      m.count = 0;
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.posts.castShadow = true;
    this.paint(null, new Set());
  }

  /** Places the posts. Call when runs change. */
  sync(sim: Sim): void {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const one = new THREE.Vector3(1, 1, 1);
    let n = 0;
    this.lampRuns = [];
    for (const run of sim.state.runs) {
      const info = sim.net.runs.get(run.id);
      if (!run.lights || !info) continue;
      let side = 1;
      for (let i = 3; i < info.path.length - 2 && n < LAMPS; i += 6) {
        const p = info.path[i];
        const b = info.path[i + 1];
        const len = dist(p, b) || 1;
        const off = (run.width / 2 + 2.5) * side;
        const nx = -(b.z - p.z) / len;
        const nz = (b.x - p.x) / len;
        const x = p.x + nx * off;
        const z = p.z + nz * off;
        q.setFromAxisAngle(up, Math.atan2(-nx * side, -nz * side));
        m.compose(new THREE.Vector3(x, this.surface(x, z), z), q, one);
        this.posts.setMatrixAt(n, m);
        this.lamps.setMatrixAt(n, m);
        this.lampRuns.push(run.id);
        n++;
        side = -side;
      }
    }
    this.posts.count = this.lamps.count = n;
    this.posts.instanceMatrix.needsUpdate = true;
    this.lamps.instanceMatrix.needsUpdate = true;
    this.key = '';
  }

  /** Switches lamps on and off with the power. */
  update(sim: Sim): void {
    const on = new Set<number>();
    for (const run of sim.state.runs) {
      if (run.lights && sim.lightsWanted(run) && !sim.unpowered.has(`r${run.id}`)) on.add(run.id);
    }
    const key = [...on].join(',') + `|${this.lampRuns.length}`;
    if (key === this.key) return;
    this.key = key;
    const bright = new THREE.Color('#fff3cf');
    const dull = new THREE.Color('#78828c');
    this.lampRuns.forEach((id, i) => this.lamps.setColorAt(i, on.has(id) ? bright : dull));
    if (this.lamps.instanceColor) this.lamps.instanceColor.needsUpdate = true;
    this.paint(sim, on);
  }

  private paint(sim: Sim | null, on: Set<number>): void {
    const c = this.ctx;
    const scale = MAP / WORLD;
    c.globalAlpha = 1;
    c.fillStyle = '#000';
    c.fillRect(0, 0, MAP, MAP);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.strokeStyle = '#fff';
    for (const run of sim?.state.runs ?? []) {
      if (!on.has(run.id)) continue;
      const path = new Path2D();
      sim!.net.runs.get(run.id)!.path.forEach((p, i) => {
        const x = (p.x + HALF) * scale;
        const y = (p.z + HALF) * scale;
        if (i === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
      });
      for (const [extra, alpha] of [[34, 0.1], [22, 0.14], [12, 0.2], [2, 0.4]]) {
        c.globalAlpha = alpha;
        c.lineWidth = (run.width + extra) * scale;
        c.stroke(path);
      }
    }
    c.globalAlpha = 1;
    this.texture.needsUpdate = true;
  }
}
