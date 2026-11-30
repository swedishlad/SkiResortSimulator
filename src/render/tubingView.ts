import * as THREE from 'three';
import { BUILDING_TYPES } from '../sim/config';
import { LANE_WIDTH, conveyorOffset, laneOffset, tubingPoint } from '../sim/tubing';
import { LowPoly, glow, solid } from './lowpoly';

type Surface = (x: number, z: number) => number;

/** Lanes, conveyor and hut, laid over the real ground so the hill follows its slope. */
export function tubingObject(b: { x: number; z: number; rot: number; tier: number }, surface: Surface, material: THREE.Material = solid): THREE.Group {
  const lanes = BUILDING_TYPES.tubing.tiers[b.tier].lanes ?? 2;
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  const at = (f: number, across: number, lift: number): [number, number, number] => {
    const p = tubingPoint(b, f, across);
    return [p.x, surface(p.x, p.z) + lift, p.z];
  };
  const quad = (p: number[], q: number[], r: number[], s: number[], hex: string): void => {
    pos.push(...p, ...q, ...r, ...p, ...r, ...s);
    c.set(hex);
    for (let i = 0; i < 6; i++) col.push(c.r, c.g, c.b);
  };
  const strip = (from: number, to: number, a: number, b2: number, la: number, lb: number, hex: string, hex2 = hex): void => {
    const n = 14;
    for (let i = 0; i < n; i++) {
      const f0 = from + ((to - from) * i) / n;
      const f1 = from + ((to - from) * (i + 1)) / n;
      quad(at(f0, a, la), at(f0, b2, lb), at(f1, b2, lb), at(f1, a, la), i % 2 ? hex : hex2);
    }
  };
  const half = LANE_WIDTH / 2;
  const tints = ['#d3e6f6', '#dfeefa'];
  for (let i = 0; i < lanes; i++) {
    const x = laneOffset(lanes, i);
    strip(0, 1, x - half + 0.6, x + half - 0.6, 0.35, 0.35, tints[i % 2], '#e6f1fb');
  }
  // Snow walls between lanes and along both sides.
  for (let i = 0; i <= lanes; i++) {
    const x = laneOffset(lanes, i) - half;
    strip(0, 0.98, x - 0.75, x, 0.1, 1.3, '#f4f8fc');
    strip(0, 0.98, x, x + 0.75, 1.3, 0.1, '#e3ebf3');
  }
  // Run-out, with bright mats to slow people down.
  const edge = (lanes / 2) * LANE_WIDTH;
  strip(1, 1.14, -edge, edge, 0.3, 0.3, '#eef4fa');
  strip(1.04, 1.06, -edge + 1, edge - 1, 0.45, 0.45, '#f2672a');
  strip(1.09, 1.11, -edge + 1, edge - 1, 0.45, 0.45, '#2176c7');
  const belt = conveyorOffset(lanes);
  strip(-0.02, 1.04, belt - 1, belt + 1, 0.5, 0.5, '#2c3440', '#39434f');
  strip(-0.02, 1.04, belt - 1.5, belt - 1.2, 1.2, 1.2, '#e0b43a');
  strip(-0.02, 1.04, belt + 1.2, belt + 1.5, 1.2, 1.2, '#e0b43a');

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const group = new THREE.Group();
  const ground = new THREE.Mesh(geo, material);
  ground.receiveShadow = material === solid;
  group.add(ground);

  const hut = new LowPoly();
  hut.box(10, 10, 8, 0, -9.6, 0, '#6c6b72').box(9.4, 5, 7.4, 0, 0.4, 0, '#2176c7').gable(11.4, 3.6, 9.4, 0, 5.4, 0, '#f4f7fb', '#2176c7');
  hut.window(2, 1.6, -2.4, 2, 3.75).window(2, 1.6, 2.4, 2, 3.75);
  ['#d8402f', '#f2c53a', '#2f9e5b', '#7a4fb0'].forEach((hex, i) => hut.frustum(1.2, 1.2, 0.7, 8, 7 + (i % 2) * 2.2, 0.2 + Math.floor(i / 2) * 0.8, 3, hex));
  const p = tubingPoint(b, 1.12, belt + 8);
  for (const [g, mat] of [[hut.build(), material], [hut.buildGlow(), glow]] as [THREE.BufferGeometry | null, THREE.Material][]) {
    if (!g) continue;
    const mesh = new THREE.Mesh(g, mat);
    mesh.position.set(p.x, surface(p.x, p.z), p.z);
    mesh.rotation.y = b.rot;
    mesh.castShadow = material === solid;
    group.add(mesh);
  }
  return group;
}

export function tubeModel(): THREE.BufferGeometry {
  const m = new LowPoly();
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const b = ((i + 1) / n) * Math.PI * 2;
    m.bar(new THREE.Vector3(Math.cos(a) * 1.15, 0.45, Math.sin(a) * 1.15), new THREE.Vector3(Math.cos(b) * 1.15, 0.45, Math.sin(b) * 1.15), 0.42, '#ffffff');
  }
  return m.build();
}
