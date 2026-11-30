import * as THREE from 'three';
import { clamp, smoothstep } from '../sim/geometry';
import { hash2 } from '../sim/rng';
import { CELL, GRID, HALF, SIDE, WORLD, heightAt, type Terrain } from '../sim/terrain';

/**
 * Low-poly terrain:
 *  - triangles are subdivided from square corners only where the ground needs detail (RTIN), so there are no cracks;
 *  - every vertex is nudged in x and z by a repeatable hash so the grid never shows;
 *  - faces do not share vertices, so each one is flat shaded with a single colour;
 *  - the result is cut into chunks for culling.
 */

const CHUNKS = 8;
const MAX_LEG = 8;
const FINE = 720;
const FINE_STEP = WORLD / FINE;

export interface TerrainMesh {
  group: THREE.Group;
  material: THREE.MeshLambertMaterial;
  uniforms: { uPaint: { value: THREE.Texture | null }; uSlope: { value: number }; uEdges: { value: number }; uLight: { value: THREE.Texture | null }; uNight: { value: number } };
  /** Height of the rendered surface, so nothing floats above or sinks into a facet. */
  surface: (x: number, z: number) => number;
  triangles: number;
  dispose: () => void;
}

export function buildTerrainMesh(terrain: Terrain): TerrainMesh {
  const tris = triangulate(terrain.heights, 1.15);
  const verts = jitterVertices(terrain, tris);
  const fine = new Float32Array((FINE + 1) * (FINE + 1)).fill(NaN);

  const buckets: { pos: number[]; nor: number[]; col: number[]; slope: number[] }[] = [];
  for (let i = 0; i < CHUNKS * CHUNKS; i++) buckets.push({ pos: [], nor: [], col: [], slope: [] });

  const color = new THREE.Color();
  for (let t = 0; t < tris.length; t += 3) {
    const p = verts.get(tris[t])!;
    let q = verts.get(tris[t + 1])!;
    let r = verts.get(tris[t + 2])!;
    let nx = (q[1] - p[1]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[1] - p[1]);
    let ny = (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]);
    let nz = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    if (ny < 0) {
      [q, r] = [r, q];
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const cx = (p[0] + q[0] + r[0]) / 3;
    const cy = (p[1] + q[1] + r[1]) / 3;
    const cz = (p[2] + q[2] + r[2]) / 3;
    const slope = (Math.acos(clamp(ny, -1, 1)) * 180) / Math.PI;
    faceColor(terrain, cx, cy, cz, slope, color);

    const bx = clamp(Math.floor(((cx + HALF) / WORLD) * CHUNKS), 0, CHUNKS - 1);
    const bz = clamp(Math.floor(((cz + HALF) / WORLD) * CHUNKS), 0, CHUNKS - 1);
    const bucket = buckets[bz * CHUNKS + bx];
    for (const v of [p, q, r]) {
      bucket.pos.push(v[0], v[1], v[2]);
      bucket.nor.push(nx, ny, nz);
      bucket.col.push(color.r, color.g, color.b);
      bucket.slope.push(slope);
    }
    rasterize(fine, p, q, r);
  }

  const uniforms = { uPaint: { value: null as THREE.Texture | null }, uSlope: { value: 0 }, uEdges: { value: 0 }, uLight: { value: null as THREE.Texture | null }, uNight: { value: 0 } };
  const material = terrainMaterial(uniforms);
  const group = new THREE.Group();
  for (const bucket of buckets) {
    if (bucket.pos.length === 0) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(bucket.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(bucket.col, 3));
    geo.setAttribute('aSlope', new THREE.Float32BufferAttribute(bucket.slope, 1));
    // Corner weights tell the shader how close a pixel is to its triangle's sides.
    const corners = new Float32Array(bucket.pos.length);
    for (let i = 0; i < corners.length; i += 9) corners[i] = corners[i + 4] = corners[i + 8] = 1;
    geo.setAttribute('aCorner', new THREE.BufferAttribute(corners, 3));
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    group.add(mesh);
  }
  const ring = buildBackdrop(terrain);
  group.add(ring);

  const surface = (x: number, z: number): number => {
    const gx = clamp((x + HALF) / FINE_STEP, 0, FINE - 0.001);
    const gz = clamp((z + HALF) / FINE_STEP, 0, FINE - 0.001);
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const i = iz * (FINE + 1) + ix;
    const h00 = fine[i];
    const h10 = fine[i + 1];
    const h01 = fine[i + FINE + 1];
    const h11 = fine[i + FINE + 2];
    const v = (h00 + (h10 - h00) * fx) * (1 - fz) + (h01 + (h11 - h01) * fx) * fz;
    return Number.isFinite(v) ? v : heightAt(terrain, x, z);
  };

  return {
    group, material, uniforms, surface, triangles: tris.length / 3,
    dispose: () => {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      material.dispose();
    },
  };
}

/** Right-triangulated irregular network over the height grid. Returns vertex indices, three per triangle. */
function triangulate(heights: Float32Array, maxError: number): number[] {
  const size = SIDE;
  const tile = GRID;
  const count = tile * tile * 2 - 2;
  const parents = count - tile * tile;
  const coords = new Uint16Array(count * 4);
  for (let i = 0; i < count; i++) {
    let id = i + 2;
    let ax = 0, ay = 0, bx = 0, by = 0, cx = 0, cy = 0;
    if (id & 1) bx = by = cx = tile;
    else ax = ay = cy = tile;
    while ((id >>= 1) > 1) {
      const mx = (ax + bx) >> 1;
      const my = (ay + by) >> 1;
      if (id & 1) {
        bx = ax; by = ay;
        ax = cx; ay = cy;
      } else {
        ax = bx; ay = by;
        bx = cx; by = cy;
      }
      cx = mx; cy = my;
    }
    coords.set([ax, ay, bx, by], i * 4);
  }
  // The "density map": how wrong the surface would be if this triangle were not split.
  const errors = new Float32Array(size * size);
  for (let i = count - 1; i >= 0; i--) {
    const k = i * 4;
    const ax = coords[k], ay = coords[k + 1], bx = coords[k + 2], by = coords[k + 3];
    const mx = (ax + bx) >> 1;
    const my = (ay + by) >> 1;
    const cx = mx + my - ay;
    const cy = my + ax - mx;
    const mid = my * size + mx;
    const guess = (heights[ay * size + ax] + heights[by * size + bx]) / 2;
    let e = Math.max(errors[mid], Math.abs(guess - heights[mid]));
    if (Math.abs(ax - cx) + Math.abs(ay - cy) > MAX_LEG) e = 1e6;
    if (i < parents) {
      const left = ((ay + cy) >> 1) * size + ((ax + cx) >> 1);
      const right = ((by + cy) >> 1) * size + ((bx + cx) >> 1);
      e = Math.max(e, errors[left], errors[right]);
    }
    errors[mid] = e;
  }
  const out: number[] = [];
  const split = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): void => {
    const mx = (ax + bx) >> 1;
    const my = (ay + by) >> 1;
    if (Math.abs(ax - cx) + Math.abs(ay - cy) > 1 && errors[my * size + mx] > maxError) {
      split(cx, cy, ax, ay, mx, my);
      split(bx, by, cx, cy, mx, my);
    } else {
      out.push(ay * size + ax, by * size + bx, cy * size + cx);
    }
  };
  split(0, 0, tile, tile, tile, 0);
  split(tile, tile, 0, 0, 0, tile);
  return out;
}

function jitterVertices(terrain: Terrain, tris: number[]): Map<number, [number, number, number]> {
  const shortest = new Map<number, number>();
  for (let t = 0; t < tris.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = tris[t + e];
      const b = tris[t + ((e + 1) % 3)];
      const d = Math.hypot((a % SIDE) - (b % SIDE), Math.floor(a / SIDE) - Math.floor(b / SIDE)) * CELL;
      shortest.set(a, Math.min(shortest.get(a) ?? Infinity, d));
      shortest.set(b, Math.min(shortest.get(b) ?? Infinity, d));
    }
  }
  const out = new Map<number, [number, number, number]>();
  for (const [i, d] of shortest) {
    const ix = i % SIDE;
    const iz = Math.floor(i / SIDE);
    let x = ix * CELL - HALF;
    let z = iz * CELL - HALF;
    if (ix > 0 && iz > 0 && ix < GRID && iz < GRID) {
      const ang = hash2(ix, iz, 5) * Math.PI * 2;
      const reach = (0.12 + 0.18 * hash2(ix, iz, 9)) * d;
      x += Math.cos(ang) * reach;
      z += Math.sin(ang) * reach;
    }
    out.set(i, [x, heightAt(terrain, x, z), z]);
  }
  return out;
}

const SNOW = new THREE.Color('#f4f8fc');
const SNOW_LOW = new THREE.Color('#e9eff4');
const SNOW_BLUE = new THREE.Color('#dfeaf5');
const ROCK = [new THREE.Color('#858891'), new THREE.Color('#747883'), new THREE.Color('#94949a'), new THREE.Color('#676c79')];

/** Gradient lookup by height and steepness, plus a small per-face variation. */
function faceColor(t: Terrain, x: number, y: number, z: number, slope: number, out: THREE.Color): void {
  const n = hash2(Math.round(x * 7), Math.round(z * 7), 3);
  const alt = clamp((y - t.baseHeight) / (t.maxHeight - t.baseHeight), 0, 1);
  out.copy(SNOW_LOW).lerp(SNOW, smoothstep(0.05, 0.5, alt));
  out.lerp(SNOW_BLUE, n * 0.4);
  const bare = smoothstep(40, 50, slope + (n - 0.5) * 9 + (alt - 0.5) * 5);
  if (bare > 0.02) {
    const rock = ROCK[Math.floor(hash2(Math.round(x), Math.round(z), 8) * ROCK.length)];
    out.lerp(rock, bare > 0.55 ? 1 : bare * 0.75);
  }
}

function rasterize(fine: Float32Array, p: number[], q: number[], r: number[]): void {
  const x0 = Math.max(0, Math.ceil((Math.min(p[0], q[0], r[0]) + HALF) / FINE_STEP - 0.01));
  const x1 = Math.min(FINE, Math.floor((Math.max(p[0], q[0], r[0]) + HALF) / FINE_STEP + 0.01));
  const z0 = Math.max(0, Math.ceil((Math.min(p[2], q[2], r[2]) + HALF) / FINE_STEP - 0.01));
  const z1 = Math.min(FINE, Math.floor((Math.max(p[2], q[2], r[2]) + HALF) / FINE_STEP + 0.01));
  const d = (q[2] - r[2]) * (p[0] - r[0]) + (r[0] - q[0]) * (p[2] - r[2]);
  if (Math.abs(d) < 1e-9) return;
  for (let iz = z0; iz <= z1; iz++) {
    const z = iz * FINE_STEP - HALF;
    for (let ix = x0; ix <= x1; ix++) {
      const x = ix * FINE_STEP - HALF;
      const a = ((q[2] - r[2]) * (x - r[0]) + (r[0] - q[0]) * (z - r[2])) / d;
      const b = ((r[2] - p[2]) * (x - r[0]) + (p[0] - r[0]) * (z - r[2])) / d;
      const c = 1 - a - b;
      if (a > -0.02 && b > -0.02 && c > -0.02) fine[iz * (FINE + 1) + ix] = a * p[1] + b * q[1] + c * r[1];
    }
  }
}

function terrainMaterial(uniforms: TerrainMesh['uniforms']): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPaint = uniforms.uPaint;
    shader.uniforms.uSlope = uniforms.uSlope;
    shader.uniforms.uEdges = uniforms.uEdges;
    shader.uniforms.uLight = uniforms.uLight;
    shader.uniforms.uNight = uniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSlope;\nattribute vec3 aCorner;\nvarying vec3 vCorner;\nvarying float vSlope;\nvarying vec2 vPaintUv;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvSlope = aSlope;\nvCorner = aCorner;\nvPaintUv = (position.xz + ${HALF.toFixed(1)}) / ${WORLD.toFixed(1)};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uPaint;\nuniform float uSlope;\nuniform float uEdges;\nuniform sampler2D uLight;\nuniform float uNight;\nvarying vec3 vCorner;\nvarying float vSlope;\nvarying vec2 vPaintUv;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec4 paint = texture2D(uPaint, vPaintUv);
        if (uSlope > 0.0) {
          vec3 band = vSlope < 12.5 ? vec3(0.10, 0.52, 0.24)
            : vSlope < 19.5 ? vec3(0.06, 0.28, 0.75)
            : vSlope < 28.5 ? vec3(0.06, 0.07, 0.10)
            : vSlope < 44.0 ? vec3(0.55, 0.06, 0.30)
            : vec3(0.72, 0.10, 0.04);
          diffuseColor.rgb = mix(diffuseColor.rgb, band, uSlope * 0.74);
        }
        vec3 ground = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(1.0 / 2.2)) * (1.0 - paint.a) + paint.rgb;
        if (uEdges > 0.0) {
          vec3 px = fwidth(vCorner);
          vec3 near = smoothstep(px * 0.35, px * 1.25, vCorner);
          float line = 1.0 - min(near.x, min(near.y, near.z));
          // Fade out where triangles are only a few pixels wide, or they would merge into a blot.
          line *= 1.0 - smoothstep(0.2, 0.5, max(px.x, max(px.y, px.z)));
          // Dark lines on snow, pale ones on rock and dark overlays.
          vec3 ink = dot(ground, vec3(0.3, 0.59, 0.11)) > 0.5 ? vec3(0.10, 0.20, 0.34) : vec3(0.86, 0.91, 0.97);
          ground = mix(ground, ink, line * uEdges * 0.75);
        }
        diffuseColor.rgb = pow(ground, vec3(2.2));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uNight > 0.0) totalEmissiveRadiance += diffuseColor.rgb * texture2D(uLight, vPaintUv).r * uNight * vec3(1.0, 0.92, 0.74);`);
  };
  return material;
}

/** Surrounding ranges so the world does not end at a cliff edge. */
function buildBackdrop(t: Terrain): THREE.Mesh {
  const perSide = 32;
  const rings = [1, 1.14, 1.34, 1.6, 1.95, 2.4, 3, 3.8, 4.8];
  const edge: [number, number][] = [];
  for (let i = 0; i < perSide; i++) edge.push([-HALF + (i / perSide) * WORLD, -HALF]);
  for (let i = 0; i < perSide; i++) edge.push([HALF, -HALF + (i / perSide) * WORLD]);
  for (let i = 0; i < perSide; i++) edge.push([HALF - (i / perSide) * WORLD, HALF]);
  for (let i = 0; i < perSide; i++) edge.push([-HALF, HALF - (i / perSide) * WORLD]);
  const n = edge.length;
  const grid: [number, number, number][][] = rings.map((scale, r) =>
    edge.map(([ex, ez], i) => {
      const x = ex * scale;
      const z = ez * scale;
      const here = heightAt(t, ex, ez);
      if (r === 0) return [x, here - 0.6, z];
      const jag = hash2(i, r, t.seed.length * 31 + t.seed.charCodeAt(0));
      const south = smoothstep(0.2, 1, z / Math.hypot(x, z));
      const far = r / (rings.length - 1);
      const peak = jag * jag * 330 * smoothstep(0.3, 0.85, far) * (1 - south * 0.7) + jag * 30;
      const y = here * (1 - smoothstep(0, 0.5, far)) + peak * smoothstep(0, 0.4, far) - (r === rings.length - 1 ? 200 : 0);
      return [x + (hash2(i, r, 2) - 0.5) * 50 * far, y, z + (hash2(i, r, 4) - 0.5) * 50 * far];
    }),
  );
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  const push = (a: number[], b: number[], d: number[]): void => {
    pos.push(...a, ...b, ...d);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const slope = (Math.acos(clamp(Math.abs(ny) / (Math.hypot(nx, ny, nz) || 1), 0, 1)) * 180) / Math.PI;
    c.copy(SNOW).lerp(ROCK[1], smoothstep(24, 46, slope) * 0.55);
    for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
  };
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = grid[r][i], b = grid[r][j], d = grid[r + 1][i], e = grid[r + 1][j];
      if ((i + r) % 2 === 0) {
        push(a, b, d);
        push(b, e, d);
      } else {
        push(a, b, e);
        push(a, e, d);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}
