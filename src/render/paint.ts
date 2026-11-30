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
      .map((r) => `${r.id}:${r.rating}:${r.width}:${sim.runOpen(r) ? 1 : 0}:${r.park ? 1 : 0}:${Math.round(r.quality / 12)}:${Math.round(Math.min(r.depth, 40) / 6)}`)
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

      c.lineCap = 'butt';
      c.strokeStyle = color;
      c.globalAlpha = open ? 0.92 : 0.35;
      c.lineWidth = w + 3.2 * SCALE;
      if (run.rating === 3) c.setLineDash([14 * SCALE, 6 * SCALE]);
      c.stroke(path);
      c.setLineDash([]);
      c.globalAlpha = 1;

      c.lineCap = 'round';
      c.strokeStyle = surfaceColor(run.quality, run.depth);
      c.lineWidth = w;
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
      if (run.park) this.parkFeatures(info.path, run.width);
    }
  }

  private parkFeatures(path: readonly { x: number; z: number; s: number }[], width: number): void {
    const c = this.ctx;
    for (let i = 5; i < path.length - 4; i += 7) {
      const a = path[i];
      const b = path[i + 1];
      const ang = Math.atan2(b.z - a.z, b.x - a.x);
      c.save();
      c.translate(px(a.x), px(a.z));
      c.rotate(ang);
      c.fillStyle = 'rgba(150,178,205,0.9)';
      c.fillRect(-3 * SCALE, -width * 0.28 * SCALE, 6 * SCALE, width * 0.56 * SCALE);
      c.fillStyle = '#f2672a';
      c.fillRect(-3 * SCALE, -width * 0.28 * SCALE, 1.2 * SCALE, width * 0.56 * SCALE);
      c.restore();
    }
  }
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
