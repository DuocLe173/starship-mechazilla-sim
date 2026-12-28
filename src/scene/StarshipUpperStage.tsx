import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import {
  SIM_CONSTANTS,
  type InspectablePartId,
  type SimSnapshot,
  type VisualOptions,
} from '../sim/types';
import { getLiveSnapshot } from '../store/useSimStore';
import { ShipExhaustFX } from './ExhaustFX';

export interface StarshipUpperStageProps {
  snapshot: SimSnapshot;
  visuals: VisualOptions;
  onSelectPart?: (id: InspectablePartId) => void;
}

const R = SIM_CONSTANTS.SHIP_RADIUS; // 4.5 m
const BARREL_H = 34; // cylindrical section y = 0..34 m
const NOSE_H = 16; // ogive nosecone y = 34..50 m
const SHIP_COM_Y = 20;
const BOOSTER_COM_Y = 26;

function buildOgivePoints(radius: number, height: number, steps = 20): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = t * height;
    const r = radius * Math.pow(1 - Math.pow(t, 1.85), 0.62);
    pts.push(new THREE.Vector2(Math.max(0.01, r), y));
  }
  return pts;
}

/**
 * Generates procedural hexagonal charcoal-black TPS heatshield tile textures
 * (albedo color map + subtle bump map for realistic tile seams).
 */
function createHexTileTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} | null {
  if (typeof document === 'undefined') return null;
  const size = 256;

  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const colCtx = colCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');

  if (!colCtx || !bumpCtx) return null;

  colCtx.fillStyle = '#14171c';
  colCtx.fillRect(0, 0, size, size);
  bumpCtx.fillStyle = '#303030';
  bumpCtx.fillRect(0, 0, size, size);

  const hexR = 12;
  const dx = hexR * 1.5;
  const dy = hexR * Math.sqrt(3);

  const drawHex = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rad: number,
    fill: string,
    stroke: string,
  ) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const vx = cx + Math.cos(a) * rad;
      const vy = cy + Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  };

  let idx = 0;
  for (let col = -1; col < size / dx + 2; col++) {
    for (let row = -1; row < size / dy + 2; row++) {
      const cx = col * dx;
      const cy = row * dy + (col % 2 !== 0 ? dy / 2 : 0);
      const shade = 24 + ((idx * 17) % 10);
      const tileFill = `rgb(${shade}, ${shade + 3}, ${shade + 8})`;
      drawHex(colCtx, cx, cy, hexR - 0.8, tileFill, '#0b0d11');
      drawHex(bumpCtx, cx, cy, hexR - 0.8, '#d4d4d4', '#181818');
      idx++;
    }
  }

  const map = new THREE.CanvasTexture(colCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(5, 10);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(5, 10);
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

/* ============================================================================
 * GLSL SHADERS FOR STARSHIP UPPER STAGE:
 * 1. Soft Feathered Max-Q Airflow Vapor/Heating Shader (replaces ugly white collar!)
 * 2. Vivid Re-entry Bow-Shock Ionized Plasma Shader (#ff6e2e -> #e848c0 -> 0 alpha)
 * ========================================================================== */
const SHIP_GLSL_NOISE = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3D(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 3; i++) {
    v += a * noise3D(p);
    p = p * 2.04 + vec3(9.2, 14.1, 6.7);
    a *= 0.48;
  }
  return v;
}
`;

const SHIP_SHELL_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;

void main() {
  vUv = uv;
  vLocalPos = position;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

// Soft feathered Max-Q supersonic vapor & subtle aerodynamic heating — ZERO hard white collar!
const SHIP_MAXQ_VAPOR_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform float uIntensity;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

${SHIP_GLSL_NOISE}

void main() {
  float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
  // Soft center-weighted Fresnel so outer silhouette fades cleanly to 0.0
  float fresnel = pow(clamp(ndotv, 0.0, 1.0), 1.9);

  float angle = vUv.x * 6.2831853;
  vec2 ring = vec2(cos(angle), sin(angle));

  // Streaming supersonic condensation wisps flowing smoothly down the ogive nosecone
  float wisps = fbm3(vec3(ring * 3.2, vUv.y * 5.0 + uTime * 15.0));
  float flow = smoothstep(0.28, 0.84, wisps);

  // Smooth fade at nose tip (vUv.y = 1) and lower trailing edge (vUv.y = 0)
  float tipFade = smoothstep(1.0, 0.78, vUv.y);
  float baseFade = smoothstep(0.0, 0.36, vUv.y);

  // Delicate translucent vapor-white with faint warm compression tint near nose
  vec3 coolVapor = vec3(0.86, 0.94, 1.08);
  vec3 warmComp  = vec3(1.18, 1.05, 0.88);
  vec3 col = mix(coolVapor, warmComp, smoothstep(0.45, 0.92, vUv.y));

  float alpha = fresnel * tipFade * baseFade * flow * 0.28 * uIntensity;
  if (alpha < 0.004) discard;

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

// Vivid Re-entry Bow-Shock Plasma Shader (#ff6e2e hot orange core -> #e848c0 ionized magenta-pink edge -> 0 alpha)
const SHIP_REENTRY_PLASMA_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform float uPlasma;
uniform float uEdgeFeather;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;

${SHIP_GLSL_NOISE}

void main() {
  float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
  // Soft Fresnel falloff so plasma wraps organically with zero hard edges
  float fresnel = pow(clamp(ndotv, 0.0, 1.0), 1.55);

  // Smooth feathering along circumferential span (vUv.x = 0..1 on half-shell -> 0 at leeward edges)
  float arcMask = uEdgeFeather > 0.5
    ? pow(sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265), 1.35)
    : 1.0;

  // Smooth axial feathering at top & bottom boundaries
  float axialMask = smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.84, vUv.y);

  // High-speed scrolling FBM ionized plasma turbulence sweeping from windward belly toward wake
  vec3 flowCoord = vec3(vLocalPos.x * 0.35 + uTime * 7.5, vLocalPos.y * 0.14, vLocalPos.z * 0.35);
  float fbm = fbm3(flowCoord);
  float fine = noise3D(flowCoord * 2.3 + vec3(uTime * 11.0, 0.0, 0.0));

  // Center of windward heatshield is hottest (#ff6e2e -> white-amber); flanks ionize to vivid magenta-pink (#e848c0)
  float coreHeat = clamp(arcMask * 0.82 + (fbm - 0.42) * 0.55, 0.0, 1.0);

  vec3 colMagenta = vec3(1.85, 0.44, 1.48);  // #e848c0 ionized nitrogen/oxygen plasma edge
  vec3 colOrange  = vec3(2.15, 0.88, 0.32);  // #ff6e2e blazing bow-shock orange
  vec3 colWhite   = vec3(2.45, 1.95, 1.45);  // Superheated stagnation core

  vec3 col = mix(colMagenta, colOrange, smoothstep(0.18, 0.62, coreHeat));
  col = mix(col, colWhite, smoothstep(0.68, 0.96, coreHeat));

  float turbDensity = mix(0.42, 1.28, fbm * 0.65 + fine * 0.35);
  float alpha = fresnel * arcMask * axialMask * turbDensity * 0.78 * uPlasma;

  if (alpha < 0.004) discard;
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

const SPARK_COUNT = 80;

interface SparkSeed {
  zone: 'nose' | 'belly' | 'flap';
  y0: number;
  z0: number;
  x0: number;
  len: number;
  rad: number;
  speed: number;
  phase: number;
  colorHex: '#ffaa44' | '#ffffff' | '#f472b6';
  colorGain: number;
}

export const StarshipUpperStage: React.FC<StarshipUpperStageProps> = ({
  snapshot,
  visuals,
  onSelectPart,
}) => {
  const { ship, booster } = snapshot;

  const sparkMeshRef = useRef<THREE.InstancedMesh>(null);
  const shipRcsRef = useRef<THREE.Group>(null);
  const attachedPosRef = useRef<THREE.Group>(null);
  const attachedRotRef = useRef<THREE.Group>(null);
  const freePosRef = useRef<THREE.Group>(null);
  const freeRotRef = useRef<THREE.Group>(null);
  const sparkDummy = useMemo(() => new THREE.Object3D(), []);
  const sparkColorTmp = useMemo(() => new THREE.Color(), []);
  const hexTextures = useMemo(() => createHexTileTextures(), []);

  const noseGeo = useMemo(() => {
    const pts = buildOgivePoints(R, NOSE_H, 24);
    return new THREE.LatheGeometry(pts, 36);
  }, []);

  const heatshieldNoseGeo = useMemo(() => {
    const pts = buildOgivePoints(R + 0.055, NOSE_H + 0.04, 24);
    return new THREE.LatheGeometry(pts, 24, 0, Math.PI);
  }, []);

  // Soft Max-Q vapor LatheGeometry hugging nosecone & upper barrel smoothly
  const maxQVaporGeo = useMemo(() => {
    const pts: THREE.Vector2[] = [];
    // Upper barrel taper-in (y = -10..0 relative to BARREL_H)
    for (let i = 0; i <= 6; i++) {
      const f = i / 6;
      pts.push(new THREE.Vector2(R + 0.95 - f * 0.35, -10 + f * 10));
    }
    // Ogive nosecone envelope (y = 0..NOSE_H + 1.4)
    const steps = 20;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const y = t * (NOSE_H + 1.4);
      const r = (R + 0.6) * Math.pow(1 - Math.pow(t, 1.85), 0.62);
      pts.push(new THREE.Vector2(Math.max(0.08, r), y));
    }
    return new THREE.LatheGeometry(pts, 36);
  }, []);

  // Bow-shock plasma LatheGeometry wrapping windward nosecone
  const plasmaNoseGeo = useMemo(() => {
    const pts = buildOgivePoints(R + 0.95, NOSE_H + 1.25, 22);
    return new THREE.LatheGeometry(pts, 26, -0.22, Math.PI + 0.44);
  }, []);

  // Custom GLSL Materials
  const maxQVaporMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SHIP_SHELL_VERTEX,
        fragmentShader: SHIP_MAXQ_VAPOR_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 1 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );

  const plasmaShellMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SHIP_SHELL_VERTEX,
        fragmentShader: SHIP_REENTRY_PLASMA_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uPlasma: { value: 0 },
          uEdgeFeather: { value: 1.0 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );

  const plasmaWakeMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SHIP_SHELL_VERTEX,
        fragmentShader: SHIP_REENTRY_PLASMA_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uPlasma: { value: 0 },
          uEdgeFeather: { value: 0.0 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      noseGeo.dispose();
      heatshieldNoseGeo.dispose();
      maxQVaporGeo.dispose();
      plasmaNoseGeo.dispose();
      maxQVaporMat.dispose();
      plasmaShellMat.dispose();
      plasmaWakeMat.dispose();
      hexTextures?.map.dispose();
      hexTextures?.bumpMap.dispose();
    };
  }, [
    noseGeo,
    heatshieldNoseGeo,
    maxQVaporGeo,
    plasmaNoseGeo,
    maxQVaporMat,
    plasmaShellMat,
    plasmaWakeMat,
    hexTextures,
  ]);

  const rVacEngines = useMemo(() => {
    return [0, 1, 2].map((i) => {
      const a = (i / 3) * Math.PI * 2;
      return { x: Math.cos(a) * 2.55, z: Math.sin(a) * 2.55 };
    });
  }, []);

  const rSeaEngines = useMemo(() => {
    return [0, 1, 2].map((i) => {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 3;
      return { x: Math.cos(a) * 1.02, z: Math.sin(a) * 1.02 };
    });
  }, []);

  // 80-particle glowing friction spark & plasma streak shower (nosecone, heatshield belly, flaps)
  const sparkSeeds = useMemo<SparkSeed[]>(() => {
    const palette: Array<{ hex: '#ffaa44' | '#ffffff' | '#f472b6'; gain: number }> = [
      { hex: '#ffaa44', gain: 1.95 },
      { hex: '#ffffff', gain: 2.25 },
      { hex: '#f472b6', gain: 1.9 },
    ];
    return Array.from({ length: SPARK_COUNT }, (_, i) => {
      const mod = i % 10;
      const zone: SparkSeed['zone'] = mod < 3 ? 'nose' : mod < 8 ? 'belly' : 'flap';
      let y0 = 2 + ((i * 3.73) % 32);
      let z0 = (((i * 7) % 19) - 9) * 0.5;
      let x0 = R + 0.35 + (i % 4) * 0.28;

      if (zone === 'nose') {
        const t = ((i * 17) % 100) / 100;
        y0 = BARREL_H + t * (NOSE_H - 0.5);
        const noseR = R * Math.pow(1 - Math.pow(t, 1.85), 0.62);
        const a = (((i * 13) % 11) - 5) * 0.28;
        x0 = Math.cos(a) * (noseR + 0.35);
        z0 = Math.sin(a) * (noseR + 0.35);
      } else if (zone === 'flap') {
        const side = i % 2 === 0 ? 1 : -1;
        const isFwd = i % 4 < 2;
        y0 = isFwd ? 36 + (i % 5) * 1.15 : 2.5 + (i % 9) * 1.25;
        z0 = side * (R + (isFwd ? 1.1 + (i % 3) * 0.85 : 1.6 + (i % 4) * 1.05));
        x0 = 0.55 + (i % 3) * 0.25;
      }

      const pal = palette[i % palette.length];
      return {
        zone,
        y0,
        z0,
        x0,
        len: 2.6 + (i % 6) * 1.45,
        rad: 0.045 + (i % 4) * 0.022,
        speed: 26 + (i % 7) * 5.2,
        phase: (i * 0.6180339) % 1,
        colorHex: pal.hex,
        colorGain: pal.gain,
      };
    });
  }, []);

  useEffect(() => {
    const sMesh = sparkMeshRef.current;
    if (!sMesh) return;
    for (let i = 0; i < SPARK_COUNT; i++) {
      sparkDummy.position.set(0, -999, 0);
      sparkDummy.scale.setScalar(0.0001);
      sparkDummy.updateMatrix();
      sMesh.setMatrixAt(i, sparkDummy.matrix);
      sparkColorTmp.set(sparkSeeds[i].colorHex).multiplyScalar(sparkSeeds[i].colorGain);
      sMesh.setColorAt(i, sparkColorTmp);
    }
    sMesh.instanceMatrix.needsUpdate = true;
    if (sMesh.instanceColor) sMesh.instanceColor.needsUpdate = true;
  }, [sparkDummy, sparkColorTmp, sparkSeeds]);

  const showAscentShock =
    visuals.showExhaustFX && snapshot.phase === 'MAX_Q_SPACE';
  const plasma = THREE.MathUtils.clamp(ship.plasmaIntensity, 0, 1);
  const showReentrySparks = visuals.showExhaustFX && plasma > 0.05;
  const showSparks = showReentrySparks || showAscentShock;

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();

    if (showAscentShock) {
      maxQVaporMat.uniforms.uTime.value = t;
      maxQVaporMat.uniforms.uIntensity.value = THREE.MathUtils.clamp(
        snapshot.atmosphereFactor * 1.35,
        0.2,
        1.0,
      );
    }

    if (plasma > 0.02) {
      plasmaShellMat.uniforms.uTime.value = t;
      plasmaShellMat.uniforms.uPlasma.value = plasma;

      plasmaWakeMat.uniforms.uTime.value = t * 1.1;
      plasmaWakeMat.uniforms.uPlasma.value = plasma * 0.65;
    }

    if (shipRcsRef.current && snapshot.rcsVentIntensity > 0.02) {
      const pulse = 0.86 + Math.sin(t * 26) * 0.14;
      shipRcsRef.current.scale.set(pulse, 1, 0.92 + Math.cos(t * 20) * 0.1);
    }

    // Imperative 60-144 FPS transform sync directly from liveSnapshot (zero React stutter!)
    const liveSnap = getLiveSnapshot();
    if (liveSnap.ship.attachedToBooster) {
      const lb = liveSnap.booster;
      if (attachedPosRef.current) attachedPosRef.current.position.set(lb.pos.x, lb.pos.y, lb.pos.z);
      if (attachedRotRef.current) attachedRotRef.current.rotation.set(lb.roll, 0, lb.pitch);
    } else {
      const ls = liveSnap.ship;
      if (freePosRef.current) freePosRef.current.position.set(ls.pos.x, ls.pos.y, ls.pos.z);
      if (freeRotRef.current) freeRotRef.current.rotation.set(ls.roll, 0, ls.pitch);
    }

    const sMesh = sparkMeshRef.current;
    if (sMesh) {
      if (!showSparks) {
        for (let i = 0; i < SPARK_COUNT; i++) {
          sparkDummy.position.set(0, -999, 0);
          sparkDummy.scale.setScalar(0.0001);
          sparkDummy.updateMatrix();
          sMesh.setMatrixAt(i, sparkDummy.matrix);
        }
        sMesh.instanceMatrix.needsUpdate = true;
      } else if (showReentrySparks) {
        // 80 glowing re-entry friction sparks & plasma streaks streaming rapidly off nosecone, belly, and flaps along -X
        for (let i = 0; i < SPARK_COUNT; i++) {
          const sp = sparkSeeds[i];
          const life = (sp.phase + t * (sp.speed / 22)) % 1;
          const travel = life * (14 + sp.len * 1.4);
          const x = sp.x0 - travel;
          const y = sp.y0 + Math.sin(t * 7 + i) * 0.35 + life * 1.2;
          const z = sp.z0 + Math.sign(sp.z0 || 1) * life * 1.85 + Math.cos(t * 6 + i) * 0.25;
          const env = Math.sin(life * Math.PI);
          const streakLen = sp.len * (0.65 + plasma * 0.85) * Math.max(0.15, env);
          const streakRad = sp.rad * (0.7 + plasma * 0.6) * Math.max(0.12, env);

          sparkDummy.position.set(x, y, z);
          // Orient cylinder along -X airflow with subtle pitch/yaw streak angle
          sparkDummy.rotation.set(0, Math.sign(sp.z0 || 1) * 0.09, Math.PI / 2 - 0.06);
          sparkDummy.scale.set(streakRad, streakLen, streakRad);
          sparkDummy.updateMatrix();
          sMesh.setMatrixAt(i, sparkDummy.matrix);

          sparkColorTmp.set(sp.colorHex).multiplyScalar(sp.colorGain * (0.55 + plasma * 0.65));
          sMesh.setColorAt(i, sparkColorTmp);
        }
        sMesh.instanceMatrix.needsUpdate = true;
        if (sMesh.instanceColor) sMesh.instanceColor.needsUpdate = true;
      } else {
        // Subtle bright supersonic friction streaks during MAX_Q_SPACE streaming down along -Y
        const atmBoost = THREE.MathUtils.clamp(snapshot.atmosphereFactor * 1.25, 0.25, 1.0);
        for (let i = 0; i < SPARK_COUNT; i++) {
          if (i >= 36) {
            sparkDummy.position.set(0, -999, 0);
            sparkDummy.scale.setScalar(0.0001);
            sparkDummy.updateMatrix();
            sMesh.setMatrixAt(i, sparkDummy.matrix);
            continue;
          }
          const sp = sparkSeeds[i];
          const life = (sp.phase + t * 1.95) % 1;
          const angle = (i / 36) * Math.PI * 2 + Math.sin(t * 1.2 + i) * 0.08;
          const ringR = R + 0.55 + life * 1.35;
          const y = BARREL_H + NOSE_H * 0.72 - life * 26;
          const x = Math.cos(angle) * ringR;
          const z = Math.sin(angle) * ringR;
          const env = Math.sin(life * Math.PI);

          sparkDummy.position.set(x, y, z);
          sparkDummy.rotation.set(0, 0, 0);
          sparkDummy.scale.set(
            0.032 * env,
            (2.8 + (i % 4) * 1.1) * env * atmBoost,
            0.032 * env,
          );
          sparkDummy.updateMatrix();
          sMesh.setMatrixAt(i, sparkDummy.matrix);

          sparkColorTmp
            .set(i % 3 === 0 ? '#ffaa44' : '#ffffff')
            .multiplyScalar(1.35 * atmBoost);
          sMesh.setColorAt(i, sparkColorTmp);
        }
        sMesh.instanceMatrix.needsUpdate = true;
        if (sMesh.instanceColor) sMesh.instanceColor.needsUpdate = true;
      }
    }
  });

  if (!ship.visible) return null;

  const pezOpen = THREE.MathUtils.clamp(ship.pezDoorOpen, 0, 1);
  const showXRay = visuals.showXRay;
  const shipFuelFrac = THREE.MathUtils.clamp(ship.fuelPct / 100, 0.03, 1);
  const shipLoxH = 10.2 * shipFuelFrac;
  const shipCh4H = 9.0 * shipFuelFrac;
  const remainingStarlinkWafers = Math.max(2, 10 - ship.deployedStarlinkCount);
  const rcsIntensity = THREE.MathUtils.clamp(snapshot.rcsVentIntensity, 0, 1);

  // Consecutive deployed Starlinks with panelOpen > 0.55 for Inter-Satellite Laser Links
  const laserLinkPairs: Array<[[number, number, number], [number, number, number]]> = [];
  if (snapshot.phase === 'ORBIT_STARLINK') {
    const linkedSats = ship.starlinks
      .filter((s) => s.deployed && s.panelOpen > 0.55)
      .sort((a, b) => a.id - b.id);
    for (let i = 0; i < linkedSats.length - 1; i++) {
      const a = linkedSats[i];
      const b = linkedSats[i + 1];
      laserLinkPairs.push([
        [a.pos.x, a.pos.y, a.pos.z],
        [b.pos.x, b.pos.y, b.pos.z],
      ]);
    }
  }

  const shipBody = (
    <group>
      {/* ===================== GLEAMING SILVER 304L STAINLESS HULL (#e4ebf2) ===================== */}
      <mesh position={[0, BARREL_H / 2, 0]} castShadow={!showXRay} receiveShadow={!showXRay}>
        <cylinderGeometry args={[R, R, BARREL_H, 36]} />
        <meshStandardMaterial
          color="#e4ebf2"
          metalness={0.72}
          roughness={0.22}
          transparent={showXRay}
          opacity={showXRay ? 0.22 : 1}
          depthWrite={!showXRay}
        />
      </mesh>

      <mesh
        geometry={noseGeo}
        position={[0, BARREL_H, 0]}
        castShadow={!showXRay}
        receiveShadow={!showXRay}
      >
        <meshStandardMaterial
          color="#e8eff6"
          metalness={0.74}
          roughness={0.2}
          transparent={showXRay}
          opacity={showXRay ? 0.22 : 1}
          depthWrite={!showXRay}
        />
      </mesh>

      {[6, 12, 18, 24, 30, 34].map((wy) => (
        <mesh key={wy} position={[0, wy, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[R + 0.02, 0.04, 6, 36]} />
          <meshStandardMaterial
            color="#c2ccd6"
            metalness={0.72}
            roughness={0.26}
            transparent={showXRay}
            opacity={showXRay ? 0.25 : 1}
            depthWrite={!showXRay}
          />
        </mesh>
      ))}

      {/* ===================== X-RAY INTERNAL TANKS, HEADER TANKS & STARLINK WAFER STACK ===================== */}
      {showXRay && (
        <group>
          {/* Main LOX Tank (y = 3..13.5m) */}
          <mesh position={[0, 8.2, 0]}>
            <cylinderGeometry args={[3.85, 3.85, 10.6, 28]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#0ea5e9"
              emissiveIntensity={0.22}
              transparent
              opacity={0.14}
              depthWrite={false}
            />
          </mesh>
          <mesh position={[0, 3 + shipLoxH / 2, 0]}>
            <cylinderGeometry args={[3.68, 3.68, shipLoxH, 28]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#38bdf8"
              emissiveIntensity={0.75}
              transparent
              opacity={0.62}
              depthWrite={false}
            />
          </mesh>

          {/* Main CH4 Tank (y = 14.5..24m) */}
          <mesh position={[0, 19.2, 0]}>
            <cylinderGeometry args={[3.85, 3.85, 9.4, 28]} />
            <meshStandardMaterial
              color="#fbbf24"
              emissive="#f59e0b"
              emissiveIntensity={0.2}
              transparent
              opacity={0.14}
              depthWrite={false}
            />
          </mesh>
          <mesh position={[0, 14.6 + shipCh4H / 2, 0]}>
            <cylinderGeometry args={[3.68, 3.68, shipCh4H, 28]} />
            <meshStandardMaterial
              color="#fbbf24"
              emissive="#fbbf24"
              emissiveIntensity={0.72}
              transparent
              opacity={0.62}
              depthWrite={false}
            />
          </mesh>

          {/* Nosecone LOX & CH4 Header Tanks for Landing Flip */}
          <mesh position={[0, 39.2, 0]}>
            <sphereGeometry args={[2.1, 20, 16]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#38bdf8"
              emissiveIntensity={0.8}
              transparent
              opacity={0.72}
              depthWrite={false}
            />
          </mesh>
          <mesh position={[0, 43.4, 0]}>
            <sphereGeometry args={[1.55, 20, 16]} />
            <meshStandardMaterial
              color="#fbbf24"
              emissive="#fbbf24"
              emissiveIntensity={0.8}
              transparent
              opacity={0.72}
              depthWrite={false}
            />
          </mesh>

          {/* Flat-Packed Stack of Starlink V3 Wafers inside Pez Dispenser Cargo Bay (y = 26..33m) */}
          <group position={[0, 26.2, 0]}>
            {Array.from({ length: remainingStarlinkWafers }, (_, idx) => (
              <group key={`wafer-${idx}`} position={[0, idx * 0.68, 0]}>
                <mesh>
                  <boxGeometry args={[3.1, 0.22, 3.8]} />
                  <meshStandardMaterial
                    color="#e2e8f0"
                    emissive="#38bdf8"
                    emissiveIntensity={0.35}
                    metalness={0.72}
                    roughness={0.22}
                  />
                </mesh>
                <mesh position={[0, 0.14, 0]}>
                  <boxGeometry args={[2.8, 0.06, 3.5]} />
                  <meshStandardMaterial
                    color="#1d4ed8"
                    emissive="#3b82f6"
                    emissiveIntensity={0.55}
                    metalness={0.6}
                    roughness={0.25}
                  />
                </mesh>
              </group>
            ))}
          </group>
        </group>
      )}

      {/* ===================== MATTE BLACK HEXAGONAL TPS HEATSHIELD (Clickable -> 'heatshield') ===================== */}
      <group
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart?.('heatshield');
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'auto';
        }}
      >
        <mesh position={[0, BARREL_H / 2, 0]} castShadow={!showXRay} receiveShadow={!showXRay}>
          <cylinderGeometry args={[R + 0.055, R + 0.055, BARREL_H, 24, 1, true, 0, Math.PI]} />
          <meshStandardMaterial
            color="#1a1e24"
            map={hexTextures?.map}
            bumpMap={hexTextures?.bumpMap}
            bumpScale={0.08}
            roughness={0.82}
            metalness={0.12}
            emissive="#ff6e2e"
            emissiveIntensity={plasma * 0.72}
            transparent={showXRay}
            opacity={showXRay ? 0.22 : 1}
            depthWrite={!showXRay}
            side={THREE.DoubleSide}
          />
        </mesh>

        <mesh
          geometry={heatshieldNoseGeo}
          position={[0, BARREL_H, 0]}
          rotation={[0, -Math.PI / 2, 0]}
          castShadow={!showXRay}
        >
          <meshStandardMaterial
            color="#1a1e24"
            map={hexTextures?.map}
            bumpMap={hexTextures?.bumpMap}
            bumpScale={0.08}
            roughness={0.82}
            metalness={0.12}
            emissive="#ff6e2e"
            emissiveIntensity={plasma * 0.85}
            transparent={showXRay}
            opacity={showXRay ? 0.22 : 1}
            depthWrite={!showXRay}
            side={THREE.DoubleSide}
          />
        </mesh>
      </group>

      {/* ===================== 4 ARTICULATED FLAPS (2 FORWARD + 2 AFT, Clickable -> 'flaps4') ===================== */}
      <group
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart?.('flaps4');
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'auto';
        }}
      >
        {([-1, 1] as const).map((side) => {
          const fwdAngle = side * ship.forwardFlapAngle * 0.85;
          const aftAngle = side * ship.aftFlapAngle * 0.85;

          return (
            <group key={side}>
              {/* Forward Canard Flap (y = 38.5m) */}
              <group position={[0.15, 38.5, side * (R - 0.55)]} rotation={[0, fwdAngle, 0]}>
                <mesh position={[0, 0, 0]} castShadow>
                  <cylinderGeometry args={[0.38, 0.45, 5.2, 10]} />
                  <meshStandardMaterial color="#4b5563" metalness={0.62} roughness={0.36} />
                </mesh>
                <mesh position={[-0.08, 0, side * 1.9]} castShadow>
                  <boxGeometry args={[0.32, 5.4, 3.8]} />
                  <meshStandardMaterial color="#dce4ec" metalness={0.7} roughness={0.24} />
                </mesh>
                <mesh position={[0.12, 0, side * 1.9]}>
                  <boxGeometry args={[0.14, 5.3, 3.72]} />
                  <meshStandardMaterial
                    color="#1a1e24"
                    map={hexTextures?.map}
                    roughness={0.82}
                    metalness={0.12}
                    emissive="#ff6e2e"
                    emissiveIntensity={plasma * 0.82}
                  />
                </mesh>
              </group>

              {/* Large Aft Aerodynamic Flap (y = 7.5m) */}
              <group position={[0.15, 7.5, side * (R - 0.15)]} rotation={[0, aftAngle, 0]}>
                <mesh position={[0, 0, 0]} castShadow>
                  <cylinderGeometry args={[0.52, 0.58, 12.2, 12]} />
                  <meshStandardMaterial color="#444e5c" metalness={0.64} roughness={0.38} />
                </mesh>
                <mesh position={[-0.1, 0, side * 2.85]} castShadow>
                  <boxGeometry args={[0.45, 13.0, 5.7]} />
                  <meshStandardMaterial color="#dce4ec" metalness={0.7} roughness={0.24} />
                </mesh>
                <mesh position={[0.16, 0, side * 2.85]}>
                  <boxGeometry args={[0.16, 12.85, 5.6]} />
                  <meshStandardMaterial
                    color="#1a1e24"
                    map={hexTextures?.map}
                    roughness={0.82}
                    metalness={0.12}
                    emissive="#ff6e2e"
                    emissiveIntensity={plasma * 0.82}
                  />
                </mesh>
              </group>
            </group>
          );
        })}
      </group>

      {/* Cold-Gas RCS Sideways Vent Plumes on Ship at y = 30m */}
      {rcsIntensity > 0.02 && !ship.attachedToBooster && (
        <group ref={shipRcsRef} position={[0, 30, 0]}>
          {([-1, 1] as const).map((side) => (
            <group
              key={`ship-rcs-${side}`}
              position={[side * (R + 0.1), 0, 0]}
              rotation={[0, 0, -side * (Math.PI / 2)]}
            >
              <mesh position={[0, 2.5 * (0.5 + rcsIntensity * 0.7), 0]}>
                <cylinderGeometry args={[0.85, 0.14, 5.0 * (0.5 + rcsIntensity * 0.7), 12, 1, true]} />
                <meshBasicMaterial
                  color="#ffffff"
                  toneMapped={false}
                  transparent
                  opacity={rcsIntensity * 0.72}
                  blending={THREE.AdditiveBlending}
                  depthWrite={false}
                  side={THREE.DoubleSide}
                />
              </mesh>
              <mesh position={[0, 4.6 * (0.5 + rcsIntensity * 0.8), 0]}>
                <cylinderGeometry args={[2.0, 0.32, 9.2 * (0.5 + rcsIntensity * 0.8), 14, 1, true]} />
                <meshBasicMaterial
                  color="#e0f2fe"
                  transparent
                  opacity={rcsIntensity * 0.38}
                  blending={THREE.AdditiveBlending}
                  depthWrite={false}
                  side={THREE.DoubleSide}
                />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* ===================== 2 FORWARD CATCH PINS ON CYLINDRICAL HULL (y = 32.0m, ±5.35m along Z) ===================== */}
      {([-1, 1] as const).map((side) => (
        <group
          key={`ship-pin-${side}`}
          position={[0, SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y, side * R]}
        >
          {/* Structural root mount flush on 4.5m cylindrical hull below forward flaps */}
          <mesh position={[0, 0, side * 0.22]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.46, 0.58, 0.48, 16]} />
            <meshStandardMaterial color="#7b8794" metalness={0.72} roughness={0.28} />
          </mesh>
          {/* Load-bearing stainless catch pin shaft extending cleanly to ±5.35m */}
          <mesh position={[0, 0, side * 0.62]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.36, 0.39, 0.82, 16]} />
            <meshStandardMaterial color="#e6edf3" metalness={0.78} roughness={0.2} />
          </mesh>
          {/* Hardened bronze-steel tip cap at ±5.35m (matches Mechazilla Chopsticks) */}
          <mesh position={[0, 0, side * 0.85]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.44, 0.38, 0.16, 16]} />
            <meshStandardMaterial color="#d98c2b" metalness={0.72} roughness={0.26} />
          </mesh>
        </group>
      ))}

      {/* ===================== PEZ DISPENSER PAYLOAD BAY (y = 30.0m, -X DORSAL STAINLESS SIDE) ===================== */}
      <group
        position={[-4.48, 30.0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart?.('pez_starlink');
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'auto';
        }}
      >
        {/* Outer dark metallic bezel frame flush on -X dorsal hull */}
        <mesh position={[0.06, 0, 0]}>
          <boxGeometry args={[0.24, 2.35, 4.75]} />
          <meshStandardMaterial color="#2a323d" metalness={0.72} roughness={0.34} />
        </mesh>
        {/* Recessed dark Pez Dispenser slot interior facing -X */}
        <mesh position={[0.22, 0, 0]}>
          <boxGeometry args={[0.58, 1.95, 4.35]} />
          <meshStandardMaterial
            color="#0b1019"
            emissive="#3b82f6"
            emissiveIntensity={pezOpen * 0.85}
            roughness={0.8}
          />
        </mesh>
        {/* Animated sliding stainless-steel Pez Dispenser door */}
        <mesh position={[-0.08, pezOpen * 2.15, 0]} castShadow>
          <boxGeometry args={[0.14, 2.02, 4.42]} />
          <meshStandardMaterial color="#d7e0ea" metalness={0.76} roughness={0.22} />
        </mesh>
      </group>

      {/* ===================== 6 RAPTOR ENGINES (3 LARGE DARK RVac + 3 SEA-LEVEL, Clickable -> 'raptor_vac') ===================== */}
      <group
        position={[0, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart?.('raptor_vac');
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'auto';
        }}
      >
        <mesh position={[0, 0.12, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <circleGeometry args={[R - 0.06, 32]} />
          <meshStandardMaterial color="#252c36" metalness={0.68} roughness={0.42} />
        </mesh>

        {rVacEngines.map((eng, idx) => (
          <group key={`rvac-${idx}`} position={[eng.x, -0.75, eng.z]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.42, 1.05, 1.75, 16, 1, true]} />
              <meshStandardMaterial
                color="#2c3440"
                metalness={0.72}
                roughness={0.36}
                side={THREE.DoubleSide}
              />
            </mesh>
            {ship.activeEngines >= 4 && ship.throttle > 0.02 && (
              <mesh position={[0, -0.65, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <circleGeometry args={[0.88, 12]} />
                <meshBasicMaterial color={[2.5, 2.2, 3.4]} toneMapped={false} />
              </mesh>
            )}
          </group>
        ))}

        {rSeaEngines.map((eng, idx) => (
          <group
            key={`rsea-${idx}`}
            position={[eng.x, -0.45, eng.z]}
            rotation={[ship.gimbalRoll, 0, ship.gimbalPitch]}
          >
            <mesh castShadow>
              <cylinderGeometry args={[0.28, 0.54, 1.15, 12, 1, true]} />
              <meshStandardMaterial
                color="#3d4654"
                metalness={0.74}
                roughness={0.32}
                side={THREE.DoubleSide}
              />
            </mesh>
            {ship.activeEngines > 0 && ship.throttle > 0.02 && (
              <mesh position={[0, -0.35, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <circleGeometry args={[0.42, 10]} />
                <meshBasicMaterial color={[2.8, 2.5, 3.2]} toneMapped={false} />
              </mesh>
            )}
          </group>
        ))}
      </group>

      {/* ===================== MAX-Q SOFT FEATHERED GLSL AIRFLOW VAPOR (NO HARD WHITE COLLAR!) ===================== */}
      {showAscentShock && (
        <mesh
          geometry={maxQVaporGeo}
          position={[0, BARREL_H, 0]}
          material={maxQVaporMat}
          frustumCulled={false}
        />
      )}

      {/* ===================== VIVID GLSL RE-ENTRY IONIZED PLASMA SHADER ===================== */}
      {plasma > 0.02 && (
        <group>
          {/* Windward Heatshield Barrel Bow-Shock Plasma Envelope (GLSL FBM + Fresnel) */}
          <mesh
            position={[0.58, BARREL_H / 2, 0]}
            material={plasmaShellMat}
            frustumCulled={false}
          >
            <cylinderGeometry
              args={[R + 0.92, R + 1.05, BARREL_H + 3.2, 32, 24, true, -0.22, Math.PI + 0.44]}
            />
          </mesh>

          {/* Outer Ionized Magenta-Orange Sheath */}
          <mesh
            position={[1.05, BARREL_H / 2 + 1.5, 0]}
            material={plasmaShellMat}
            frustumCulled={false}
          >
            <cylinderGeometry
              args={[R + 1.55, R + 1.78, BARREL_H + 6.5, 28, 20, true, -0.28, Math.PI + 0.56]}
            />
          </mesh>

          {/* Ogive Nosecone Bow-Shock Plasma Cap */}
          <mesh
            geometry={plasmaNoseGeo}
            position={[0.55, BARREL_H, 0]}
            rotation={[0, -Math.PI / 2, 0]}
            material={plasmaShellMat}
            frustumCulled={false}
          />

          {/* Soft GLSL Plasma Envelopes around Windward Flap Leading Edges */}
          {([-1, 1] as const).map((side) => (
            <group key={`flap-plasma-${side}`}>
              <mesh
                position={[0.65, 7.5, side * (R + 2.85)]}
                material={plasmaWakeMat}
                frustumCulled={false}
              >
                <cylinderGeometry args={[1.45, 1.75, 13.8, 16, 12, true]} />
              </mesh>
              <mesh
                position={[0.55, 38.5, side * (R + 1.55)]}
                material={plasmaWakeMat}
                frustumCulled={false}
              >
                <cylinderGeometry args={[1.1, 1.35, 6.2, 16, 8, true]} />
              </mesh>
            </group>
          ))}

          {/* Trailing Soft GLSL Ionized Plasma Wake */}
          <mesh
            position={[-5.2, BARREL_H / 2 + 2, 0]}
            rotation={[0, 0, Math.PI / 2]}
            material={plasmaWakeMat}
            frustumCulled={false}
          >
            <cylinderGeometry args={[2.2, 7.8, 18, 24, 16, true]} />
          </mesh>

          <pointLight
            position={[9, 24, 0]}
            color="#ff7a3d"
            intensity={145 * plasma}
            distance={105}
            decay={1.75}
          />
        </group>
      )}

      {/* ===================== 80-PARTICLE GLOWING FRICTION SPARK & PLASMA STREAK SHOWER ===================== */}
      <instancedMesh
        ref={sparkMeshRef}
        args={[undefined, undefined, SPARK_COUNT]}
        frustumCulled={false}
      >
        <cylinderGeometry args={[0.35, 1.0, 1.0, 6, 1, true]} />
        <meshBasicMaterial
          color="#ffffff"
          toneMapped={false}
          transparent
          opacity={showReentrySparks ? 0.88 : 0.55}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </instancedMesh>

      {/* ===================== SHIP EXHAUST PLUME FX ===================== */}
      <ShipExhaustFX
        throttle={ship.throttle}
        activeEngines={ship.activeEngines}
        gimbalPitch={ship.gimbalPitch}
        gimbalRoll={ship.gimbalRoll}
        atmosphereFactor={snapshot.atmosphereFactor}
        visible={visuals.showExhaustFX}
      />

      {/* ===================== STARLINK V3 SATELLITES IN SHIP LOCAL FRAME (PEZ DISPENSER ALIGNED) ===================== */}
      {ship.starlinks.map((sat) => {
        if (!sat.deployed) return null;
        const open = THREE.MathUtils.clamp(sat.panelOpen, 0, 1);
        const wingLen = 0.05 + open * 4.2;
        const wingFoldAngle = (1 - open) * (Math.PI * 0.48);

        return (
          <group
            key={sat.id}
            position={[sat.pos.x, sat.pos.y, sat.pos.z]}
            rotation={[0.06 * open * ((sat.id % 3) - 1), 0, 0]}
            onClick={(e) => {
              e.stopPropagation();
              onSelectPart?.('pez_starlink');
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              document.body.style.cursor = 'pointer';
            }}
            onPointerOut={() => {
              document.body.style.cursor = 'auto';
            }}
          >
            {/* Silver-white flat-pack Starlink V3 Bus Chassis aligned cleanly with -X Pez slot */}
            <mesh castShadow>
              <boxGeometry args={[2.2, 0.22, 3.2]} />
              <meshStandardMaterial color="#e8eef4" metalness={0.72} roughness={0.24} />
            </mesh>
            <mesh position={[0, -0.13, 0]}>
              <boxGeometry args={[1.95, 0.07, 2.9]} />
              <meshStandardMaterial color="#475569" metalness={0.55} roughness={0.38} />
            </mesh>

            {/* Symmetrical Unfolding Deep-Blue Solar Array Wings (flat-packed until panelOpen > 0) */}
            {open > 0.01 &&
              ([-1, 1] as const).map((side) => (
                <group
                  key={side}
                  position={[0, 0.04, side * 1.6]}
                  rotation={[side * wingFoldAngle, 0, 0]}
                >
                  <mesh position={[0, 0, side * (wingLen / 2)]}>
                    <boxGeometry args={[1.65, 0.05, wingLen]} />
                    <meshStandardMaterial
                      color="#1d4ed8"
                      emissive="#3b82f6"
                      emissiveIntensity={0.45 + open * 0.6}
                      metalness={0.64}
                      roughness={0.2}
                    />
                  </mesh>
                </group>
              ))}
          </group>
        );
      })}

      {/* ===================== INTER-SATELLITE LASER LINKS (ORBIT_STARLINK) ===================== */}
      {laserLinkPairs.map(([pA, pB], idx) => (
        <group key={`laser-link-${idx}`}>
          <Line
            points={[pA, pB]}
            color="#e0f9ff"
            lineWidth={1.6}
            transparent
            opacity={0.92}
            toneMapped={false}
          />
          <Line
            points={[pA, pB]}
            color="#38bdf8"
            lineWidth={3.4}
            transparent
            opacity={0.38}
            toneMapped={false}
          />
        </group>
      ))}
    </group>
  );

  return (
    <group>
      {ship.attachedToBooster ? (
        <group ref={attachedPosRef} position={[booster.pos.x, booster.pos.y, booster.pos.z]}>
          <group ref={attachedRotRef} position={[0, BOOSTER_COM_Y, 0]} rotation={[booster.roll, 0, booster.pitch]}>
            <group position={[0, SIM_CONSTANTS.BOOSTER_HEIGHT - BOOSTER_COM_Y, 0]}>
              {shipBody}
            </group>
          </group>
        </group>
      ) : (
        <group ref={freePosRef} position={[ship.pos.x, ship.pos.y, ship.pos.z]}>
          <group ref={freeRotRef} position={[0, SHIP_COM_Y, 0]} rotation={[ship.roll, 0, ship.pitch]}>
            <group position={[0, -SHIP_COM_Y, 0]}>
              {shipBody}
            </group>
          </group>
        </group>
      )}
    </group>
  );
};

export default StarshipUpperStage;
