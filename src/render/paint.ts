import * as THREE from 'three';
import { MIN_DEPTH, RATINGS } from '../sim/config';
import { clamp } from '../sim/geometry';
import type { Sim } from '../sim/sim';
import { HALF, WORLD } from '../sim/terrain';

const SIZE = 2048;
const SCALE = SIZE / WORLD;
const px = (v: number): number => (v + HALF) * SCALE;

/** One colour map over the whole terrain: runs, the base plaza and the road are painted on, never floated above. */
export class GroundPaint {
  texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D;
  private lastKey = '';
  trailMap = false;

  constructor() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    this.ctx = canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.flipY = false;
    this.texture.premultiplyAlpha = true;
    // Kept as raw sRGB and blended in the shader, so soft edges do not darken.
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.anisotropy = 4;
    this.texture.generateMipmaps = true;
  }

  /** Repaints only if something visible changed. */
  update(sim: Sim, force = false): void {
    const key = sim.state.runs
      .map((r) => `${r.id}:${r.rating}:${r.width}:${sim.runOpen(r) ? 1 : 0}:${r.park ? 1 : 0}:${Math.round(r.quality / 12)}:${Math.round(Math.min(r.depth, 40) / 6)}:${Math.round(r.powder / 4)}`)
      .join('|') + this.trailMap;
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    this.draw(sim);
    this.texture.needsUpdate = true;
  }

  private draw(sim: Sim): void {
    const c = this.ctx;
    c.clearRect(0, 0, SIZE, SIZE);
    c.lineCap = 'round';
    c.lineJoin = 'round';

    const base = sim.terrain.base;
    c.fillStyle = '#e2e8ee';
    c.beginPath();
    c.ellipse(px(base.x + 4), px(base.z - 4), 74 * SCALE, 42 * SCALE, 0, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#7c8088';
    c.lineWidth = 13 * SCALE;
    c.beginPath();
    c.moveTo(px(base.x), px(base.z + 40));
    c.bezierCurveTo(px(base.x), px(base.z + 110), px(base.x + 90), px(base.z + 110), px(base.x + 60), px(HALF));
    c.stroke();
    c.strokeStyle = 'rgba(240,238,228,0.9)';
    c.lineWidth = 0.9 * SCALE;
    c.setLineDash([6 * SCALE, 8 * SCALE]);
    c.stroke();
    c.setLineDash([]);

    const runs = sim.state.runs.slice().sort((a, b) => b.rating - a.rating);
    for (const run of runs) {
      const info = sim.net.runs.get(run.id);
      if (!info) continue;
      const open = sim.runOpen(run, info);
      const path = new Path2D();
      info.path.forEach((p, i) => (i === 0 ? path.moveTo(px(p.x), px(p.z)) : path.lineTo(px(p.x), px(p.z))));
      const color = RATINGS[run.rating].color;
      const w = run.width * SCALE;

      if (run.wild) {
        this.drawWild(info.path, run.width, color, open, run.powder);
        continue;
      }

      c.lineCap = 'butt';
      c.strokeStyle = color;
      c.globalAlpha = open ? 0.92 : 0.35;
      c.lineWidth = w + 3.2 * SCALE;
      if (run.rating === 3) c.setLineDash([14 * SCALE, 6 * SCALE]);
      c.stroke(path);
      c.setLineDash([]);
      c.globalAlpha = 1;

      if (run.park) {
        // An orange inner edge marks a terrain park.
        c.strokeStyle = '#f2672a';
        c.lineWidth = w;
        c.stroke(path);
      }
      c.lineCap = 'round';
      c.strokeStyle = surfaceColor(run.quality, run.depth);
      c.lineWidth = run.park ? w - 2 * SCALE : w;
      c.stroke(path);

      if (run.depth < MIN_DEPTH + 10) {
        c.save();
        c.strokeStyle = 'rgba(132,112,86,0.55)';
        c.lineWidth = w * 0.5;
        c.setLineDash([3 * SCALE, 17 * SCALE]);
        c.stroke(path);
        c.restore();
      }
      if (this.trailMap || !open) {
        c.globalAlpha = open ? 0.5 : 0.22;
        c.strokeStyle = open ? color : '#d8402f';
        c.lineWidth = w * 0.9;
        if (!open) c.setLineDash([9 * SCALE, 9 * SCALE]);
        c.lineCap = 'butt';
        c.stroke(path);
        c.setLineDash([]);
        c.globalAlpha = 1;
      }
    }
  }

  /** Two dashed edges, and ski tracks that multiply as the powder goes. */
  private drawWild(path: readonly { x: number; z: number; s: number }[], width: number, color: string, open: boolean, powder: number): void {
    const c = this.ctx;
    c.lineCap = 'butt';
    c.strokeStyle = color;
    c.globalAlpha = open ? 0.85 : 0.3;
    c.lineWidth = 1.3 * SCALE;
    c.setLineDash([5 * SCALE, 6 * SCALE]);
    for (const k of [-1, 1]) c.stroke(edgeOf(path, (width / 2) * k));
    c.setLineDash([]);
    const tracks = Math.round(9 * clamp(1 - powder / 18, 0, 1));
    c.strokeStyle = '#a9bed3';
    c.globalAlpha = 0.5;
    c.lineWidth = 0.7 * SCALE;
    for (let t = 0; t < tracks; t++) {
      const off = ((t * 37) % 100) / 100 - 0.5;
      const line = new Path2D();
      path.forEach((p, i) => {
        const a = path[Math.max(0, i - 1)];
        const b = path[Math.min(path.length - 1, i + 1)];
        const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const sway = off * width * 0.8 + Math.sin(i * 0.9 + t * 2) * 2.2;
        const x = px(p.x - ((b.z - a.z) / len) * sway);
        const z = px(p.z + ((b.x - a.x) / len) * sway);
        if (i === 0) line.moveTo(x, z);
        else line.lineTo(x, z);
      });
      c.stroke(line);
    }
    c.globalAlpha = 1;
  }
}

function edgeOf(path: readonly { x: number; z: number }[], off: number): Path2D {
  const out = new Path2D();
  path.forEach((p, i) => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const x = px(p.x - ((b.z - a.z) / len) * off);
    const z = px(p.z + ((b.x - a.x) / len) * off);
    if (i === 0) out.moveTo(x, z);
    else out.lineTo(x, z);
  });
  return out;
}

function surfaceColor(quality: number, depth: number): string {
  const q = clamp(quality / 100, 0, 1);
  const thin = clamp((24 - depth) / 16, 0, 1);
  const good = [252, 254, 255];
  const ice = [184, 208, 228];
  const dirt = [196, 186, 168];
  const mix = good.map((g, i) => {
    const snow = ice[i] + (g - ice[i]) * Math.pow(q, 0.8);
    return Math.round(snow + (dirt[i] - snow) * thin * 0.7);
  });
  return `rgb(${mix.join(',')})`;
}
