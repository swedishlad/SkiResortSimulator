import * as THREE from 'three';
import { LIFT_ORDER, LIFT_TYPES, type LiftTypeId } from '../sim/config';
import { dist, lerp, type Vec2 } from '../sim/geometry';
import type { Sim } from '../sim/sim';
import type { Lift } from '../sim/types';
import { LowPoly, solid } from './lowpoly';
import { chairModel, midStationModel, terminalModel } from './models';

const CHAIR_CAP: Record<LiftTypeId, number> = { carpet: 1, single: 700, double: 900, quad: 900, express: 700, six: 700, gondola: 600 };

export interface CableLine {
  length: number;
  dir: Vec2;
  side: Vec2;
  gauge: number;
  /** Rope height at a distance from the bottom. */
  y: (s: number) => number;
  towers: { s: number; y: number; station: boolean }[];
}

/** Tower heights are raised until the rope clears the ground everywhere between them. */
export function cableLine(base: Vec2, top: Vec2, type: LiftTypeId, surface: (x: number, z: number) => number, mids: readonly Vec2[] = []): CableLine {
  const length = dist(base, top);
  const dir = { x: (top.x - base.x) / length, z: (top.z - base.z) / length };
  const ground = (s: number): number => surface(base.x + dir.x * s, base.z + dir.z * s);
  const big = type === 'express' || type === 'six' || type === 'gondola';
  const gap = big ? 62 : 46;
  const stationY = 9.2;
  // The rope comes down to the ground at every station, with towers spaced evenly in between.
  const stops = [0, ...mids.map((m) => dist(base, m)), length];
  const towers: CableLine['towers'] = [{ s: 0, y: ground(0) + stationY, station: true }];
  for (let k = 1; k < stops.length; k++) {
    const from = stops[k - 1];
    const span = stops[k] - from;
    const count = Math.max(1, Math.round(span / gap));
    for (let i = 1; i <= count; i++) {
      const s = from + (i / count) * span;
      towers.push({ s, y: ground(s) + (i === count ? stationY : 12), station: i === count });
    }
  }
  const n = towers.length - 1;
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 0; i < n; i++) {
      const a = towers[i];
      const b = towers[i + 1];
      for (let f = 0.1; f < 0.95; f += 0.1) {
        const need = ground(lerp(a.s, b.s, f)) + 8.6 - lerp(a.y, b.y, f);
        if (need <= 0) continue;
        if (!a.station) a.y += need * (1 - f) * 1.1;
        if (!b.station) b.y += need * f * 1.1;
      }
    }
  }
  const y = (s: number): number => {
    let i = 0;
    while (i < towers.length - 2 && towers[i + 1].s < s) i++;
    const a = towers[i];
    const b = towers[i + 1];
    const f = Math.min(1, Math.max(0, (s - a.s) / (b.s - a.s)));
    return lerp(a.y, b.y, f) - Math.sin(f * Math.PI) * 0.9;
  };
  return { length, dir, side: { x: -dir.z, z: dir.x }, gauge: big ? 4.6 : 3.6, y, towers };
}

interface View {
  key: string;
  group: THREE.Group;
  line: CableLine;
}

export class LiftViews {
  group = new THREE.Group();
  private views = new Map<number, View>();
  private chairs = new Map<LiftTypeId, THREE.InstancedMesh>();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);
  private pos = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);

  constructor(private surface: (x: number, z: number) => number) {
    for (const type of LIFT_ORDER) {
      if (type === 'carpet') continue;
      const mesh = new THREE.InstancedMesh(chairModel(type), solid, CHAIR_CAP[type]);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      this.chairs.set(type, mesh);
      this.group.add(mesh);
    }
  }

  line(id: number): CableLine | undefined {
    return this.views.get(id)?.line;
  }

  sync(sim: Sim): void {
    const alive = new Set<number>();
    for (const lift of sim.state.lifts) {
      alive.add(lift.id);
      const key = `${lift.type}:${lift.base.x}:${lift.base.z}:${lift.top.x}:${lift.top.z}:${lift.mids?.length ?? 0}`;
      const old = this.views.get(lift.id);
      if (old?.key === key) continue;
      if (old) this.drop(lift.id);
      const line = cableLine(lift.base, lift.top, lift.type, this.surface, lift.mids);
      const group = liftGeometry(lift.base, lift.top, lift.type, line, this.surface, solid, lift.mids);
      this.group.add(group);
      this.views.set(lift.id, { key, group, line });
    }
    for (const id of [...this.views.keys()]) if (!alive.has(id)) this.drop(id);
  }

  private drop(id: number): void {
    const v = this.views.get(id)!;
    this.group.remove(v.group);
    v.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.views.delete(id);
  }

  /** Moves every chair to match the rope. */
  update(sim: Sim): void {
    const counts = new Map<LiftTypeId, number>();
    for (const lift of sim.state.lifts) {
      const mesh = this.chairs.get(lift.type);
      const view = this.views.get(lift.id);
      if (!mesh || !view) continue;
      let n = counts.get(lift.type) ?? 0;
      const spacing = LIFT_TYPES[lift.type].spacing;
      const offset = lift.travel % spacing;
      for (let s = offset; s < view.line.length && n < mesh.instanceMatrix.count; s += spacing) n = this.place(mesh, n, lift, view.line, s, 1);
      for (let s = view.line.length - offset; s > 0 && n < mesh.instanceMatrix.count; s -= spacing) n = this.place(mesh, n, lift, view.line, s, -1);
      counts.set(lift.type, n);
    }
    for (const [type, mesh] of this.chairs) {
      mesh.count = counts.get(type) ?? 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private place(mesh: THREE.InstancedMesh, n: number, lift: Lift, line: CableLine, s: number, way: 1 | -1): number {
    const off = line.gauge * way;
    this.pos.set(lift.base.x + line.dir.x * s + line.side.x * off, line.y(s), lift.base.z + line.dir.z * s + line.side.z * off);
    this.q.setFromAxisAngle(this.up, Math.atan2(line.dir.x * way, line.dir.z * way));
    this.m.compose(this.pos, this.q, this.one);
    mesh.setMatrixAt(n, this.m);
    return n + 1;
  }
}

/** Stations, towers and rope as one static mesh. Also used for the placement preview. */
export function liftGeometry(
  base: Vec2, top: Vec2, type: LiftTypeId, line: CableLine, surface: (x: number, z: number) => number, material: THREE.Material = solid,
  mids: readonly Vec2[] = [],
): THREE.Group {
  const group = new THREE.Group();
  const facing = Math.atan2(line.dir.x, line.dir.z);
  const add = (geo: THREE.BufferGeometry, shadow = true): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = shadow;
    mesh.receiveShadow = shadow;
    group.add(mesh);
    return mesh;
  };
  const b = add(terminalModel(type, false).build());
  b.position.set(base.x, surface(base.x, base.z), base.z);
  b.rotation.y = facing;
  const t = add(terminalModel(type, true).build());
  t.position.set(top.x, surface(top.x, top.z), top.z);
  t.rotation.y = facing + Math.PI;

  for (const p of mids) {
    const mid = add(midStationModel(type, line.gauge).build());
    mid.position.set(p.x, surface(p.x, p.z), p.z);
    mid.rotation.y = facing;
  }

  const m = new LowPoly();
  if (type === 'carpet') {
    const steps = Math.max(4, Math.round(line.length / 5));
    let prev: THREE.Vector3 | null = null;
    for (let i = 0; i <= steps; i++) {
      const s = (i / steps) * line.length;
      const x = base.x + line.dir.x * s;
      const z = base.z + line.dir.z * s;
      const here = new THREE.Vector3(x, surface(x, z) + 0.15, z);
      if (prev) {
        m.bar(prev, here, 0.9, i % 2 ? '#2c3440' : '#39434f');
        const off = new THREE.Vector3(line.side.x * 1.7, 0.5, line.side.z * 1.7);
        m.bar(prev.clone().add(off), here.clone().add(off), 0.2, '#e0b43a');
        m.bar(prev.clone().sub(off).add(new THREE.Vector3(0, 1, 0)), here.clone().sub(off).add(new THREE.Vector3(0, 1, 0)), 0.2, '#e0b43a');
      }
      prev = here;
    }
  } else {
    const big = line.gauge > 4;
    for (let i = 1; i < line.towers.length - 1; i++) {
      const tw = line.towers[i];
      if (tw.station) continue;
      const x = base.x + line.dir.x * tw.s;
      const z = base.z + line.dir.z * tw.s;
      const g = surface(x, z) - 1;
      m.frustum(big ? 1.1 : 0.75, big ? 0.7 : 0.5, tw.y - g + 0.6, 6, x, g, z, big ? '#6d7883' : '#59636e');
      m.bar(
        new THREE.Vector3(x - line.side.x * (line.gauge + 1), tw.y + 0.5, z - line.side.z * (line.gauge + 1)),
        new THREE.Vector3(x + line.side.x * (line.gauge + 1), tw.y + 0.5, z + line.side.z * (line.gauge + 1)), 0.38, '#4a5461',
      );
    }
    const steps = Math.max(8, Math.round(line.length / 16));
    for (const way of [1, -1]) {
      let prev: THREE.Vector3 | null = null;
      for (let i = 0; i <= steps; i++) {
        const s = (i / steps) * line.length;
        const here = new THREE.Vector3(base.x + line.dir.x * s + line.side.x * line.gauge * way, line.y(s), base.z + line.dir.z * s + line.side.z * line.gauge * way);
        if (prev) m.bar(prev, here, 0.13, '#2a323c');
        prev = here;
      }
    }
  }
  add(m.build(), true);
  return group;
}
