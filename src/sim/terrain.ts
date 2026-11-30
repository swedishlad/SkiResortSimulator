import { clamp, lerp, smoothstep, type Vec2 } from './geometry';
import { peakName } from './names';
import { Noise2 } from './noise';
import { Rng, hashString } from './rng';

/** World is a square, centred on the origin. The mountain rises toward -z; the valley and base area are at +z. */
export const WORLD = 1440;
export const HALF = WORLD / 2;
export const GRID = 256;
export const SIDE = GRID + 1;
export const CELL = WORLD / GRID;

export type Archetype = 'classic' | 'twin' | 'ridge' | 'cirque' | 'shoulder';

export const ARCHETYPE_LABEL: Record<Archetype, string> = {
  classic: 'Lone summit',
  twin: 'Twin summits',
  ridge: 'Long ridge',
  cirque: 'Open bowl',
  shoulder: 'Broad shoulder',
};

export interface TerrainStats {
  vertical: number;
  /** Share of the skiable mountain by steepness: green, blue, black, double black, cliff. */
  shares: [number, number, number, number, number];
}

export interface Terrain {
  seed: string;
  name: string;
  archetype: Archetype;
  heights: Float32Array;
  maxHeight: number;
  summit: Vec2;
  base: Vec2;
  baseHeight: number;
  treeline: number;
  starterLift: { base: Vec2; top: Vec2 };
  stats: TerrainStats;
}

export function heightAt(t: { heights: Float32Array }, x: number, z: number): number {
  const gx = clamp((x + HALF) / CELL, 0, GRID - 0.0001);
  const gz = clamp((z + HALF) / CELL, 0, GRID - 0.0001);
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const h = t.heights;
  const i = iz * SIDE + ix;
  return lerp(lerp(h[i], h[i + 1], fx), lerp(h[i + SIDE], h[i + SIDE + 1], fx), fz);
}

/** Steepness in degrees, averaged over a few metres. */
export function slopeAt(t: { heights: Float32Array }, x: number, z: number, reach = 7): number {
  const dx = (heightAt(t, x + reach, z) - heightAt(t, x - reach, z)) / (2 * reach);
  const dz = (heightAt(t, x, z + reach) - heightAt(t, x, z - reach)) / (2 * reach);
  return (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI;
}

export function inBounds(p: Vec2, margin = 20): boolean {
  return Math.abs(p.x) < HALF - margin && Math.abs(p.z) < HALF - margin;
}

/** Same seed always gives the same mountain. Candidates that would be unpleasant to build on are rerolled. */
export function generateTerrain(seed: string): Terrain {
  let best: Terrain | null = null;
  let bestScore = -Infinity;
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = buildCandidate(seed, attempt);
    if (candidate.score > bestScore) {
      best = candidate.terrain;
      bestScore = candidate.score;
    }
    if (bestScore >= 0) break;
  }
  return best!;
}

interface Peak extends Vec2 {
  h: number;
  r: number;
}

function buildCandidate(seed: string, attempt: number): { terrain: Terrain; score: number } {
  const rng = new Rng(hashString(`${seed}#${attempt}`));
  const archetype = new Rng(hashString(`${seed}/shape`)).pick<Archetype>(['classic', 'twin', 'ridge', 'cirque', 'shoulder']);
  const name = peakName(new Rng(hashString(`${seed}/name`)));
  const noise = new Noise2(Math.floor(rng.next() * 4294967295));
  const warp = new Noise2(Math.floor(rng.next() * 4294967295));

  const base: Vec2 = { x: rng.range(-110, 110), z: 520 };
  const baseHeight = 16;
  const top = rng.range(370, 440);
  const summitX = rng.range(-190, 190);
  const summitZ = rng.range(-430, -320);
  const peaks = makePeaks(archetype, rng, summitX, summitZ, top);

  const spurs = rng.int(4, 7);
  const spurPhase = rng.range(0, Math.PI * 2);
  const spurDepth = rng.range(0.1, 0.17);
  const warpAmount = rng.range(40, 75);
  const ridgeAmp = rng.range(36, 56);
  const benchPeriod = rng.range(80, 120);
  const benchPhase = rng.range(0, Math.PI * 2);
  const benchAmount = archetype === 'shoulder' ? 0.5 : rng.range(0.15, 0.38);

  const heights = new Float32Array(SIDE * SIDE);
  for (let iz = 0; iz < SIDE; iz++) {
    for (let ix = 0; ix < SIDE; ix++) {
      const x0 = ix * CELL - HALF;
      const z0 = iz * CELL - HALF;
      const x = x0 + warp.fbm(x0 / 420, z0 / 420, 3) * warpAmount;
      const z = z0 + warp.fbm(x0 / 420 + 90, z0 / 420 - 40, 3) * warpAmount;

      let env = 0;
      for (const p of peaks) {
        const r = Math.hypot(x - p.x, z - p.z) / p.r;
        const v = p.h * Math.pow(Math.max(0, 1 - r), 1.55);
        env = smoothMax(env, v, 34);
      }
      const rise = clamp(env / top, 0, 1);

      // Spurs and bowls radiating from the main summit.
      const ang = Math.atan2(z - summitZ, x - summitX);
      const spur = Math.cos(ang * spurs + spurPhase + noise.at(x0 / 260, z0 / 260) * 1.2);
      const spurMask = smoothstep(0.05, 0.3, rise) * smoothstep(1, 0.72, rise);
      let h = env * (1 + spur * spurDepth * spurMask);

      // Crags and gullies, stronger with altitude so the lower mountain stays easy to ski.
      const crag = noise.ridged(x / 330, z / 330, 5, 0.5) - 0.38;
      h += crag * ridgeAmp * smoothstep(0.02, 0.5, rise) * (0.55 + 0.75 * rise);
      h += noise.fbm(x0 / 150, z0 / 150, 3) * lerp(2.5, 8, rise);

      // Benches: alternate gentler shelves and steeper pitches.
      const k = (Math.PI * 2) / benchPeriod;
      h -= (Math.sin(h * k + benchPhase) / k) * benchAmount * smoothstep(0.08, 0.25, rise) * smoothstep(0.98, 0.7, rise);

      // Rolling valley floor.
      const valley = 12 + noise.fbm(x0 / 240 + 7, z0 / 240, 3) * 8;
      h = smoothMax(h + 6, valley, 10);

      // Level apron for the base village.
      const apron = 1 - smoothstep(70, 210, Math.hypot((x0 - base.x) / 1.7, Math.max(0, base.z - z0) * 1.25 + Math.max(0, z0 - base.z) * 0.7));
      h = lerp(h, baseHeight, apron);

      heights[iz * SIDE + ix] = h;
    }
  }

  erode(heights, rng, 20000);
  relaxCliffs(heights, 3);
  // Erosion nibbles at the apron; level it again.
  for (let iz = 0; iz < SIDE; iz++) {
    for (let ix = 0; ix < SIDE; ix++) {
      const x0 = ix * CELL - HALF;
      const z0 = iz * CELL - HALF;
      const apron = 1 - smoothstep(60, 170, Math.hypot((x0 - base.x) / 1.7, Math.max(0, base.z - z0) * 1.25 + Math.max(0, z0 - base.z) * 0.7));
      const i = iz * SIDE + ix;
      heights[i] = lerp(heights[i], baseHeight, apron);
    }
  }

  let maxHeight = 0;
  let summit: Vec2 = { x: 0, z: 0 };
  for (let iz = 6; iz < SIDE - 6; iz++) {
    for (let ix = 6; ix < SIDE - 6; ix++) {
      const h = heights[iz * SIDE + ix];
      if (h > maxHeight) {
        maxHeight = h;
        summit = { x: ix * CELL - HALF, z: iz * CELL - HALF };
      }
    }
  }

  const field = { heights };
  const starter = findStarterLift(field, base, summit);
  const shares = steepnessShares(field, base, baseHeight);
  const [green, blue, black, , cliff] = shares;

  // Zero means "good enough"; negative values rank the failures.
  let score = 0;
  score -= Math.max(0, 0.1 - green) * 10;
  score -= Math.max(0, 0.18 - blue) * 10;
  score -= Math.max(0, 0.16 - black) * 10;
  score -= Math.max(0, cliff - 0.2) * 10;
  score -= starter.penalty;
  if (maxHeight < 330) score -= (330 - maxHeight) / 50;

  return {
    score,
    terrain: {
      seed,
      name,
      archetype,
      heights,
      maxHeight,
      summit,
      base,
      baseHeight,
      treeline: lerp(baseHeight, maxHeight, rng.range(0.58, 0.68)),
      starterLift: starter.lift,
      stats: { vertical: Math.round(maxHeight - baseHeight), shares },
    },
  };
}

function makePeaks(archetype: Archetype, rng: Rng, x: number, z: number, top: number): Peak[] {
  const main: Peak = { x, z, h: top, r: 980 };
  const side = rng.chance(0.5) ? 1 : -1;
  switch (archetype) {
    case 'classic':
      return [main, { x: x + side * rng.range(230, 330), z: z + rng.range(20, 160), h: top * 0.62, r: 640 }];
    case 'twin':
      return [
        { ...main, x: x - side * 130 },
        { x: x + side * rng.range(170, 260), z: z + rng.range(-30, 110), h: top * rng.range(0.84, 0.95), r: 860 },
      ];
    case 'ridge': {
      const out: Peak[] = [main];
      for (let i = 1; i <= 2; i++) {
        out.push({ x: x + i * rng.range(150, 210), z: z + rng.range(-20, 70), h: top * rng.range(0.74, 0.92), r: 780 });
        out.push({ x: x - i * rng.range(150, 210), z: z + rng.range(-20, 70), h: top * rng.range(0.74, 0.92), r: 780 });
      }
      return out;
    }
    case 'cirque':
      return [
        main,
        { x: x + rng.range(260, 340), z: z + rng.range(130, 220), h: top * 0.72, r: 600 },
        { x: x - rng.range(260, 340), z: z + rng.range(130, 220), h: top * 0.7, r: 600 },
      ];
    case 'shoulder':
      return [
        main,
        { x: x + side * rng.range(120, 220), z: z + rng.range(260, 350), h: top * 0.5, r: 560 },
      ];
  }
}

function smoothMax(a: number, b: number, k: number): number {
  const h = clamp(0.5 + (0.5 * (a - b)) / k, 0, 1);
  return lerp(b, a, h) + k * h * (1 - h);
}

/** Droplet erosion: cuts gullies and fans out sediment, which is what makes noise read as a real mountain. */
function erode(heights: Float32Array, rng: Rng, droplets: number): void {
  const radius = 2;
  const brush: { o: number; dx: number; dz: number; w: number }[] = [];
  let total = 0;
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const w = Math.max(0, radius + 0.5 - Math.hypot(dx, dz));
      if (w > 0) {
        brush.push({ o: dz * SIDE + dx, dx, dz, w });
        total += w;
      }
    }
  }
  for (const b of brush) b.w /= total;

  for (let n = 0; n < droplets; n++) {
    let x = rng.range(4, GRID - 4);
    let z = rng.range(4, GRID - 4);
    let dx = 0;
    let dz = 0;
    let speed = 1;
    let water = 1;
    let sediment = 0;
    for (let life = 0; life < 34; life++) {
      const ix = Math.floor(x);
      const iz = Math.floor(z);
      const fx = x - ix;
      const fz = z - iz;
      const i = iz * SIDE + ix;
      const h00 = heights[i];
      const h10 = heights[i + 1];
      const h01 = heights[i + SIDE];
      const h11 = heights[i + SIDE + 1];
      const gx = lerp(h10 - h00, h11 - h01, fz);
      const gz = lerp(h01 - h00, h11 - h10, fx);
      const here = lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fz);
      dx = dx * 0.12 - gx * 0.88;
      dz = dz * 0.12 - gz * 0.88;
      const len = Math.hypot(dx, dz);
      if (len < 1e-5) break;
      dx /= len;
      dz /= len;
      x += dx;
      z += dz;
      if (x < 4 || z < 4 || x > GRID - 4 || z > GRID - 4) break;
      const nix = Math.floor(x);
      const niz = Math.floor(z);
      const nfx = x - nix;
      const nfz = z - niz;
      const ni = niz * SIDE + nix;
      const there = lerp(
        lerp(heights[ni], heights[ni + 1], nfx),
        lerp(heights[ni + SIDE], heights[ni + SIDE + 1], nfx),
        nfz,
      );
      const drop = there - here;
      const capacity = Math.max(-drop, 0.05) * speed * water * 2.6;
      if (sediment > capacity || drop > 0) {
        const amount = drop > 0 ? Math.min(drop, sediment) : (sediment - capacity) * 0.28;
        sediment -= amount;
        heights[i] += amount * (1 - fx) * (1 - fz);
        heights[i + 1] += amount * fx * (1 - fz);
        heights[i + SIDE] += amount * (1 - fx) * fz;
        heights[i + SIDE + 1] += amount * fx * fz;
      } else {
        const amount = Math.min((capacity - sediment) * 0.22, -drop * 0.6);
        for (const b of brush) heights[i + b.o] -= amount * b.w;
        sediment += amount;
      }
      speed = Math.sqrt(Math.max(0.01, speed * speed - drop * 0.5));
      speed = Math.min(speed, 4);
      water *= 0.975;
    }
  }
}

/** Pulls single-cell spikes back toward their neighbours so cliffs stay cliffs but needles disappear. */
function relaxCliffs(heights: Float32Array, passes: number): void {
  const limit = CELL * 1.05;
  for (let p = 0; p < passes; p++) {
    const src = heights.slice();
    for (let iz = 1; iz < GRID; iz++) {
      for (let ix = 1; ix < GRID; ix++) {
        const i = iz * SIDE + ix;
        const mean = (src[i - 1] + src[i + 1] + src[i - SIDE] + src[i + SIDE]) / 4;
        const worst = Math.max(
          Math.abs(src[i] - src[i - 1]), Math.abs(src[i] - src[i + 1]),
          Math.abs(src[i] - src[i - SIDE]), Math.abs(src[i] - src[i + SIDE]),
        );
        const pull = worst > limit ? 0.6 : 0.16;
        heights[i] = lerp(src[i], mean, pull);
      }
    }
  }
}

/** The first chairlift: an inviting line out of the base with easy terrain beside it. */
function findStarterLift(
  t: { heights: Float32Array },
  base: Vec2,
  summit: Vec2,
): { lift: { base: Vec2; top: Vec2 }; penalty: number } {
  const start: Vec2 = { x: base.x, z: base.z - 48 };
  const toward = Math.atan2(summit.x - start.x, -(summit.z - start.z));
  let best = { base: start, top: { x: start.x, z: start.z - 280 } };
  let bestScore = -Infinity;
  for (let a = -8; a <= 8; a++) {
    const ang = toward + (a * Math.PI) / 36;
    const dir: Vec2 = { x: Math.sin(ang), z: -Math.cos(ang) };
    for (let len = 230; len <= 340; len += 15) {
      const end: Vec2 = { x: start.x + dir.x * len, z: start.z + dir.z * len };
      if (!inBounds(end, 60)) continue;
      const vertical = heightAt(t, end.x, end.z) - heightAt(t, start.x, start.z);
      let easiest = Infinity;
      for (const off of [-85, -60, -38, 38, 60, 85]) {
        let worst = 0;
        let rises = 0;
        let prev = Infinity;
        for (let k = 0; k <= 24; k++) {
          const f = k / 24;
          const bow = Math.sin(f * Math.PI) * off;
          const px = lerp(end.x, start.x, f) - dir.z * bow;
          const pz = lerp(end.z, start.z, f) + dir.x * bow;
          const h = heightAt(t, px, pz);
          if (k > 0) {
            const grade = (Math.atan((prev - h) / (len / 24)) * 180) / Math.PI;
            worst = Math.max(worst, grade);
            if (h > prev + 0.6) rises += h - prev;
          }
          prev = h;
        }
        easiest = Math.min(easiest, worst + rises * 4);
      }
      const score = -Math.abs(vertical - 46) * 0.12 - Math.max(0, easiest - 12) * 0.8 - slopeAt(t, end.x, end.z, 14) * 0.08;
      if (score > bestScore) {
        bestScore = score;
        best = { base: start, top: end };
      }
    }
  }
  const vertical = heightAt(t, best.top.x, best.top.z) - heightAt(t, best.base.x, best.base.z);
  let penalty = 0;
  if (vertical < 34) penalty += (34 - vertical) / 10;
  if (bestScore < -7) penalty += (-7 - bestScore) / 6;
  return { lift: best, penalty };
}

function steepnessShares(t: { heights: Float32Array }, base: Vec2, baseHeight: number): TerrainStats['shares'] {
  const count = [0, 0, 0, 0, 0];
  let total = 0;
  for (let x = -560; x <= 560; x += 20) {
    for (let z = -560; z <= base.z - 40; z += 20) {
      if (heightAt(t, x, z) < baseHeight + 10) continue;
      const s = slopeAt(t, x, z, 12);
      count[s < 13 ? 0 : s < 20 ? 1 : s < 29 ? 2 : s < 38 ? 3 : 4]++;
      total++;
    }
  }
  return count.map((c) => c / Math.max(1, total)) as TerrainStats['shares'];
}
