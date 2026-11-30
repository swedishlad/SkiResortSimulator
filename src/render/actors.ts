import * as THREE from 'three';
import { BUILDING_TYPES, LIFT_TYPES } from '../sim/config';
import { samplePath } from '../sim/network';
import { hash2 } from '../sim/rng';
import type { Sim } from '../sim/sim';
import { catCount } from '../sim/snow';
import type { Building } from '../sim/types';
import type { LiftViews } from './liftViews';
import { glow, solid } from './lowpoly';
import { tubeModel, tubingObject } from './tubingView';
import { buildingModel, rotorModel, carModel, parkingSpots, personModel, snowcatModel, snowmobileModel } from './models';

const JACKETS = ['#d8402f', '#2176c7', '#f2c53a', '#2f9e5b', '#f2672a', '#7a4fb0', '#1fa3a3', '#d95f9c'].map((c) => new THREE.Color(c));
const CAR_COLORS = ['#c9352b', '#e8e6e0', '#33506b', '#5c6670', '#2f6b57', '#d9a441'].map((c) => new THREE.Color(c));
const MAX_PEOPLE = 3200;
const PERSON_SCALE = 1.45;

export class BuildingViews {
  group = new THREE.Group();
  private views = new Map<number, { key: string; group: THREE.Group }>();
  private cars: THREE.InstancedMesh;

  constructor(private surface: (x: number, z: number) => number) {
    this.cars = new THREE.InstancedMesh(carModel(), solid, 600);
    this.cars.count = 0;
    this.cars.castShadow = true;
    this.cars.frustumCulled = false;
    this.group.add(this.cars);
  }

  /** Where a building stands: its highest corner, with the footing filling the rest. */
  ground(x: number, z: number, r: number): number {
    const reach = r * 0.55;
    const s = this.surface;
    return Math.max(s(x, z), (s(x - reach, z) + s(x + reach, z) + s(x, z - reach) + s(x, z + reach)) / 4 + 0.2);
  }

  sync(sim: Sim): void {
    const alive = new Set<number>();
    for (const b of sim.state.buildings) {
      alive.add(b.id);
      const key = `${b.type}:${b.tier}:${b.x}:${b.z}:${b.rot}`;
      const old = this.views.get(b.id);
      if (old?.key === key) continue;
      if (old) this.group.remove(old.group);
      const group = b.type === 'tubing' ? tubingObject(b, this.surface) : buildingGroup(b.type, b.tier);
      if (b.type !== 'tubing') {
        group.position.set(b.x, this.ground(b.x, b.z, BUILDING_TYPES[b.type].radius), b.z);
        group.rotation.y = b.rot;
      }
      this.group.add(group);
      this.views.set(b.id, { key, group });
    }
    for (const [id, v] of [...this.views]) {
      if (!alive.has(id)) {
        this.group.remove(v.group);
        this.views.delete(id);
      }
    }
  }

  /** Turbines turn with the wind. */
  spin(sim: Sim, dt: number): void {
    const wind = sim.state.weather.wind;
    const speed = wind > 100 ? 0 : Math.min(3.4, wind * 0.07);
    for (const v of this.views.values()) {
      const rotor = v.group.getObjectByName('rotor');
      if (rotor) rotor.rotation.z += speed * dt;
    }
  }

  /** Fills parking bays in step with the number of drivers on the mountain. */
  updateCars(sim: Sim): void {
    const lots = sim.state.buildings.filter((b) => b.type === 'parking');
    const drivers = sim.state.guests.reduce((a, g) => a + (g.lodger ? 0 : 1), 0);
    let wanted = Math.ceil(drivers / 2.5);
    let n = 0;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const one = new THREE.Vector3(1, 1, 1);
    const put = (x: number, y: number, z: number, rot: number): void => {
      if (n >= 600 || wanted <= 0) return;
      wanted--;
      m.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, rot), one);
      this.cars.setMatrixAt(n, m);
      this.cars.setColorAt(n, CAR_COLORS[Math.floor(hash2(n, 3, 7) * CAR_COLORS.length)]);
      n++;
    };
    // The free roadside spots by the lodge fill first.
    const base = sim.terrain.base;
    for (let i = 0; i < 24; i++) {
      const x = base.x - 52 + (i % 12) * 5;
      const z = base.z + 44 + Math.floor(i / 12) * 12;
      if (Math.abs(x - base.x) < 8) continue;
      put(x, this.surface(x, z), z, 0);
    }
    for (const lot of lots) {
      const y = this.ground(lot.x, lot.z, BUILDING_TYPES.parking.radius);
      for (const [lx, ly, lz] of parkingSpots(lot.tier)) {
        const c = Math.cos(lot.rot);
        const s = Math.sin(lot.rot);
        put(lot.x + lx * c + lz * s, y + ly, lot.z - lx * s + lz * c, lot.rot);
      }
    }
    this.cars.count = n;
    this.cars.instanceMatrix.needsUpdate = true;
    if (this.cars.instanceColor) this.cars.instanceColor.needsUpdate = true;
  }
}

export function buildingGroup(type: Building['type'], tier: number, material: THREE.Material = solid): THREE.Group {
  const model = buildingModel(type, tier);
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(model.build(), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  if (type === 'windTurbine') {
    const rotor = new THREE.Mesh(rotorModel(tier), material);
    rotor.name = 'rotor';
    rotor.position.set(0, tier === 0 ? 30 : 42, 2.6);
    rotor.castShadow = true;
    group.add(rotor);
  }
  const windows = model.buildGlow();
  if (windows) group.add(new THREE.Mesh(windows, glow));
  return group;
}

/** Guests, patrollers and snowcats. */
export class Actors {
  group = new THREE.Group();
  private jacket: THREE.InstancedMesh;
  private rest: THREE.InstancedMesh;
  private sleds: THREE.InstancedMesh;
  private cats: THREE.InstancedMesh;
  private tubes: THREE.InstancedMesh;
  private skis: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private tilt = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);
  private side = new THREE.Vector3(1, 0, 0);
  private pos = new THREE.Vector3();
  private scale = new THREE.Vector3();
  private night = 0;

  constructor(private surface: (x: number, z: number) => number, private lifts: LiftViews) {
    const person = personModel();
    const jacketMat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    this.jacket = new THREE.InstancedMesh(person.jacket, jacketMat, MAX_PEOPLE);
    this.rest = new THREE.InstancedMesh(person.rest, solid, MAX_PEOPLE);
    this.sleds = new THREE.InstancedMesh(snowmobileModel(), solid, 64);
    this.cats = new THREE.InstancedMesh(snowcatModel(), solid, 24);
    this.tubes = new THREE.InstancedMesh(tubeModel(), new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), 400);
    this.skis = new THREE.InstancedMesh(person.skis, solid, MAX_PEOPLE);
    for (const mesh of [this.jacket, this.rest, this.skis, this.sleds, this.cats, this.tubes]) {
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.group.add(mesh);
    }
    this.jacket.castShadow = true;
    this.sleds.castShadow = true;
    this.cats.castShadow = true;
  }

  update(sim: Sim, selected: number, dt: number): void {
    let n = 0;
    let t = 0;
    let shod = 0;
    for (const g of sim.state.guests) {
      if (n >= MAX_PEOPLE) break;
      if (g.state === 'inside' || g.state === 'rescued') continue;
      let x = g.x;
      let z = g.z;
      let y: number;
      let lean = 0;
      if (g.state === 'riding' || g.state === 'downloading') {
        const lift = sim.liftById.get(g.liftId);
        const line = this.lifts.line(g.liftId);
        if (!lift || !line) continue;
        if (lift.type === 'gondola') continue;
        const s = (g.x - lift.base.x) * line.dir.x + (g.z - lift.base.z) * line.dir.z;
        if (lift.type === 'carpet') {
          y = this.surface(x, z) + 1;
        } else {
          const way = g.state === 'riding' ? 1 : -1;
          const seats = LIFT_TYPES[lift.type].seats;
          const seat = (g.seat - (seats - 1) / 2) * 1.15;
          x += line.side.x * (line.gauge * way + seat);
          z += line.side.z * (line.gauge * way + seat);
          y = line.y(s) - 5.7;
        }
      } else {
        y = this.surface(x, z) + (g.state === 'skiing' ? g.air ?? 0 : 0);
        if (g.state === 'injured') lean = Math.PI / 2;
        if (g.state === 'tubing') {
          y += 0.5;
          if (t < 400 && g.seat >= 0) {
            this.q.setFromAxisAngle(this.up, g.s * 7);
            this.m.compose(this.pos.set(x, y, z), this.q, this.scale.setScalar(1.5));
            this.tubes.setMatrixAt(t, this.m);
            this.tubes.setColorAt(t, JACKETS[(g.jacket + 3) % JACKETS.length]);
            t++;
            // Sitting down in the ring.
            y -= 0.6;
          }
        }
      }
      g.y = y;
      const size = PERSON_SCALE * (g.id === selected ? 1.35 : 1);
      this.q.setFromAxisAngle(this.up, g.heading);
      if (lean) this.q.multiply(this.tilt.setFromAxisAngle(this.side, -lean));
      this.m.compose(this.pos.set(x, y + (lean ? 0.8 : 0), z), this.q, this.scale.setScalar(size));
      this.jacket.setMatrixAt(n, this.m);
      this.rest.setMatrixAt(n, this.m);
      if (g.tubes === undefined) this.skis.setMatrixAt(shod++, this.m);
      this.jacket.setColorAt(n, JACKETS[g.jacket % JACKETS.length]);
      n++;
    }
    this.tubes.count = t;
    this.tubes.instanceMatrix.needsUpdate = true;
    if (this.tubes.instanceColor) this.tubes.instanceColor.needsUpdate = true;
    this.jacket.count = n;
    this.rest.count = n;
    this.skis.count = shod;
    this.skis.instanceMatrix.needsUpdate = true;
    this.jacket.instanceMatrix.needsUpdate = true;
    this.rest.instanceMatrix.needsUpdate = true;
    if (this.jacket.instanceColor) this.jacket.instanceColor.needsUpdate = true;

    let k = 0;
    for (const p of sim.state.patrollers) {
      if (p.state === 'idle' || k >= 64) continue;
      const g = sim.guestById.get(p.guestId);
      const hut = sim.state.buildings.find((b) => b.id === p.buildingId);
      const tx = p.state === 'responding' && g ? g.x : hut?.x ?? p.x;
      const tz = p.state === 'responding' && g ? g.z : hut?.z ?? p.z;
      this.q.setFromAxisAngle(this.up, Math.atan2(tx - p.x, tz - p.z));
      this.m.compose(this.pos.set(p.x, this.surface(p.x, p.z), p.z), this.q, this.scale.setScalar(1.6));
      this.sleds.setMatrixAt(k++, this.m);
    }
    this.sleds.count = k;
    this.sleds.instanceMatrix.needsUpdate = true;
    this.updateCats(sim, dt);
  }

  /** At night the cats crawl along the runs they groomed; by day they sit at the garage. */
  private updateCats(sim: Sim, dt: number): void {
    this.night = sim.state.phase === 'night' ? this.night + dt : 0;
    const total = Math.min(24, catCount(sim));
    const groomed = sim.state.runs.filter((r) => r.groomedLastNight);
    let n = 0;
    if (sim.state.phase === 'night' && groomed.length > 0) {
      for (let i = 0; i < total; i++) {
        const run = groomed[i % groomed.length];
        const info = sim.net.runs.get(run.id);
        if (!info) continue;
        const span = info.length * 2;
        const pos = (this.night * 46 + i * 71) % span;
        const down = pos < info.length;
        const at = samplePath(info.path, down ? pos : span - pos);
        const off = (down ? 1 : -1) * run.width * 0.22;
        const x = at.x - at.dz * off;
        const z = at.z + at.dx * off;
        this.q.setFromAxisAngle(this.up, Math.atan2(down ? at.dx : -at.dx, down ? at.dz : -at.dz));
        this.m.compose(this.pos.set(x, this.surface(x, z) + 0.2, z), this.q, this.scale.setScalar(1.15));
        this.cats.setMatrixAt(n++, this.m);
      }
    } else {
      for (const b of sim.state.buildings) {
        const cats = BUILDING_TYPES[b.type].tiers[b.tier].cats ?? 0;
        for (let i = 0; i < Math.min(cats, 3) && n < 24; i++) {
          const lx = (i - (Math.min(cats, 3) - 1) / 2) * 8;
          const x = b.x + lx * Math.cos(b.rot) + 12 * Math.sin(b.rot);
          const z = b.z - lx * Math.sin(b.rot) + 12 * Math.cos(b.rot);
          this.q.setFromAxisAngle(this.up, b.rot);
          this.m.compose(this.pos.set(x, this.surface(x, z) + 0.2, z), this.q, this.scale.setScalar(1.05));
          this.cats.setMatrixAt(n++, this.m);
        }
      }
    }
    this.cats.count = n;
    this.cats.instanceMatrix.needsUpdate = true;
  }
}
