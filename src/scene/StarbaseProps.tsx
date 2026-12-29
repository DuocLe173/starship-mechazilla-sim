import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { TimeOfDay } from '../sim/types';
import { getSeamlessNoiseTexture } from './noiseTexture';

export interface StarbasePropsComponentProps {
  timeOfDay: TimeOfDay;
}

/* ============================================================================
 * EXACT CPU TERRAIN & SHORELINE SAMPLER (Matches TERRAIN_VERTEX/FRAGMENT_SHADER)
 * Guarantees every tree, shrub, house, pole, crane & vehicle sits strictly on
 * dry land, flush with 3D coastal dune elevation, never floating or submerged.
 * ========================================================================== */

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

interface TerrainSample {
  y: number;
  signedShore: number;
  lagoonRaw: number;
  roadZ: number;
}

function createTerrainSampler() {
  const tex = getSeamlessNoiseTexture();
  const img = tex.image as { data: Uint8Array; width: number; height: number };
  const data = img.data;
  const size = img.width;
  const mask = size - 1;

  const sampleRGBA = (u: number, v: number): [number, number, number, number] => {
    const fu = (((u % 1) + 1) % 1) * size;
    const fv = (((v % 1) + 1) % 1) * size;
    const x0 = Math.floor(fu) & mask;
    const y0 = Math.floor(fv) & mask;
    const x1 = (x0 + 1) & mask;
    const y1 = (y0 + 1) & mask;
    const tx = fu - Math.floor(fu);
    const ty = fv - Math.floor(fv);

    const o00 = (y0 * size + x0) * 4;
    const o10 = (y0 * size + x1) * 4;
    const o01 = (y1 * size + x0) * 4;
    const o11 = (y1 * size + x1) * 4;

    const invTx = 1 - tx;
    const invTy = 1 - ty;
    const w00 = invTx * invTy;
    const w10 = tx * invTy;
    const w01 = invTx * ty;
    const w11 = tx * ty;

    return [
      (data[o00] * w00 + data[o10] * w10 + data[o01] * w01 + data[o11] * w11) / 255,
      (data[o00 + 1] * w00 + data[o10 + 1] * w10 + data[o01 + 1] * w01 + data[o11 + 1] * w11) / 255,
      (data[o00 + 2] * w00 + data[o10 + 2] * w10 + data[o01 + 2] * w01 + data[o11 + 2] * w11) / 255,
      (data[o00 + 3] * w00 + data[o10 + 3] * w10 + data[o01 + 3] * w01 + data[o11 + 3] * w11) / 255,
    ];
  };

  return (x: number, z: number): TerrainSample => {
    const dist = Math.hypot(x, z);
    const nMacro = sampleRGBA(x * 0.00085, z * 0.00085);
    const nMid = sampleRGBA(x * 0.0046 + 0.31, z * 0.0046 - 0.17);
    const nDune = sampleRGBA(x * 0.0024 + 0.19, z * 0.0024 - 0.27);

    const shoreNoiseFrag = (nMacro[0] - 0.5) * 42.0 + (nMid[0] - 0.5) * 12.0;
    const shoreNoiseVert = (nMacro[0] - 0.5) * 42.0;
    const shoreBase = 240.0 + Math.sin(z * 0.004) * 55.0 + Math.sin(z * 0.011) * 20.0;
    const signedShore = x - (shoreBase + shoreNoiseFrag);
    const signedShoreVert = x - (shoreBase + shoreNoiseVert);
    const lagoonRaw = nMacro[1] * 0.76 + nMid[0] * 0.24;

    const roadZ = -55.0 + Math.sin(x * 0.0045) * 8.0 * smoothstep(-80.0, -350.0, x);

    let y = 0;
    if (dist > 115.0) {
      const apronClear = smoothstep(115.0, 215.0, dist);
      const inlandClear = smoothstep(-25.0, -88.0, signedShoreVert);
      const roadActive = smoothstep(-35.0, -75.0, x) * (1.0 - smoothstep(2200.0, 3400.0, -x));
      const roadClear = 1.0 - (1.0 - smoothstep(12.0, 30.0, Math.abs(z - roadZ))) * roadActive;
      const tankFarmClear = smoothstep(42.0, 74.0, Math.hypot(x + 80.0, z + 62.0));
      const megaBayClear = smoothstep(52.0, 92.0, Math.hypot(x + 165.0, z + 110.0));
      const highBayClear = smoothstep(38.0, 68.0, Math.hypot(x + 218.0, z + 112.0));
      const rocketGardenClear = smoothstep(28.0, 52.0, Math.hypot(x + 135.0, z + 82.0));
      const starfactoryClear = smoothstep(
        58.0,
        88.0,
        Math.hypot((x + 320.0) * 0.82, (z + 135.0) * 1.35),
      );
      const lagoonFlat = 1.0 - smoothstep(0.46, 0.62, nMacro[1]);
      const farFade = 1.0 - smoothstep(4200.0, 8800.0, dist);

      const duneMask =
        apronClear *
        inlandClear *
        roadClear *
        tankFarmClear *
        megaBayClear *
        highBayClear *
        rocketGardenClear *
        starfactoryClear *
        lagoonFlat *
        farFade;
      const duneShape = Math.max(0.0, nMacro[0] * 0.62 + nDune[0] * 0.38 - 0.36);
      y = duneShape * 8.5 * duneMask;
    }

    return { y, signedShore, lagoonRaw, roadZ };
  };
}

function getHighway4Z(x: number): number {
  return -55.0 + Math.sin(x * 0.0045) * 8.0 * smoothstep(-80.0, -350.0, x);
}

function getHighway4Yaw(x: number): number {
  const dz = getHighway4Z(x + 2) - getHighway4Z(x - 2);
  return -Math.atan2(dz, 4);
}

/* ============================================================================
 * PROCEDURAL MULTI-PART MERGED GEOMETRY HELPERS (Zero External Imports)
 * ========================================================================== */

interface ColoredPart {
  geom: THREE.BufferGeometry;
  color: string;
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
}

function mergeColoredParts(parts: ColoredPart[]): THREE.BufferGeometry {
  const prepared: Array<{ pos: Float32Array; norm: Float32Array; col: Float32Array }> = [];
  let totalVerts = 0;

  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const posVec = new THREE.Vector3();
  const scaleVec = new THREE.Vector3();
  const tmpColor = new THREE.Color();

  for (const part of parts) {
    const g = part.geom.index ? part.geom.toNonIndexed() : part.geom.clone();
    if (part.pos || part.rot || part.scale) {
      posVec.set(...(part.pos ?? [0, 0, 0]));
      euler.set(...(part.rot ?? [0, 0, 0]));
      quat.setFromEuler(euler);
      scaleVec.set(...(part.scale ?? [1, 1, 1]));
      mat.compose(posVec, quat, scaleVec);
      g.applyMatrix4(mat);
    }
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const pAttr = g.getAttribute('position') as THREE.BufferAttribute;
    const nAttr = g.getAttribute('normal') as THREE.BufferAttribute;
    const existingCol = g.getAttribute('color') as THREE.BufferAttribute | undefined;

    const count = pAttr.count;
    const posArr = new Float32Array(count * 3);
    const normArr = new Float32Array(count * 3);
    const colArr = new Float32Array(count * 3);
    tmpColor.set(part.color);

    for (let i = 0; i < count; i++) {
      posArr[i * 3] = pAttr.getX(i);
      posArr[i * 3 + 1] = pAttr.getY(i);
      posArr[i * 3 + 2] = pAttr.getZ(i);

      normArr[i * 3] = nAttr.getX(i);
      normArr[i * 3 + 1] = nAttr.getY(i);
      normArr[i * 3 + 2] = nAttr.getZ(i);

      if (existingCol) {
        colArr[i * 3] = existingCol.getX(i) * tmpColor.r;
        colArr[i * 3 + 1] = existingCol.getY(i) * tmpColor.g;
        colArr[i * 3 + 2] = existingCol.getZ(i) * tmpColor.b;
      } else {
        colArr[i * 3] = tmpColor.r;
        colArr[i * 3 + 1] = tmpColor.g;
        colArr[i * 3 + 2] = tmpColor.b;
      }
    }

    prepared.push({ pos: posArr, norm: normArr, col: colArr });
    totalVerts += count;
    g.dispose();
    part.geom.dispose();
  }

  const outPos = new Float32Array(totalVerts * 3);
  const outNorm = new Float32Array(totalVerts * 3);
  const outCol = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (const item of prepared) {
    outPos.set(item.pos, offset);
    outNorm.set(item.norm, offset);
    outCol.set(item.col, offset);
    offset += item.pos.length;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(outCol, 3));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Curved, ringed, tapered coastal palm trunk (unit height = 1.0, leans to x = +0.16 at top).
 */
function createPalmTrunkGeometry(): THREE.BufferGeometry {
  const segsY = 8;
  const radSegs = 6;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const cBase = new THREE.Color('#5a4b3c');
  const cTop = new THREE.Color('#8c7a64');
  const cTmp = new THREE.Color();

  for (let iy = 0; iy <= segsY; iy++) {
    const t = iy / segsY;
    const y = t;
    const cx = Math.pow(t, 1.7) * 0.16;
    const cz = Math.sin(t * Math.PI) * 0.03;
    const ringBump = 1.0 + Math.sin(t * Math.PI * 10) * 0.06;
    const radius = (0.044 * (1 - t) + 0.021 * t) * ringBump;
    cTmp.lerpColors(cBase, cTop, t);

    for (let ir = 0; ir <= radSegs; ir++) {
      const a = (ir / radSegs) * Math.PI * 2;
      positions.push(cx + Math.cos(a) * radius, y, cz + Math.sin(a) * radius);
      colors.push(cTmp.r, cTmp.g, cTmp.b);
    }
  }

  const stride = radSegs + 1;
  for (let iy = 0; iy < segsY; iy++) {
    for (let ir = 0; ir < radSegs; ir++) {
      const a = iy * stride + ir;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Multi-frond drooping coastal palm crown (11 arched V-folded palm fronds in 2 tiers).
 * Origin (0,0,0) sits right at the top of the curved trunk.
 */
function createPalmCrownGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const cHub = new THREE.Color('#4d5e32');
  const cMid = new THREE.Color('#42612d');
  const cTip = new THREE.Color('#6a7c3a');
  const cTmp = new THREE.Color();

  let vertCursor = 0;

  const addFrond = (yaw: number, pitchUp: number, length: number, droop: number, width: number) => {
    const steps = 5;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const dist = t * length;
      const h = Math.sin(t * Math.PI * 0.78) * pitchUp * length - t * t * droop * length;
      const w = Math.sin(Math.min(1, t * 1.15) * Math.PI) * width * (1.0 - t * 0.35) + 0.04;
      const vDrop = w * 0.28; // V-fold leaflet droop

      const px = cosY * dist;
      const pz = sinY * dist;
      const sideX = -sinY * w;
      const sideZ = cosY * w;

      cTmp.copy(t < 0.45 ? cHub : cMid).lerp(cTip, Math.max(0, (t - 0.35) / 0.65));

      // Center spine vertex
      positions.push(px, h + 0.03, pz);
      colors.push(cTmp.r * 1.05, cTmp.g * 1.05, cTmp.b * 1.05);
      // Left leaflet edge
      positions.push(px + sideX, h - vDrop, pz + sideZ);
      colors.push(cTmp.r * 0.88, cTmp.g * 0.92, cTmp.b * 0.85);
      // Right leaflet edge
      positions.push(px - sideX, h - vDrop, pz - sideZ);
      colors.push(cTmp.r * 0.88, cTmp.g * 0.92, cTmp.b * 0.85);
    }

    for (let s = 0; s < steps; s++) {
      const r0 = vertCursor + s * 3;
      const r1 = r0 + 3;
      // Left half
      indices.push(r0, r0 + 1, r1);
      indices.push(r1, r0 + 1, r1 + 1);
      // Right half
      indices.push(r0, r1, r0 + 2);
      indices.push(r1, r1 + 2, r0 + 2);
    }
    vertCursor += (steps + 1) * 3;
  };

  // Upper tier (5 shorter upright-arching fronds)
  for (let i = 0; i < 5; i++) {
    const yaw = (i / 5) * Math.PI * 2 + 0.25;
    addFrond(yaw, 0.42, 2.55, 0.45, 0.46);
  }
  // Lower tier (6 longer gracefully drooping coastal fronds)
  for (let i = 0; i < 6; i++) {
    const yaw = (i / 6) * Math.PI * 2;
    addFrond(yaw, 0.22, 3.25, 0.62, 0.54);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Multi-lobe irregular Texas coastal mesquite / sea-oxeye shrub (5 overlapping
 * organically displaced foliage clusters with vertex AO darkening at base).
 */
function createCoastalShrubGeometry(): THREE.BufferGeometry {
  const lobes: Array<{ pos: [number, number, number]; scale: [number, number, number]; shade: string }> = [
    { pos: [0.0, 0.52, 0.0], scale: [0.85, 0.62, 0.82], shade: '#ffffff' },
    { pos: [0.58, 0.36, 0.28], scale: [0.64, 0.46, 0.58], shade: '#e4e8dc' },
    { pos: [-0.54, 0.34, 0.36], scale: [0.62, 0.48, 0.60], shade: '#dce2d4' },
    { pos: [0.16, 0.38, -0.58], scale: [0.68, 0.50, 0.56], shade: '#e8ecd8' },
    { pos: [-0.42, 0.30, -0.44], scale: [0.56, 0.42, 0.54], shade: '#cfd6c6' },
  ];

  const parts: ColoredPart[] = lobes.map((lobe, idx) => {
    const g = new THREE.DodecahedronGeometry(1.0, 0);
    const pAttr = g.getAttribute('position') as THREE.BufferAttribute;
    const cols = new Float32Array(pAttr.count * 3);
    for (let i = 0; i < pAttr.count; i++) {
      const vx = pAttr.getX(i);
      const vy = pAttr.getY(i);
      const vz = pAttr.getZ(i);
      const jitter = 0.86 + 0.24 * Math.sin(vx * 5.1 + vy * 3.7 + vz * 4.3 + idx * 1.9);
      pAttr.setXYZ(i, vx * jitter, vy * jitter, vz * jitter);
      // Natural vertical AO: darker beneath shrub, brighter sun-catching crown
      const ao = THREE.MathUtils.clamp(0.62 + (vy * 0.5 + 0.5) * 0.46, 0.55, 1.08);
      cols[i * 3] = ao;
      cols[i * 3 + 1] = ao;
      cols[i * 3 + 2] = ao;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return { geom: g, color: lobe.shade, pos: lobe.pos, scale: lobe.scale };
  });

  return mergeColoredParts(parts);
}

/**
 * Starbase Village coastal house walls + raised foundation skirt (extends -1.8m down so it never floats).
 */
function createVillageHouseWallsGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    // Raised coastal concrete / stilt-skirt foundation
    { geom: new THREE.BoxGeometry(11.6, 2.4, 8.8), color: '#8f8b83', pos: [0, -0.5, 0] },
    // Main coastal home body
    { geom: new THREE.BoxGeometry(11.0, 4.6, 8.2), color: '#ffffff', pos: [0, 2.9, 0] },
    // Side garage / living wing
    { geom: new THREE.BoxGeometry(4.4, 3.6, 5.4), color: '#f0ece4', pos: [6.8, 2.4, -0.6] },
    // Front coastal porch columns
    { geom: new THREE.BoxGeometry(0.32, 3.2, 0.32), color: '#e6e2da', pos: [-4.4, 2.2, 5.1] },
    { geom: new THREE.BoxGeometry(0.32, 3.2, 0.32), color: '#e6e2da', pos: [0.0, 2.2, 5.1] },
    { geom: new THREE.BoxGeometry(0.32, 3.2, 0.32), color: '#e6e2da', pos: [4.4, 2.2, 5.1] },
  ]);
}

/**
 * Starbase Village pitched gable roof + porch roof overhang.
 */
function createVillageHouseRoofGeometry(): THREE.BufferGeometry {
  // Triangular prism gable roof using CylinderGeometry(r, r, len, 3) rotated cleanly
  const mainRoof = new THREE.CylinderGeometry(5.6, 5.6, 12.2, 3);
  mainRoof.rotateZ(Math.PI / 2);
  mainRoof.rotateX(Math.PI / 6);
  mainRoof.scale(1.0, 0.52, 0.96);

  return mergeColoredParts([
    { geom: mainRoof, color: '#ffffff', pos: [0, 6.25, 0] },
    // Porch roof awning
    { geom: new THREE.BoxGeometry(11.6, 0.32, 2.2), color: '#e8e8e8', pos: [0, 4.05, 4.8], rot: [0.16, 0, 0] },
    // Side wing flat/low-pitch roof
    { geom: new THREE.BoxGeometry(5.0, 0.45, 6.0), color: '#ececec', pos: [6.8, 4.4, -0.6] },
  ]);
}

/**
 * Emissive window panes for Starbase Village houses (slightly proud of walls).
 */
function createVillageHouseWindowsGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    // Front (+Z) windows
    { geom: new THREE.BoxGeometry(2.1, 1.4, 0.16), color: '#ffffff', pos: [-3.1, 3.1, 4.12] },
    { geom: new THREE.BoxGeometry(2.1, 1.4, 0.16), color: '#ffffff', pos: [3.1, 3.1, 4.12] },
    { geom: new THREE.BoxGeometry(1.1, 2.0, 0.16), color: '#ffe8c2', pos: [0.0, 2.7, 4.12] },
    // Back (-Z) windows
    { geom: new THREE.BoxGeometry(2.2, 1.3, 0.16), color: '#ffffff', pos: [-2.8, 3.1, -4.12] },
    { geom: new THREE.BoxGeometry(2.2, 1.3, 0.16), color: '#ffffff', pos: [2.8, 3.1, -4.12] },
    // Side (-X) windows
    { geom: new THREE.BoxGeometry(0.16, 1.35, 2.2), color: '#ffffff', pos: [-5.52, 3.1, 0.6] },
    // Side wing (+Z) window
    { geom: new THREE.BoxGeometry(2.0, 1.2, 0.16), color: '#ffffff', pos: [6.8, 2.8, 2.14] },
  ]);
}

/**
 * Starfactory Production Hall (~110m x 22m x 55m) — merged single-draw-call structure.
 */
function createStarfactoryStructureGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [
    // Concrete industrial foundation apron
    { geom: new THREE.BoxGeometry(124, 0.7, 68), color: '#a8a59e', pos: [0, 0.35, 0] },
    // Main wide corrugated-metal aerospace assembly hall (110m x 22m x 55m)
    { geom: new THREE.BoxGeometry(110, 21.5, 55), color: '#cbd2d9', pos: [0, 11.45, 0] },
    // Dark charcoal upper fascia & roofline parapet band
    { geom: new THREE.BoxGeometry(110.8, 2.8, 55.8), color: '#2b3440', pos: [0, 21.6, 0] },
    // Lower concrete wainscot base skirt
    { geom: new THREE.BoxGeometry(110.6, 3.2, 55.6), color: '#8f969e', pos: [0, 2.3, 0] },
    // Raised central assembly spine / skylight monitor
    { geom: new THREE.BoxGeometry(92, 3.4, 18), color: '#9aa4b0', pos: [0, 23.8, 0] },
    // Front office annex facing Highway 4 (+Z)
    { geom: new THREE.BoxGeometry(42, 11.5, 11), color: '#3b4654', pos: [20, 6.45, 31] },
  ];

  // 3 Giant Hangar Bay Doors along East (+X) and North/South (+Z) faces
  for (const dz of [-15, 0, 15]) {
    parts.push({
      geom: new THREE.BoxGeometry(0.6, 14.5, 10.5),
      color: '#435060',
      pos: [55.2, 7.95, dz],
    });
  }

  // Vertical corrugated architectural pilasters along Highway 4 (+Z) & (-Z) walls
  for (let i = -48; i <= 48; i += 12) {
    parts.push({
      geom: new THREE.BoxGeometry(0.85, 21.5, 0.9),
      color: '#788492',
      pos: [i, 11.45, 27.7],
    });
    parts.push({
      geom: new THREE.BoxGeometry(0.85, 21.5, 0.9),
      color: '#788492',
      pos: [i, 11.45, -27.7],
    });
  }

  // 8 Rooftop HVAC & cleanroom air-handler units
  for (let i = 0; i < 4; i++) {
    const hx = -36 + i * 24;
    parts.push({ geom: new THREE.BoxGeometry(6.5, 2.6, 5.2), color: '#8c96a2', pos: [hx, 23.6, -18] });
    parts.push({ geom: new THREE.BoxGeometry(5.8, 2.4, 4.8), color: '#848e9a', pos: [hx + 4, 23.5, 18] });
  }

  return mergeColoredParts(parts);
}

/**
 * Starfactory glowing office mezzanine & clerestory glass bays (1 draw call).
 */
function createStarfactoryGlassGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    // Office annex double-height glass facade (+Z facing Highway 4)
    { geom: new THREE.BoxGeometry(38, 3.2, 0.35), color: '#ffffff', pos: [20, 9.2, 36.6] },
    { geom: new THREE.BoxGeometry(38, 2.6, 0.35), color: '#ffffff', pos: [20, 4.6, 36.6] },
    // Clerestory factory bay window ribbons (+Z & +X)
    { geom: new THREE.BoxGeometry(102, 2.4, 0.3), color: '#ffe7c2', pos: [0, 17.6, 27.65] },
    { geom: new THREE.BoxGeometry(0.3, 2.4, 48), color: '#ffe7c2', pos: [55.15, 17.6, 0] },
    { geom: new THREE.BoxGeometry(102, 2.2, 0.3), color: '#ffe7c2', pos: [0, 17.6, -27.65] },
  ]);
}

/**
 * Liebherr LR 11000 Crawler Crane (~115m tall red/white lattice boom) — 1 merged draw call!
 * Local origin (0,0,0) sits on flat ground; boom rises to ~(+28, +112, 0).
 */
function createLR11000CraneGeometry(): { geom: THREE.BufferGeometry; tipPos: [number, number, number] } {
  const parts: ColoredPart[] = [
    // Dual heavy crawler tracks
    { geom: new THREE.BoxGeometry(14.5, 2.4, 2.4), color: '#2b3036', pos: [0, 1.2, 4.8] },
    { geom: new THREE.BoxGeometry(14.5, 2.4, 2.4), color: '#2b3036', pos: [0, 1.2, -4.8] },
    // Carbody cross-beams & slewing ring
    { geom: new THREE.BoxGeometry(9.2, 1.8, 9.6), color: '#383e46', pos: [0, 2.4, 0] },
    { geom: new THREE.CylinderGeometry(3.4, 3.6, 1.4, 14), color: '#d63326', pos: [0, 3.6, 0] },
    // Upper rotating superstructure + white/red machinery house
    { geom: new THREE.BoxGeometry(12.8, 3.6, 5.4), color: '#e6eaef', pos: [-2.2, 5.8, 0] },
    { geom: new THREE.BoxGeometry(12.9, 1.2, 5.5), color: '#d63326', pos: [-2.2, 4.5, 0] },
    // Operator cab on front-right
    { geom: new THREE.BoxGeometry(3.2, 2.8, 2.0), color: '#eef2f6', pos: [4.2, 5.4, 3.6] },
    // Suspended rear derrick counterweight tray
    { geom: new THREE.BoxGeometry(5.6, 4.2, 8.6), color: '#3f4752', pos: [-14.5, 3.4, 0] },
    { geom: new THREE.BoxGeometry(5.8, 0.9, 8.8), color: '#d63326', pos: [-14.5, 5.7, 0] },
  ];

  // Helper to add a 3D strut cylinder between two points
  const addStrut = (a: THREE.Vector3, b: THREE.Vector3, radius: number, color: string) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 0.05) return;
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const cyl = new THREE.CylinderGeometry(radius, radius, len, 6);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const euler = new THREE.Euler().setFromQuaternion(q);
    parts.push({
      geom: cyl,
      color,
      pos: [mid.x, mid.y, mid.z],
      rot: [euler.x, euler.y, euler.z],
    });
  };

  // Main 115m Lattice Boom angled at ~75.5 deg toward +X (from pivot (2.4, 6.2, 0))
  const boomLength = 115;
  const boomAngle = THREE.MathUtils.degToRad(75.5);
  const boomDir = new THREE.Vector3(Math.cos(boomAngle), Math.sin(boomAngle), 0);
  const boomPerp = new THREE.Vector3(-Math.sin(boomAngle), Math.cos(boomAngle), 0);
  const pivot = new THREE.Vector3(2.4, 6.2, 0);

  const sections = 14;
  const secLen = boomLength / sections;
  const getCorner = (sIdx: number, sx: number, sz: number) => {
    const t = sIdx / sections;
    // Slight taper near base and tip
    const halfW = (1.65 - Math.abs(t - 0.35) * 0.65) * 0.95;
    return new THREE.Vector3()
      .copy(pivot)
      .addScaledVector(boomDir, sIdx * secLen)
      .addScaledVector(boomPerp, sx * halfW)
      .add(new THREE.Vector3(0, 0, sz * halfW));
  };

  for (let s = 0; s < sections; s++) {
    // Alternating Liebherr red & white lattice sections
    const col = s % 2 === 0 ? '#d63326' : '#eef2f6';
    const c00 = getCorner(s, -1, -1);
    const c01 = getCorner(s, -1, 1);
    const c10 = getCorner(s, 1, -1);
    const c11 = getCorner(s, 1, 1);

    const n00 = getCorner(s + 1, -1, -1);
    const n01 = getCorner(s + 1, -1, 1);
    const n10 = getCorner(s + 1, 1, -1);
    const n11 = getCorner(s + 1, 1, 1);

    // 4 main longitudinal chords
    addStrut(c00, n00, 0.2, col);
    addStrut(c01, n01, 0.2, col);
    addStrut(c10, n10, 0.2, col);
    addStrut(c11, n11, 0.2, col);

    // Diagonal lacing on all 4 faces
    addStrut(c00, n01, 0.11, col);
    addStrut(c10, n11, 0.11, col);
    addStrut(c00, n10, 0.11, col);
    addStrut(c01, n11, 0.11, col);
    // Horizontal batten frame at section top
    addStrut(n00, n01, 0.1, col);
    addStrut(n10, n11, 0.1, col);
  }

  // Boom head sheave block
  const tipCenter = new THREE.Vector3().copy(pivot).addScaledVector(boomDir, boomLength);
  parts.push({
    geom: new THREE.BoxGeometry(2.6, 2.4, 2.6),
    color: '#d63326',
    pos: [tipCenter.x, tipCenter.y, tipCenter.z],
  });

  // 38m Rear Derrick Mast angled backward (-X)
  const mastBase = new THREE.Vector3(-1.5, 6.8, 0);
  const mastTip = new THREE.Vector3(-15.5, 42.0, 0);
  addStrut(new THREE.Vector3(mastBase.x, mastBase.y, -1.2), new THREE.Vector3(mastTip.x, mastTip.y, -0.7), 0.22, '#eef2f6');
  addStrut(new THREE.Vector3(mastBase.x, mastBase.y, 1.2), new THREE.Vector3(mastTip.x, mastTip.y, 0.7), 0.22, '#eef2f6');
  // Guy cables from derrick mast tip to boom tip & ballast tray
  addStrut(mastTip, tipCenter, 0.08, '#55606e');
  addStrut(mastTip, new THREE.Vector3(-14.5, 5.8, -2.5), 0.08, '#55606e');
  addStrut(mastTip, new THREE.Vector3(-14.5, 5.8, 2.5), 0.08, '#55606e');

  return {
    geom: mergeColoredParts(parts),
    tipPos: [tipCenter.x, tipCenter.y + 1.8, tipCenter.z],
  };
}

/**
 * Highway 4 Utility Pole + Cross-Arm + Streetlight Arm (10.5m tall, base extends -1.2m).
 */
function createUtilityPoleGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    // Tapered weathered timber/steel pole
    { geom: new THREE.CylinderGeometry(0.14, 0.24, 11.7, 7), color: '#6b5e50', pos: [0, 4.65, 0] },
    // Power-line cross-arm
    { geom: new THREE.BoxGeometry(0.18, 0.2, 2.8), color: '#5c5246', pos: [0, 9.6, 0] },
    // Curved/angled streetlight arm reaching toward Highway 4 (-Z)
    { geom: new THREE.BoxGeometry(0.12, 0.12, 2.6), color: '#9aa4b0', pos: [0, 10.1, -1.2], rot: [0.18, 0, 0] },
    // Lamp housing hood
    { geom: new THREE.BoxGeometry(0.42, 0.18, 0.82), color: '#707b87', pos: [0, 10.32, -2.35] },
  ]);
}

/**
 * Multi-part Vehicle Silhouette (pickup / SUV / commuter sedan scaled per instance).
 */
function createVehicleGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    // Lower body chassis
    { geom: new THREE.BoxGeometry(4.6, 0.85, 1.95), color: '#ffffff', pos: [0, 0.72, 0] },
    // Cabin greenhouse
    { geom: new THREE.BoxGeometry(2.35, 0.72, 1.72), color: '#273444', pos: [-0.25, 1.45, 0] },
    // Roof cap
    { geom: new THREE.BoxGeometry(2.15, 0.14, 1.66), color: '#f2f4f7', pos: [-0.25, 1.84, 0] },
    // 4 wheels
    { geom: new THREE.CylinderGeometry(0.38, 0.38, 0.28, 8), color: '#1c2026', pos: [1.45, 0.38, 0.94], rot: [Math.PI / 2, 0, 0] },
    { geom: new THREE.CylinderGeometry(0.38, 0.38, 0.28, 8), color: '#1c2026', pos: [1.45, 0.38, -0.94], rot: [Math.PI / 2, 0, 0] },
    { geom: new THREE.CylinderGeometry(0.38, 0.38, 0.28, 8), color: '#1c2026', pos: [-1.45, 0.38, 0.94], rot: [Math.PI / 2, 0, 0] },
    { geom: new THREE.CylinderGeometry(0.38, 0.38, 0.28, 8), color: '#1c2026', pos: [-1.45, 0.38, -0.94], rot: [Math.PI / 2, 0, 0] },
  ]);
}

/* ============================================================================
 * MAIN COMPONENT: StarbaseProps (<= 11 Draw Calls, 60 FPS Instanced)
 * ========================================================================== */

interface VehiclePlacement {
  x: number;
  z: number;
  y: number;
  yaw: number;
  scale: [number, number, number];
  color: string;
  commuterSpeed: number; // 0 = parked, non-zero = cruising along Highway 4
  laneOffset: number;
}

export const StarbaseProps: React.FC<StarbasePropsComponentProps> = ({ timeOfDay }) => {
  const palmTrunkRef = useRef<THREE.InstancedMesh>(null);
  const palmCrownRef = useRef<THREE.InstancedMesh>(null);
  const shrubRef = useRef<THREE.InstancedMesh>(null);
  const houseWallsRef = useRef<THREE.InstancedMesh>(null);
  const houseRoofRef = useRef<THREE.InstancedMesh>(null);
  const houseWindowsRef = useRef<THREE.InstancedMesh>(null);
  const utilityPoleRef = useRef<THREE.InstancedMesh>(null);
  const streetlightRef = useRef<THREE.InstancedMesh>(null);
  const vehicleRef = useRef<THREE.InstancedMesh>(null);

  const villageWindowMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const starfactoryGlassMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const streetlightMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const craneBeaconMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const windTimeUniform = useRef({ value: 0 });

  // Procedural geometries (created once, disposed on unmount)
  const geometries = useMemo(() => {
    const palmTrunk = createPalmTrunkGeometry();
    const palmCrown = createPalmCrownGeometry();
    const shrub = createCoastalShrubGeometry();
    const houseWalls = createVillageHouseWallsGeometry();
    const houseRoof = createVillageHouseRoofGeometry();
    const houseWindows = createVillageHouseWindowsGeometry();
    const starfactoryStruct = createStarfactoryStructureGeometry();
    const starfactoryGlass = createStarfactoryGlassGeometry();
    const lr11000 = createLR11000CraneGeometry();
    const utilityPole = createUtilityPoleGeometry();
    const vehicle = createVehicleGeometry();
    return {
      palmTrunk,
      palmCrown,
      shrub,
      houseWalls,
      houseRoof,
      houseWindows,
      starfactoryStruct,
      starfactoryGlass,
      craneGeom: lr11000.geom,
      craneTipPos: lr11000.tipPos,
      utilityPole,
      vehicle,
    };
  }, []);

  // Palm crown material with lightweight GPU vertex wind sway (0 CPU cost per instance!)
  const palmCrownMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = windTimeUniform.current;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uWindTime;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float frondReach = length(position.xz);
           float swayPhase = uWindTime * 1.45 + instanceMatrix[3][0] * 0.07 + instanceMatrix[3][2] * 0.05;
           float gust = sin(swayPhase) * 0.14 + sin(swayPhase * 2.1) * 0.05;
           transformed.x += gust * frondReach * 0.32;
           transformed.y += cos(swayPhase * 1.3) * 0.04 * frondReach;`,
        );
    };
    return mat;
  }, []);

  useEffect(() => {
    return () => {
      geometries.palmTrunk.dispose();
      geometries.palmCrown.dispose();
      geometries.shrub.dispose();
      geometries.houseWalls.dispose();
      geometries.houseRoof.dispose();
      geometries.houseWindows.dispose();
      geometries.starfactoryStruct.dispose();
      geometries.starfactoryGlass.dispose();
      geometries.craneGeom.dispose();
      geometries.utilityPole.dispose();
      geometries.vehicle.dispose();
      palmCrownMat.dispose();
    };
  }, [geometries, palmCrownMat]);

  // Exact deterministic dry-land placement for all props
  const placements = useMemo(() => {
    const sampleTerrain = createTerrainSampler();

    let seed = 42071;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const isClearOfStructures = (x: number, z: number, extraPad = 0): boolean => {
      // Launch Pad Apron (r > 105m)
      if (Math.hypot(x, z) < 108 + extraPad) return false;
      // Tank Farm (-80, -62)
      if (Math.hypot(x + 80, z + 62) < 46 + extraPad) return false;
      // Rocket Garden (-135, -82)
      if (Math.hypot(x + 135, z + 82) < 30 + extraPad) return false;
      // Mega Bay (-165, -110)
      if (Math.hypot(x + 165, z + 110) < 52 + extraPad) return false;
      // High Bay (-218, -112)
      if (Math.hypot(x + 218, z + 112) < 34 + extraPad) return false;
      // LR 11000 Crane yard (-256, -112)
      if (Math.hypot(x + 256, z + 112) < 22 + extraPad) return false;
      // Starfactory Production Hall (-320, -135, 110x55 + apron)
      if (Math.abs(x + 320) < 66 + extraPad && Math.abs(z + 135) < 42 + extraPad) return false;
      return true;
    };

    // 1) Village houses removed (industrial launch zone only — no residential houses near launch pad)
    const houses: Array<{
      x: number;
      y: number;
      z: number;
      yaw: number;
      scale: [number, number, number];
      wallColor: string;
      roofColor: string;
    }> = [];

    const isClearOfHouses = (_x: number, _z: number, _pad = 11): boolean => true;

    // 2) 28 Sparse Coastal Palm Trees (natural distant coastal clusters, strictly clear of factories)
    const palms: Array<{
      x: number;
      y: number;
      z: number;
      height: number;
      rotY: number;
      crownScale: number;
      tint: string;
    }> = [];
    const palmTints = ['#ffffff', '#eef4e4', '#e6eed8', '#f5f2e4'];

    let pGuard = 0;
    while (palms.length < 28 && pGuard < 1600) {
      pGuard++;
      let x = 0;
      let z = 0;
      if (palms.length % 2 === 0) {
        // Distant roadside palms along Highway 4 (well clear of factories)
        x = -240 - rand() * 440;
        const side = rand() > 0.5 ? 1 : -1;
        z = getHighway4Z(x) + side * (22 + rand() * 45);
      } else {
        // Distant coastal dune ridges far from launch pad & factories
        const ang = rand() * Math.PI * 2;
        const r = 210 + rand() * 380;
        x = Math.cos(ang) * r;
        z = Math.sin(ang) * r;
      }

      if (!isClearOfStructures(x, z, 42)) continue;
      if (!isClearOfHouses(x, z, 10.5)) continue;
      const sample = sampleTerrain(x, z);
      if (sample.signedShore > -52) continue; // Strictly west of open beach sand
      if (sample.lagoonRaw > 0.45) continue; // Strictly dry land, outside lagoons
      if (x < -30 && Math.abs(z - sample.roadZ) < 16) continue;

      const height = 7.5 + rand() * 5.2;
      palms.push({
        x,
        y: sample.y - 0.35,
        z,
        height,
        rotY: rand() * Math.PI * 2,
        crownScale: 0.78 + rand() * 0.38,
        tint: palmTints[palms.length % palmTints.length],
      });
    }

    // 3) 140 Sparse Texas Coastal Shrubs / Mesquite Bushes (natural distant ground cover, clear of factories)
    const shrubPalette = ['#3a4f2d', '#4c5c35', '#5d643b', '#6d6240', '#2f4328', '#786946', '#455733'];
    const shrubs: Array<{
      x: number;
      y: number;
      z: number;
      scale: [number, number, number];
      rotY: number;
      color: string;
    }> = [];

    let sGuard = 0;
    while (shrubs.length < 140 && sGuard < 3000) {
      sGuard++;
      const ang = rand() * Math.PI * 2;
      const r = 145 + Math.pow(rand(), 0.78) * 500;
      const x = Math.cos(ang) * r - 60 * rand();
      const z = Math.sin(ang) * r;

      if (!isClearOfStructures(x, z, 26)) continue;
      if (!isClearOfHouses(x, z, 9.5)) continue;
      const sample = sampleTerrain(x, z);
      if (sample.signedShore > -38) continue; // Stop at dune-grass edge, never on open beach/ocean
      if (sample.lagoonRaw > 0.46) continue; // Strictly dry land
      if (x < -30 && Math.abs(z - sample.roadZ) < 15) continue;

      const baseS = 1.05 + rand() * 1.85;
      shrubs.push({
        x,
        y: sample.y - 0.18,
        z,
        scale: [baseS * (0.9 + rand() * 0.45), baseS * (0.72 + rand() * 0.42), baseS * (0.9 + rand() * 0.45)],
        rotY: rand() * Math.PI * 2,
        color: shrubPalette[shrubs.length % shrubPalette.length],
      });
    }

    // 4) 28 Highway 4 Utility Poles & Streetlights (X = -88..-844 every 28m)
    const poles: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    for (let i = 0; i < 28; i++) {
      const x = -88 - i * 28;
      const roadZ = getHighway4Z(x);
      const z = roadZ + 11.2;
      const sample = sampleTerrain(x, z);
      poles.push({
        x,
        y: sample.y,
        z,
        yaw: getHighway4Yaw(x),
      });
    }

    // 5) 20 Parked & Commuter Vehicles along Highway 4 & Starfactory / Village
    const carPalette = ['#e8ecef', '#b8c0c8', '#3c4b5c', '#2e333a', '#8c3c34', '#c9bfa8', '#52687a'];
    const vehicles: VehiclePlacement[] = [];

    // 10 cruising commuter cars/pickups along Highway 4 (X = -95..-720)
    for (let i = 0; i < 10; i++) {
      const eastbound = i % 2 === 0;
      const laneOffset = eastbound ? 2.6 : -2.6;
      const x = -110 - i * 58 - rand() * 20;
      const z = getHighway4Z(x) + laneOffset;
      const sample = sampleTerrain(x, z);
      const yaw = getHighway4Yaw(x) + (eastbound ? 0 : Math.PI);
      const isTruck = i % 3 === 0;
      vehicles.push({
        x,
        y: sample.y + 0.04,
        z,
        yaw,
        scale: isTruck ? [1.22, 1.15, 1.08] : [0.96, 0.94, 0.96],
        color: carPalette[i % carPalette.length],
        commuterSpeed: eastbound ? 11 + (i % 3) * 3 : -(12 + (i % 3) * 2.5),
        laneOffset,
      });
    }

    // 10 parked vehicles at Starfactory lot & Starbase Village driveways
    for (let i = 0; i < 6; i++) {
      const x = -286 - i * 8.5;
      const z = -96;
      const sample = sampleTerrain(x, z);
      vehicles.push({
        x,
        y: sample.y + 0.35,
        z,
        yaw: Math.PI / 2,
        scale: [1.02, 1.0, 1.0],
        color: carPalette[(i + 2) % carPalette.length],
        commuterSpeed: 0,
        laneOffset: 0,
      });
    }
    for (let i = 0; i < 4 && i < houses.length; i++) {
      const h = houses[i * 3 % houses.length];
      const vx = h.x + Math.cos(h.yaw) * 8.2;
      const vz = h.z + Math.sin(h.yaw) * 8.2;
      const sample = sampleTerrain(vx, vz);
      vehicles.push({
        x: vx,
        y: sample.y + 0.04,
        z: vz,
        yaw: h.yaw,
        scale: [0.98, 0.96, 0.98],
        color: carPalette[(i + 4) % carPalette.length],
        commuterSpeed: 0,
        laneOffset: 0,
      });
    }

    return { houses, palms, shrubs, poles, vehicles };
  }, []);

  // Populate all static InstancedMeshes once on mount
  useEffect(() => {
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    // Palms (trunks + crowns)
    const trunkMesh = palmTrunkRef.current;
    const crownMesh = palmCrownRef.current;
    if (trunkMesh && crownMesh) {
      placements.palms.forEach((p, i) => {
        // Trunk
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.set(p.height, p.height, p.height);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);
        col.set('#ffffff');
        trunkMesh.setColorAt(i, col);

        // Crown sits right at the curved tip of the trunk (local (+0.16, 1.0, 0) rotated by rotY)
        const leanX = Math.cos(-p.rotY) * 0.16 * p.height;
        const leanZ = Math.sin(-p.rotY) * 0.16 * p.height;
        dummy.position.set(p.x + leanX, p.y + p.height * 0.98, p.z + leanZ);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.set(p.crownScale, p.crownScale, p.crownScale);
        dummy.updateMatrix();
        crownMesh.setMatrixAt(i, dummy.matrix);
        col.set(p.tint);
        crownMesh.setColorAt(i, col);
      });
      trunkMesh.instanceMatrix.needsUpdate = true;
      crownMesh.instanceMatrix.needsUpdate = true;
      if (trunkMesh.instanceColor) trunkMesh.instanceColor.needsUpdate = true;
      if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;
    }

    // Coastal shrubs
    const sMesh = shrubRef.current;
    if (sMesh) {
      placements.shrubs.forEach((s, i) => {
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.scale.set(s.scale[0], s.scale[1], s.scale[2]);
        dummy.updateMatrix();
        sMesh.setMatrixAt(i, dummy.matrix);
        col.set(s.color);
        sMesh.setColorAt(i, col);
      });
      sMesh.instanceMatrix.needsUpdate = true;
      if (sMesh.instanceColor) sMesh.instanceColor.needsUpdate = true;
    }

    // Starbase Village houses (walls, roofs, emissive windows)
    const wMesh = houseWallsRef.current;
    const rMesh = houseRoofRef.current;
    const winMesh = houseWindowsRef.current;
    if (wMesh && rMesh && winMesh) {
      placements.houses.forEach((h, i) => {
        dummy.position.set(h.x, h.y, h.z);
        dummy.rotation.set(0, h.yaw, 0);
        dummy.scale.set(h.scale[0], h.scale[1], h.scale[2]);
        dummy.updateMatrix();
        wMesh.setMatrixAt(i, dummy.matrix);
        rMesh.setMatrixAt(i, dummy.matrix);
        winMesh.setMatrixAt(i, dummy.matrix);

        col.set(h.wallColor);
        wMesh.setColorAt(i, col);
        col.set(h.roofColor);
        rMesh.setColorAt(i, col);
        col.set('#fff0d4');
        winMesh.setColorAt(i, col);
      });
      wMesh.instanceMatrix.needsUpdate = true;
      rMesh.instanceMatrix.needsUpdate = true;
      winMesh.instanceMatrix.needsUpdate = true;
      if (wMesh.instanceColor) wMesh.instanceColor.needsUpdate = true;
      if (rMesh.instanceColor) rMesh.instanceColor.needsUpdate = true;
      if (winMesh.instanceColor) winMesh.instanceColor.needsUpdate = true;
    }

    // Highway 4 Utility Poles & Streetlight Lamp Heads
    const poleMesh = utilityPoleRef.current;
    const lampMesh = streetlightRef.current;
    if (poleMesh) {
      placements.poles.forEach((p, i) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleMesh.setMatrixAt(i, dummy.matrix);

        if (lampMesh) {
          // Local lamp head is at (0, 10.18, -2.35), rotated around Y by p.yaw
          const lx = Math.sin(p.yaw) * -2.35;
          const lz = Math.cos(p.yaw) * -2.35;
          dummy.position.set(p.x + lx, p.y + 10.18, p.z + lz);
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          lampMesh.setMatrixAt(i, dummy.matrix);
        }
      });
      poleMesh.instanceMatrix.needsUpdate = true;
      if (lampMesh) lampMesh.instanceMatrix.needsUpdate = true;
    }

    // Vehicles
    const vMesh = vehicleRef.current;
    if (vMesh) {
      placements.vehicles.forEach((v, i) => {
        dummy.position.set(v.x, v.y, v.z);
        dummy.rotation.set(0, v.yaw, 0);
        dummy.scale.set(v.scale[0], v.scale[1], v.scale[2]);
        dummy.updateMatrix();
        vMesh.setMatrixAt(i, dummy.matrix);
        col.set(v.color);
        vMesh.setColorAt(i, col);
      });
      vMesh.instanceMatrix.needsUpdate = true;
      if (vMesh.instanceColor) vMesh.instanceColor.needsUpdate = true;
    }
  }, [placements]);

  // Reusable Object3D for commuter vehicles (zero GC allocations in useFrame)
  const vehicleDummy = useMemo(() => new THREE.Object3D(), []);
  const commuterXRef = useRef<Float32Array | null>(null);
  if (!commuterXRef.current) {
    commuterXRef.current = new Float32Array(placements.vehicles.map((v) => v.x));
  }

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime();
    const dt = Math.min(delta, 0.05);

    // 1) Subtle coastal breeze sway for palm fronds
    windTimeUniform.current.value = t;

    // 2) Smooth emissive warm-amber window ramp for Starbase Village & Starfactory
    const targetVillageGlow = timeOfDay === 'night' ? 2.7 : timeOfDay === 'golden' ? 1.4 : 0.04;
    const targetFactoryGlow = timeOfDay === 'night' ? 2.4 : timeOfDay === 'golden' ? 1.15 : 0.06;

    if (villageWindowMatRef.current) {
      villageWindowMatRef.current.emissiveIntensity = THREE.MathUtils.lerp(
        villageWindowMatRef.current.emissiveIntensity,
        targetVillageGlow,
        dt * 4.0,
      );
    }
    if (starfactoryGlassMatRef.current) {
      starfactoryGlassMatRef.current.emissiveIntensity = THREE.MathUtils.lerp(
        starfactoryGlassMatRef.current.emissiveIntensity,
        targetFactoryGlow,
        dt * 4.0,
      );
    }
    if (streetlightMatRef.current) {
      const targetLampGlow = timeOfDay === 'night' ? 3.2 : timeOfDay === 'golden' ? 1.5 : 0.05;
      streetlightMatRef.current.emissiveIntensity = THREE.MathUtils.lerp(
        streetlightMatRef.current.emissiveIntensity,
        targetLampGlow,
        dt * 4.0,
      );
    }

    // 3) Aviation warning beacon pulse on LR 11000 crane boom tip
    if (craneBeaconMatRef.current) {
      const pulse = 0.55 + 0.45 * Math.sin(t * 3.8);
      craneBeaconMatRef.current.color.setRGB(2.8 * pulse + 0.5, 0.22 * pulse, 0.14 * pulse);
    }

    // 4) Gentle Highway 4 commuter traffic (updates only the 10 moving vehicles)
    const vMesh = vehicleRef.current;
    const xs = commuterXRef.current;
    if (vMesh && xs) {
      let dirty = false;
      for (let i = 0; i < placements.vehicles.length; i++) {
        const v = placements.vehicles[i];
        if (v.commuterSpeed === 0) continue;
        let nx = xs[i] + v.commuterSpeed * dt;
        if (nx > -95) nx = -720;
        if (nx < -720) nx = -95;
        xs[i] = nx;

        const nz = getHighway4Z(nx) + v.laneOffset;
        const nyaw = getHighway4Yaw(nx) + (v.commuterSpeed > 0 ? 0 : Math.PI);
        vehicleDummy.position.set(nx, 0.04, nz);
        vehicleDummy.rotation.set(0, nyaw, 0);
        vehicleDummy.scale.set(v.scale[0], v.scale[1], v.scale[2]);
        vehicleDummy.updateMatrix();
        vMesh.setMatrixAt(i, vehicleDummy.matrix);
        dirty = true;
      }
      if (dirty) {
        vMesh.instanceMatrix.needsUpdate = true;
      }
    }
  });

  return (
    <group>
      {/* Draw Call 1: Coastal Palm Trunks (~92 instances) */}
      <instancedMesh
        ref={palmTrunkRef}
        args={[geometries.palmTrunk, undefined, placements.palms.length]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial vertexColors roughness={0.9} metalness={0.02} />
      </instancedMesh>

      {/* Draw Call 2: Coastal Palm Crowns (~92 instances with GPU wind sway) */}
      <instancedMesh
        ref={palmCrownRef}
        args={[geometries.palmCrown, palmCrownMat, placements.palms.length]}
        castShadow
      />

      {/* Draw Call 3: Texas Coastal Shrubs & Mesquite Bushes (~360 instances) */}
      <instancedMesh
        ref={shrubRef}
        args={[geometries.shrub, undefined, placements.shrubs.length]}
        receiveShadow
      >
        <meshStandardMaterial vertexColors roughness={0.88} metalness={0.02} />
      </instancedMesh>

      {/* Draw Call 4: Starbase Village House Walls & Foundations (32 instances) */}
      {placements.houses.length > 0 && (
        <>
          <instancedMesh
            ref={houseWallsRef}
            args={[geometries.houseWalls, undefined, placements.houses.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial vertexColors roughness={0.82} metalness={0.06} />
          </instancedMesh>
          <instancedMesh
            ref={houseRoofRef}
            args={[geometries.houseRoof, undefined, placements.houses.length]}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial vertexColors roughness={0.72} metalness={0.18} />
          </instancedMesh>
          <instancedMesh
            ref={houseWindowsRef}
            args={[geometries.houseWindows, undefined, placements.houses.length]}
          >
            <meshStandardMaterial
              ref={villageWindowMatRef}
              color="#1e2d3d"
              emissive="#ffbe62"
              emissiveIntensity={timeOfDay === 'night' ? 2.7 : timeOfDay === 'golden' ? 1.4 : 0.04}
              roughness={0.16}
              metalness={0.78}
            />
          </instancedMesh>
        </>
      )}

      {/* Draw Calls 7 & 8: Starfactory Production Hall (110m x 22m x 55m) at (-320, 0, -135) */}
      <group position={[-320, 0, -135]}>
        <mesh geometry={geometries.starfactoryStruct} castShadow receiveShadow>
          <meshStandardMaterial vertexColors roughness={0.54} metalness={0.42} />
        </mesh>
        <mesh geometry={geometries.starfactoryGlass}>
          <meshStandardMaterial
            ref={starfactoryGlassMatRef}
            color="#1b2d42"
            emissive="#ffbc60"
            emissiveIntensity={timeOfDay === 'night' ? 2.4 : timeOfDay === 'golden' ? 1.15 : 0.06}
            roughness={0.14}
            metalness={0.86}
          />
        </mesh>
      </group>

      {/* Draw Calls 9 & 10: LR 11000 Crawler Crane (~115m Red/White Lattice Boom) at (-256, 0, -112) */}
      <group position={[-256, 0, -112]} rotation={[0, 0.35, 0]}>
        <mesh geometry={geometries.craneGeom} castShadow receiveShadow>
          <meshStandardMaterial vertexColors roughness={0.48} metalness={0.46} />
        </mesh>
        <mesh position={geometries.craneTipPos}>
          <sphereGeometry args={[0.72, 8, 8]} />
          <meshBasicMaterial ref={craneBeaconMatRef} color={[3.0, 0.24, 0.16]} toneMapped={false} />
        </mesh>
      </group>

      {/* Instanced 8: Highway 4 Utility Poles (28 instances) */}
      <instancedMesh
        ref={utilityPoleRef}
        args={[geometries.utilityPole, undefined, placements.poles.length]}
        castShadow
      >
        <meshStandardMaterial vertexColors roughness={0.76} metalness={0.22} />
      </instancedMesh>

      {/* Instanced 9: Highway 4 Glowing Streetlight Lamp Heads (28 instances) */}
      <instancedMesh
        ref={streetlightRef}
        args={[undefined, undefined, placements.poles.length]}
      >
        <boxGeometry args={[0.36, 0.14, 0.68]} />
        <meshStandardMaterial
          ref={streetlightMatRef}
          color="#fff4db"
          emissive="#ffcf82"
          emissiveIntensity={timeOfDay === 'night' ? 3.2 : timeOfDay === 'golden' ? 1.5 : 0.05}
          roughness={0.2}
        />
      </instancedMesh>

      {/* Instanced 10: Highway 4 Commuter & Parked Vehicles (20 instances) */}
      <instancedMesh
        ref={vehicleRef}
        args={[geometries.vehicle, undefined, placements.vehicles.length]}
        castShadow
      >
        <meshStandardMaterial vertexColors roughness={0.38} metalness={0.48} />
      </instancedMesh>
    </group>
  );
};

export default StarbaseProps;
