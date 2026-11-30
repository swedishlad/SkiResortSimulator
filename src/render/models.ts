import * as THREE from 'three';
import type { BuildingTypeId, LiftTypeId } from '../sim/config';
import { LowPoly } from './lowpoly';

const WOOD = '#9a5f3a';
const WOOD_DARK = '#6f4329';
const WOOD_LIGHT = '#c08a56';
const STONE = '#8c8a8d';
const STONE_DARK = '#6c6b72';
const ROOF_SNOW = '#f4f7fb';
const ROOF_RED = '#b23a2e';
const ROOF_GREEN = '#2f6b57';
const STEEL = '#8d97a3';
const STEEL_DARK = '#4a5461';
const CREAM = '#efe3cc';

/** Deep footing so buildings on a slope never show daylight underneath. */
function footing(m: LowPoly, w: number, d: number): LowPoly {
  return m.box(w, 14, d, 0, -13.6, 0, STONE_DARK);
}

function cabin(
  m: LowPoly, w: number, h: number, d: number, x: number, z: number, roofH: number,
  opts: { wall?: string; roof?: string; rot?: number; base?: string } = {},
): void {
  const rot = opts.rot ?? 0;
  m.box(w, 1.6, d, x, 0, z, opts.base ?? STONE, { rot });
  m.box(w * 0.97, h - 1.6, d * 0.97, x, 1.6, z, opts.wall ?? WOOD, { rot });
  m.gable(w * 1.14, roofH, d * 1.24, x, h - 0.1, z, opts.roof ?? ROOF_SNOW, opts.wall ?? WOOD, rot);
}

function windowsFront(m: LowPoly, count: number, w: number, y: number, x: number, z: number, span: number, h = 1.8): void {
  for (let i = 0; i < count; i++) {
    const px = x - span / 2 + (span * (i + 0.5)) / count;
    m.window(w, h, px, y, z, 0);
  }
}

function chimney(m: LowPoly, x: number, y: number, z: number, h: number): void {
  m.box(2, h, 2, x, y, z, STONE_DARK);
  m.box(2.5, 0.7, 2.5, x, y + h, z, ROOF_SNOW);
}

export function buildingModel(type: BuildingTypeId, tier: number): LowPoly {
  const m = new LowPoly();
  switch (type) {
    case 'baseLodge': {
      if (tier === 0) {
        footing(m, 18, 13);
        cabin(m, 18, 6.5, 13, 0, 0, 6);
        windowsFront(m, 3, 2.2, 2.6, 0, 6.35, 15);
        m.box(5, 0.6, 4, 0, 0, 8.2, WOOD_LIGHT);
        m.box(0.5, 4.2, 0.5, -2.2, 0, 10, WOOD_DARK).box(0.5, 4.2, 0.5, 2.2, 0, 10, WOOD_DARK);
        m.box(5.6, 0.5, 4.4, 0, 4.2, 8.4, ROOF_SNOW);
        chimney(m, 5.5, 8, -2.5, 6);
      } else if (tier === 1) {
        footing(m, 28, 18);
        cabin(m, 26, 8.5, 14, 0, -1, 8);
        cabin(m, 12, 7.5, 10, 0, 7, 6.5, { wall: WOOD_LIGHT, rot: Math.PI / 2 });
        windowsFront(m, 2, 2.4, 3, -8.4, 5.85, 7);
        windowsFront(m, 2, 2.4, 3, 8.4, 5.85, 7);
        windowsFront(m, 2, 2.2, 2.6, 0, 12.9, 7, 3);
        chimney(m, 9, 10, -4, 8);
        m.box(26, 0.6, 5, 0, 0, 12.5, WOOD_LIGHT);
      } else if (tier === 2) {
        footing(m, 34, 22);
        cabin(m, 14, 12, 18, 0, 0, 13, { wall: WOOD_LIGHT, rot: Math.PI / 2 });
        cabin(m, 13, 9, 14, -12, -1, 8);
        cabin(m, 13, 9, 14, 12, -1, 8);
        windowsFront(m, 3, 2.4, 2.6, 0, 8.85, 13, 6);
        windowsFront(m, 3, 1.9, 3, -12, 5.85, 10);
        windowsFront(m, 3, 1.9, 3, 12, 5.85, 10);
        m.box(34, 0.7, 7, 0, 0, 12.4, WOOD_LIGHT);
        chimney(m, -15, 10, -4, 9);
        chimney(m, 15, 10, -4, 9);
      } else {
        footing(m, 38, 26);
        cabin(m, 18, 16, 16, 0, -2, 12, { wall: CREAM, rot: 0 });
        cabin(m, 14, 11, 16, -14, 3, 10, { wall: WOOD_LIGHT, rot: Math.PI / 2 });
        cabin(m, 14, 11, 16, 14, 3, 10, { wall: WOOD_LIGHT, rot: Math.PI / 2 });
        m.box(7, 25, 7, -1, 0, -10, STONE);
        m.frustum(6.2, 0, 11, 4, -1, 25, -10, ROOF_GREEN, { spin: Math.PI / 4 });
        windowsFront(m, 4, 2, 3, 0, 5.85, 15, 2.4);
        windowsFront(m, 4, 2, 8.5, 0, 5.85, 15, 2.4);
        windowsFront(m, 3, 2, 3, -14, 10.85, 11, 4);
        windowsFront(m, 3, 2, 3, 14, 10.85, 11, 4);
        m.window(2, 3, -1, 18, -6.4);
        m.box(38, 0.8, 6, 0, 0, 14, WOOD_LIGHT);
        chimney(m, 7, 18, -4, 9);
      }
      break;
    }
    case 'lodge': {
      if (tier === 0) {
        footing(m, 13, 10);
        cabin(m, 13, 5.6, 10, 0, 0, 5.4, { wall: WOOD_DARK });
        windowsFront(m, 2, 2.4, 2.4, 0, 4.9, 10);
        m.box(13, 0.5, 5, 0, 0, 7, WOOD_LIGHT);
        chimney(m, 4, 7, -2, 4.5);
      } else if (tier === 1) {
        footing(m, 20, 14);
        cabin(m, 20, 8, 12, 0, -1, 8, { wall: WOOD_DARK, roof: ROOF_SNOW });
        windowsFront(m, 4, 2.4, 2.6, 0, 4.9, 17, 3);
        m.box(22, 0.6, 7, 0, 0, 8, WOOD_LIGHT);
        for (const x of [-6, 0, 6]) m.frustum(2, 0, 1.2, 6, x, 3, 9, ROOF_RED).box(0.3, 3.2, 0.3, x, 0, 9, STEEL);
        chimney(m, 7, 10, -3, 6);
      } else {
        footing(m, 24, 20);
        m.frustum(12, 11, 7, 8, 0, 0, 0, STONE);
        m.frustum(11.4, 11.4, 5, 8, 0, 7, 0, WOOD_LIGHT);
        m.frustum(14, 0, 9, 8, 0, 12, 0, ROOF_SNOW);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
          m.window(5, 2.8, Math.sin(a) * 10.65, 8.2, Math.cos(a) * 10.65, a);
        }
        m.box(24, 0.6, 8, 0, 0, 12, WOOD_LIGHT);
      }
      break;
    }
    case 'hotel': {
      const floors = [3, 5, 7][tier];
      const w = [22, 28, 34][tier];
      const h = 2 + floors * 3.8;
      footing(m, w, 16);
      cabin(m, w, h, 14, 0, 0, 8 + tier * 1.5, { wall: tier === 0 ? WOOD_LIGHT : CREAM, roof: ROOF_SNOW });
      if (tier > 0) {
        cabin(m, 12, h * 0.74, 14, -w / 2 + 3, 5, 7, { wall: WOOD_LIGHT, rot: Math.PI / 2 });
        cabin(m, 12, h * 0.74, 14, w / 2 - 3, 5, 7, { wall: WOOD_LIGHT, rot: Math.PI / 2 });
      }
      const inner = tier > 0 ? w - 18 : w - 3;
      const cols = Math.max(3, Math.floor(inner / 4));
      for (let f = 0; f < floors; f++) {
        windowsFront(m, cols, 1.7, 2.6 + f * 3.8, 0, 6.85, inner, 2);
        for (let c = 0; c < cols; c++) m.box(2.6, 0.3, 1.2, -inner / 2 + (inner * (c + 0.5)) / cols, 2.1 + f * 3.8, 7.4, WOOD_DARK);
      }
      chimney(m, w * 0.3, h + 2, -3, 8);
      break;
    }
    case 'bathroom': {
      if (tier === 0) {
        for (let i = 0; i < 3; i++) {
          const x = (i - 1) * 3.4;
          m.box(2.8, 10, 2.8, x, -9.8, 0, STONE_DARK);
          m.box(2.8, 5, 2.8, x, 0, 0, WOOD_LIGHT);
          m.box(1.5, 3.2, 0.2, x, 0.6, 1.42, WOOD_DARK);
          m.box(3.3, 0.7, 3.4, x, 5, 0, ROOF_SNOW);
        }
      } else {
        footing(m, 12, 8);
        cabin(m, 12, 4.8, 8, 0, 0, 3.6, { wall: CREAM, roof: ROOF_SNOW });
        m.box(1.8, 3.2, 0.2, -2.6, 0, 4, '#2176c7').box(1.8, 3.2, 0.2, 2.6, 0, 4, '#c2417c');
        m.window(1.4, 1, 0, 3, 3.95);
      }
      break;
    }
    case 'patrol': {
      const w = [9, 13, 17][tier];
      footing(m, w, 9);
      cabin(m, w, 5.4 + tier, 9, 0, 0, 4.6, { wall: '#c9352b', roof: ROOF_SNOW });
      m.box(0.9, 3, 0.25, 0, 2, 4.5, '#ffffff').box(3, 0.9, 0.25, 0, 3.05, 4.5, '#ffffff');
      m.box(0.35, 9 + tier * 2, 0.35, w / 2 + 1, 0, 0, STEEL_DARK);
      m.box(3, 1.7, 0.2, w / 2 + 2.6, 7.2 + tier * 2, 0, '#c9352b');
      if (tier === 2) {
        m.box(11, 0.6, 11, w / 2 + 9, 0, 0, STONE);
        m.box(1.2, 0.2, 6, w / 2 + 7.4, 0.6, 0, '#ffffff').box(1.2, 0.2, 6, w / 2 + 10.6, 0.6, 0, '#ffffff').box(3.2, 0.2, 1.2, w / 2 + 9, 0.6, 0, '#ffffff');
      }
      break;
    }
    case 'garage': {
      const bays = [1, 2, 3][tier];
      const w = 8 * bays + 2;
      footing(m, w, 13);
      m.box(w, 6.6, 13, 0, 0, 0, '#5c7383');
      m.gable(w * 1.06, 2.6, 14, 0, 6.6, 0, ROOF_SNOW, '#5c7383');
      for (let i = 0; i < bays; i++) m.box(6, 5, 0.3, (i - (bays - 1) / 2) * 8, 0, 6.5, '#e0b43a');
      break;
    }
    case 'school': {
      footing(m, 14 + tier * 4, 10);
      cabin(m, 14 + tier * 4, 6 + tier, 10, 0, 0, 5, { wall: '#2f6fa8', roof: ROOF_SNOW });
      windowsFront(m, 3 + tier, 1.8, 2.4, 0, 4.9, 12 + tier * 4);
      for (let i = 0; i < 3 + tier; i++) m.frustum(0.6, 0, 1.6, 5, -5 + i * 3, 0, 8, '#f2672a');
      m.box(0.3, 6, 0.3, -8 - tier * 2, 0, 5, STEEL).box(2.6, 1.4, 0.2, -6.6 - tier * 2, 4.6, 5, '#f2c53a');
      break;
    }
    case 'rental': {
      footing(m, 13 + tier * 4, 10);
      cabin(m, 13 + tier * 4, 5.6 + tier * 1.2, 10, 0, 0, 4.6, { wall: '#d08a35', roof: ROOF_SNOW });
      windowsFront(m, 2 + tier, 2.6, 1.6, 0, 4.9, 10 + tier * 4, 2.6);
      const skis = ['#c9352b', '#2176c7', '#2f9e5b', '#f2c53a', '#7a4fb0', '#f2672a'];
      for (let i = 0; i < 6; i++) m.box(0.35, 3.6, 0.2, -5 + i * 0.8, 0, 6.4, skis[i]);
      m.box(5.4, 0.3, 0.3, -3, 1.8, 6.2, WOOD_DARK);
      break;
    }
    case 'substation': {
      const n = [1, 2, 3][tier];
      footing(m, 16, 14);
      m.box(16, 0.4, 14, 0, 0, 0, '#9aa0a8');
      for (let i = 0; i < n; i++) {
        const x = (i - (n - 1) / 2) * 4.8;
        m.box(3.4, 3.4, 3.4, x, 0.4, -1, '#5c7383').box(3.8, 0.4, 3.8, x, 3.8, -1, STEEL);
        for (const dx of [-1, 0, 1]) m.box(0.4, 1.6, 0.4, x + dx, 4.2, -1, CREAM);
      }
      for (const x of [-6.5, 6.5]) m.box(0.5, 8, 0.5, x, 0.4, -5.6, STEEL_DARK);
      m.box(14, 0.5, 0.5, 0, 8, -5.6, STEEL_DARK);
      for (const z of [-7, 7]) m.box(16, 2, 0.15, 0, 0.4, z, STEEL);
      for (const x of [-8, 8]) m.box(0.15, 2, 14, x, 0.4, 0, STEEL);
      m.box(1.4, 1.4, 0.2, 4, 0.9, 7.1, '#e0b43a');
      break;
    }
    case 'generator': {
      const n = tier + 1;
      footing(m, 6 * n, 5);
      for (let i = 0; i < n; i++) {
        const x = (i - (n - 1) / 2) * 6;
        m.box(5.2, 3.2, 3.6, x, 0, 0, '#e0b43a', { top: ROOF_SNOW });
        m.box(0.5, 2.6, 0.5, x + 1.8, 3.2, 0, STEEL_DARK);
        for (const dx of [-1.6, -0.8, 0]) m.box(0.4, 1.6, 0.1, x + dx, 0.8, 1.85, STEEL_DARK);
      }
      m.frustum(1.2, 1.2, 3, 8, -3.4 * n, 0, 0, '#b23a2e');
      break;
    }
    case 'windTurbine': {
      const h = tier === 0 ? 30 : 42;
      m.box(6, 12, 6, 0, -11.6, 0, STONE_DARK);
      m.frustum(1.6, 0.8, h, 8, 0, 0, 0, '#eef1f4');
      m.box(1.9, 1.9, 4.6, 0, h - 0.9, 0.4, '#e3e8ed');
      break;
    }
    case 'solar': {
      const rows = tier === 0 ? 3 : 5;
      for (let r = 0; r < rows; r++) {
        const z = (r - (rows - 1) / 2) * 5;
        for (let i = 0; i < 4; i++) {
          const x = (i - 1.5) * 5.6;
          m.box(0.3, 6, 0.3, x, -4.4, z, STEEL_DARK);
          m.ramp(5.2, [[z - 1.5, 2.9], [z + 1.5, 1.2]], 1.0, '#1d3b66', '#8d97a3', x);
        }
      }
      break;
    }
    case 'battery': {
      const n = tier === 0 ? 2 : 4;
      footing(m, 4.4 * n, 7);
      for (let i = 0; i < n; i++) {
        const x = (i - (n - 1) / 2) * 4.2;
        m.box(3.6, 3.6, 6, x, 0, 0, '#eef1f4', { top: ROOF_SNOW }).box(3.65, 0.6, 6.05, x, 2.6, 0, '#2f9e5b');
      }
      break;
    }
    case 'tubing':
      break;
    case 'parking': {
      const surface = ['#8d8a86', '#4c5058', '#4c5058'][tier];
      m.box(36, 12, 26, 0, -11.7, 0, surface);
      for (let i = 0; i < 7; i++) m.box(0.3, 0.06, 7, -15 + i * 5, 0.32, -7.5, '#e9e6dc').box(0.3, 0.06, 7, -15 + i * 5, 0.32, 7.5, '#e9e6dc');
      if (tier === 2) {
        for (const y of [4.6, 9.2]) m.box(36, 0.7, 26, 0, y, 0, '#9aa0a8', { top: '#4c5058' });
        for (const x of [-17, -6, 6, 17]) for (const z of [-12, 12]) m.box(1, 9.4, 1, x, 0, z, STONE);
      }
      break;
    }
  }
  return m;
}

/** Blades in the x-y plane, spinning about z. */
export function rotorModel(tier: number): THREE.BufferGeometry {
  const m = new LowPoly();
  const r = tier === 0 ? 13 : 18;
  m.frustum(0.9, 0.9, 0.2, 6, 0, -0.1, 0, '#d8dee4');
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const tip = new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0);
    const mid = tip.clone().multiplyScalar(0.35);
    m.bar(new THREE.Vector3(), mid, 0.5, '#eef1f4').bar(mid, tip, 0.28, '#eef1f4');
    m.bar(tip.clone().multiplyScalar(0.88), tip, 0.32, '#f2672a');
  }
  return m.build();
}

/** Local parking spots for parked cars, by tier. */
export function parkingSpots(tier: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  const decks = tier === 2 ? [0.4, 5.3, 9.9] : [0.4];
  for (const y of decks) for (const z of [-7.5, 7.5]) for (let i = 0; i < 6; i++) out.push([-12.5 + i * 5, y, z]);
  return out;
}

export function carModel(): THREE.BufferGeometry {
  return new LowPoly().box(2.6, 1.2, 5, 0, 0.4, 0, '#ffffff').box(2.3, 1.1, 2.6, 0, 1.6, -0.3, '#39434f', { top: '#ffffff' }).build();
}

// --- Lifts -------------------------------------------------------------------------------------

export function chairModel(type: LiftTypeId): THREE.BufferGeometry {
  const m = new LowPoly();
  if (type === 'gondola') {
    m.box(0.25, 1.9, 0.25, 0, -1.9, 0, STEEL_DARK);
    m.box(3, 2.9, 3.4, 0, -4.8, 0, '#c9352b', { top: '#f4f7fb' });
    m.box(3.06, 1.2, 2.6, 0, -3.6, 0, '#273442');
    m.box(2.4, 1.2, 3.46, 0, -3.6, 0, '#273442');
    return m.build();
  }
  const seats = { single: 1, double: 2, quad: 4, express: 4, six: 6, carpet: 1 }[type];
  const w = 0.9 + seats * 0.95;
  const seatColor = type === 'six' ? '#1d4f7a' : type === 'express' ? '#c9352b' : type === 'quad' ? '#2f6b57' : '#8a5a34';
  m.box(0.2, 4.2, 0.2, 0, -4.2, 0, STEEL_DARK);
  m.box(w, 0.3, 1.2, 0, -5, 0, seatColor);
  m.box(w, 1.2, 0.25, 0, -4.9, -0.6, seatColor);
  m.box(w, 0.16, 0.16, 0, -4.2, 0, STEEL_DARK);
  if (type === 'six') m.box(w + 0.3, 0.2, 1.8, 0, -3.1, 0, '#f2672a').box(w + 0.3, 1.5, 0.12, 0, -4.4, 0.9, '#7fb0d2');
  return m.build();
}

export function terminalModel(type: LiftTypeId, top: boolean): LowPoly {
  const m = new LowPoly();
  const big = type === 'express' || type === 'six' || type === 'gondola';
  const body = { carpet: '#e0b43a', single: WOOD, double: '#2f6b57', quad: '#2f6b57', express: '#33506b', six: '#1d3b57', gondola: '#b23a2e' }[type];
  if (type === 'carpet') {
    m.box(5, 10, 4, 0, -9.6, 0, STONE_DARK).box(4, 2, 3, 0, 0.2, 0, body);
    return m;
  }
  m.box(big ? 11 : 9, 12, big ? 13 : 9, 0, -11.8, 0, STONE_DARK);
  if (big) {
    m.box(2, 7, 2, 0, 0, -3, STEEL_DARK).box(2, 7, 2, 0, 0, 4, STEEL_DARK);
    m.box(11, 4.2, 16, 0, 6.4, 0, body, { top: ROOF_SNOW });
    m.box(11.1, 0.9, 16.1, 0, 7.8, 0, '#f2f5f8');
    m.box(4, 4, 5, top ? -8.5 : 8.5, 0, -2, WOOD_LIGHT).gable(5, 1.8, 6.4, top ? -8.5 : 8.5, 4, -2, ROOF_SNOW, WOOD_LIGHT);
  } else {
    m.box(1.6, 8.6, 1.6, 0, 0, 0, STEEL_DARK);
    m.frustum(4.4, 4.4, 0.8, 10, 0, 8.4, 0, STEEL);
    m.box(8.5, 1.4, 4, 0, 9.2, 0, body, { top: ROOF_SNOW });
    m.box(3.6, 3.8, 3.6, top ? -7 : 7, 0, 0, body).gable(4.6, 1.6, 4.8, top ? -7 : 7, 3.8, 0, ROOF_SNOW, body);
  }
  return m;
}

/** An unloading deck straddling the line, with a hut beside it. */
export function midStationModel(type: LiftTypeId, gauge: number): LowPoly {
  const m = new LowPoly();
  if (type === 'carpet') return m.box(5, 10, 4, 0, -9.6, 0, STONE_DARK);
  m.box(gauge * 2 + 8, 12, 9, 0, -11.8, 0, STONE_DARK);
  for (const x of [-gauge - 2.4, gauge + 2.4]) m.box(0.9, 10.2, 0.9, x, 0, 0, STEEL_DARK);
  m.box(gauge * 2 + 6.5, 0.9, 1.4, 0, 9.4, 0, STEEL, { top: ROOF_SNOW });
  m.box(3.4, 3.6, 3.4, gauge + 5.6, 0, 0, WOOD).gable(4.4, 1.6, 4.6, gauge + 5.6, 3.6, 0, ROOF_SNOW, WOOD);
  m.box(0.3, 4.4, 0.3, -gauge - 4, 0, 4, STEEL).box(2.4, 1.2, 0.2, -gauge - 4, 3.4, 4, '#f2672a');
  return m;
}

// --- People and machines -----------------------------------------------------------------------

/** Three parts: the jacket takes the instance colour, the rest keeps its own, and tubers leave the skis off. */
export function personModel(): { jacket: THREE.BufferGeometry; rest: THREE.BufferGeometry; skis: THREE.BufferGeometry } {
  const jacket = new LowPoly().box(1.25, 1.4, 0.85, 0, 1.35, 0, '#ffffff').box(0.36, 1.1, 0.45, -0.8, 1.5, 0.15, '#ffffff').box(0.36, 1.1, 0.45, 0.8, 1.5, 0.15, '#ffffff').build();
  const rest = new LowPoly()
    .box(0.5, 1.2, 0.6, -0.32, 0.18, 0, '#2c3440').box(0.5, 1.2, 0.6, 0.32, 0.18, 0, '#2c3440')
    .box(0.8, 0.78, 0.8, 0, 2.8, 0, '#e2b48c', { top: '#39404c' }).box(0.86, 0.36, 0.86, 0, 3.4, 0, '#39404c').box(0.84, 0.26, 0.2, 0, 3.12, 0.38, '#20262e')
    .build();
  const skis = new LowPoly().box(0.3, 0.14, 3.6, -0.36, 0.04, 0.2, '#d9483b').box(0.3, 0.14, 3.6, 0.36, 0.04, 0.2, '#d9483b').build();
  return { jacket, rest, skis };
}

export function snowmobileModel(): THREE.BufferGeometry {
  return new LowPoly()
    .box(1.4, 0.9, 4.2, 0, 0.4, 0, '#c9352b').box(1.2, 0.7, 1.6, 0, 1.3, 0.6, '#20262e').box(1.6, 0.4, 3, 0, 0, -0.6, '#2c3440')
    .box(1.1, 1.3, 0.8, 0, 1.4, -0.7, '#c9352b').box(0.7, 0.7, 0.7, 0, 2.7, -0.7, '#ffffff').build();
}

export function snowcatModel(): THREE.BufferGeometry {
  return new LowPoly()
    .box(1.6, 1.3, 6.4, -2, 0, 0, '#252b33').box(1.6, 1.3, 6.4, 2, 0, 0, '#252b33').box(3.6, 1.6, 5, 0, 1, -0.3, '#c9352b')
    .box(3, 1.8, 2.4, 0, 2.6, 0.8, '#273442', { top: '#c9352b' }).box(6.4, 1.6, 0.4, 0, 0.3, 4.4, '#e0b43a').box(5.8, 0.8, 1.2, 0, 0.2, -4, '#e0b43a')
    .box(0.5, 0.4, 0.2, -1, 4.2, 2, '#fff3b0').box(0.5, 0.4, 0.2, 1, 4.2, 2, '#fff3b0').build();
}

export function treeModels(): THREE.BufferGeometry[] {
  const pine = new LowPoly().frustum(0.7, 0.5, 2.2, 5, 0, -0.6, 0, '#5a3d28', { cap: false })
    .frustum(3.6, 0.9, 4, 6, 0, 1.4, 0, '#1f4d3c', { cap: false }).frustum(2.9, 0.6, 3.6, 6, 0, 4, 0, '#2a5f49', { spin: 0.5, cap: false }).frustum(2, 0, 4, 6, 0, 6.6, 0, '#e6eef2', { spin: 0.2 });
  const slim = new LowPoly().frustum(0.5, 0.4, 2, 5, 0, -0.6, 0, '#4f3523', { cap: false })
    .frustum(2.4, 0.5, 5, 5, 0, 1.2, 0, '#1b4436', { cap: false }).frustum(1.8, 0.3, 4.4, 5, 0, 4.4, 0, '#25563f', { spin: 0.6, cap: false }).frustum(1.2, 0, 4.2, 5, 0, 7.4, 0, '#2c6349', { spin: 0.3 });
  const snowy = new LowPoly().frustum(0.6, 0.5, 1.8, 5, 0, -0.6, 0, '#5a3d28', { cap: false })
    .frustum(3.2, 0.8, 3.4, 5, 0, 1, 0, '#355f52', { cap: false }).frustum(2.5, 0.4, 3, 5, 0, 3.4, 0, '#dfe9ee', { spin: 0.4, cap: false }).frustum(1.6, 0, 3, 5, 0, 5.6, 0, '#f3f7fa');
  return [pine, slim, snowy].map((m) => m.build());
}

export function rockModel(): THREE.BufferGeometry {
  return new LowPoly().frustum(2.4, 1.5, 1.8, 5, 0, -0.5, 0, '#6f6d75', { top: '#f0f4f8' }).frustum(1.4, 0.8, 1.1, 5, 1.2, 0, 1.1, '#807c7f', { top: '#f0f4f8', spin: 0.6 }).build();
}
