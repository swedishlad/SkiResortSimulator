import * as THREE from 'three';
import { BUILDING_TYPES, RATINGS, type BuildingTypeId, type LiftTypeId, type Rating } from '../sim/config';
import { clamp, dist, lerp, nearestOnPath, segmentDistance, smoothstep, type Vec2 } from '../sim/geometry';
import { tubingLine } from '../sim/tubing';
import { stationsOf, type PathSample } from '../sim/network';
import type { ParkFeature } from '../sim/park';
import type { Sim } from '../sim/sim';
import type { WeatherKind } from '../sim/types';
import { HALF } from '../sim/terrain';
import { Actors, BuildingViews, buildingGroup } from './actors';
import { CameraRig } from './cameraRig';
import { cableLine, liftGeometry, LiftViews } from './liftViews';
import { glow } from './lowpoly';
import { GroundPaint } from './paint';
import { ParkViews, featureObject } from './parkViews';
import { NightLights, PowerViews, cableGlow, cableModel } from './powerViews';
import { tubingObject } from './tubingView';
import { Scenery } from './scenery';
import { buildTerrainMesh, type TerrainMesh } from './terrainMesh';

export type Selection =
  | { kind: 'lift' | 'run' | 'building' | 'guest' | 'cable'; id: number }
  | null;

const FLAKES = 2200;
const BOX = 420;

/** Everything drawn in 3D. Reads the simulation, never changes it. */
export class World {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  rig!: CameraRig;
  terrain!: TerrainMesh;
  lifts!: LiftViews;
  scenery!: Scenery;
  paint: GroundPaint;
  private buildings!: BuildingViews;
  private actors!: Actors;
  private parks!: ParkViews;
  private power!: PowerViews;
  private lamps!: NightLights;
  private gridTimer = 0;
  private root = new THREE.Group();
  private preview = new THREE.Group();
  private ghostKey = '';
  private sun = new THREE.DirectionalLight('#fff3de', 2.6);
  private hemi = new THREE.HemisphereLight('#b9d5f5', '#9fb2cc', 1.3);
  private sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private snow: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private snowAmount = 0;
  private dim = 1;
  private fogNear = 900;
  private fogFar = 3600;
  private ring: THREE.Mesh;
  private ringOuter: THREE.Mesh;
  private ok = new THREE.MeshLambertMaterial({ color: '#58c48a', transparent: true, opacity: 0.72, depthWrite: false, side: THREE.DoubleSide });
  private bad = new THREE.MeshLambertMaterial({ color: '#e0503f', transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide });
  private off: (() => void)[] = [];
  private paintTimer = 0;
  private ratio = Math.min(window.devicePixelRatio, 1.5);
  private trial: { before: number; ratio: number } | null = null;
  private frames = 0;
  private frameTime = 1 / 60;
  private settle = 1.5;
  private carTimer = 0;
  private sim: Sim | null = null;
  selection: Selection = null;
  /** Menu mode: fixed late-morning light and clear weather, whatever the game clock says. */
  showcase = true;

  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.scene.fog = new THREE.Fog('#cfe0f0', 900, 3600);
    this.paint = new GroundPaint();

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 1.4;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.root, this.preview);

    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(4800, 24, 12),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        uniforms: { top: { value: new THREE.Color('#5f9bd8') }, low: { value: new THREE.Color('#dbe9f5') } },
        vertexShader: 'varying float vY; void main(){ vY = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: `uniform vec3 top; uniform vec3 low; varying float vY;
          void main() {
            gl_FragColor = vec4(mix(low, top, smoothstep(-0.02, 0.5, vY)), 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.scene.add(this.sky);

    const pos = new Float32Array(FLAKES * 3);
    for (let i = 0; i < pos.length; i++) pos[i] = Math.random() * BOX;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.snow = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#ffffff', size: 2.1, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    this.snow.frustumCulled = false;
    this.scene.add(this.snow);

    const ringMat = new THREE.MeshBasicMaterial({ color: '#f2672a', transparent: true, opacity: 0.95, depthTest: false });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2), ringMat);
    this.ringOuter = this.ring.clone();
    for (const r of [this.ring, this.ringOuter]) {
      r.visible = false;
      r.renderOrder = 20;
      this.scene.add(r);
    }
  }

  load(sim: Sim): void {
    this.off.forEach((f) => f());
    this.off = [];
    this.root.clear();
    this.clearPreview();
    this.terrain?.dispose();
    this.sim = sim;
    this.selection = null;

    this.terrain = buildTerrainMesh(sim.terrain);
    this.terrain.uniforms.uPaint.value = this.paint.texture;
    const surface = this.terrain.surface;
    this.scenery = new Scenery(sim, surface);
    this.lifts = new LiftViews(surface);
    this.buildings = new BuildingViews(surface);
    this.actors = new Actors(surface, this.lifts);
    this.parks = new ParkViews(surface);
    this.power = new PowerViews(surface);
    this.lamps = new NightLights(surface);
    this.terrain.uniforms.uLight.value = this.lamps.texture;
    this.root.add(this.terrain.group, this.scenery.group, this.lifts.group, this.buildings.group, this.parks.group, this.power.group, this.power.overlay, this.lamps.group, this.actors.group);
    this.rig = new CameraRig(surface);
    const b = sim.terrain.base;
    const top = sim.terrain.starterLift.top;
    this.rig.jump({ x: (b.x * 2 + top.x) / 3, z: (b.z * 2 + top.z) / 3 + 10 }, 430, 0.74, 0);
    this.off.push(sim.on('layout', () => this.syncLayout()), sim.on('surface', () => this.paint.update(sim)), sim.on('dayStart', () => this.paint.update(sim)));
    this.syncLayout();
    this.paint.update(sim, true);
    this.resize();
  }

  syncLayout(): void {
    if (!this.sim) return;
    this.lifts.sync(this.sim);
    this.buildings.sync(this.sim);
    this.parks.sync(this.sim);
    this.power.sync(this.sim);
    this.lamps.sync(this.sim);
    this.gridTimer = 0;
    this.scenery.refresh(this.sim);
    this.paint.update(this.sim);
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    if (this.rig) {
      this.rig.camera.aspect = w / h;
      this.rig.camera.updateProjectionMatrix();
    }
  }

  setSlopeView(on: boolean): void {
    this.terrain.uniforms.uSlope.value = on ? 1 : 0;
  }

  setPowerView(on: boolean): void {
    this.power.overlay.visible = on;
    if (this.sim) this.power.updateOverlay(this.sim);
  }

  setEdges(on: boolean): void {
    this.terrain.uniforms.uEdges.value = on ? 1 : 0;
  }

  setTrailMap(on: boolean): void {
    this.paint.trailMap = on;
    if (this.sim) this.paint.update(this.sim, true);
  }

  // --- Picking ---------------------------------------------------------------------------------

  private ray(cx: number, cy: number): THREE.Ray {
    const ndc = new THREE.Vector2((cx / window.innerWidth) * 2 - 1, -(cy / window.innerHeight) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, this.rig.camera);
    return rc.ray;
  }

  /** Marches the view ray down to the rendered ground. */
  pickGround(cx: number, cy: number): THREE.Vector3 | null {
    const ray = this.ray(cx, cy);
    const p = new THREE.Vector3();
    const surface = this.terrain.surface;
    let prev = 0;
    for (let t = 2; t < 3600; t += Math.max(3, t * 0.01)) {
      ray.at(t, p);
      if (Math.abs(p.x) > HALF || Math.abs(p.z) > HALF) {
        prev = t;
        continue;
      }
      if (p.y <= surface(p.x, p.z)) {
        let lo = prev;
        let hi = t;
        for (let i = 0; i < 14; i++) {
          const mid = (lo + hi) / 2;
          ray.at(mid, p);
          if (p.y <= surface(p.x, p.z)) hi = mid;
          else lo = mid;
        }
        return ray.at(hi, p);
      }
      prev = t;
    }
    return null;
  }

  project(x: number, y: number, z: number): { x: number; y: number; visible: boolean; depth: number } {
    const v = new THREE.Vector3(x, y, z).project(this.rig.camera);
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight, visible: v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1, depth: v.z };
  }

  pick(sim: Sim, cx: number, cy: number): Selection {
    let best: Selection = null;
    let bestD = this.rig.distance < 420 ? 15 : 8;
    for (const g of sim.state.guests) {
      if (g.state === 'inside' || g.state === 'rescued') continue;
      const s = this.project(g.x, g.y + 2.5, g.z);
      const d = Math.hypot(s.x - cx, s.y - cy);
      if (s.visible && d < bestD) {
        bestD = d;
        best = { kind: 'guest', id: g.id };
      }
    }
    if (best) return best;

    const ground = this.pickGround(cx, cy);
    const ray = this.ray(cx, cy);
    const hit = new THREE.Vector3();
    let bestRay = Infinity;
    for (const b of sim.state.buildings) {
      const r = BUILDING_TYPES[b.type].radius * (b.type === 'tubing' ? 0.6 : 1);
      const sphere = new THREE.Sphere(new THREE.Vector3(b.x, this.terrain.surface(b.x, b.z) + r * 0.3, b.z), r * 0.85);
      if (ray.intersectSphere(sphere, hit)) {
        const d = hit.distanceTo(ray.origin);
        if (d < bestRay) {
          bestRay = d;
          best = { kind: 'building', id: b.id };
        }
      }
    }
    for (const l of sim.state.lifts) {
      for (const p of [l.base, ...stationsOf(l)]) {
        const sphere = new THREE.Sphere(new THREE.Vector3(p.x, this.terrain.surface(p.x, p.z) + 5, p.z), 9);
        if (ray.intersectSphere(sphere, hit)) {
          const d = hit.distanceTo(ray.origin);
          if (d < bestRay) {
            bestRay = d;
            best = { kind: 'lift', id: l.id };
          }
        }
      }
    }
    if (best) return best;
    for (const l of sim.state.lifts) {
      const line = this.lifts.line(l.id);
      if (!line) continue;
      for (let s = 0; s < line.length; s += 7) {
        const p = this.project(l.base.x + line.dir.x * s, line.y(s) - 2, l.base.z + line.dir.z * s);
        if (p.visible && Math.hypot(p.x - cx, p.y - cy) < 12) return { kind: 'lift', id: l.id };
      }
    }
    if (ground) {
      let bestCable = 6;
      for (const line of sim.state.powerLines) {
        for (let i = 1; i < line.points.length; i++) {
          const d = segmentDistance(ground, line.points[i - 1], line.points[i]).d;
          if (d < bestCable) {
            bestCable = d;
            best = { kind: 'cable', id: line.id };
          }
        }
      }
      if (best) return best;
      let bestRun = Infinity;
      for (const r of sim.state.runs) {
        const d = nearestOnPath(ground, sim.net.runs.get(r.id)!.path).d;
        if (d < r.width / 2 + 3 && d < bestRun) {
          bestRun = d;
          best = { kind: 'run', id: r.id };
        }
      }
    }
    return best;
  }

  // --- Previews --------------------------------------------------------------------------------

  clearPreview(): void {
    this.preview.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.preview.clear();
    this.ghostKey = '';
  }

  /** Ribbon coloured by steepness, with a pin at each placed point. */
  previewRun(path: readonly PathSample[], width: number, points: readonly Vec2[], valid: boolean, sites: readonly Vec2[]): void {
    this.clearPreview();
    const surface = this.terrain.surface;
    if (path.length > 1) {
      const pos: number[] = [];
      const col: number[] = [];
      const c = new THREE.Color();
      for (let i = 0; i < path.length - 1; i++) {
        const a = path[i];
        const b = path[i + 1];
        const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const nx = (-(b.z - a.z) / len) * width * 0.5;
        const nz = ((b.x - a.x) / len) * width * 0.5;
        const v = (p: Vec2, s: number): number[] => {
          const x = p.x + nx * s;
          const z = p.z + nz * s;
          return [x, surface(x, z) + 1, z];
        };
        const a0 = v(a, -1), a1 = v(a, 1), b0 = v(b, -1), b1 = v(b, 1);
        pos.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
        const g = a.grade;
        c.set(g < -2.5 ? '#e0503f' : g < 12.5 ? '#39b26c' : g < 19.5 ? '#2f86dd' : g < 28.5 ? '#2b313b' : g < 46 ? '#8a2be2' : '#e0503f');
        for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: valid ? 0.78 : 0.55, depthTest: false, side: THREE.DoubleSide, fog: false }));
      mesh.renderOrder = 10;
      this.preview.add(mesh);
    }
    for (const p of points) this.pin(p, '#f2672a', 3.4);
    for (const p of sites) this.beacon(p);
  }

  private pin(p: Vec2, color: string, r: number): void {
    const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(r), new THREE.MeshBasicMaterial({ color, depthTest: false, fog: false }));
    mesh.position.set(p.x, this.terrain.surface(p.x, p.z) + 4, p.z);
    mesh.renderOrder = 12;
    this.preview.add(mesh);
  }

  private beacon(p: Vec2): void {
    const mesh = new THREE.Mesh(new THREE.RingGeometry(40, 46, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#f2672a', transparent: true, opacity: 0.75, depthTest: false, fog: false, side: THREE.DoubleSide }));
    mesh.position.set(p.x, this.terrain.surface(p.x, p.z) + 3, p.z);
    mesh.renderOrder = 11;
    this.preview.add(mesh);
  }

  previewLift(base: Vec2, top: Vec2 | null, type: LiftTypeId, valid: boolean): void {
    this.clearPreview();
    if (!top || dist(base, top) < 12) {
      this.pin(base, valid ? '#58c48a' : '#f2672a', 5);
      return;
    }
    const line = cableLine(base, top, type, this.terrain.surface);
    const group = liftGeometry(base, top, type, line, this.terrain.surface, valid ? this.ok : this.bad);
    group.traverse((o) => {
      o.castShadow = false;
    });
    this.preview.add(group);
  }

  previewFeature(f: ParkFeature, path: readonly PathSample[], valid: boolean): void {
    this.clearPreview();
    const ghost = featureObject(f, path, this.terrain.surface, valid ? this.ok : this.bad);
    ghost.position.y += 0.1;
    this.preview.add(ghost);
  }

  /** The whole line as it would look, so the new mid-station shows too. */
  previewExtension(base: Vec2, mids: readonly Vec2[], top: Vec2, type: LiftTypeId, valid: boolean): void {
    this.clearPreview();
    const line = cableLine(base, top, type, this.terrain.surface, mids);
    const group = liftGeometry(base, top, type, line, this.terrain.surface, valid ? this.ok : this.bad, mids);
    group.traverse((o) => {
      o.castShadow = false;
    });
    this.preview.add(group);
  }

  /** The cable so far, the ground it would serve, and a pin at each corner. */
  previewCable(points: readonly Vec2[], valid: boolean): void {
    this.clearPreview();
    if (points.length >= 2) {
      for (const mesh of cableGlow(points, this.terrain.surface, valid ? '#ffc531' : '#e0503f')) this.preview.add(mesh);
      this.preview.add(new THREE.Mesh(cableModel(points, this.terrain.surface), valid ? this.ok : this.bad));
    }
    for (const p of points) this.pin(p, '#f2672a', 2.6);
  }

  previewBuilding(type: BuildingTypeId, p: Vec2, rot: number, valid: boolean): void {
    if (type === 'tubing' && this.sim) {
      this.clearPreview();
      const { dir } = tubingLine(this.sim, p);
      this.preview.add(tubingObject({ x: p.x, z: p.z, rot: Math.atan2(dir.x, dir.z), tier: 0 }, this.terrain.surface, valid ? this.ok : this.bad));
      return;
    }
    const key = `${type}:${valid}`;
    if (this.ghostKey !== key) {
      this.clearPreview();
      const g = buildingGroup(type, 0, valid ? this.ok : this.bad);
      g.traverse((o) => {
        o.castShadow = false;
      });
      this.preview.add(g);
      this.ghostKey = key;
    }
    const g = this.preview.children[0];
    g.position.set(p.x, this.buildings.ground(p.x, p.z, BUILDING_TYPES[type].radius), p.z);
    g.rotation.y = rot;
  }

  // --- Frame -----------------------------------------------------------------------------------

  update(dt: number): void {
    const sim = this.sim;
    if (!sim) return;
    this.rig.update(dt);
    this.light(sim, dt);
    this.lifts.update(sim);
    this.actors.update(sim, this.selection?.kind === 'guest' ? this.selection.id : -1, dt);
    this.paintTimer -= dt;
    if (this.paintTimer <= 0) {
      this.paintTimer = 4;
      this.paint.update(sim);
    }
    this.carTimer -= dt;
    if (this.carTimer <= 0) {
      this.carTimer = 0.7;
      this.buildings.updateCars(sim);
    }
    this.buildings.spin(sim, dt);
    this.gridTimer -= dt;
    if (this.gridTimer <= 0) {
      this.gridTimer = 0.8;
      this.lamps.update(sim);
      this.power.updateOverlay(sim);
    }
    this.updateSelection(sim);
    this.govern(dt);
    // Shadows move slowly; redrawing them every few frames halves the work.
    this.frames++;
    if (this.frames % (this.frameTime > 0.036 ? 4 : 2) === 0) this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(this.scene, this.rig.camera);
  }

  /** Trades resolution for smoothness. A cut that does not help is undone: something else is the limit. */
  private govern(dt: number): void {
    if (dt <= 0 || dt >= 0.1) return;
    this.frameTime += (dt - this.frameTime) * 0.05;
    this.settle -= dt;
    if (this.settle > 0) return;
    if (this.trial !== null) {
      const helped = this.frameTime < this.trial.before * 0.93;
      if (!helped) {
        this.setRatio(this.trial.ratio);
        this.settle = 45;
      }
      this.trial = null;
      return;
    }
    if (this.frameTime > 0.027 && this.ratio > 0.75) {
      this.trial = { before: this.frameTime, ratio: this.ratio };
      this.setRatio(Math.max(0.7, this.ratio - 0.2));
      this.settle = 2.5;
    }
  }

  private setRatio(ratio: number): void {
    this.ratio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.resize();
  }

  private updateSelection(sim: Sim): void {
    const sel = this.selection;
    this.ring.visible = this.ringOuter.visible = false;
    if (!sel) return;
    const put = (mesh: THREE.Mesh, p: Vec2, r: number, y?: number): void => {
      mesh.visible = true;
      mesh.position.set(p.x, (y ?? this.terrain.surface(p.x, p.z)) + 1.2, p.z);
      mesh.scale.setScalar(r * (1 + Math.sin(performance.now() / 260) * 0.04));
    };
    if (sel.kind === 'guest') {
      const g = sim.guestById.get(sel.id);
      if (g) put(this.ring, g, 5, g.y);
    } else if (sel.kind === 'building') {
      const b = sim.state.buildings.find((x) => x.id === sel.id);
      if (b) put(this.ring, b, BUILDING_TYPES[b.type].radius + 3);
    } else if (sel.kind === 'lift') {
      const l = sim.liftById.get(sel.id);
      if (l) {
        put(this.ring, l.base, 15);
        put(this.ringOuter, l.top, 15);
      }
    } else if (sel.kind === 'cable') {
      const line = sim.state.powerLines.find((l) => l.id === sel.id);
      if (line) {
        put(this.ring, line.points[0], 6);
        put(this.ringOuter, line.points[line.points.length - 1], 6);
      }
    } else {
      const info = sim.net.runs.get(sel.id);
      if (info) {
        put(this.ring, info.path[0], 14);
        put(this.ringOuter, info.path[info.path.length - 1], 14);
      }
    }
  }

  private light(sim: Sim, dt: number): void {
    const s = sim.state;
    const hour = this.showcase ? 10.2 : (s.minute % 1440) / 60;
    const w = WEATHER_LOOK[this.showcase ? 'sunny' : s.weather.kind];
    const ease = 1 - Math.exp(-dt * 1.2);
    this.dim += (w.sun - this.dim) * ease;
    this.fogNear += (w.near - this.fogNear) * ease;
    this.fogFar += (w.far - this.fogFar) * ease;
    this.snowAmount += (w.flakes - this.snowAmount) * ease;

    const arc = ((hour - 5.5) / 13.3) * Math.PI;
    const elev = Math.sin(arc);
    const day = smoothstep(-0.04, 0.3, elev);
    const warm = smoothstep(0.42, 0.03, elev) * day;

    const target = this.rig.target;
    const dir = day > 0.02
      ? new THREE.Vector3(Math.cos(arc) * 0.95, 0.3 + Math.max(0.02, elev) * 0.95, 0.4 + Math.max(0, elev) * 0.35).normalize()
      : new THREE.Vector3(-0.45, 0.8, 0.45).normalize();
    this.sun.position.copy(target).addScaledVector(dir, 900);
    this.sun.target.position.copy(target);
    const reach = clamp(this.rig.distance * 0.95, 110, 760);
    const cam = this.sun.shadow.camera;
    if (Math.abs(cam.right - reach) > reach * 0.06) {
      cam.left = cam.bottom = -reach;
      cam.right = cam.top = reach;
      cam.near = 60;
      cam.far = 2000;
      cam.updateProjectionMatrix();
    }
    const sunColor = new THREE.Color('#7f9ad8').lerp(new THREE.Color('#fff2dd'), day).lerp(new THREE.Color('#ff9d63'), warm * 0.75);
    this.sun.color.copy(sunColor);
    this.sun.intensity = lerp(0.7, 2.7 * this.dim, day);
    this.hemi.color.set('#24386b').lerp(new THREE.Color('#bcd8f7'), day).lerp(new THREE.Color('#f0c0a8'), warm * 0.35);
    this.hemi.groundColor.set('#141d38').lerp(new THREE.Color('#93a8c8'), day);
    this.hemi.intensity = lerp(1.25, lerp(2.0, 1.5, this.dim), day);

    const grey = new THREE.Color('#c3ccd6');
    const top = new THREE.Color('#0d1836').lerp(new THREE.Color('#4f90d6'), day).lerp(grey, (1 - this.dim) * day);
    const low = new THREE.Color('#22335f').lerp(new THREE.Color('#d8e8f5'), day).lerp(new THREE.Color('#f5b98a'), warm * 0.7).lerp(grey, (1 - this.dim) * day * 0.9);
    this.sky.material.uniforms.top.value.copy(top);
    this.sky.material.uniforms.low.value.copy(low);
    this.sky.position.copy(this.rig.camera.position);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(low);
    fog.near = this.fogNear + this.rig.distance * 0.6;
    fog.far = this.fogFar + this.rig.distance;
    glow.color.set('#ffc765').lerp(new THREE.Color('#7fa6c2'), smoothstep(0.2, 0.75, day));

    this.terrain.uniforms.uNight.value = (1 - smoothstep(0.25, 0.95, day)) * 0.95;
    this.snow.material.opacity = Math.min(0.9, this.snowAmount);
    this.snow.visible = this.snowAmount > 0.02;
    if (this.snow.visible) {
      const pos = this.snow.geometry.attributes.position as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      const wind = (s.weather.wind / 60) * 60 * dt;
      const fall = (26 + 18 * this.snowAmount) * dt;
      const o = new THREE.Vector3(target.x - BOX / 2, target.y - 40, target.z - BOX / 2);
      for (let i = 0; i < FLAKES; i++) {
        const k = i * 3;
        arr[k] = wrap(arr[k] + wind * (0.7 + (i % 5) * 0.12));
        arr[k + 1] = wrap(arr[k + 1] - fall * (0.7 + (i % 7) * 0.1));
        arr[k + 2] = wrap(arr[k + 2] + Math.sin(i + performance.now() / 900) * 4 * dt);
      }
      pos.needsUpdate = true;
      this.snow.position.copy(o);
      this.snow.geometry.setDrawRange(0, Math.floor(FLAKES * clamp(this.snowAmount, 0.1, 1)));
    }
  }
}

const wrap = (v: number): number => ((v % BOX) + BOX) % BOX;

const WEATHER_LOOK: Record<WeatherKind, { sun: number; near: number; far: number; flakes: number }> = {
  sunny: { sun: 1, near: 900, far: 4200, flakes: 0 },
  cloudy: { sun: 0.62, near: 700, far: 3400, flakes: 0 },
  snow: { sun: 0.5, near: 300, far: 2000, flakes: 0.7 },
  storm: { sun: 0.36, near: 60, far: 1050, flakes: 1 },
  fog: { sun: 0.45, near: 20, far: 760, flakes: 0 },
  thaw: { sun: 0.8, near: 700, far: 3200, flakes: 0 },
};

export function ratingColor(r: Rating): string {
  return RATINGS[r].color;
}
