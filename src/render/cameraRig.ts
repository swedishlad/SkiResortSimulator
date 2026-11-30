import * as THREE from 'three';
import { clamp, type Vec2 } from '../sim/geometry';
import { HALF } from '../sim/terrain';

/** Looks down on the resort: pan, orbit and zoom around a point on the ground. */
export class CameraRig {
  camera = new THREE.PerspectiveCamera(38, 1, 1, 6000);
  target = new THREE.Vector3();
  yaw = 0;
  pitch = 0.82;
  distance = 330;
  keys = new Set<string>();
  private wantTarget = new THREE.Vector3();
  private wantYaw = 0;
  private wantPitch = 0.82;
  private wantDistance = 330;

  constructor(private surface: (x: number, z: number) => number) {}

  jump(p: Vec2, distance = 330, pitch = 0.82, yaw = 0): void {
    this.wantTarget.set(p.x, this.surface(p.x, p.z), p.z);
    this.target.copy(this.wantTarget);
    this.distance = this.wantDistance = distance;
    this.pitch = this.wantPitch = pitch;
    this.yaw = this.wantYaw = yaw;
  }

  flyTo(p: Vec2, distance?: number): void {
    this.wantTarget.x = p.x;
    this.wantTarget.z = p.z;
    if (distance) this.wantDistance = distance;
  }

  pan(dx: number, dy: number): void {
    const scale = (this.wantDistance * 2 * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(1, window.innerHeight);
    const depth = scale / Math.max(0.35, Math.sin(this.wantPitch));
    const c = Math.cos(this.wantYaw);
    const s = Math.sin(this.wantYaw);
    const mx = -dx * scale;
    const mz = -dy * depth;
    this.wantTarget.x += mx * c + mz * s;
    this.wantTarget.z += -mx * s + mz * c;
    this.bound();
  }

  orbit(dx: number, dy: number): void {
    this.wantYaw -= dx * 0.005;
    this.wantPitch = clamp(this.wantPitch + dy * 0.004, 0.32, 1.5);
  }

  /** Zooms toward a ground point so the cursor stays over it. */
  zoom(factor: number, toward?: THREE.Vector3 | null): void {
    const next = clamp(this.wantDistance * factor, 55, 1500);
    const f = 1 - next / this.wantDistance;
    if (toward && f > 0) {
      this.wantTarget.x += (toward.x - this.wantTarget.x) * f * 0.8;
      this.wantTarget.z += (toward.z - this.wantTarget.z) * f * 0.8;
    }
    this.wantDistance = next;
    this.bound();
  }

  private bound(): void {
    this.wantTarget.x = clamp(this.wantTarget.x, -HALF + 30, HALF - 30);
    this.wantTarget.z = clamp(this.wantTarget.z, -HALF + 30, HALF - 30);
  }

  update(dt: number): void {
    const k = this.keys;
    const step = 620 * dt;
    if (k.has('a') || k.has('arrowleft')) this.pan(step, 0);
    if (k.has('d') || k.has('arrowright')) this.pan(-step, 0);
    if (k.has('w') || k.has('arrowup')) this.pan(0, step);
    if (k.has('s') || k.has('arrowdown')) this.pan(0, -step);
    if (k.has('q')) this.wantYaw -= dt * 1.4;
    if (k.has('e')) this.wantYaw += dt * 1.4;
    const ease = 1 - Math.exp(-dt * 11);
    this.wantTarget.y = this.surface(this.wantTarget.x, this.wantTarget.z);
    this.target.lerp(this.wantTarget, ease);
    this.yaw += (this.wantYaw - this.yaw) * ease;
    this.pitch += (this.wantPitch - this.pitch) * ease;
    this.distance += (this.wantDistance - this.distance) * ease;
    const h = Math.cos(this.pitch) * this.distance;
    const cam = this.camera.position;
    cam.set(this.target.x + Math.sin(this.yaw) * h, this.target.y + Math.sin(this.pitch) * this.distance, this.target.z + Math.cos(this.yaw) * h);
    // Never dip inside a hillside.
    cam.y = Math.max(cam.y, this.surface(cam.x, cam.z) + 14);
    this.camera.lookAt(this.target);
    this.camera.near = Math.max(1, this.distance * 0.04);
    this.camera.far = 5200;
    this.camera.updateProjectionMatrix();
  }
}
