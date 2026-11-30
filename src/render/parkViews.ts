import * as THREE from 'three';
import { samplePath, type PathSample } from '../sim/network';
import { FEATURES, PIPE_WALL, type ParkFeature } from '../sim/park';
import type { Sim } from '../sim/sim';
import { LowPoly, solid } from './lowpoly';

type Surface = (x: number, z: number) => number;
const SNOW = '#eef4fa';
const ICE = '#cfe2f2';
const STEEL = '#39434f';
const ORANGE = '#f2672a';
const BLUE = '#2176c7';

/** Rails, jumps and pipes on terrain-park runs. */
export class ParkViews {
  group = new THREE.Group();
  private views = new Map<number, { key: string; object: THREE.Object3D }>();

  constructor(private surface: Surface) {}

  sync(sim: Sim): void {
    const alive = new Set<number>();
    for (const run of sim.state.runs) {
      if (!run.park) continue;
      const info = sim.net.runs.get(run.id);
      if (!info) continue;
      for (const f of run.features ?? []) {
        alive.add(f.id);
        const key = `${run.id}:${f.type}:${f.s}:${f.off}:${f.rot}`;
        const old = this.views.get(f.id);
        if (old?.key === key) continue;
        if (old) this.drop(f.id);
        const object = featureObject(f, info.path, this.surface);
        this.group.add(object);
        this.views.set(f.id, { key, object });
      }
    }
    for (const id of [...this.views.keys()]) if (!alive.has(id)) this.drop(id);
  }

  private drop(id: number): void {
    const v = this.views.get(id)!;
    this.group.remove(v.object);
    v.object.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.views.delete(id);
  }
}

export function featureObject(f: ParkFeature, path: readonly PathSample[], surface: Surface, material: THREE.Material = solid): THREE.Object3D {
  const mesh = new THREE.Mesh(f.type === 'halfpipe' ? pipeGeometry(f, path, surface) : featureModel(f).build(), material);
  mesh.castShadow = material === solid;
  mesh.receiveShadow = material === solid;
  if (f.type === 'halfpipe') return mesh;

  // Stand it on the slope: forward is down the run, up is square to the snow.
  const t = FEATURES[f.type];
  const half = Math.min(t.length / 2, 10);
  const at = (s: number): THREE.Vector3 => {
    const p = samplePath(path, s);
    const x = p.x - p.dz * f.off;
    const z = p.z + p.dx * f.off;
    return new THREE.Vector3(x, surface(x, z), z);
  };
  const a = at(f.s - half);
  const b = at(f.s + half);
  const forward = b.clone().sub(a).normalize();
  const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, forward).normalize();
  const m = new THREE.Matrix4().makeBasis(right.negate(), up, forward);
  mesh.quaternion.setFromRotationMatrix(m);
  mesh.rotateY(f.rot);
  mesh.position.copy(at(f.s)).lerp(a.lerp(b, 0.5), 0.5);
  return mesh;
}

/** Local space: z runs downhill, y is up off the snow. */
function featureModel(f: ParkFeature): LowPoly {
  const m = new LowPoly();
  const t = FEATURES[f.type];
  const L = t.length / 2;
  const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
  const post = (z: number, y: number): void => {
    m.box(0.3, y + 1, 0.3, 0, -1, z, STEEL);
  };
  switch (f.type) {
    case 'box':
      m.box(t.width, 0.5, L * 2, 0, 1, 0, BLUE, { top: '#f4f7fb' });
      m.box(t.width * 0.8, 2, L * 1.8, 0, -1, 0, '#2c3440');
      m.box(t.width + 0.1, 0.12, 0.5, 0, 1.45, -L + 0.4, ORANGE).box(t.width + 0.1, 0.12, 0.5, 0, 1.45, L - 0.4, ORANGE);
      break;
    case 'rail':
      m.bar(v(0, 1.6, -L), v(0, 1.6, L), 0.32, ORANGE);
      for (const z of [-L * 0.8, 0, L * 0.8]) post(z, 1.5);
      break;
    case 'kink':
      m.bar(v(0, 2.1, -L), v(0, 1.5, -L * 0.3), 0.32, ORANGE).bar(v(0, 1.5, -L * 0.3), v(0, 1.5, L * 0.3), 0.32, ORANGE).bar(v(0, 1.5, L * 0.3), v(0, 0.9, L), 0.32, ORANGE);
      for (const [z, y] of [[-L * 0.9, 1.9], [-L * 0.3, 1.4], [L * 0.3, 1.4], [L * 0.9, 0.9]]) post(z, y);
      break;
    case 'rainbow': {
      const n = 8;
      for (let i = 0; i < n; i++) {
        const a = i / n;
        const b = (i + 1) / n;
        const y = (u: number): number => 0.4 + 2.2 * Math.sin(u * Math.PI);
        m.bar(v(0, y(a), -L + a * L * 2), v(0, y(b), -L + b * L * 2), 0.32, ['#d8402f', '#f2672a', '#f2c53a', '#2f9e5b', '#2f9e5b', '#2176c7', '#2176c7', '#7a4fb0'][i]);
      }
      for (const z of [-L * 0.5, 0, L * 0.5]) post(z, 2);
      break;
    }
    case 'kicker':
    case 'bigair': {
      const big = f.type === 'bigair';
      const lip = big ? 0.28 : 0.3;
      const h = big ? 3.2 : 1.7;
      const w = t.width / 2;
      const steps = 5;
      const rampEnd = -L + lip * L * 2;
      // Curved ramp, then a gap, then the landing hill.
      const curve: [number, number][] = [];
      for (let k = 0; k <= steps; k++) curve.push([-L + (k / steps) * lip * L * 2, h * Math.pow(k / steps, 1.7) + 0.05]);
      m.ramp(w * 2, curve, -1.6, '#e6f0fa', '#b9cfe4');
      m.box(w * 2, 0.14, 0.4, 0, h * 0.97, rampEnd - 0.2, BLUE);
      const landing = big ? 1.5 : 0.9;
      m.ramp(w * 2.2, [[L * 0.02, landing * 0.7], [L * 0.2, landing], [L * 0.4, landing * 0.85], [L * 0.98, 0.05]], -1.6, '#e6f0fa', '#b9cfe4');
      for (const x of [-w - 0.5, w + 0.5]) m.box(0.2, 3, 0.2, x, 0, rampEnd, STEEL).box(0.2, 1, 1.4, x, 2, rampEnd + 0.7, ORANGE);
      break;
    }
    case 'wall': {
      // Leans out over the edge it stands on.
      const side = f.off < 0 ? 1 : -1;
      for (let i = 0; i < 4; i++) {
        m.box(0.9, 1.6 + i * 1.15, L * 2, side * (i * 0.9 - 0.6), -1, 0, i % 2 ? '#9a5f3a' : '#b5754a', { top: '#c08a56' });
      }
      m.box(0.5, 0.4, L * 2 + 0.4, side * 2.4, 3.9, 0, ORANGE);
      break;
    }
    case 'halfpipe':
      break;
  }
  return m;
}

/** Built along the run itself, so a long pipe follows the fall line. */
function pipeGeometry(f: ParkFeature, path: readonly PathSample[], surface: Surface): THREE.BufferGeometry {
  const t = FEATURES.halfpipe;
  const half = t.width / 2;
  const rows = 16;
  // Cross-section from one outer foot to the other: [across, height].
  const inner: [number, number][] = [];
  for (let i = 0; i <= 8; i++) {
    const u = i / 4 - 1;
    inner.push([u * half * 0.9, 0.25 + PIPE_WALL * Math.pow(Math.abs(u), 2.6)]);
  }
  const deck = PIPE_WALL + 0.25;
  const profile: [number, number][] = [[-half - 2.6, -1.5], [-half - 1.6, deck], [-half * 0.9 - 0.05, deck], ...inner, [half * 0.9 + 0.05, deck], [half + 1.6, deck], [half + 2.6, -1.5]];

  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  const grid: THREE.Vector3[][] = [];
  for (let r = 0; r <= rows; r++) {
    const s = f.s - t.length / 2 + (r / rows) * t.length;
    const p = samplePath(path, s);
    const base = surface(p.x, p.z);
    grid.push(profile.map(([x, y]) => {
      const px = p.x - p.dz * (f.off + x);
      const pz = p.z + p.dx * (f.off + x);
      // Feet dig into the real ground; the rest follows the centre line.
      return new THREE.Vector3(px, y < 0 ? Math.min(surface(px, pz), base) + y : base + y, pz);
    }));
  }
  const tri = (a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3, hex: string): void => {
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, d.x, d.y, d.z);
    c.set(hex);
    for (let i = 0; i < 3; i++) col.push(c.r, c.g, c.b);
  };
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < profile.length - 1; i++) {
      const onDeck = i === 1 || i === profile.length - 3;
      const outside = i === 0 || i === profile.length - 2;
      const coping = i === 2 || i === profile.length - 4;
      const steep = Math.abs(i - (profile.length - 2) / 2) > 2.5;
      const hex = coping ? BLUE : onDeck ? '#ffffff' : outside ? SNOW : steep ? ICE : (r + i) % 2 ? '#e3eef8' : '#dae8f5';
      tri(grid[r][i], grid[r + 1][i + 1], grid[r + 1][i], hex);
      tri(grid[r][i], grid[r][i + 1], grid[r + 1][i + 1], hex);
    }
  }
  // Close the two ends of each wall.
  for (const r of [0, rows]) {
    const g = grid[r];
    const last = g.length - 1;
    for (let i = 1; i < 6; i++) {
      tri(g[0], g[i], g[i + 1], SNOW);
      tri(g[last], g[last - i], g[last - i - 1], SNOW);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}
