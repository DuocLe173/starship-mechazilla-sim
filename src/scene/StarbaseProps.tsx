import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { TimeOfDay } from '../sim/types';
import { getSeamlessNoiseTexture } from './noiseTexture';
import { getRealPBRTextures } from './pbrTextures';

export interface StarbasePropsComponentProps {
  timeOfDay: TimeOfDay;
}

/* ============================================================================
 * EXACT CPU TERRAIN & SHORELINE SAMPLER (Matches TERRAIN_VERTEX/FRAGMENT_SHADER)
 * Guarantees every tree, shrub, pole, crane & vehicle sits strictly on dry land,
 * flush with 3D coastal dune elevation, never floating or submerged.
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
      const tankFarmClear = smoothstep(42.0, 74.0, Math.hypot(x + 80.0, z + 84.0));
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
 * PROCEDURAL MULTI-PART MERGED GEOMETRY HELPERS (With Triplanar / Meter UVs!)
 * ========================================================================== */

interface ColoredPart {
  geom: THREE.BufferGeometry;
  color: string;
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
}

/**
 * Merges multiple BufferGeometries with vertex colors AND crisp world-meter
 * box-projected UVs (`uvMeters` = meters per UV tile) so Poly Haven PBR maps
 * wrap cleanly with zero stretching on architectural walls, slabs, and steel.
 */
function mergeColoredParts(parts: ColoredPart[], uvMeters = 4.0): THREE.BufferGeometry {
  const prepared: Array<{
    pos: Float32Array;
    norm: Float32Array;
    col: Float32Array;
    uv: Float32Array;
  }> = [];
  let totalVerts = 0;

  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const posVec = new THREE.Vector3();
  const scaleVec = new THREE.Vector3();
  const tmpColor = new THREE.Color();
  const invUvMeters = 1.0 / Math.max(uvMeters, 0.1);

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
    const uvArr = new Float32Array(count * 2);
    tmpColor.set(part.color);

    for (let i = 0; i < count; i++) {
      const px = pAttr.getX(i);
      const py = pAttr.getY(i);
      const pz = pAttr.getZ(i);
      const nx = nAttr.getX(i);
      const ny = nAttr.getY(i);
      const nz = nAttr.getZ(i);

      posArr[i * 3] = px;
      posArr[i * 3 + 1] = py;
      posArr[i * 3 + 2] = pz;

      normArr[i * 3] = nx;
      normArr[i * 3 + 1] = ny;
      normArr[i * 3 + 2] = nz;

      // Dominant-axis world-meter triplanar UV projection
      const ax = Math.abs(nx);
      const ay = Math.abs(ny);
      const az = Math.abs(nz);
      if (ay >= ax && ay >= az) {
        uvArr[i * 2] = px * invUvMeters;
        uvArr[i * 2 + 1] = pz * invUvMeters;
      } else if (ax >= az) {
        uvArr[i * 2] = pz * invUvMeters;
        uvArr[i * 2 + 1] = py * invUvMeters;
      } else {
        uvArr[i * 2] = px * invUvMeters;
        uvArr[i * 2 + 1] = py * invUvMeters;
      }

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

    prepared.push({ pos: posArr, norm: normArr, col: colArr, uv: uvArr });
    totalVerts += count;
    g.dispose();
    part.geom.dispose();
  }

  const outPos = new Float32Array(totalVerts * 3);
  const outNorm = new Float32Array(totalVerts * 3);
  const outCol = new Float32Array(totalVerts * 3);
  const outUv = new Float32Array(totalVerts * 2);
  let offset3 = 0;
  let offset2 = 0;
  for (const item of prepared) {
    outPos.set(item.pos, offset3);
    outNorm.set(item.norm, offset3);
    outCol.set(item.col, offset3);
    outUv.set(item.uv, offset2);
    offset3 += item.pos.length;
    offset2 += item.uv.length;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(outCol, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  merged.computeBoundingSphere();
  return merged;
}

function addStrutPart(
  parts: ColoredPart[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  color: string,
  radialSegments = 6,
) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 0.05) return;
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const cyl = new THREE.CylinderGeometry(radius, radius, len, radialSegments);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const euler = new THREE.Euler().setFromQuaternion(q);
  parts.push({
    geom: cyl,
    color,
    pos: [mid.x, mid.y, mid.z],
    rot: [euler.x, euler.y, euler.z],
  });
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
      const vDrop = w * 0.28;

      const px = cosY * dist;
      const pz = sinY * dist;
      const sideX = -sinY * w;
      const sideZ = cosY * w;

      cTmp.copy(t < 0.45 ? cHub : cMid).lerp(cTip, Math.max(0, (t - 0.35) / 0.65));

      positions.push(px, h + 0.03, pz);
      colors.push(cTmp.r * 1.05, cTmp.g * 1.05, cTmp.b * 1.05);
      positions.push(px + sideX, h - vDrop, pz + sideZ);
      colors.push(cTmp.r * 0.88, cTmp.g * 0.92, cTmp.b * 0.85);
      positions.push(px - sideX, h - vDrop, pz - sideZ);
      colors.push(cTmp.r * 0.88, cTmp.g * 0.92, cTmp.b * 0.85);
    }

    for (let s = 0; s < steps; s++) {
      const r0 = vertCursor + s * 3;
      const r1 = r0 + 3;
      indices.push(r0, r0 + 1, r1);
      indices.push(r1, r0 + 1, r1 + 1);
      indices.push(r0, r1, r0 + 2);
      indices.push(r1, r1 + 2, r0 + 2);
    }
    vertCursor += (steps + 1) * 3;
  };

  for (let i = 0; i < 5; i++) {
    const yaw = (i / 5) * Math.PI * 2 + 0.25;
    addFrond(yaw, 0.42, 2.55, 0.45, 0.46);
  }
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
 * Multi-lobe irregular Texas coastal mesquite / sea-oxeye shrub.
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

/* ============================================================================
 * 1. PHOTOREAL STARFACTORY PRODUCTION HALL (-320, 0, -135) — MULTI-PBR
 * ========================================================================== */

function createStarfactoryGeometries() {
  // A) Brushed Concrete Apron, Loading Ramps & Lower Wainscot Skirt
  const concreteParts: ColoredPart[] = [
    { geom: new THREE.BoxGeometry(128, 0.72, 72), color: '#c4c0b8', pos: [0, 0.36, 0] },
    // Lower reinforced concrete wainscot base around main hall
    { geom: new THREE.BoxGeometry(110.8, 3.4, 55.8), color: '#b4b2ac', pos: [0, 2.42, 0] },
    // East hangar loading ramp slab
    { geom: new THREE.BoxGeometry(10, 0.42, 46), color: '#bcb8b0', pos: [60, 0.52, 0] },
    // Office annex concrete plinth
    { geom: new THREE.BoxGeometry(45, 0.9, 13.5), color: '#b8b4ac', pos: [20, 0.65, 31.4] },
  ];

  // B) Box-Profile Metal Sheet Main Cladding Walls & Roof Monitor
  const boxCladdingParts: ColoredPart[] = [
    // Main wide aerospace assembly hall (110m x 18.2m above concrete wainscot x 55m)
    { geom: new THREE.BoxGeometry(110, 18.4, 55), color: '#dce2e8', pos: [0, 13.2, 0] },
    // Raised central assembly spine / skylight monitor
    { geom: new THREE.BoxGeometry(92, 3.6, 18), color: '#c6cfd9', pos: [0, 24.2, 0] },
    // Office annex dark architectural cladding shell
    { geom: new THREE.BoxGeometry(42, 11.4, 11.2), color: '#475566', pos: [20, 6.7, 31.2] },
  ];

  // C) Corrugated Iron Segmented Hangar Roll-Up Doors & Mechanical Louvers
  const corrugatedParts: ColoredPart[] = [];
  // 3 massive East (+X) segmented roll-up doors
  for (const dz of [-15, 0, 15]) {
    for (let seg = 0; seg < 6; seg++) {
      corrugatedParts.push({
        geom: new THREE.BoxGeometry(0.42, 2.25, 10.6),
        color: seg % 2 === 0 ? '#788492' : '#6c7785',
        pos: [55.28, 1.9 + seg * 2.38, dz],
      });
    }
  }
  // 2 South (+Z) heavy logistics roll-up doors (west of office annex)
  for (const dx of [-36, -16]) {
    for (let seg = 0; seg < 5; seg++) {
      corrugatedParts.push({
        geom: new THREE.BoxGeometry(9.6, 2.15, 0.42),
        color: seg % 2 === 0 ? '#768290' : '#6a7583',
        pos: [dx, 1.85 + seg * 2.28, 27.72],
      });
    }
  }
  // Rooftop ventilation louver screens
  for (let i = 0; i < 6; i++) {
    const lx = -40 + i * 16;
    corrugatedParts.push({
      geom: new THREE.BoxGeometry(10.5, 1.4, 0.35),
      color: '#5a6674',
      pos: [lx, 24.2, 9.18],
    });
    corrugatedParts.push({
      geom: new THREE.BoxGeometry(10.5, 1.4, 0.35),
      color: '#5a6674',
      pos: [lx, 24.2, -9.18],
    });
  }

  // D) Metal Plate Structural Steel Frame: Vertical I-Beam Ribs, Lintels, Parapets, HVAC & Exhaust Ducts
  const steelParts: ColoredPart[] = [
    // Upper charcoal parapet roofline fascia
    { geom: new THREE.BoxGeometry(111.2, 2.8, 56.2), color: '#394554', pos: [0, 22.1, 0] },
    // Monitor roof cap
    { geom: new THREE.BoxGeometry(93.0, 0.7, 19.0), color: '#465464', pos: [0, 26.15, 0] },
    // Office annex roof fascia overhang
    { geom: new THREE.BoxGeometry(43.2, 1.1, 12.6), color: '#2d3744', pos: [20, 12.6, 31.4] },
  ];

  // Perimeter vertical steel I-beam columns (+Z & -Z walls every 10m)
  for (let ix = -50; ix <= 50; ix += 10) {
    // South (+Z) I-beam (web + outer flange)
    steelParts.push({ geom: new THREE.BoxGeometry(0.36, 21.8, 0.95), color: '#6b7887', pos: [ix, 11.6, 27.85] });
    steelParts.push({ geom: new THREE.BoxGeometry(0.82, 21.8, 0.22), color: '#7b8897', pos: [ix, 11.6, 28.25] });
    // North (-Z) I-beam
    steelParts.push({ geom: new THREE.BoxGeometry(0.36, 21.8, 0.95), color: '#6b7887', pos: [ix, 11.6, -27.85] });
    steelParts.push({ geom: new THREE.BoxGeometry(0.82, 21.8, 0.22), color: '#7b8897', pos: [ix, 11.6, -28.25] });
  }
  // Perimeter vertical steel I-beam columns (+X & -X walls every 11m)
  for (let iz = -22; iz <= 22; iz += 11) {
    steelParts.push({ geom: new THREE.BoxGeometry(0.95, 21.8, 0.36), color: '#6b7887', pos: [-55.35, 11.6, iz] });
    steelParts.push({ geom: new THREE.BoxGeometry(0.22, 21.8, 0.82), color: '#7b8897', pos: [-55.75, 11.6, iz] });
  }
  for (const iz of [-22, -8, 8, 22]) {
    steelParts.push({ geom: new THREE.BoxGeometry(0.95, 21.8, 0.44), color: '#6b7887', pos: [55.35, 11.6, iz] });
    steelParts.push({ geom: new THREE.BoxGeometry(0.22, 21.8, 0.92), color: '#7b8897', pos: [55.75, 11.6, iz] });
  }

  // Heavy overhead steel lintels & side jamb frames for East (+X) hangar doors
  for (const dz of [-15, 0, 15]) {
    steelParts.push({ geom: new THREE.BoxGeometry(1.15, 1.35, 12.2), color: '#394656', pos: [55.55, 15.85, dz] });
    steelParts.push({ geom: new THREE.BoxGeometry(0.85, 15.2, 0.65), color: '#4c5a6a', pos: [55.45, 8.3, dz - 5.6] });
    steelParts.push({ geom: new THREE.BoxGeometry(0.85, 15.2, 0.65), color: '#4c5a6a', pos: [55.45, 8.3, dz + 5.6] });
  }
  // Overhead steel lintels & jamb frames for South (+Z) logistics doors
  for (const dx of [-36, -16]) {
    steelParts.push({ geom: new THREE.BoxGeometry(11.2, 1.25, 1.15), color: '#394656', pos: [dx, 13.0, 27.95] });
    steelParts.push({ geom: new THREE.BoxGeometry(0.6, 12.4, 0.8), color: '#4c5a6a', pos: [dx - 5.1, 6.9, 27.9] });
    steelParts.push({ geom: new THREE.BoxGeometry(0.6, 12.4, 0.8), color: '#4c5a6a', pos: [dx + 5.1, 6.9, 27.9] });
  }

  // Office curtain-wall vertical aluminum mullions & horizontal spandrel transom
  for (let mx = 2; mx <= 38; mx += 4.5) {
    steelParts.push({ geom: new THREE.BoxGeometry(0.24, 9.6, 0.45), color: '#26303d', pos: [mx, 7.1, 36.88] });
  }
  steelParts.push({ geom: new THREE.BoxGeometry(39.2, 0.85, 0.48), color: '#2d3846', pos: [20, 7.15, 36.88] });

  // 10 Rooftop HVAC chiller units, fan shrouds & galvanized exhaust ducts
  for (let i = 0; i < 5; i++) {
    const hx = -40 + i * 20;
    // North roof row chillers + dual cylindrical fan shrouds
    steelParts.push({ geom: new THREE.BoxGeometry(6.8, 2.7, 5.4), color: '#8f9aa6', pos: [hx, 23.75, -18.5] });
    steelParts.push({ geom: new THREE.CylinderGeometry(1.1, 1.1, 0.9, 10), color: '#586472', pos: [hx - 1.5, 25.4, -18.5] });
    steelParts.push({ geom: new THREE.CylinderGeometry(1.1, 1.1, 0.9, 10), color: '#586472', pos: [hx + 1.5, 25.4, -18.5] });
    // Horizontal galvanized exhaust duct running to monitor
    steelParts.push({
      geom: new THREE.CylinderGeometry(0.55, 0.55, 6.5, 8),
      color: '#aeb8c4',
      pos: [hx, 23.4, -12.6],
      rot: [Math.PI / 2, 0, 0],
    });

    // South roof row chillers + vertical exhaust stacks
    steelParts.push({ geom: new THREE.BoxGeometry(6.0, 2.4, 4.8), color: '#85909c', pos: [hx + 3, 23.6, 18.2] });
    steelParts.push({ geom: new THREE.CylinderGeometry(0.5, 0.62, 3.2, 8), color: '#9ca7b4', pos: [hx + 5.2, 25.4, 18.2] });
  }

  // E) Crisp Industrial Safety Markings & Bumper Bollards
  const safetyParts: ColoredPart[] = [
    // Apron perimeter yellow safety striping
    { geom: new THREE.BoxGeometry(124, 0.06, 0.45), color: '#eab308', pos: [0, 0.75, 34.5] },
    { geom: new THREE.BoxGeometry(0.45, 0.06, 68), color: '#eab308', pos: [62.5, 0.75, 0] },
  ];
  for (const dz of [-15, 0, 15]) {
    safetyParts.push({ geom: new THREE.CylinderGeometry(0.22, 0.24, 1.35, 8), color: '#f59e0b', pos: [56.8, 1.4, dz - 5.9] });
    safetyParts.push({ geom: new THREE.CylinderGeometry(0.22, 0.24, 1.35, 8), color: '#f59e0b', pos: [56.8, 1.4, dz + 5.9] });
  }
  for (const dx of [-36, -16]) {
    safetyParts.push({ geom: new THREE.CylinderGeometry(0.22, 0.24, 1.35, 8), color: '#f59e0b', pos: [dx - 5.4, 1.4, 29.2] });
    safetyParts.push({ geom: new THREE.CylinderGeometry(0.22, 0.24, 1.35, 8), color: '#f59e0b', pos: [dx + 5.4, 1.4, 29.2] });
  }

  // F) Architectural Glass Curtain-Wall & Clerestory Window Ribbons
  const glassParts: ColoredPart[] = [
    // Office annex double-height curtain wall (+Z facing Highway 4)
    { geom: new THREE.BoxGeometry(38.4, 3.6, 0.3), color: '#ffffff', pos: [20, 9.6, 36.75] },
    { geom: new THREE.BoxGeometry(38.4, 3.4, 0.3), color: '#ffffff', pos: [20, 4.7, 36.75] },
    // Office annex side return windows (+X & -X)
    { geom: new THREE.BoxGeometry(0.3, 3.4, 8.2), color: '#f4e8d4', pos: [41.12, 9.5, 31.2] },
    { geom: new THREE.BoxGeometry(0.3, 3.4, 8.2), color: '#f4e8d4', pos: [-1.12, 9.5, 31.2] },
    // Clerestory factory bay window ribbons (+Z, +X, -Z)
    { geom: new THREE.BoxGeometry(102, 2.4, 0.28), color: '#ffe7c2', pos: [0, 17.8, 27.68] },
    { geom: new THREE.BoxGeometry(0.28, 2.4, 48), color: '#ffe7c2', pos: [55.18, 17.8, 0] },
    { geom: new THREE.BoxGeometry(102, 2.2, 0.28), color: '#ffe7c2', pos: [0, 17.8, -27.68] },
  ];

  return {
    concrete: mergeColoredParts(concreteParts, 6.0),
    boxCladding: mergeColoredParts(boxCladdingParts, 5.5),
    corrugated: mergeColoredParts(corrugatedParts, 3.5),
    steel: mergeColoredParts(steelParts, 4.5),
    safety: mergeColoredParts(safetyParts, 2.0),
    glass: mergeColoredParts(glassParts, 4.0),
  };
}

/* ============================================================================
 * 2. MEGA BAY (-165, 0, -110) & HIGH BAY (-218, 0, -112) PBR ARCHITECTURAL SKIN
 * Carefully offset to complement StarbaseTerrain.tsx with ZERO z-fighting.
 * High Bay strictly remains at its Highway-4-safe coordinate (-218, -112).
 * ========================================================================== */

function createBayCladdingGeometries() {
  const concreteParts: ColoredPart[] = [
    // Mega Bay concrete apron cap (sits cleanly 0.04m atop terrain's 0.6m base)
    { geom: new THREE.BoxGeometry(70, 0.08, 74), color: '#bfbbb2', pos: [-165, 0.64, -110] },
    // High Bay concrete apron cap (sits cleanly 0.04m atop terrain's 0.56m base)
    { geom: new THREE.BoxGeometry(42, 0.08, 42), color: '#bab6ad', pos: [-218, 0.60, -112] },
  ];

  // Box-Profile Metal Sheet Cladding: Mega Bay exterior walls + High Bay hangar door
  const boxCladdingParts: ColoredPart[] = [
    // Mega Bay West (-X) cladding skin (offset -0.26m from x=-187)
    { geom: new THREE.BoxGeometry(0.28, 102.5, 48.2), color: '#455464', pos: [-187.28, 52.3, -110] },
    // Mega Bay North (-Z) cladding skin (offset -0.26m from z=-134)
    { geom: new THREE.BoxGeometry(44.2, 102.5, 0.28), color: '#455464', pos: [-165, 52.3, -134.28] },
    // Mega Bay South (+Z) cladding panels between window bands (strictly flush behind z=+24.18 strips -> skip central strip overlap by placing side wings & lower skirt)
    { geom: new THREE.BoxGeometry(44.2, 17.5, 0.22), color: '#485768', pos: [-165, 9.6, -85.82] },
    // Mega Bay East (+X) flanking wings outside the 36m glass bay
    { geom: new THREE.BoxGeometry(0.26, 102.5, 5.6), color: '#485768', pos: [-142.78, 52.3, -131.3] },
    { geom: new THREE.BoxGeometry(0.26, 102.5, 5.6), color: '#485768', pos: [-142.78, 52.3, -88.7] },
    // Mega Bay Roof Penthouse cladding wrap
    { geom: new THREE.BoxGeometry(34.5, 5.0, 36.5), color: '#566677', pos: [-165, 106.8, -110] },
  ];

  // Corrugated Iron Cladding: High Bay 4 facades (below y=74.8m Observation Bar!) + Mega Bay segmented Hangar Door
  const corrugatedParts: ColoredPart[] = [
    // High Bay (-218, -112) West (-X), North (-Z), South (+Z) facades (y=0.6..74.8m)
    { geom: new THREE.BoxGeometry(0.24, 73.8, 26.2), color: '#3b4858', pos: [-231.22, 37.6, -112] },
    { geom: new THREE.BoxGeometry(26.2, 73.8, 0.24), color: '#3b4858', pos: [-218, 37.6, -125.22] },
    { geom: new THREE.BoxGeometry(26.2, 73.8, 0.24), color: '#3b4858', pos: [-218, 37.6, -98.78] },
    // High Bay East (+X) flanking cladding beside the 15m bay door
    { geom: new THREE.BoxGeometry(0.24, 73.8, 5.2), color: '#3b4858', pos: [-204.78, 37.6, -122.4] },
    { geom: new THREE.BoxGeometry(0.24, 73.8, 5.2), color: '#3b4858', pos: [-204.78, 37.6, -101.6] },
    // High Bay segmented industrial roll-up door panels on East (+X) lower bay (y=0.6..26m)
    ...Array.from({ length: 8 }, (_, seg) => ({
      geom: new THREE.BoxGeometry(0.38, 2.95, 14.4),
      color: seg % 2 === 0 ? '#657282' : '#5a6675',
      pos: [-204.66, 2.2 + seg * 3.12, -112] as [number, number, number],
    })),
    // Mega Bay massive segmented industrial roll-up hangar door on East (+X) lower bay (y=0.6..28m)
    ...Array.from({ length: 8 }, (_, seg) => ({
      geom: new THREE.BoxGeometry(0.42, 3.15, 24.5),
      color: seg % 2 === 0 ? '#687686' : '#5c6978',
      pos: [-142.58, 2.3 + seg * 3.32, -110] as [number, number, number],
    })),
  ];

  // Structural Steel I-Beam Perimeter Ribs, Overhead Hangar Door Lintels & Rooftop HVAC / Exhaust Units
  const steelParts: ColoredPart[] = [
    // Mega Bay massive overhead steel hangar lintel + jamb columns
    { geom: new THREE.BoxGeometry(1.5, 2.2, 27.6), color: '#3c4959', pos: [-142.2, 29.8, -110] },
    { geom: new THREE.BoxGeometry(1.2, 29.4, 1.2), color: '#516072', pos: [-142.3, 15.3, -123.0] },
    { geom: new THREE.BoxGeometry(1.2, 29.4, 1.2), color: '#516072', pos: [-142.3, 15.3, -97.0] },
    // High Bay overhead steel hangar lintel + jamb columns
    { geom: new THREE.BoxGeometry(1.2, 1.8, 16.6), color: '#3c4959', pos: [-204.3, 27.8, -112] },
    { geom: new THREE.BoxGeometry(0.95, 27.4, 0.95), color: '#516072', pos: [-204.4, 14.3, -119.8] },
    { geom: new THREE.BoxGeometry(0.95, 27.4, 0.95), color: '#516072', pos: [-204.4, 14.3, -104.2] },
  ];

  // Mega Bay West (-X) and North (-Z) perimeter vertical steel I-beam ribs
  for (const dz of [-20, -10, 0, 10, 20]) {
    steelParts.push({ geom: new THREE.BoxGeometry(1.0, 103.5, 0.85), color: '#617080', pos: [-187.55, 52.3, -110 + dz] });
  }
  for (const dx of [-18, -6, 6, 18]) {
    steelParts.push({ geom: new THREE.BoxGeometry(0.85, 103.5, 1.0), color: '#617080', pos: [-165 + dx, 52.3, -134.55] });
  }

  // High Bay West (-X), North (-Z), South (+Z) vertical I-beam ribs
  for (const d of [-10, 0, 10]) {
    steelParts.push({ geom: new THREE.BoxGeometry(0.85, 74.0, 0.75), color: '#5c6b7b', pos: [-231.5, 37.6, -112 + d] });
    steelParts.push({ geom: new THREE.BoxGeometry(0.75, 74.0, 0.85), color: '#5c6b7b', pos: [-218 + d, 37.6, -125.5] });
    steelParts.push({ geom: new THREE.BoxGeometry(0.75, 74.0, 0.85), color: '#5c6b7b', pos: [-218 + d, 37.6, -98.5] });
  }

  // Mega Bay Rooftop HVAC Chillers & Exhaust Ducts (flanking penthouse at y = 104.3m)
  for (const rz of [-128, -92]) {
    for (const rx of [-178, -165, -152]) {
      steelParts.push({ geom: new THREE.BoxGeometry(5.6, 2.5, 4.4), color: '#8c97a4', pos: [rx, 105.6, rz] });
      steelParts.push({ geom: new THREE.CylinderGeometry(0.95, 0.95, 0.8, 10), color: '#53606e', pos: [rx, 107.2, rz] });
    }
  }

  // High Bay Rooftop HVAC Chiller & Ventilation Louver Penthouse (atop y = 82.6m roof)
  steelParts.push({ geom: new THREE.BoxGeometry(10.5, 3.0, 8.6), color: '#788492', pos: [-221, 84.1, -114] });
  steelParts.push({ geom: new THREE.CylinderGeometry(1.1, 1.1, 1.2, 10), color: '#4d5966', pos: [-218, 86.0, -114] });
  steelParts.push({ geom: new THREE.CylinderGeometry(0.55, 0.65, 3.6, 8), color: '#9aa5b2', pos: [-211, 84.4, -108] });

  // Industrial Safety Markings around Mega Bay & High Bay aprons
  const safetyParts: ColoredPart[] = [
    { geom: new THREE.BoxGeometry(0.45, 0.06, 68), color: '#eab308', pos: [-131.5, 0.70, -110] },
    { geom: new THREE.BoxGeometry(66, 0.06, 0.45), color: '#eab308', pos: [-165, 0.70, -74.5] },
    { geom: new THREE.BoxGeometry(38, 0.06, 0.45), color: '#eab308', pos: [-218, 0.66, -92.5] },
    // Door bumper bollards
    { geom: new THREE.CylinderGeometry(0.28, 0.3, 1.5, 8), color: '#f59e0b', pos: [-141.0, 1.4, -123.5] },
    { geom: new THREE.CylinderGeometry(0.28, 0.3, 1.5, 8), color: '#f59e0b', pos: [-141.0, 1.4, -96.5] },
    { geom: new THREE.CylinderGeometry(0.25, 0.28, 1.4, 8), color: '#f59e0b', pos: [-203.2, 1.3, -120.2] },
    { geom: new THREE.CylinderGeometry(0.25, 0.28, 1.4, 8), color: '#f59e0b', pos: [-203.2, 1.3, -103.8] },
  ];

  return {
    concrete: mergeColoredParts(concreteParts, 6.0),
    boxCladding: mergeColoredParts(boxCladdingParts, 6.5),
    corrugated: mergeColoredParts(corrugatedParts, 4.5),
    steel: mergeColoredParts(steelParts, 4.5),
    safety: mergeColoredParts(safetyParts, 2.0),
  };
}

/* ============================================================================
 * 3. ORBITAL TANK FARM (-80, 0, -84) CRYO FARM UPGRADE
 * Cleanly north of Highway 4 (z = -55) with ZERO overlap!
 * Welded metal_plate_02 tank bands, brushed_concrete_03 blast retaining berms,
 * ambient vaporizer fin banks, frost-white manifolds & flare derrick truss!
 * ========================================================================== */

function createTankFarmUpgradeGeometries() {
  // A) Reinforced Concrete Blast Retaining Walls / Containment Berms around pad (-105..-55, -109..-63.6)
  const bermParts: ColoredPart[] = [
    // North blast wall (-Z = -108.4)
    { geom: new THREE.BoxGeometry(50.4, 4.2, 1.5), color: '#b8b4ac', pos: [-80, 2.6, -108.4] },
    { geom: new THREE.BoxGeometry(50.8, 0.45, 2.1), color: '#c4c0b8', pos: [-80, 4.75, -108.4] },
    // West blast wall (-X = -104.4), with vehicle access gap near South-West
    { geom: new THREE.BoxGeometry(1.5, 4.2, 34.0), color: '#b8b4ac', pos: [-104.4, 2.6, -91.5] },
    { geom: new THREE.BoxGeometry(2.1, 0.45, 34.4), color: '#c4c0b8', pos: [-104.4, 4.75, -91.5] },
    // South-East containment berm (cleanly north of Highway 4 shoulder at z = -63.2)
    { geom: new THREE.BoxGeometry(36.0, 3.6, 1.4), color: '#b6b2aa', pos: [-73.0, 2.3, -63.6] },
    { geom: new THREE.BoxGeometry(36.4, 0.4, 1.9), color: '#c4c0b8', pos: [-73.0, 4.2, -63.6] },
    // East blast wall (north of pipe-rack pass-through)
    { geom: new THREE.BoxGeometry(1.4, 3.8, 34.0), color: '#b6b2aa', pos: [-55.6, 2.4, -91.0] },
    // Cryo pump house concrete containment bunker
    { geom: new THREE.BoxGeometry(7.2, 3.2, 6.4), color: '#aea9a0', pos: [-87.5, 2.1, -100.5] },
  ];

  // B) Welded metal_plate_02 Circumferential Stiffener Bands, Ladders, Vaporizer Fin Banks & Flare Derrick
  const metalParts: ColoredPart[] = [];

  const cryoTowers = [
    { x: -68, z: -72, h: 31, r: 4.1 },
    { x: -80, z: -72, h: 31, r: 4.1 },
    { x: -92, z: -72, h: 31, r: 4.1 },
    { x: -68, z: -88, h: 28, r: 3.9 },
    { x: -80, z: -88, h: 28, r: 3.9 },
    { x: -92, z: -88, h: 28, r: 3.9 },
  ];

  for (const t of cryoTowers) {
    // 5 welded circumferential structural band rings slightly proud of tank skin (r + 0.09m)
    const levels = [0.16, 0.34, 0.52, 0.70, 0.88];
    for (const frac of levels) {
      const bandY = 3.5 + t.h * frac;
      metalParts.push({
        geom: new THREE.CylinderGeometry(t.r + 0.09, t.r + 0.09, 0.42, 22, 1, true),
        color: '#bcc5ce',
        pos: [t.x, bandY, t.z],
      });
    }
    // Top maintenance catwalk ring railing collar
    metalParts.push({
      geom: new THREE.TorusGeometry(t.r + 0.25, 0.14, 6, 22),
      color: '#8894a2',
      pos: [t.x, 3.5 + t.h, t.z],
      rot: [Math.PI / 2, 0, 0],
    });
    // Vertical steel maintenance ladder along +Z face
    metalParts.push({
      geom: new THREE.BoxGeometry(0.65, t.h, 0.28),
      color: '#6b7785',
      pos: [t.x, 3.5 + t.h * 0.5, t.z + t.r + 0.24],
    });
  }

  // Ambient Cryogenic Vaporizer Fin Banks (characteristic tall finned aluminum heat-exchanger towers!)
  const vaporizerBanks: Array<{ cx: number; cz: number; cols: number; rows: number }> = [
    { cx: -100.5, cz: -79.5, cols: 2, rows: 5 },
    { cx: -59.5, cz: -80.0, cols: 2, rows: 5 },
  ];
  for (const bank of vaporizerBanks) {
    // Steel skid frame base
    metalParts.push({
      geom: new THREE.BoxGeometry(bank.cols * 2.1 + 1.0, 0.7, bank.rows * 2.2 + 1.0),
      color: '#6a7684',
      pos: [bank.cx, 0.85, bank.cz],
    });
    for (let c = 0; c < bank.cols; c++) {
      for (let r = 0; r < bank.rows; r++) {
        const vx = bank.cx + (c - (bank.cols - 1) * 0.5) * 2.0;
        const vz = bank.cz + (r - (bank.rows - 1) * 0.5) * 2.1;
        // Core vertical vaporizer tube + cruciform extruded aluminum radiator fins
        metalParts.push({ geom: new THREE.CylinderGeometry(0.24, 0.24, 12.2, 8), color: '#d8e0e8', pos: [vx, 7.2, vz] });
        metalParts.push({ geom: new THREE.BoxGeometry(1.15, 11.4, 0.08), color: '#ced8e2', pos: [vx, 7.2, vz] });
        metalParts.push({ geom: new THREE.BoxGeometry(0.08, 11.4, 1.15), color: '#ced8e2', pos: [vx, 7.2, vz] });
        metalParts.push({
          geom: new THREE.BoxGeometry(1.02, 11.4, 0.08),
          color: '#c4cfd9',
          pos: [vx, 7.2, vz],
          rot: [0, Math.PI / 4, 0],
        });
        metalParts.push({
          geom: new THREE.BoxGeometry(1.02, 11.4, 0.08),
          color: '#c4cfd9',
          pos: [vx, 7.2, vz],
          rot: [0, -Math.PI / 4, 0],
        });
      }
    }
    // Overhead collector header frame
    metalParts.push({
      geom: new THREE.BoxGeometry(bank.cols * 2.0 + 0.6, 0.45, bank.rows * 2.1 + 0.4),
      color: '#9aa6b4',
      pos: [bank.cx, 13.4, bank.cz],
    });
  }

  // Flare Stack 3-Legged Steel Lattice Derrick wrapping (-98, 0, -104) cleanly outside pipe radius
  const flareCenter = new THREE.Vector3(-98, 0.5, -104);
  const derrickLevels = 9;
  const derrickHeight = 30.8;
  const getDerrickLeg = (lvl: number, legIdx: number) => {
    const frac = lvl / derrickLevels;
    const rad = THREE.MathUtils.lerp(1.9, 0.88, frac);
    const ang = (legIdx / 3) * Math.PI * 2 + Math.PI / 6;
    return new THREE.Vector3(
      flareCenter.x + Math.cos(ang) * rad,
      flareCenter.y + frac * derrickHeight,
      flareCenter.z + Math.sin(ang) * rad,
    );
  };
  for (let l = 0; l < derrickLevels; l++) {
    for (let leg = 0; leg < 3; leg++) {
      const nextLeg = (leg + 1) % 3;
      const p0 = getDerrickLeg(l, leg);
      const p1 = getDerrickLeg(l + 1, leg);
      const q0 = getDerrickLeg(l, nextLeg);
      const q1 = getDerrickLeg(l + 1, nextLeg);
      addStrutPart(metalParts, p0, p1, 0.11, '#7a8796', 6);
      addStrutPart(metalParts, p1, q1, 0.065, '#8c99a8', 5);
      addStrutPart(metalParts, p0, q1, 0.055, '#687482', 5);
    }
  }
  // Flare tip burner shroud crown
  metalParts.push({
    geom: new THREE.CylinderGeometry(0.55, 0.42, 1.4, 12, 1, true),
    color: '#46515e',
    pos: [-98, 31.6, -104],
  });

  // C) Frost-White Insulated Cryogenic Downcomer Pipes & Manifold Elbows
  const frostPipeParts: ColoredPart[] = [];
  for (const t of cryoTowers) {
    // Vertical frost-white downcomer along -X side of each tank
    frostPipeParts.push({
      geom: new THREE.CylinderGeometry(0.36, 0.36, t.h * 0.72, 10),
      color: '#f2f8ff',
      pos: [t.x - t.r - 0.55, 3.2 + t.h * 0.36, t.z],
    });
    // 90-degree manifold elbow joints (top tap + bottom header elbow)
    frostPipeParts.push({
      geom: new THREE.SphereGeometry(0.46, 10, 8),
      color: '#eaf4ff',
      pos: [t.x - t.r - 0.55, 3.2 + t.h * 0.72, t.z],
    });
    frostPipeParts.push({
      geom: new THREE.SphereGeometry(0.48, 10, 8),
      color: '#eaf4ff',
      pos: [t.x - t.r - 0.55, 3.2, t.z],
    });
    // Horizontal manifold stub connecting downcomer into tank base
    frostPipeParts.push({
      geom: new THREE.CylinderGeometry(0.34, 0.34, 1.1, 10),
      color: '#f2f8ff',
      pos: [t.x - t.r - 0.1, 3.2, t.z],
      rot: [0, 0, Math.PI / 2],
    });
  }
  // Cross-farm frosted header manifold connecting tanks to subcoolers & vaporizers
  frostPipeParts.push({
    geom: new THREE.CylinderGeometry(0.42, 0.42, 34, 12),
    color: '#eef6ff',
    pos: [-80, 3.2, -80.2],
    rot: [0, 0, Math.PI / 2],
  });
  frostPipeParts.push({
    geom: new THREE.CylinderGeometry(0.42, 0.42, 38, 12),
    color: '#eef6ff',
    pos: [-80, 3.2, -95.2],
    rot: [0, 0, Math.PI / 2],
  });
  // Manifold elbow hubs
  for (const ex of [-97, -63]) {
    frostPipeParts.push({ geom: new THREE.SphereGeometry(0.55, 10, 8), color: '#f5faff', pos: [ex, 3.2, -80.2] });
    frostPipeParts.push({ geom: new THREE.SphereGeometry(0.55, 10, 8), color: '#f5faff', pos: [ex, 3.2, -95.2] });
  }

  return {
    berms: mergeColoredParts(bermParts, 5.0),
    metal: mergeColoredParts(metalParts, 3.5),
    frostPipes: mergeColoredParts(frostPipeParts, 2.5),
  };
}

/* ============================================================================
 * 4. CURVED 3D HIGHWAY 4 PBR ASPHALT RIBBON + SHOULDER EDGES & LANE STRIPES
 * Starts cleanly at x = -106 (west of Tank Farm pad) to x = -1250!
 * ========================================================================== */

function createHighway4Geometries() {
  const xStart = -106;
  const xEnd = -1250;
  const segs = 120;
  const halfWidth = 5.8;

  // Main asphalt road ribbon with clean meter-scaled UVs
  const roadPos: number[] = [];
  const roadNorm: number[] = [];
  const roadUv: number[] = [];
  const roadIdx: number[] = [];

  // Road markings: solid white shoulder edge stripes + dashed yellow centerline
  const markingParts: ColoredPart[] = [];
  // Gravel shoulder bevel borders
  const shoulderPos: number[] = [];
  const shoulderNorm: number[] = [];
  const shoulderCol: number[] = [];
  const shoulderIdx: number[] = [];

  let accumLen = 0;
  let prevX = xStart;
  let prevZ = getHighway4Z(xStart);

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = THREE.MathUtils.lerp(xStart, xEnd, t);
    const z = getHighway4Z(x);
    if (i > 0) {
      accumLen += Math.hypot(x - prevX, z - prevZ);
    }
    prevX = x;
    prevZ = z;

    const dzdx = (getHighway4Z(x + 1.5) - getHighway4Z(x - 1.5)) / 3.0;
    const invLen = 1.0 / Math.hypot(1.0, dzdx);
    // Normal perpendicular to road tangent in XZ plane
    const nx = -dzdx * invLen;
    const nz = 1.0 * invLen;

    // 3 vertices across road width (left edge, subtle +0.04m center crown, right edge)
    const yEdge = 0.06;
    const yCrown = 0.11;
    roadPos.push(
      x - nx * halfWidth, yEdge, z - nz * halfWidth,
      x, yCrown, z,
      x + nx * halfWidth, yEdge, z + nz * halfWidth,
    );
    roadNorm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    const uCoord = accumLen / 8.0; // 8m per asphalt tile
    roadUv.push(uCoord, 0.0, uCoord, 0.72, uCoord, 1.44);

    // Left & right gravel shoulder strips
    const shInner = halfWidth;
    const shOuter = halfWidth + 2.4;
    shoulderPos.push(
      x - nx * shOuter, 0.01, z - nz * shOuter,
      x - nx * shInner, yEdge, z - nz * shInner,
      x + nx * shInner, yEdge, z + nz * shInner,
      x + nx * shOuter, 0.01, z + nz * shOuter,
    );
    shoulderNorm.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
    shoulderCol.push(
      0.46, 0.44, 0.39,
      0.56, 0.53, 0.47,
      0.56, 0.53, 0.47,
      0.46, 0.44, 0.39,
    );

    if (i < segs) {
      const r0 = i * 3;
      const r1 = (i + 1) * 3;
      roadIdx.push(r0, r0 + 1, r1, r1, r0 + 1, r1 + 1);
      roadIdx.push(r0 + 1, r0 + 2, r1 + 1, r1 + 1, r0 + 2, r1 + 2);

      const s0 = i * 4;
      const s1 = (i + 1) * 4;
      shoulderIdx.push(s0, s0 + 1, s1, s1, s0 + 1, s1 + 1);
      shoulderIdx.push(s0 + 2, s0 + 3, s1 + 2, s1 + 2, s0 + 3, s1 + 3);
    }
  }

  // Crisp white solid edge lines + dashed yellow center stripes along the curved road
  for (let x = xStart - 4; x > xEnd + 8; x -= 10) {
    const z = getHighway4Z(x);
    const yaw = getHighway4Yaw(x);
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    // Dashed amber-yellow center stripe (4.8m dash every 10m)
    markingParts.push({
      geom: new THREE.BoxGeometry(4.8, 0.025, 0.24),
      color: '#f2be2e',
      pos: [x, 0.125, z],
      rot: [0, yaw, 0],
    });
    // Continuous crisp white shoulder edge stripes (±5.15m)
    for (const side of [-5.15, 5.15]) {
      markingParts.push({
        geom: new THREE.BoxGeometry(10.2, 0.025, 0.18),
        color: '#eef2f6',
        pos: [x + sinY * side, 0.082, z + cosY * side],
        rot: [0, yaw, 0],
      });
    }
  }

  const asphaltGeom = new THREE.BufferGeometry();
  asphaltGeom.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  asphaltGeom.setAttribute('normal', new THREE.Float32BufferAttribute(roadNorm, 3));
  asphaltGeom.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
  asphaltGeom.setIndex(roadIdx);
  asphaltGeom.computeBoundingSphere();

  const shoulderGeom = new THREE.BufferGeometry();
  shoulderGeom.setAttribute('position', new THREE.Float32BufferAttribute(shoulderPos, 3));
  shoulderGeom.setAttribute('normal', new THREE.Float32BufferAttribute(shoulderNorm, 3));
  shoulderGeom.setAttribute('color', new THREE.Float32BufferAttribute(shoulderCol, 3));
  shoulderGeom.setIndex(shoulderIdx);
  shoulderGeom.computeBoundingSphere();

  return {
    asphaltGeom,
    shoulderGeom,
    markingsGeom: mergeColoredParts(markingParts, 4.0),
  };
}

/* ============================================================================
 * 5. LIEBHERR LR 11000 CRAWLER CRANE (~115m) — REAL metal_plate_02 PBR + CAB GLASS
 * ========================================================================== */

function createLR11000CraneGeometries(): {
  steelGeom: THREE.BufferGeometry;
  cabGlassGeom: THREE.BufferGeometry;
  tipPos: [number, number, number];
} {
  const parts: ColoredPart[] = [
    // Dual heavy crawler track frames
    { geom: new THREE.BoxGeometry(15.2, 2.3, 2.5), color: '#2b3138', pos: [0, 1.35, 4.9] },
    { geom: new THREE.BoxGeometry(15.2, 2.3, 2.5), color: '#2b3138', pos: [0, 1.35, -4.9] },
    // Track end drive sprockets & idler drums (front/rear of both crawlers)
    { geom: new THREE.CylinderGeometry(1.18, 1.18, 2.65, 12), color: '#394048', pos: [7.4, 1.25, 4.9], rot: [Math.PI / 2, 0, 0] },
    { geom: new THREE.CylinderGeometry(1.18, 1.18, 2.65, 12), color: '#394048', pos: [-7.4, 1.25, 4.9], rot: [Math.PI / 2, 0, 0] },
    { geom: new THREE.CylinderGeometry(1.18, 1.18, 2.65, 12), color: '#394048', pos: [7.4, 1.25, -4.9], rot: [Math.PI / 2, 0, 0] },
    { geom: new THREE.CylinderGeometry(1.18, 1.18, 2.65, 12), color: '#394048', pos: [-7.4, 1.25, -4.9], rot: [Math.PI / 2, 0, 0] },
    // Heavy carbody cross-beams & slewing ring bearing
    { geom: new THREE.BoxGeometry(9.6, 1.9, 9.8), color: '#3c434d', pos: [0, 2.45, 0] },
    { geom: new THREE.CylinderGeometry(3.55, 3.75, 1.45, 16), color: '#d63326', pos: [0, 3.65, 0] },
    // Upper rotating Liebherr white/red machinery house + rooftop exhaust mufflers
    { geom: new THREE.BoxGeometry(13.2, 3.65, 5.5), color: '#e8edf2', pos: [-2.2, 5.85, 0] },
    { geom: new THREE.BoxGeometry(13.35, 1.25, 5.65), color: '#d63326', pos: [-2.2, 4.55, 0] },
    { geom: new THREE.BoxGeometry(3.6, 0.9, 3.2), color: '#586472', pos: [-5.8, 8.0, 0] },
    // Operator cab body shell (front-right, glass rendered separately)
    { geom: new THREE.BoxGeometry(3.35, 2.9, 2.15), color: '#eef2f6', pos: [4.35, 5.45, 3.65] },
    { geom: new THREE.BoxGeometry(3.5, 0.32, 2.3), color: '#d63326', pos: [4.35, 6.95, 3.65] },
    // Rear derrick suspended steel counterweight slab stack (6 distinct ballast plates!)
    { geom: new THREE.BoxGeometry(6.2, 0.65, 9.0), color: '#2f363f', pos: [-14.8, 1.5, 0] },
  ];

  // Track roller bogies along both crawler frames
  for (let rx = -5.6; rx <= 5.6; rx += 2.24) {
    parts.push({ geom: new THREE.BoxGeometry(1.1, 0.75, 2.72), color: '#1f242a', pos: [rx, 0.42, 4.9] });
    parts.push({ geom: new THREE.BoxGeometry(1.1, 0.75, 2.72), color: '#1f242a', pos: [rx, 0.42, -4.9] });
  }

  // Stacked counterweight steel ballast slabs (left & right stacks on tray)
  for (let slab = 0; slab < 6; slab++) {
    const sy = 2.18 + slab * 0.68;
    const shade = slab % 2 === 0 ? '#4b5563' : '#3d4652';
    parts.push({ geom: new THREE.BoxGeometry(5.6, 0.58, 3.8), color: shade, pos: [-14.8, sy, -2.3] });
    parts.push({ geom: new THREE.BoxGeometry(5.6, 0.58, 3.8), color: shade, pos: [-14.8, sy, 2.3] });
  }
  parts.push({ geom: new THREE.BoxGeometry(5.9, 0.55, 8.9), color: '#d63326', pos: [-14.8, 6.25, 0] });

  // Main 115m Lattice Boom angled at 75.5 deg toward +X
  const boomLength = 115;
  const boomAngle = THREE.MathUtils.degToRad(75.5);
  const boomDir = new THREE.Vector3(Math.cos(boomAngle), Math.sin(boomAngle), 0);
  const boomPerp = new THREE.Vector3(-Math.sin(boomAngle), Math.cos(boomAngle), 0);
  const pivot = new THREE.Vector3(2.4, 6.2, 0);

  const sections = 14;
  const secLen = boomLength / sections;
  const getCorner = (sIdx: number, sx: number, sz: number) => {
    const t = sIdx / sections;
    const halfW = (1.68 - Math.abs(t - 0.35) * 0.65) * 0.96;
    return new THREE.Vector3()
      .copy(pivot)
      .addScaledVector(boomDir, sIdx * secLen)
      .addScaledVector(boomPerp, sx * halfW)
      .add(new THREE.Vector3(0, 0, sz * halfW));
  };

  for (let s = 0; s < sections; s++) {
    const col = s % 2 === 0 ? '#d63326' : '#eef2f6';
    const c00 = getCorner(s, -1, -1);
    const c01 = getCorner(s, -1, 1);
    const c10 = getCorner(s, 1, -1);
    const c11 = getCorner(s, 1, 1);

    const n00 = getCorner(s + 1, -1, -1);
    const n01 = getCorner(s + 1, -1, 1);
    const n10 = getCorner(s + 1, 1, -1);
    const n11 = getCorner(s + 1, 1, 1);

    addStrutPart(parts, c00, n00, 0.21, col);
    addStrutPart(parts, c01, n01, 0.21, col);
    addStrutPart(parts, c10, n10, 0.21, col);
    addStrutPart(parts, c11, n11, 0.21, col);

    addStrutPart(parts, c00, n01, 0.11, col);
    addStrutPart(parts, c10, n11, 0.11, col);
    addStrutPart(parts, c00, n10, 0.11, col);
    addStrutPart(parts, c01, n11, 0.11, col);
    addStrutPart(parts, n00, n01, 0.1, col);
    addStrutPart(parts, n10, n11, 0.1, col);
  }

  // Boom head sheave block + dual wire-rope hoist falls + heavy-lift hook block
  const tipCenter = new THREE.Vector3().copy(pivot).addScaledVector(boomDir, boomLength);
  parts.push({
    geom: new THREE.BoxGeometry(2.7, 2.5, 2.7),
    color: '#d63326',
    pos: [tipCenter.x, tipCenter.y, tipCenter.z],
  });
  const hookY = tipCenter.y - 36;
  addStrutPart(
    parts,
    new THREE.Vector3(tipCenter.x + 0.5, tipCenter.y - 1.0, -0.55),
    new THREE.Vector3(tipCenter.x + 0.5, hookY + 1.8, -0.45),
    0.06,
    '#4b5563',
    5,
  );
  addStrutPart(
    parts,
    new THREE.Vector3(tipCenter.x + 0.5, tipCenter.y - 1.0, 0.55),
    new THREE.Vector3(tipCenter.x + 0.5, hookY + 1.8, 0.45),
    0.06,
    '#4b5563',
    5,
  );
  parts.push({
    geom: new THREE.BoxGeometry(1.5, 2.4, 1.8),
    color: '#eab308',
    pos: [tipCenter.x + 0.5, hookY, 0],
  });
  parts.push({
    geom: new THREE.TorusGeometry(0.65, 0.18, 6, 12, Math.PI * 1.45),
    color: '#2b3036',
    pos: [tipCenter.x + 0.5, hookY - 1.75, 0],
    rot: [0, 0, Math.PI * 0.85],
  });

  // 38m Rear Derrick Mast + guy pendants
  const mastBase = new THREE.Vector3(-1.5, 6.8, 0);
  const mastTip = new THREE.Vector3(-15.5, 42.0, 0);
  addStrutPart(parts, new THREE.Vector3(mastBase.x, mastBase.y, -1.2), new THREE.Vector3(mastTip.x, mastTip.y, -0.7), 0.22, '#eef2f6');
  addStrutPart(parts, new THREE.Vector3(mastBase.x, mastBase.y, 1.2), new THREE.Vector3(mastTip.x, mastTip.y, 0.7), 0.22, '#eef2f6');
  addStrutPart(parts, mastTip, tipCenter, 0.08, '#55606e');
  addStrutPart(parts, mastTip, new THREE.Vector3(-14.8, 6.2, -2.5), 0.08, '#55606e');
  addStrutPart(parts, mastTip, new THREE.Vector3(-14.8, 6.2, 2.5), 0.08, '#55606e');

  // Operator cab tinted glass windshield & side windows
  const cabGlassGeom = mergeColoredParts(
    [
      { geom: new THREE.BoxGeometry(0.18, 1.85, 1.72), color: '#ffffff', pos: [6.04, 5.65, 3.65] },
      { geom: new THREE.BoxGeometry(2.35, 1.65, 0.18), color: '#ffffff', pos: [4.55, 5.65, 4.74] },
      { geom: new THREE.BoxGeometry(2.35, 1.65, 0.18), color: '#ffffff', pos: [4.55, 5.65, 2.56] },
    ],
    2.0,
  );

  return {
    steelGeom: mergeColoredParts(parts, 4.0),
    cabGlassGeom,
    tipPos: [tipCenter.x, tipCenter.y + 1.8, tipCenter.z],
  };
}

/**
 * Highway 4 Utility Pole + Cross-Arm + Streetlight Arm.
 */
function createUtilityPoleGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    { geom: new THREE.CylinderGeometry(0.14, 0.24, 11.7, 7), color: '#6b5e50', pos: [0, 4.65, 0] },
    { geom: new THREE.BoxGeometry(0.18, 0.2, 2.8), color: '#5c5246', pos: [0, 9.6, 0] },
    { geom: new THREE.BoxGeometry(0.12, 0.12, 2.6), color: '#9aa4b0', pos: [0, 10.1, -1.2], rot: [0.18, 0, 0] },
    { geom: new THREE.BoxGeometry(0.42, 0.18, 0.82), color: '#707b87', pos: [0, 10.32, -2.35] },
  ]);
}

/**
 * Multi-part Vehicle Silhouette (pickup / SUV / commuter sedan).
 */
function createVehicleGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    { geom: new THREE.BoxGeometry(4.6, 0.85, 1.95), color: '#ffffff', pos: [0, 0.72, 0] },
    { geom: new THREE.BoxGeometry(2.35, 0.72, 1.72), color: '#273444', pos: [-0.25, 1.45, 0] },
    { geom: new THREE.BoxGeometry(2.15, 0.14, 1.66), color: '#f2f4f7', pos: [-0.25, 1.84, 0] },
    { geom: new THREE.CylinderGeometry(0.38, 0.38, 0.28, 8), color: '#1c2026', pos: [1.45, 0.38, 0.94], rot: [Math.PI / 2, 0, 0] },
    { geom: new THREE.CylinderGeometry(0.38, 0.38, 0.28, 8), color: '#1c2026', pos: [1.45, 0.38, -0.94], rot: [Math.PI / 2, 0, 0] },
    { geom: new THREE.CylinderGeometry(0.38, 0.38, 0.28, 8), color: '#1c2026', pos: [-1.45, 0.38, 0.94], rot: [Math.PI / 2, 0, 0] },
    { geom: new THREE.CylinderGeometry(0.38, 0.38, 0.28, 8), color: '#1c2026', pos: [-1.45, 0.38, -0.94], rot: [Math.PI / 2, 0, 0] },
  ]);
}

/**
 * Dual front headlight lenses (+X bumper) + subtle forward beam cone on road.
 */
function createVehicleHeadlightsGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    { geom: new THREE.BoxGeometry(0.14, 0.22, 0.34), color: '#fff8e8', pos: [2.32, 0.78, 0.64] },
    { geom: new THREE.BoxGeometry(0.14, 0.22, 0.34), color: '#fff8e8', pos: [2.32, 0.78, -0.64] },
  ]);
}

/**
 * Dual rear red taillight lenses (-X bumper).
 */
function createVehicleTaillightsGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    { geom: new THREE.BoxGeometry(0.14, 0.2, 0.36), color: '#ff3b2f', pos: [-2.32, 0.78, 0.64] },
    { geom: new THREE.BoxGeometry(0.14, 0.2, 0.36), color: '#ff3b2f', pos: [-2.32, 0.78, -0.64] },
  ]);
}

/* ============================================================================
 * FEATHERED RADIAL GROUND FLOODLIGHT POOL SHADER (Zero Hard Edges!)
 * ========================================================================== */

const LIGHT_POOL_VERTEX = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    #ifdef USE_INSTANCING
      vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
    #else
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
    #endif
    gl_Position = projectionMatrix * viewMatrix * worldPos;
    #include <logdepthbuf_vertex>
  }
`;

const LIGHT_POOL_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float falloff = exp(-r2 * 3.8) * (1.0 - smoothstep(0.62, 1.0, sqrt(r2)));
    float alpha = falloff * uIntensity;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(uColor * (0.9 + falloff * 0.4), alpha);
    #include <logdepthbuf_fragment>
  }
`;

/* ============================================================================
 * SOFT FEATHERED VOLUMETRIC GAS FLARE SHADER (Animated Upward FBM Turbulence)
 * ========================================================================== */

const FLARE_FLAME_VERTEX = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const FLARE_FLAME_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uTime;
  uniform float uNightBoost;
  uniform sampler2D uNoiseTex;
  varying vec2 vUv;

  void main() {
    // Centered coordinates: x in [-1, 1], y in [0, 1] rising from flare burner nozzle
    float y = vUv.y;
    float x = vUv.x * 2.0 - 1.0;

    // Gentle coastal wind sway bending upper flame tips leeward
    float sway = (sin(uTime * 3.4 + y * 3.0) * 0.12 + 0.09) * y * y;
    float sx = x - sway;

    // Multi-octave upward-advecting FBM turbulence for organic gas tongues
    vec2 uv1 = vec2(sx * 0.42 + 0.5, y * 0.65 - uTime * 0.85);
    vec2 uv2 = vec2(sx * 0.88 + 0.25, y * 1.35 - uTime * 1.55);
    vec2 uv3 = vec2(sx * 1.65 - 0.18, y * 2.20 - uTime * 2.35);
    float n1 = texture2D(uNoiseTex, uv1).r;
    float n2 = texture2D(uNoiseTex, uv2 + vec2((n1 - 0.5) * 0.16, 0.0)).g;
    float n3 = texture2D(uNoiseTex, uv3).b;
    float fbm = n1 * 0.52 + n2 * 0.32 + n3 * 0.16;

    // Organic teardrop flare envelope (narrow at burner lip, billows then tapers to wisps)
    float halfWidth = mix(0.24, 0.44, smoothstep(0.0, 0.26, y)) * (1.0 - smoothstep(0.24, 0.98, y) * 0.86);
    float lateralWarp = (fbm - 0.5) * (0.28 + y * 0.42);
    float radial = abs(sx + lateralWarp) / max(halfWidth, 0.05);

    // Feathered base & wispy dissolving upper tongues
    float baseFade = smoothstep(0.0, 0.09, y);
    float tipFade = 1.0 - smoothstep(0.45, 0.98, y + (0.48 - fbm) * 0.38);
    float body = clamp(exp(-min(radial * radial, 20.0) * 2.35) * baseFade * tipFade, 0.0, 1.0);

    // Soft outer thermal aura (zero hard quad edges!)
    vec2 auraP = vec2(sx * 1.15, (y - 0.34) * 1.35);
    float auraDist = length(auraP);
    float edgeClamp = (1.0 - smoothstep(0.75, 1.0, abs(x))) * smoothstep(0.0, 0.08, y) * (1.0 - smoothstep(0.86, 1.0, y));
    float aura = clamp(exp(-min(auraDist * auraDist, 20.0) * 4.5) * (0.22 + 0.16 * uNightBoost) * edgeClamp, 0.0, 1.0);

    // Incandescent blackbody ramp: white-yellow core -> vivid orange -> deep amber-red tip
    float heat = clamp(body * (1.28 - y * 0.62) + (fbm - 0.45) * 0.25 * body, 0.0, 1.0);
    vec3 colTip = vec3(1.55, 0.30, 0.04);
    vec3 colMid = vec3(2.65, 0.96, 0.16);
    vec3 colCore = vec3(3.60, 2.85, 1.45);
    vec3 flameCol = mix(colTip, colMid, smoothstep(0.12, 0.52, heat));
    flameCol = mix(flameCol, colCore, smoothstep(0.55, 0.92, heat));

    vec3 auraCol = vec3(1.85, 0.58, 0.12);
    vec3 finalCol = clamp(flameCol * body + auraCol * aura, vec3(0.0), vec3(4.0));
    float alpha = clamp((body * 0.96 + aura) * edgeClamp, 0.0, 1.0);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(finalCol, alpha);
    #include <logdepthbuf_fragment>
  }
`;

/* ============================================================================
 * MAIN COMPONENT: StarbaseProps (Photoreal Poly Haven PBR + Instanced 60 FPS)
 * ========================================================================== */

interface VehiclePlacement {
  x: number;
  z: number;
  y: number;
  yaw: number;
  scale: [number, number, number];
  color: string;
  commuterSpeed: number;
  laneOffset: number;
}

export const StarbaseProps: React.FC<StarbasePropsComponentProps> = ({ timeOfDay }) => {
  const palmTrunkRef = useRef<THREE.InstancedMesh>(null);
  const palmCrownRef = useRef<THREE.InstancedMesh>(null);
  const shrubRef = useRef<THREE.InstancedMesh>(null);
  const utilityPoleRef = useRef<THREE.InstancedMesh>(null);
  const streetlightRef = useRef<THREE.InstancedMesh>(null);
  const streetlightPoolRef = useRef<THREE.InstancedMesh>(null);
  const vehicleRef = useRef<THREE.InstancedMesh>(null);
  const headlightRef = useRef<THREE.InstancedMesh>(null);
  const taillightRef = useRef<THREE.InstancedMesh>(null);
  const headlightBeamRef = useRef<THREE.InstancedMesh>(null);

  const starfactoryGlassMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const craneGlassMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const streetlightMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const headlightMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const taillightMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const craneBeaconMatRef = useRef<THREE.MeshBasicMaterial>(null);

  // Animated Volumetric Flare Flame Billboard & Dynamic Glow refs
  const pilotFlameRef = useRef<THREE.Mesh>(null);
  const pilotLightRef = useRef<THREE.PointLight>(null);

  const windTimeUniform = useRef({ value: 0 });

  // Soft feathered volumetric gas flare ShaderMaterial
  const flareFlameMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: FLARE_FLAME_VERTEX,
        fragmentShader: FLARE_FLAME_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uNightBoost: { value: 0.0 },
          uNoiseTex: { value: getSeamlessNoiseTexture() },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );

  // Shared cached Poly Haven PBR texture sets (zero duplicate GPU image uploads)
  const pbr = useMemo(
    () => ({
      boxCladding: getRealPBRTextures('box_profile_metal_sheet', 1, 1),
      corrugated: getRealPBRTextures('corrugated_iron_02', 1, 1),
      concrete: getRealPBRTextures('brushed_concrete_03', 1, 1),
      metalPlate: getRealPBRTextures('metal_plate_02', 1, 1),
      asphalt: getRealPBRTextures('aerial_asphalt_01', 1, 1),
    }),
    [],
  );

  // Soft feathered warm ground light pool shaders (streetlights, factory aprons, headlight cones)
  const streetPoolMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: LIGHT_POOL_VERTEX,
        fragmentShader: LIGHT_POOL_FRAGMENT,
        uniforms: {
          uColor: { value: new THREE.Color('#ffca7a') },
          uIntensity: { value: 0.0 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    [],
  );

  const factoryPoolMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: LIGHT_POOL_VERTEX,
        fragmentShader: LIGHT_POOL_FRAGMENT,
        uniforms: {
          uColor: { value: new THREE.Color('#ffd08a') },
          uIntensity: { value: 0.0 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    [],
  );

  const headlightBeamMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: LIGHT_POOL_VERTEX,
        fragmentShader: LIGHT_POOL_FRAGMENT,
        uniforms: {
          uColor: { value: new THREE.Color('#fff5dc') },
          uIntensity: { value: 0.0 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    [],
  );

  // Procedural geometries (created once, disposed on unmount)
  const geometries = useMemo(() => {
    const palmTrunk = createPalmTrunkGeometry();
    const palmCrown = createPalmCrownGeometry();
    const shrub = createCoastalShrubGeometry();
    const starfactory = createStarfactoryGeometries();
    const bays = createBayCladdingGeometries();
    const tankFarm = createTankFarmUpgradeGeometries();
    const highway4 = createHighway4Geometries();
    const lr11000 = createLR11000CraneGeometries();
    const utilityPole = createUtilityPoleGeometry();
    const vehicle = createVehicleGeometry();
    const headlights = createVehicleHeadlightsGeometry();
    const taillights = createVehicleTaillightsGeometry();
    const poolPlane = new THREE.PlaneGeometry(1, 1);
    poolPlane.rotateX(-Math.PI / 2);

    return {
      palmTrunk,
      palmCrown,
      shrub,
      starfactory,
      bays,
      tankFarm,
      highway4,
      craneSteel: lr11000.steelGeom,
      craneCabGlass: lr11000.cabGlassGeom,
      craneTipPos: lr11000.tipPos,
      utilityPole,
      vehicle,
      headlights,
      taillights,
      poolPlane,
    };
  }, []);

  // Palm crown material with lightweight GPU vertex wind sway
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
      geometries.starfactory.concrete.dispose();
      geometries.starfactory.boxCladding.dispose();
      geometries.starfactory.corrugated.dispose();
      geometries.starfactory.steel.dispose();
      geometries.starfactory.safety.dispose();
      geometries.starfactory.glass.dispose();
      geometries.bays.concrete.dispose();
      geometries.bays.boxCladding.dispose();
      geometries.bays.corrugated.dispose();
      geometries.bays.steel.dispose();
      geometries.bays.safety.dispose();
      geometries.tankFarm.berms.dispose();
      geometries.tankFarm.metal.dispose();
      geometries.tankFarm.frostPipes.dispose();
      geometries.highway4.asphaltGeom.dispose();
      geometries.highway4.shoulderGeom.dispose();
      geometries.highway4.markingsGeom.dispose();
      geometries.craneSteel.dispose();
      geometries.craneCabGlass.dispose();
      geometries.utilityPole.dispose();
      geometries.vehicle.dispose();
      geometries.headlights.dispose();
      geometries.taillights.dispose();
      geometries.poolPlane.dispose();
      palmCrownMat.dispose();
      streetPoolMat.dispose();
      factoryPoolMat.dispose();
      headlightBeamMat.dispose();
      flareFlameMat.dispose();
    };
  }, [geometries, palmCrownMat, streetPoolMat, factoryPoolMat, headlightBeamMat, flareFlameMat]);

  // Exact deterministic dry-land placement for sparse coastal palms, shrubs, Highway 4 poles & vehicles
  // NOTE: Zero residential village houses (explicitly removed by user).
  const placements = useMemo(() => {
    const sampleTerrain = createTerrainSampler();

    let seed = 42071;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const isClearOfStructures = (x: number, z: number, extraPad = 0): boolean => {
      if (Math.hypot(x, z) < 108 + extraPad) return false;
      if (Math.hypot(x + 80, z + 84) < 46 + extraPad) return false;
      if (Math.hypot(x + 98, z + 104) < 16 + extraPad) return false;
      if (Math.hypot(x + 135, z + 82) < 30 + extraPad) return false;
      if (Math.hypot(x + 165, z + 110) < 52 + extraPad) return false;
      if (Math.hypot(x + 218, z + 112) < 34 + extraPad) return false;
      if (Math.hypot(x + 256, z + 112) < 22 + extraPad) return false;
      if (Math.abs(x + 320) < 68 + extraPad && Math.abs(z + 135) < 44 + extraPad) return false;
      return true;
    };

    // 1) 28 Sparse Coastal Palm Trees (natural distant coastal clusters, strictly clear of factories)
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
        x = -240 - rand() * 440;
        const side = rand() > 0.5 ? 1 : -1;
        z = getHighway4Z(x) + side * (22 + rand() * 45);
      } else {
        const ang = rand() * Math.PI * 2;
        const r = 210 + rand() * 380;
        x = Math.cos(ang) * r;
        z = Math.sin(ang) * r;
      }

      if (!isClearOfStructures(x, z, 42)) continue;
      const sample = sampleTerrain(x, z);
      if (sample.signedShore > -52) continue;
      if (sample.lagoonRaw > 0.45) continue;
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

    // 2) 140 Sparse Texas Coastal Shrubs / Mesquite Bushes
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
      const sample = sampleTerrain(x, z);
      if (sample.signedShore > -38) continue;
      if (sample.lagoonRaw > 0.46) continue;
      if (x < -30 && Math.abs(z - sample.roadZ) < 15) continue;

      const baseS = 1.05 + rand() * 1.85;
      shrubs.push({
        x,
        y: sample.y - 0.18,
        z,
        scale: [
          baseS * (0.9 + rand() * 0.45),
          baseS * (0.72 + rand() * 0.42),
          baseS * (0.9 + rand() * 0.45),
        ],
        rotY: rand() * Math.PI * 2,
        color: shrubPalette[shrubs.length % shrubPalette.length],
      });
    }

    // 3) 28 Highway 4 Utility Poles & Streetlights (X = -112..-868 every 28m, cleanly clear of Tank Farm)
    const poles: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    for (let i = 0; i < 28; i++) {
      const x = -112 - i * 28;
      const roadZ = getHighway4Z(x);
      const z = roadZ + 10.6;
      const sample = sampleTerrain(x, z);
      poles.push({
        x,
        y: sample.y,
        z,
        yaw: getHighway4Yaw(x),
      });
    }

    // 4) 16 Highway 4 Commuter & Starfactory Parked Vehicles
    const carPalette = ['#e8ecef', '#b8c0c8', '#3c4b5c', '#2e333a', '#8c3c34', '#c9bfa8', '#52687a'];
    const vehicles: VehiclePlacement[] = [];

    // 10 cruising commuter vehicles along Highway 4 (X = -112..-760)
    for (let i = 0; i < 10; i++) {
      const eastbound = i % 2 === 0;
      const laneOffset = eastbound ? 2.55 : -2.55;
      const x = -120 - i * 60 - rand() * 18;
      const z = getHighway4Z(x) + laneOffset;
      const yaw = getHighway4Yaw(x) + (eastbound ? 0 : Math.PI);
      const isTruck = i % 3 === 0;
      vehicles.push({
        x,
        y: 0.11,
        z,
        yaw,
        scale: isTruck ? [1.22, 1.15, 1.08] : [0.96, 0.94, 0.96],
        color: carPalette[i % carPalette.length],
        commuterSpeed: eastbound ? 11.5 + (i % 3) * 3.0 : -(12.5 + (i % 3) * 2.5),
        laneOffset,
      });
    }

    // 6 parked engineering vehicles at Starfactory front lot
    for (let i = 0; i < 6; i++) {
      const x = -286 - i * 8.5;
      const z = -96;
      vehicles.push({
        x,
        y: 0.72,
        z,
        yaw: Math.PI / 2,
        scale: [1.02, 1.0, 1.0],
        color: carPalette[(i + 2) % carPalette.length],
        commuterSpeed: 0,
        laneOffset: 0,
      });
    }

    return { palms, shrubs, poles, vehicles };
  }, []);

  // Static factory night floodlight ground pools (Mega Bay, High Bay, Starfactory bays)
  const factoryFloodPools = useMemo(
    () => [
      // Starfactory East hangar doors & South office annex
      { pos: [-259, 0.78, -150] as [number, number, number], size: [26, 22] as [number, number] },
      { pos: [-259, 0.78, -135] as [number, number, number], size: [26, 22] as [number, number] },
      { pos: [-259, 0.78, -120] as [number, number, number], size: [26, 22] as [number, number] },
      { pos: [-300, 0.78, -94] as [number, number, number], size: [42, 18] as [number, number] },
      { pos: [-346, 0.78, -102] as [number, number, number], size: [34, 18] as [number, number] },
      // Mega Bay East & South loading apron
      { pos: [-136, 0.72, -110] as [number, number, number], size: [28, 38] as [number, number] },
      { pos: [-165, 0.72, -79] as [number, number, number], size: [36, 22] as [number, number] },
      // High Bay East hangar apron
      { pos: [-199, 0.68, -112] as [number, number, number], size: [22, 26] as [number, number] },
    ],
    [],
  );

  // Populate all static InstancedMeshes once on mount
  useEffect(() => {
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    const trunkMesh = palmTrunkRef.current;
    const crownMesh = palmCrownRef.current;
    if (trunkMesh && crownMesh) {
      placements.palms.forEach((p, i) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.set(p.height, p.height, p.height);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);
        col.set('#ffffff');
        trunkMesh.setColorAt(i, col);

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

    const poleMesh = utilityPoleRef.current;
    const lampMesh = streetlightRef.current;
    const poolMesh = streetlightPoolRef.current;
    if (poleMesh) {
      placements.poles.forEach((p, i) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleMesh.setMatrixAt(i, dummy.matrix);

        const lx = Math.sin(p.yaw) * -2.35;
        const lz = Math.cos(p.yaw) * -2.35;
        if (lampMesh) {
          dummy.position.set(p.x + lx, p.y + 10.18, p.z + lz);
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          lampMesh.setMatrixAt(i, dummy.matrix);
        }
        if (poolMesh) {
          // Soft warm light pool directly over Highway 4 pavement under each streetlight
          const px = p.x + Math.sin(p.yaw) * -6.4;
          const pz = p.z + Math.cos(p.yaw) * -6.4;
          dummy.position.set(px, 0.16, pz);
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.set(19.0, 1.0, 15.5);
          dummy.updateMatrix();
          poolMesh.setMatrixAt(i, dummy.matrix);
        }
      });
      poleMesh.instanceMatrix.needsUpdate = true;
      if (lampMesh) lampMesh.instanceMatrix.needsUpdate = true;
      if (poolMesh) poolMesh.instanceMatrix.needsUpdate = true;
    }

    const vMesh = vehicleRef.current;
    const hlMesh = headlightRef.current;
    const tlMesh = taillightRef.current;
    const beamMesh = headlightBeamRef.current;
    if (vMesh) {
      placements.vehicles.forEach((v, i) => {
        dummy.position.set(v.x, v.y, v.z);
        dummy.rotation.set(0, v.yaw, 0);
        dummy.scale.set(v.scale[0], v.scale[1], v.scale[2]);
        dummy.updateMatrix();
        vMesh.setMatrixAt(i, dummy.matrix);
        if (hlMesh) hlMesh.setMatrixAt(i, dummy.matrix);
        if (tlMesh) tlMesh.setMatrixAt(i, dummy.matrix);
        col.set(v.color);
        vMesh.setColorAt(i, col);

        if (beamMesh) {
          if (v.commuterSpeed !== 0) {
            const fwdX = Math.cos(v.yaw);
            const fwdZ = -Math.sin(v.yaw);
            dummy.position.set(v.x + fwdX * 7.8, 0.15, v.z + fwdZ * 7.8);
            dummy.rotation.set(0, v.yaw, 0);
            dummy.scale.set(12.5, 1.0, 4.2);
          } else {
            dummy.position.set(v.x, -50, v.z);
            dummy.scale.set(0.001, 0.001, 0.001);
          }
          dummy.updateMatrix();
          beamMesh.setMatrixAt(i, dummy.matrix);
        }
      });
      vMesh.instanceMatrix.needsUpdate = true;
      if (vMesh.instanceColor) vMesh.instanceColor.needsUpdate = true;
      if (hlMesh) hlMesh.instanceMatrix.needsUpdate = true;
      if (tlMesh) tlMesh.instanceMatrix.needsUpdate = true;
      if (beamMesh) beamMesh.instanceMatrix.needsUpdate = true;
    }
  }, [placements]);

  const vehicleDummy = useMemo(() => new THREE.Object3D(), []);
  const beamDummy = useMemo(() => new THREE.Object3D(), []);
  const commuterXRef = useRef<Float32Array | null>(null);
  if (!commuterXRef.current) {
    commuterXRef.current = new Float32Array(placements.vehicles.map((v) => v.x));
  }

  useFrame(({ clock, camera }, delta) => {
    const t = clock.getElapsedTime();
    const dt = Math.min(delta, 0.05);

    windTimeUniform.current.value = t;

    const isNight = timeOfDay === 'night';
    const isGolden = timeOfDay === 'golden';

    // 1) Smooth emissive architectural office glass & streetlight glow
    const targetFactoryGlow = isNight ? 2.5 : isGolden ? 1.2 : 0.04;
    const targetCabGlow = isNight ? 1.8 : isGolden ? 0.75 : 0.03;
    const targetLampGlow = isNight ? 3.4 : isGolden ? 1.55 : 0.04;
    const targetHeadlightGlow = isNight ? 4.2 : isGolden ? 2.2 : 0.12;
    const targetTaillightGlow = isNight ? 3.6 : isGolden ? 1.9 : 0.15;

    if (starfactoryGlassMatRef.current) {
      starfactoryGlassMatRef.current.emissiveIntensity = THREE.MathUtils.lerp(
        starfactoryGlassMatRef.current.emissiveIntensity,
        targetFactoryGlow,
        dt * 4.0,
      );
    }
    if (craneGlassMatRef.current) {
      craneGlassMatRef.current.emissiveIntensity = THREE.MathUtils.lerp(
        craneGlassMatRef.current.emissiveIntensity,
        targetCabGlow,
        dt * 4.0,
      );
    }
    if (streetlightMatRef.current) {
      streetlightMatRef.current.emissiveIntensity = THREE.MathUtils.lerp(
        streetlightMatRef.current.emissiveIntensity,
        targetLampGlow,
        dt * 4.0,
      );
    }
    if (headlightMatRef.current) {
      headlightMatRef.current.emissiveIntensity = THREE.MathUtils.lerp(
        headlightMatRef.current.emissiveIntensity,
        targetHeadlightGlow,
        dt * 4.0,
      );
    }
    if (taillightMatRef.current) {
      taillightMatRef.current.emissiveIntensity = THREE.MathUtils.lerp(
        taillightMatRef.current.emissiveIntensity,
        targetTaillightGlow,
        dt * 4.0,
      );
    }

    // 2) Smooth night/sunset ground floodlight & headlight pool opacity
    streetPoolMat.uniforms.uIntensity.value = THREE.MathUtils.lerp(
      streetPoolMat.uniforms.uIntensity.value,
      isNight ? 0.42 : isGolden ? 0.14 : 0.0,
      dt * 4.0,
    );
    factoryPoolMat.uniforms.uIntensity.value = THREE.MathUtils.lerp(
      factoryPoolMat.uniforms.uIntensity.value,
      isNight ? 0.36 : isGolden ? 0.12 : 0.0,
      dt * 4.0,
    );
    headlightBeamMat.uniforms.uIntensity.value = THREE.MathUtils.lerp(
      headlightBeamMat.uniforms.uIntensity.value,
      isNight ? 0.46 : isGolden ? 0.16 : 0.0,
      dt * 4.0,
    );

    // 3) Aviation warning beacon pulse on LR 11000 crane boom tip
    if (craneBeaconMatRef.current) {
      const pulse = 0.55 + 0.45 * Math.sin(t * 3.8);
      craneBeaconMatRef.current.color.setRGB(2.8 * pulse + 0.5, 0.22 * pulse, 0.14 * pulse);
    }

    // 4) Animated volumetric gas Flare Stack flame (cylindrical Y-axis billboard facing camera) & warm light
    const flicker =
      0.88 + 0.12 * Math.sin(t * 14.3) + 0.07 * Math.sin(t * 23.7 + 1.1) + 0.04 * Math.cos(t * 31.2);
    flareFlameMat.uniforms.uTime.value = t;
    flareFlameMat.uniforms.uNightBoost.value = isNight ? 1.0 : isGolden ? 0.45 : 0.0;
    if (pilotFlameRef.current) {
      const dx = camera.position.x - -98;
      const dz = camera.position.z - -104;
      pilotFlameRef.current.rotation.set(0, Math.atan2(dx, dz), 0);
    }
    if (pilotLightRef.current) {
      const baseIntensity = isNight ? 185 : isGolden ? 95 : 14;
      pilotLightRef.current.intensity = baseIntensity * flicker;
    }

    // 5) Highway 4 commuter vehicles + synced headlights, taillights & ground headlight cones
    const vMesh = vehicleRef.current;
    const hlMesh = headlightRef.current;
    const tlMesh = taillightRef.current;
    const beamMesh = headlightBeamRef.current;
    const xs = commuterXRef.current;
    if (vMesh && xs) {
      let dirty = false;
      for (let i = 0; i < placements.vehicles.length; i++) {
        const v = placements.vehicles[i];
        if (v.commuterSpeed === 0) continue;
        let nx = xs[i] + v.commuterSpeed * dt;
        if (nx > -110) nx = -760;
        if (nx < -760) nx = -110;
        xs[i] = nx;

        const nz = getHighway4Z(nx) + v.laneOffset;
        const nyaw = getHighway4Yaw(nx) + (v.commuterSpeed > 0 ? 0 : Math.PI);
        vehicleDummy.position.set(nx, 0.11, nz);
        vehicleDummy.rotation.set(0, nyaw, 0);
        vehicleDummy.scale.set(v.scale[0], v.scale[1], v.scale[2]);
        vehicleDummy.updateMatrix();
        vMesh.setMatrixAt(i, vehicleDummy.matrix);
        if (hlMesh) hlMesh.setMatrixAt(i, vehicleDummy.matrix);
        if (tlMesh) tlMesh.setMatrixAt(i, vehicleDummy.matrix);

        if (beamMesh) {
          const fwdX = Math.cos(nyaw);
          const fwdZ = -Math.sin(nyaw);
          beamDummy.position.set(nx + fwdX * 7.8, 0.15, nz + fwdZ * 7.8);
          beamDummy.rotation.set(0, nyaw, 0);
          beamDummy.scale.set(12.5, 1.0, 4.2);
          beamDummy.updateMatrix();
          beamMesh.setMatrixAt(i, beamDummy.matrix);
        }
        dirty = true;
      }
      if (dirty) {
        vMesh.instanceMatrix.needsUpdate = true;
        if (hlMesh) hlMesh.instanceMatrix.needsUpdate = true;
        if (tlMesh) tlMesh.instanceMatrix.needsUpdate = true;
        if (beamMesh) beamMesh.instanceMatrix.needsUpdate = true;
      }
    }
  });

  const isNightOrGolden = timeOfDay !== 'dawn';

  return (
    <group>
      {/* ===================== 1. SPARSE COASTAL VEGETATION (STRICTLY CLEAR OF FACTORIES) ===================== */}
      <instancedMesh
        ref={palmTrunkRef}
        args={[geometries.palmTrunk, undefined, placements.palms.length]}
        receiveShadow
      >
        <meshStandardMaterial vertexColors roughness={0.9} metalness={0.02} />
      </instancedMesh>

      <instancedMesh
        ref={palmCrownRef}
        args={[geometries.palmCrown, palmCrownMat, placements.palms.length]}
      />

      <instancedMesh
        ref={shrubRef}
        args={[geometries.shrub, undefined, placements.shrubs.length]}
        receiveShadow
      >
        <meshStandardMaterial vertexColors roughness={0.88} metalness={0.02} />
      </instancedMesh>

      {/* ===================== 2. PHOTOREAL STARFACTORY PRODUCTION HALL (-320, 0, -135) ===================== */}
      <group position={[-320, 0, -135]}>
        {/* Brushed Concrete Apron & Lower Wainscot (ground slab only needs receiveShadow) */}
        <mesh geometry={geometries.starfactory.concrete} receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={pbr.concrete?.map}
            normalMap={pbr.concrete?.normalMap}
            normalScale={new THREE.Vector2(0.75, 0.75)}
            roughnessMap={pbr.concrete?.roughnessMap}
            aoMap={pbr.concrete?.aoMap}
            aoMapIntensity={0.85}
            roughness={0.92}
            metalness={0.04}
          />
        </mesh>

        {/* Box-Profile Metal Sheet Main Cladding Walls */}
        <mesh geometry={geometries.starfactory.boxCladding} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={pbr.boxCladding?.map}
            normalMap={pbr.boxCladding?.normalMap}
            normalScale={new THREE.Vector2(0.95, 0.95)}
            roughnessMap={pbr.boxCladding?.roughnessMap}
            aoMap={pbr.boxCladding?.aoMap}
            aoMapIntensity={0.9}
            roughness={0.62}
            metalness={0.55}
          />
        </mesh>

        {/* Corrugated Iron Segmented Hangar Roll-Up Doors & Louvers */}
        <mesh geometry={geometries.starfactory.corrugated} receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={pbr.corrugated?.map}
            normalMap={pbr.corrugated?.normalMap}
            normalScale={new THREE.Vector2(1.05, 1.05)}
            roughnessMap={pbr.corrugated?.roughnessMap}
            aoMap={pbr.corrugated?.aoMap}
            aoMapIntensity={0.9}
            roughness={0.68}
            metalness={0.52}
          />
        </mesh>

        {/* Metal Plate Structural Steel I-Beam Ribs, Lintels, Parapets & Rooftop HVAC */}
        <mesh geometry={geometries.starfactory.steel} receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={pbr.metalPlate?.map}
            normalMap={pbr.metalPlate?.normalMap}
            normalScale={new THREE.Vector2(0.85, 0.85)}
            roughnessMap={pbr.metalPlate?.roughnessMap}
            aoMap={pbr.metalPlate?.aoMap}
            aoMapIntensity={0.85}
            roughness={0.58}
            metalness={0.68}
          />
        </mesh>

        {/* Safety Lane Markings & Door Bollards */}
        <mesh geometry={geometries.starfactory.safety} receiveShadow>
          <meshStandardMaterial vertexColors roughness={0.55} metalness={0.12} />
        </mesh>

        {/* Architectural Glass Curtain-Wall & Clerestory Windows (Sky-Reflective by Day, Warm Glow at Sunset/Night) */}
        <mesh geometry={geometries.starfactory.glass}>
          <meshStandardMaterial
            ref={starfactoryGlassMatRef}
            color="#1c334a"
            emissive="#ffbd62"
            emissiveIntensity={timeOfDay === 'night' ? 2.5 : timeOfDay === 'golden' ? 1.2 : 0.04}
            roughness={0.08}
            metalness={0.9}
            envMapIntensity={1.55}
          />
        </mesh>
      </group>

      {/* ===================== 3. MEGA BAY (-165, -110) & HIGH BAY (-218, -112) PBR ARCHITECTURAL SKINS ===================== */}
      <group>
        <mesh geometry={geometries.bays.concrete} receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={pbr.concrete?.map}
            normalMap={pbr.concrete?.normalMap}
            normalScale={new THREE.Vector2(0.7, 0.7)}
            roughnessMap={pbr.concrete?.roughnessMap}
            aoMap={pbr.concrete?.aoMap}
            aoMapIntensity={0.82}
            roughness={0.92}
            metalness={0.04}
          />
        </mesh>
        <mesh geometry={geometries.bays.boxCladding} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={pbr.boxCladding?.map}
            normalMap={pbr.boxCladding?.normalMap}
            normalScale={new THREE.Vector2(1.0, 1.0)}
            roughnessMap={pbr.boxCladding?.roughnessMap}
            aoMap={pbr.boxCladding?.aoMap}
            aoMapIntensity={0.92}
            roughness={0.64}
            metalness={0.56}
          />
        </mesh>
        <mesh geometry={geometries.bays.corrugated} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={pbr.corrugated?.map}
            normalMap={pbr.corrugated?.normalMap}
            normalScale={new THREE.Vector2(1.05, 1.05)}
            roughnessMap={pbr.corrugated?.roughnessMap}
            aoMap={pbr.corrugated?.aoMap}
            aoMapIntensity={0.92}
            roughness={0.66}
            metalness={0.54}
          />
        </mesh>
        <mesh geometry={geometries.bays.steel} receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={pbr.metalPlate?.map}
            normalMap={pbr.metalPlate?.normalMap}
            normalScale={new THREE.Vector2(0.85, 0.85)}
            roughnessMap={pbr.metalPlate?.roughnessMap}
            aoMap={pbr.metalPlate?.aoMap}
            aoMapIntensity={0.85}
            roughness={0.56}
            metalness={0.68}
          />
        </mesh>
        <mesh geometry={geometries.bays.safety} receiveShadow>
          <meshStandardMaterial vertexColors roughness={0.52} metalness={0.12} />
        </mesh>
      </group>

      {/* Subtle Warm Industrial Floodlight Pools around Mega Bay, High Bay & Starfactory at Dusk/Night */}
      {isNightOrGolden &&
        factoryFloodPools.map((pool, idx) => (
          <mesh
            key={`fac-pool-${idx}`}
            geometry={geometries.poolPlane}
            material={factoryPoolMat}
            position={pool.pos}
            scale={[pool.size[0], 1, pool.size[1]]}
          />
        ))}

      {/* ===================== 4. ORBITAL TANK FARM CRYO UPGRADE (-80, 0, -84) ===================== */}
      <group>
        {/* Reinforced Concrete Blast Retaining Walls / Containment Berms */}
        <mesh geometry={geometries.tankFarm.berms} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={pbr.concrete?.map}
            normalMap={pbr.concrete?.normalMap}
            normalScale={new THREE.Vector2(0.85, 0.85)}
            roughnessMap={pbr.concrete?.roughnessMap}
            aoMap={pbr.concrete?.aoMap}
            aoMapIntensity={0.9}
            roughness={0.92}
            metalness={0.04}
          />
        </mesh>

        {/* Welded Metal Plate Circumferential Tank Bands, Ambient Vaporizer Fin Banks & Flare Derrick */}
        <mesh geometry={geometries.tankFarm.metal} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={pbr.metalPlate?.map}
            normalMap={pbr.metalPlate?.normalMap}
            normalScale={new THREE.Vector2(0.9, 0.9)}
            roughnessMap={pbr.metalPlate?.roughnessMap}
            aoMap={pbr.metalPlate?.aoMap}
            aoMapIntensity={0.85}
            roughness={0.48}
            metalness={0.72}
          />
        </mesh>

        {/* Frost-White Insulated Cryogenic Downcomer Pipes & Manifold Elbows (thin piping: receiveShadow only) */}
        <mesh geometry={geometries.tankFarm.frostPipes} receiveShadow>
          <meshStandardMaterial
            vertexColors
            roughness={0.42}
            metalness={0.14}
          />
        </mesh>

        {/* Soft Feathered Animated Volumetric Gas Flare Flame (-98, 32.3, -104) + Dynamic Warm Light */}
        <group position={[-98, 32.3, -104]}>
          <mesh
            ref={pilotFlameRef}
            position={[0, 2.35, 0]}
            material={flareFlameMat}
            renderOrder={3}
          >
            <planeGeometry args={[3.4, 5.2]} />
          </mesh>
          <pointLight
            ref={pilotLightRef}
            position={[0, 2.4, 0]}
            color="#ff9438"
            intensity={timeOfDay === 'night' ? 185 : timeOfDay === 'golden' ? 95 : 14}
            distance={85}
            decay={2.0}
          />
        </group>
      </group>

      {/* ===================== 5. HIGHWAY 4 PHOTOREAL ASPHALT RIBBON, SHOULDERS & LANE STRIPES ===================== */}
      <group>
        <mesh geometry={geometries.highway4.asphaltGeom} receiveShadow>
          <meshStandardMaterial
            map={pbr.asphalt?.map}
            normalMap={pbr.asphalt?.normalMap}
            normalScale={new THREE.Vector2(0.85, 0.85)}
            roughnessMap={pbr.asphalt?.roughnessMap}
            aoMap={pbr.asphalt?.aoMap}
            aoMapIntensity={0.85}
            color="#484e56"
            roughness={0.86}
            metalness={0.04}
            polygonOffset
            polygonOffsetFactor={-1}
            polygonOffsetUnits={-2}
          />
        </mesh>
        <mesh geometry={geometries.highway4.shoulderGeom} receiveShadow>
          <meshStandardMaterial vertexColors roughness={0.95} metalness={0.02} />
        </mesh>
        <mesh geometry={geometries.highway4.markingsGeom} receiveShadow>
          <meshStandardMaterial
            vertexColors
            roughness={0.62}
            metalness={0.04}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-4}
          />
        </mesh>
      </group>

      {/* ===================== 6. LIEBHERR LR 11000 CRAWLER CRANE (-256, 0, -112) ===================== */}
      <group position={[-256, 0, -112]} rotation={[0, 0.35, 0]}>
        <mesh geometry={geometries.craneSteel} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={pbr.metalPlate?.map}
            normalMap={pbr.metalPlate?.normalMap}
            normalScale={new THREE.Vector2(0.85, 0.85)}
            roughnessMap={pbr.metalPlate?.roughnessMap}
            aoMap={pbr.metalPlate?.aoMap}
            aoMapIntensity={0.82}
            roughness={0.5}
            metalness={0.58}
          />
        </mesh>
        <mesh geometry={geometries.craneCabGlass}>
          <meshStandardMaterial
            ref={craneGlassMatRef}
            color="#16293d"
            emissive="#ffca72"
            emissiveIntensity={timeOfDay === 'night' ? 1.8 : timeOfDay === 'golden' ? 0.75 : 0.03}
            roughness={0.08}
            metalness={0.9}
            envMapIntensity={1.5}
          />
        </mesh>
        <mesh position={geometries.craneTipPos}>
          <sphereGeometry args={[0.72, 8, 8]} />
          <meshBasicMaterial ref={craneBeaconMatRef} color={[3.0, 0.24, 0.16]} toneMapped={false} />
        </mesh>
      </group>

      {/* ===================== 7. HIGHWAY 4 UTILITY POLES, STREETLIGHTS & NIGHT GROUND POOLS ===================== */}
      <instancedMesh
        ref={utilityPoleRef}
        args={[geometries.utilityPole, undefined, placements.poles.length]}
      >
        <meshStandardMaterial vertexColors roughness={0.76} metalness={0.22} />
      </instancedMesh>

      <instancedMesh
        ref={streetlightRef}
        args={[undefined, undefined, placements.poles.length]}
      >
        <boxGeometry args={[0.36, 0.14, 0.68]} />
        <meshStandardMaterial
          ref={streetlightMatRef}
          color="#fff4db"
          emissive="#ffcf82"
          emissiveIntensity={timeOfDay === 'night' ? 3.4 : timeOfDay === 'golden' ? 1.55 : 0.04}
          roughness={0.2}
        />
      </instancedMesh>

      <instancedMesh
        ref={streetlightPoolRef}
        args={[geometries.poolPlane, streetPoolMat, placements.poles.length]}
      />

      {/* ===================== 8. HIGHWAY 4 VEHICLES WITH HEADLIGHTS, TAILLIGHTS & NIGHT BEAMS ===================== */}
      <instancedMesh
        ref={vehicleRef}
        args={[geometries.vehicle, undefined, placements.vehicles.length]}
      >
        <meshStandardMaterial vertexColors roughness={0.38} metalness={0.48} />
      </instancedMesh>

      <instancedMesh
        ref={headlightRef}
        args={[geometries.headlights, undefined, placements.vehicles.length]}
      >
        <meshStandardMaterial
          ref={headlightMatRef}
          color="#fff9eb"
          emissive="#fff2cc"
          emissiveIntensity={timeOfDay === 'night' ? 4.2 : timeOfDay === 'golden' ? 2.2 : 0.12}
          roughness={0.15}
          toneMapped={false}
        />
      </instancedMesh>

      <instancedMesh
        ref={taillightRef}
        args={[geometries.taillights, undefined, placements.vehicles.length]}
      >
        <meshStandardMaterial
          ref={taillightMatRef}
          color="#ff3828"
          emissive="#ff2418"
          emissiveIntensity={timeOfDay === 'night' ? 3.6 : timeOfDay === 'golden' ? 1.9 : 0.15}
          roughness={0.18}
          toneMapped={false}
        />
      </instancedMesh>

      <instancedMesh
        ref={headlightBeamRef}
        args={[geometries.poolPlane, headlightBeamMat, placements.vehicles.length]}
      />
    </group>
  );
};

export default StarbaseProps;
