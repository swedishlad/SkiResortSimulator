import * as THREE from 'three';
import { BUILDING_TYPES } from '../sim/config';
import { dist, nearestOnPath, segmentDistance, smoothstep } from '../sim/geometry';
import { Noise2 } from '../sim/noise';
import { hash2, hashString } from '../sim/rng';
import type { Sim } from '../sim/sim';
import { HALF, WORLD, slopeAt } from '../sim/terrain';
import { solid } from './lowpoly';
import { rockModel, treeModels } from './models';

const CHUNKS = 6;

interface Plant {
  x: number;
  y: number;
  z: number;
  scale: number;
  rot: number;
  kind: number;
  chunk: number;
}

/** Trees and rocks as instanced chunks. Building something clears whatever stands in its way. */
export class Scenery {
  group = new THREE.Group();
  private plants: Plant[] = [];
  private meshes: (THREE.InstancedMesh | null)[] = [];
  private kinds: THREE.BufferGeometry[];

  constructor(sim: Sim, surface: (x: number, z: number) => number) {
    this.kinds = [...treeModels(), rockModel()];
    this.scatter(sim, surface);
    const counts = new Array(CHUNKS * CHUNKS * this.kinds.length).fill(0);
    for (const p of this.plants) counts[p.chunk * this.kinds.length + p.kind]++;
    counts.forEach((n, i) => {
      if (n === 0) {
        this.meshes.push(null);
        return;
      }
      const mesh = new THREE.InstancedMesh(this.kinds[i % this.kinds.length], solid, n);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      this.meshes.push(mesh);
      this.group.add(mesh);
    });
    this.refresh(sim);
  }

  private scatter(sim: Sim, surface: (x: number, z: number) => number): void {
    const t = sim.terrain;
    const noise = new Noise2(hashString(`${t.seed}/trees`));
    const step = 11.5;
    const add = (x: number, z: number, kind: number, scale: number, rot: number): void => {
      const cx = Math.min(CHUNKS - 1, Math.floor(((x + HALF) / WORLD) * CHUNKS));
      const cz = Math.min(CHUNKS - 1, Math.floor(((z + HALF) / WORLD) * CHUNKS));
      this.plants.push({ x, y: surface(x, z), z, scale, rot, kind, chunk: cz * CHUNKS + cx });
    };
    for (let iz = 0; iz * step < WORLD - 20; iz++) {
      for (let ix = 0; ix * step < WORLD - 20; ix++) {
        const x = -HALF + 10 + ix * step + (hash2(ix, iz, 1) - 0.5) * step * 0.95;
        const z = -HALF + 10 + iz * step + (hash2(ix, iz, 2) - 0.5) * step * 0.95;
        const y = surface(x, z);
        const r = hash2(ix, iz, 3);
        const slope = slopeAt(t, x, z);
        if (slope > 30 && r > 0.94 && slope < 50) {
          add(x, z, 3, 0.8 + hash2(ix, iz, 4) * 1.6, r * 40);
          continue;
        }
        if (slope > 40) continue;
        const forest = noise.fbm(x / 170, z / 170, 3);
        const line = t.treeline + noise.at(x / 120, z / 120) * 26;
        let density = smoothstep(-0.32, 0.28, forest) * 0.8 + 0.06;
        density *= 1 - smoothstep(line - 55, line + 16, y);
        density *= 1 - smoothstep(30, 40, slope) * 0.7;
        const village = Math.hypot((x - t.base.x) / 1.7, z - t.base.z);
        density *= smoothstep(64, 130, village);
        if (z > t.base.z && Math.abs(x - t.base.x - 45) < 70) density *= 0.1;
        // Thin out toward the border so the forest has no ruler-straight edge.
        density *= smoothstep(HALF - 6, HALF - 150, Math.max(Math.abs(x), Math.abs(z)) + noise.at(x / 90 + 40, z / 90) * 60);
        if (r > density) continue;
        const high = smoothstep(line - 90, line, y);
        const kind = hash2(ix, iz, 6) < high * 0.75 + 0.08 ? 2 : hash2(ix, iz, 7) < 0.4 ? 1 : 0;
        add(x, z, kind, (0.78 + hash2(ix, iz, 5) * 0.6) * (1 - high * 0.4), r * 60);
      }
    }
  }

  refresh(sim: Sim): void {
    const s = sim.state;
    const counts = new Array(this.meshes.length).fill(0);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const boxes = s.runs.filter((r) => !r.wild).map((r) => {
      const path = sim.net.runs.get(r.id)!.path;
      const pad = r.width / 2 + 6;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const p of path) {
        x0 = Math.min(x0, p.x - pad);
        x1 = Math.max(x1, p.x + pad);
        z0 = Math.min(z0, p.z - pad);
        z1 = Math.max(z1, p.z + pad);
      }
      return { path, pad: r.width / 2 + 3.5, x0, x1, z0, z1 };
    });
    for (const p of this.plants) {
      if (this.cleared(sim, p, boxes)) continue;
      const i = p.chunk * this.kinds.length + p.kind;
      const mesh = this.meshes[i]!;
      q.setFromAxisAngle(up, p.rot);
      m.compose(pos.set(p.x, p.y, p.z), q, scale.setScalar(p.scale));
      mesh.setMatrixAt(counts[i]++, m);
    }
    this.meshes.forEach((mesh, i) => {
      if (!mesh) return;
      mesh.count = counts[i];
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    });
  }

  private cleared(
    sim: Sim, p: Plant,
    runs: { path: { x: number; z: number; s: number }[]; pad: number; x0: number; x1: number; z0: number; z1: number }[],
  ): boolean {
    const s = sim.state;
    for (const b of s.buildings) if (dist(b, p) < BUILDING_TYPES[b.type].radius + 4) return true;
    for (const line of s.powerLines) {
      for (let i = 1; i < line.points.length; i++) if (segmentDistance(p, line.points[i - 1], line.points[i]).d < 3.2) return true;
    }
    for (const l of s.lifts) {
      const wide = l.type === 'single' || l.type === 'double' || l.type === 'carpet' ? 7 : 9;
      if (segmentDistance(p, l.base, l.top).d < wide) return true;
      if (dist(l.base, p) < 26 || dist(l.top, p) < 18 || (l.mids ?? []).some((q) => dist(q, p) < 28)) return true;
    }
    for (const r of runs) {
      if (p.x < r.x0 || p.x > r.x1 || p.z < r.z0 || p.z > r.z1) continue;
      if (nearestOnPath(p, r.path).d < r.pad) return true;
    }
    return false;
  }

  get treeCount(): number {
    return this.plants.length;
  }
}
