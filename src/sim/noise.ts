import { Rng } from './rng';

const GRAD = [
  [1, 1], [-1, 1], [1, -1], [-1, -1],
  [1, 0], [-1, 0], [0, 1], [0, -1],
];
const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

/** Seeded 2D simplex noise, output roughly in [-1, 1]. */
export class Noise2 {
  private perm = new Uint8Array(512);

  constructor(seed: number) {
    const rng = new Rng(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }

  at(x: number, y: number): number {
    const s = (x + y) * F2;
    const i = Math.floor(x + s);
    const j = Math.floor(y + s);
    const t = (i + j) * G2;
    const x0 = x - (i - t);
    const y0 = y - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = 1 - i1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    return 70 * (
      this.corner(x0, y0, this.perm[ii + this.perm[jj]]) +
      this.corner(x1, y1, this.perm[ii + i1 + this.perm[jj + j1]]) +
      this.corner(x2, y2, this.perm[ii + 1 + this.perm[jj + 1]])
    );
  }

  private corner(x: number, y: number, hash: number): number {
    const t = 0.5 - x * x - y * y;
    if (t < 0) return 0;
    const g = GRAD[hash & 7];
    return t * t * t * t * (g[0] * x + g[1] * y);
  }

  /** Fractal sum, normalised to about [-1, 1]. */
  fbm(x: number, y: number, octaves: number, gain = 0.5, lacunarity = 2): number {
    let sum = 0;
    let amp = 1;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += this.at(x, y) * amp;
      norm += amp;
      amp *= gain;
      x = x * lacunarity + 17.3;
      y = y * lacunarity - 9.1;
    }
    return sum / norm;
  }

  /** Ridged fractal in [0, 1]; crests are sharp. */
  ridged(x: number, y: number, octaves: number, gain = 0.5, lacunarity = 2): number {
    let sum = 0;
    let amp = 1;
    let norm = 0;
    let prev = 1;
    for (let o = 0; o < octaves; o++) {
      let n = 1 - Math.abs(this.at(x, y));
      n *= n;
      sum += n * amp * prev;
      norm += amp;
      prev = n;
      amp *= gain;
      x = x * lacunarity + 31.7;
      y = y * lacunarity + 11.9;
    }
    return sum / norm;
  }
}
