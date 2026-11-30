import * as THREE from 'three';

/** Collects simple coloured solids into one flat-shaded geometry, with lit windows kept separate. */
export class LowPoly {
  private pos: number[] = [];
  private col: number[] = [];
  private glowPos: number[] = [];
  private color = new THREE.Color();

  private tri(a: number[], b: number[], c: number[], hex: string, glow = false): void {
    if (glow) {
      this.glowPos.push(...a, ...b, ...c);
      return;
    }
    this.pos.push(...a, ...b, ...c);
    this.color.set(hex);
    for (let i = 0; i < 3; i++) this.col.push(this.color.r, this.color.g, this.color.b);
  }

  private quad(a: number[], b: number[], c: number[], d: number[], hex: string, glow = false): void {
    this.tri(a, b, c, hex, glow);
    this.tri(a, c, d, hex, glow);
  }

  /** Box resting on y, centred on x and z. */
  box(w: number, h: number, d: number, x: number, y: number, z: number, hex: string, opts: { top?: string; rot?: number } = {}): this {
    const cos = Math.cos(opts.rot ?? 0);
    const sin = Math.sin(opts.rot ?? 0);
    const p = (px: number, py: number, pz: number): number[] => [x + px * cos + pz * sin, y + py, z - px * sin + pz * cos];
    const l = -w / 2, r = w / 2, b = -d / 2, f = d / 2;
    this.quad(p(l, 0, f), p(r, 0, f), p(r, h, f), p(l, h, f), hex);
    this.quad(p(r, 0, b), p(l, 0, b), p(l, h, b), p(r, h, b), hex);
    this.quad(p(r, 0, f), p(r, 0, b), p(r, h, b), p(r, h, f), hex);
    this.quad(p(l, 0, b), p(l, 0, f), p(l, h, f), p(l, h, b), hex);
    this.quad(p(l, h, f), p(r, h, f), p(r, h, b), p(l, h, b), opts.top ?? hex);
    this.quad(p(l, 0, b), p(r, 0, b), p(r, 0, f), p(l, 0, f), hex);
    return this;
  }

  /** Gable roof with the ridge along x. */
  gable(w: number, h: number, d: number, x: number, y: number, z: number, hex: string, wall: string, rot = 0): this {
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const p = (px: number, py: number, pz: number): number[] => [x + px * cos + pz * sin, y + py, z - px * sin + pz * cos];
    const l = -w / 2, r = w / 2, b = -d / 2, f = d / 2;
    this.quad(p(l, 0, f), p(r, 0, f), p(r, h, 0), p(l, h, 0), hex);
    this.quad(p(r, 0, b), p(l, 0, b), p(l, h, 0), p(r, h, 0), hex);
    this.tri(p(r, 0, f), p(r, 0, b), p(r, h, 0), wall);
    this.tri(p(l, 0, b), p(l, 0, f), p(l, h, 0), wall);
    this.quad(p(l, 0, b), p(r, 0, b), p(r, 0, f), p(l, 0, f), wall);
    return this;
  }

  /** Cone or cylinder with few sides. */
  frustum(r0: number, r1: number, h: number, sides: number, x: number, y: number, z: number, hex: string, opts: { top?: string; spin?: number; cap?: boolean } = {}): this {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + (opts.spin ?? 0);
      const b = ((i + 1) / sides) * Math.PI * 2 + (opts.spin ?? 0);
      const p0 = [x + Math.cos(a) * r0, y, z - Math.sin(a) * r0];
      const p1 = [x + Math.cos(b) * r0, y, z - Math.sin(b) * r0];
      const q0 = [x + Math.cos(a) * r1, y + h, z - Math.sin(a) * r1];
      const q1 = [x + Math.cos(b) * r1, y + h, z - Math.sin(b) * r1];
      if (r1 > 0.001) {
        this.quad(p0, p1, q1, q0, hex);
        if (opts.cap !== false) this.tri(q0, q1, [x, y + h, z], opts.top ?? hex);
      } else {
        this.tri(p0, p1, [x, y + h, z], hex);
      }
    }
    return this;
  }

  /** A solid with a shaped top: the outline is [z, height] pairs, stretched to a width along x. */
  ramp(w: number, outline: readonly [number, number][], foot: number, top: string, side: string, x = 0): this {
    const r = w / 2;
    const l = x - r;
    const k = x + r;
    for (let i = 0; i < outline.length - 1; i++) {
      const [z0, y0] = outline[i];
      const [z1, y1] = outline[i + 1];
      this.quad([l, y0, z0], [l, y1, z1], [k, y1, z1], [k, y0, z0], top);
      this.quad([l, foot, z0], [l, foot, z1], [l, y1, z1], [l, y0, z0], side);
      this.quad([k, foot, z1], [k, foot, z0], [k, y0, z0], [k, y1, z1], side);
    }
    const [za, ya] = outline[0];
    const [zb, yb] = outline[outline.length - 1];
    this.quad([k, foot, za], [l, foot, za], [l, ya, za], [k, ya, za], side);
    this.quad([l, foot, zb], [k, foot, zb], [k, yb, zb], [l, yb, zb], side);
    return this;
  }

  /** A lit window facing along the angle (0 is +z). */
  window(w: number, h: number, x: number, y: number, z: number, facing = 0): this {
    const cos = Math.cos(facing);
    const sin = Math.sin(facing);
    const p = (px: number, py: number): number[] => [x + px * cos, y + py, z - px * sin];
    this.quad(p(-w / 2, 0), p(w / 2, 0), p(w / 2, h), p(-w / 2, h), '', true);
    return this;
  }

  /** Straight bar between two points. */
  bar(a: THREE.Vector3, b: THREE.Vector3, r: number, hex: string): this {
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 1e-4) return this;
    dir.divideScalar(len);
    const up = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const u = new THREE.Vector3().crossVectors(dir, up).normalize().multiplyScalar(r);
    const v = new THREE.Vector3().crossVectors(dir, u).normalize().multiplyScalar(r);
    const ring = (c: THREE.Vector3): number[][] => [
      c.clone().add(u).add(v).toArray(), c.clone().sub(u).add(v).toArray(),
      c.clone().sub(u).sub(v).toArray(), c.clone().add(u).sub(v).toArray(),
    ];
    const p = ring(a);
    const q = ring(b);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(p[i], q[i], q[j], p[j], hex);
    }
    this.quad(p[0], p[1], p[2], p[3], hex);
    this.quad(q[3], q[2], q[1], q[0], hex);
    return this;
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.computeVertexNormals();
    return geo;
  }

  buildGlow(): THREE.BufferGeometry | null {
    if (this.glowPos.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.glowPos, 3));
    geo.computeVertexNormals();
    return geo;
  }
}

export const solid = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
/** Windows: pale glass by day, warm light by night. */
export const glow = new THREE.MeshBasicMaterial({ color: '#8fb4cc', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
