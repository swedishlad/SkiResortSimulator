import { describe, expect, it } from 'vitest';
import { generateTerrain, heightAt, slopeAt } from '../src/sim/terrain';

const SEEDS = Array.from({ length: 16 }, (_, i) => `seed-${i}`);

describe('procedural mountain', () => {
  it('is identical for the same seed', () => {
    const a = generateTerrain('repeat-me');
    const b = generateTerrain('repeat-me');
    expect(Array.from(a.heights)).toEqual(Array.from(b.heights));
    expect(a.name).toBe(b.name);
  });

  it('differs between seeds', () => {
    const a = generateTerrain('one');
    const b = generateTerrain('two');
    let diff = 0;
    for (let i = 0; i < a.heights.length; i++) diff += Math.abs(a.heights[i] - b.heights[i]);
    expect(diff / a.heights.length).toBeGreaterThan(8);
  });

  it('is always buildable', () => {
    const rows: string[] = [];
    for (const seed of SEEDS) {
      const t0 = performance.now();
      const t = generateTerrain(seed);
      const ms = performance.now() - t0;
      const lift = t.starterLift;
      const vertical = heightAt(t, lift.top.x, lift.top.z) - heightAt(t, lift.base.x, lift.base.z);
      const len = Math.hypot(lift.top.x - lift.base.x, lift.top.z - lift.base.z);
      rows.push(
        `${seed.padEnd(8)} ${t.archetype.padEnd(9)} top=${t.maxHeight.toFixed(0)} lift=${len.toFixed(0)}/${vertical.toFixed(0)} ` +
          `shares=${t.stats.shares.map((s) => (s * 100).toFixed(0)).join('/')} ${ms.toFixed(0)}ms`,
      );
      expect(t.heights.every((h) => Number.isFinite(h))).toBe(true);
      expect(slopeAt(t, t.base.x, t.base.z)).toBeLessThan(4);
      expect(vertical, seed).toBeGreaterThan(28);
      expect(vertical, seed).toBeLessThan(110);
      expect(t.stats.vertical, seed).toBeGreaterThan(260);
      for (let i = 0; i < 4; i++) expect(t.stats.shares[i], `${seed} share ${i}`).toBeGreaterThan(0.04);
    }
    console.log(rows.join('\n'));
  });
});
