import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  SIM_CONSTANTS,
  type InspectablePartId,
  type SimSnapshot,
  type VisualOptions,
} from '../sim/types';
import { getLiveSnapshot } from '../store/useSimStore';
import { ShipExhaustFX } from './ExhaustFX';
import {
  getRealPBRTextures,
  getReentryScorchTexture,
  getSolarArrayTextures,
  getSteel304LTextures,
  getTPSTileTextures,
} from './pbrTextures';
import { usePartHighlight } from './usePartHighlight';

export interface StarshipUpperStageProps {
  snapshot: SimSnapshot;
  visuals: VisualOptions;
  focusedLivePart?: InspectablePartId | null;
  hoveredLivePart?: InspectablePartId | null;
  onSelectPart?: (id: InspectablePartId) => void;
  onHoverPart?: (part: InspectablePartId | null) => void;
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

/* ============================================================================
 * GLSL SHADERS FOR STARSHIP UPPER STAGE:
 * 1. Prandtl-Glauert Max-Q Supersonic Vapor Cone + Soft Airflow Condensation Mist
 * 2. SpaceX IFT-4/5 Hypersonic Re-entry Bow-Shock Ionized Plasma Sheath
 * 3. Streaming Hypersonic Meteor Plasma Wake Tail (trailing aft along -X)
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
uniform float uTime;
uniform float uRipple;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;

void main() {
  vUv = uv;
  vec3 pos = position;

  if (uRipple > 0.001) {
    float angle = uv.x * 6.2831853;
    float wave = sin(uv.y * 14.0 + uTime * 22.0 + angle * 3.0) * 0.14
               + cos(uv.y * 23.0 - uTime * 31.0 - angle * 2.0) * 0.08;
    pos += normal * wave * uRipple * (1.0 - uv.y * 0.4);
  }

  vLocalPos = pos;
  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

// Prandtl-Glauert Supersonic Vapor Cone (Max-Q Condensation Collar) — translucent Fresnel-faded mist
const SHIP_VAPOR_CONE_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform float uIntensity;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;

${SHIP_GLSL_NOISE}

void main() {
  float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
  // Grazing-angle lift + soft center-weighted Fresnel so cone reads as luminous misty veil with zero hard edge
  float edgeSoft = pow(clamp(ndotv, 0.0, 1.0), 1.25);
  float rimSheen = pow(1.0 - clamp(ndotv, 0.0, 1.0), 2.0) * 0.55;
  float fresnel = clamp(edgeSoft * 0.78 + rimSheen * edgeSoft, 0.0, 1.0);

  float angle = vUv.x * 6.2831853;
  vec2 ring = vec2(cos(angle), sin(angle));

  // Fast supersonic condensation turbulence streaming aft along the Mach cone (uv.y: 1 = apex, 0 = skirt)
  float fbm = fbm3(vec3(ring * 3.4, vUv.y * 6.5 + uTime * 17.5));
  float fine = noise3D(vec3(ring * 7.2, vUv.y * 12.0 + uTime * 26.0));
  float mist = smoothstep(0.20, 0.86, fbm * 0.72 + fine * 0.28);

  // Smooth fade at nose/shoulder leading apex & turbulent wispy feather-out at trailing skirt
  float apexFade = smoothstep(1.0, 0.82, vUv.y);
  float skirtErosion = (fbm - 0.45) * 0.38;
  float skirtFade = smoothstep(0.0, 0.52, vUv.y + skirtErosion);

  // Authentic sunlit Prandtl-Glauert condensation white with faint icy-cyan diffraction & warm shock crest
  vec3 coolMist = vec3(0.84, 0.94, 1.12);
  vec3 brightCloud = vec3(1.18, 1.24, 1.32);
  vec3 shockCrest = vec3(1.26, 1.18, 1.06);

  vec3 col = mix(coolMist, brightCloud, smoothstep(0.25, 0.75, mist));
  col = mix(col, shockCrest, smoothstep(0.68, 0.94, vUv.y) * 0.42);

  float alpha = fresnel * apexFade * skirtFade * (0.35 + mist * 0.85) * 0.54 * uIntensity;
  if (alpha < 0.004) discard;

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col, alpha);
}
`;

// Soft feathered Max-Q supersonic vapor hugging nosecone smoothly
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
  float fresnel = pow(clamp(ndotv, 0.0, 1.0), 1.85);

  float angle = vUv.x * 6.2831853;
  vec2 ring = vec2(cos(angle), sin(angle));

  float wisps = fbm3(vec3(ring * 3.2, vUv.y * 5.0 + uTime * 16.0));
  float flow = smoothstep(0.26, 0.84, wisps);

  float tipFade = smoothstep(1.0, 0.78, vUv.y);
  float baseFade = smoothstep(0.0, 0.36, vUv.y);

  vec3 coolVapor = vec3(0.88, 0.96, 1.12);
  vec3 warmComp  = vec3(1.22, 1.08, 0.92);
  vec3 col = mix(coolVapor, warmComp, smoothstep(0.45, 0.92, vUv.y));

  float alpha = fresnel * tipFade * baseFade * flow * 0.34 * uIntensity;
  if (alpha < 0.004) discard;

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

// SpaceX IFT-4/5 Hypersonic Re-entry Bow-Shock Ionized Plasma Envelope
// Incandescent white-gold stagnation core -> electric magenta-violet (#e855ff / #ff4d94) -> fiery amber-orange (#ff7a18)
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
  // Soft center Fresnel + subtle ionized limb glow so bow-shock wraps organically from every camera angle
  float fresnel = pow(clamp(ndotv, 0.0, 1.0), 1.35);
  float limbGlow = pow(1.0 - clamp(ndotv, 0.0, 1.0), 2.2) * 0.42 * clamp(ndotv * 3.5, 0.0, 1.0);

  // Smooth feathering along circumferential span (vUv.x = 0..1 on windward half-shell -> 0 at leeward edges)
  float arcMask = uEdgeFeather > 0.5
    ? pow(sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265), 1.2)
    : 1.0;

  // Smooth axial feathering at top & bottom boundaries
  float axialMask = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.84, vUv.y);

  // Fast hypersonic FBM plasma streaks sweeping aft from nosecone (+Y) along windward belly (+X) toward aft wake (-Y)
  vec3 flowCoord = vec3(vLocalPos.x * 0.38, vLocalPos.y * 0.16 + uTime * 11.5, vLocalPos.z * 0.34);
  float fbm = fbm3(flowCoord);
  float streaks = noise3D(vec3(vLocalPos.x * 0.85, vLocalPos.y * 0.28 + uTime * 19.5, vLocalPos.z * 0.82));

  // Windward stagnation core (center of arcMask) is incandescent white-gold;
  // Mid shock layer glows electric magenta-violet (#e855ff / #ff4d94);
  // Trailing flanks blaze fiery amber-orange (#ff7a18)
  float coreHeat = clamp(arcMask * 0.88 + (fbm - 0.40) * 0.52 + (streaks - 0.5) * 0.22, 0.0, 1.0);
  float flicker = 0.92 + 0.08 * sin(uTime * 48.0 + vLocalPos.y * 0.7);

  vec3 colAmber   = vec3(2.25, 0.92, 0.18);  // #ff7a18 fiery amber-orange trailing plasma
  vec3 colMagenta = vec3(1.96, 0.42, 2.28);  // #e855ff electric ionized nitrogen/oxygen violet-magenta
  vec3 colRose    = vec3(2.18, 0.38, 1.24);  // #ff4d94 hot ionized rose-magenta shock
  vec3 colWhite   = vec3(2.68, 2.38, 1.72);  // Incandescent white-gold stagnation core

  // Rich SpaceX IFT-4/5 plasma spectrum: trailing amber-orange -> electric magenta-violet -> hot rose -> white-gold core
  vec3 col = mix(colAmber, colMagenta, smoothstep(0.06, 0.38, coreHeat));
  col = mix(col, colRose, smoothstep(0.38, 0.68, coreHeat));
  col = mix(col, colWhite, smoothstep(0.70, 0.96, coreHeat));

  // Electric violet-magenta ionization along grazing bow-shock limb
  col += colMagenta * limbGlow * 0.85;
  col *= flicker;

  float turbDensity = mix(0.46, 1.34, fbm * 0.62 + streaks * 0.38);
  float alpha = (fresnel + limbGlow * 0.45) * arcMask * axialMask * turbDensity * 0.88 * uPlasma;
  alpha = clamp(alpha, 0.0, 1.0);

  if (alpha < 0.004) discard;
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

// Streaming Hypersonic Ionized Plasma Wake Tail (trails behind leeward/aft edge like a meteor)
const SHIP_PLASMA_WAKE_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

uniform float uTime;
uniform float uPlasma;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vAxisView;

void main() {
  vUv = uv;
  // uv.y = 1 near ship leeward edge (t = 0), uv.y = 0 at far meteor tail tip (t = 1)
  float t = 1.0 - uv.y;
  vec3 pos = position;

  // Dynamic hypersonic wake flutter & turbulent plasma whip trailing far aft
  float angle = uv.x * 6.2831853;
  float whip = t * t * (0.65 + 0.55 * uPlasma);
  float ripple = sin(t * 14.0 - uTime * 24.0 + angle * 2.0) * 0.22
               + cos(t * 22.0 - uTime * 34.0 - angle * 3.0) * 0.12;
  pos.xz *= (1.0 + ripple * whip);

  // Subtle curved aerodynamic drift along tail
  pos.x += sin(t * 5.0 - uTime * 14.0) * whip * 1.45;
  pos.z += cos(t * 4.5 - uTime * 12.5) * whip * 1.45;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  vAxisView = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const SHIP_PLASMA_WAKE_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uTime;
uniform float uPlasma;
uniform float uIsCore;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vAxisView;

${SHIP_GLSL_NOISE}

void main() {
  float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
  float axialView = abs(dot(normalize(vAxisView), normalize(vViewDir)));
  float sideFresnel = pow(clamp(ndotv, 0.0, 1.0), uIsCore > 0.5 ? 1.35 : 1.75);
  float fresnel = mix(sideFresnel, 0.68 + 0.32 * ndotv, smoothstep(0.55, 0.92, axialView));

  float angle = vUv.x * 6.2831853;
  vec2 ring = vec2(cos(angle), sin(angle));

  // High-speed streaming ionized plasma ribbons shooting aft along the meteor wake
  float fbm = fbm3(vec3(ring * (uIsCore > 0.5 ? 2.2 : 2.8), vUv.y * 5.5 + uTime * 18.0));
  float streaks = noise3D(vec3(ring * 5.5, vUv.y * 12.0 + uTime * 30.0));

  // Smooth fade-in near ship leeward edge (uv.y = 1) & wispy turbulent dissipation at far tail (uv.y = 0)
  float rootFade = smoothstep(1.0, 0.86, vUv.y);
  float tailErosion = (fbm - 0.46) * 0.44;
  float tailFade = smoothstep(0.0, 0.58, vUv.y + tailErosion);
  float envelope = rootFade * tailFade;

  // Color progression down the wake: bright white-gold/rose root -> electric magenta-violet -> fiery amber-orange tail
  float heat = clamp(vUv.y * 0.95 + (fbm - 0.48) * 0.36 + (uIsCore > 0.5 ? 0.22 : 0.0), 0.0, 1.0);
  vec3 colAmber   = vec3(2.15, 0.78, 0.14);  // #ff7a18 fiery amber-orange wake tips
  vec3 colMagenta = vec3(1.92, 0.40, 2.22);  // #e855ff electric ionized violet-magenta
  vec3 colRose    = vec3(2.22, 0.42, 1.26);  // #ff4d94 intense magenta-pink inner wake
  vec3 colGold    = vec3(2.55, 2.15, 1.45);  // Hot white-gold near ship leeward flank

  vec3 col = mix(colAmber, colMagenta, smoothstep(0.10, 0.46, heat));
  col = mix(col, colRose, smoothstep(0.46, 0.78, heat));
  col = mix(col, colGold, smoothstep(0.78, 0.98, heat));

  float flicker = 0.91 + 0.09 * sin(uTime * 42.0 + vUv.y * 10.0);
  col *= flicker;

  float density = mix(0.32, 1.28, fbm * 0.58 + streaks * 0.42);
  float baseOp = uIsCore > 0.5 ? 0.82 : 0.68;
  float alpha = clamp(fresnel * envelope * density * baseOp * uPlasma, 0.0, 1.0);

  if (alpha < 0.004) discard;
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

const SPARK_COUNT = 110;

interface SparkSeed {
  zone: 'nose' | 'belly' | 'flap';
  y0: number;
  z0: number;
  x0: number;
  len: number;
  rad: number;
  speed: number;
  phase: number;
  colorHex: '#ff7a18' | '#fff4d4' | '#e855ff' | '#ff4d94';
  colorGain: number;
}

const STARLINK_ION_PLUME_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

void main() {
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalMatrix * normal;
  vViewDir = -mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

// Soft Fresnel-faded Argon Hall-Effect Ion Thruster Plume (#5ec8ff core -> #7c5cff outer halo, zero hard cone edges)
const STARLINK_ION_PLUME_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform float uThrust;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

vec3 safeNorm(vec3 v) {
  float l = length(v);
  return l > 1e-5 ? v / l : vec3(0.0, 0.0, 1.0);
}

void main() {
  if (uThrust < 0.01) discard;
  // Cylinder top (uv.y = 1) is at nozzle exit, bottom (uv.y = 0) is plume tail
  float axial = clamp(1.0 - vUv.y, 0.0, 1.0);
  vec3 N = safeNorm(vNormalView);
  vec3 V = safeNorm(vViewDir);
  float ndotv = abs(dot(N, V));
  float edgeSoft = ndotv * ndotv;
  float coreSoft = edgeSoft * edgeSoft;

  float nozzleIn = smoothstep(0.0, 0.08, axial);
  float tailOut = exp(-axial * 3.1) * (1.0 - smoothstep(0.72, 1.0, axial));
  float shimmer = 0.88 + 0.12 * sin(axial * 22.0 - uTime * 28.0 + vUv.x * 6.2831853);

  vec3 outerHalo = vec3(0.49, 0.36, 1.0);  // #7c5cff electric blue-violet outer halo
  vec3 innerCore = vec3(0.37, 0.78, 1.0);  // #5ec8ff Argon plasma core
  vec3 hotNozzle = vec3(0.84, 0.96, 1.0);

  vec3 col = mix(outerHalo, innerCore, clamp(coreSoft * 0.85 + (1.0 - axial) * 0.35, 0.0, 1.0));
  col = mix(col, hotNozzle, smoothstep(0.18, 0.0, axial) * coreSoft * 0.75);
  col = clamp(col * (0.75 + 0.65 * coreSoft) * shimmer, vec3(0.0), vec3(1.8));

  float alpha = nozzleIn * tailOut * (edgeSoft * 0.58 + coreSoft * 0.52) * uThrust;
  if (alpha < 0.004) discard;

  gl_FragColor = vec4(col, alpha);
  #include <logdepthbuf_fragment>
}
`;

const STARLINK_LASER_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

void main() {
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalMatrix * normal;
  vViewDir = -mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

// Coherent cyan-white optical inter-satellite laser beam with animated streaming light-packet pulses
const STARLINK_LASER_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

vec3 safeNorm(vec3 v) {
  float l = length(v);
  return l > 1e-5 ? v / l : vec3(0.0, 0.0, 1.0);
}

void main() {
  vec3 N = safeNorm(vNormalView);
  vec3 V = safeNorm(vViewDir);
  float ndotv = abs(dot(N, V));
  float core = ndotv * ndotv;

  float endFade = smoothstep(0.0, 0.04, vUv.y) * smoothstep(1.0, 0.96, vUv.y);

  // Dual animated optical data light-packet pulses streaming cleanly along beam
  float p1 = fract(vUv.y * 2.5 - uTime * 1.35) - 0.5;
  float d1 = p1 * 9.5;
  float pulse1 = exp(-(d1 * d1));

  float p2 = fract(vUv.y * 4.5 - uTime * 2.15 + 0.37) - 0.5;
  float d2 = p2 * 13.0;
  float pulse2 = exp(-(d2 * d2)) * 0.65;

  float packet = clamp(pulse1 + pulse2, 0.0, 1.35);

  vec3 carrierCol = vec3(0.26, 0.84, 1.0);
  vec3 packetCol = vec3(0.92, 0.98, 1.0);
  vec3 col = mix(carrierCol, packetCol, clamp(core * 0.5 + packet * 0.65, 0.0, 1.0));
  col = clamp(col * (0.65 + packet * 0.95), vec3(0.0), vec3(1.8));

  float alpha = endFade * (core * 0.42 + core * packet * 0.56);
  if (alpha < 0.004) discard;

  gl_FragColor = vec4(col, alpha);
  #include <logdepthbuf_fragment>
}
`;

export const StarshipUpperStage: React.FC<StarshipUpperStageProps> = ({
  snapshot,
  visuals,
  focusedLivePart = null,
  hoveredLivePart = null,
  onSelectPart,
  onHoverPart,
}) => {
  const { ship } = snapshot;

  const sparkMeshRef = useRef<THREE.InstancedMesh>(null);
  const shipRcsRef = useRef<THREE.Group>(null);
  const vaporConeGroupRef = useRef<THREE.Group>(null);
  const attachedPosRef = useRef<THREE.Group>(null);
  const attachedRotRef = useRef<THREE.Group>(null);
  const freePosRef = useRef<THREE.Group>(null);
  const freeRotRef = useRef<THREE.Group>(null);
  const pezStarlinkRef = useRef<THREE.Group>(null);
  const heatshieldRef = useRef<THREE.Group>(null);
  const flaps4Ref = useRef<THREE.Group>(null);
  const raptorVacRef = useRef<THREE.Group>(null);

  usePartHighlight(pezStarlinkRef, focusedLivePart === 'pez_starlink', hoveredLivePart === 'pez_starlink');
  usePartHighlight(heatshieldRef, focusedLivePart === 'heatshield', hoveredLivePart === 'heatshield');
  usePartHighlight(flaps4Ref, focusedLivePart === 'flaps4', hoveredLivePart === 'flaps4');
  usePartHighlight(raptorVacRef, focusedLivePart === 'raptor_vac', hoveredLivePart === 'raptor_vac');
  const aftHullMatRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const upperHullMatRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const tpsBarrelMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const tpsNoseMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const scorchOverlayBarrelMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const scorchOverlayNoseMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const flapTpsMatRefs = useRef<Array<THREE.MeshStandardMaterial | null>>([]);
  const reentryScorchTex = useMemo(() => getReentryScorchTexture(), []);
  const sootLevelRef = useRef(0);
  const cleanSteelColor = useMemo(() => new THREE.Color('#adb8c4'), []);
  const aftSootColor = useMemo(() => new THREE.Color('#7e6a58'), []);
  const upperSootColor = useMemo(() => new THREE.Color('#9e958b'), []);
  const cleanTpsColor = useMemo(() => new THREE.Color('#e2e7ee'), []);
  // Cooled post-reentry dark charcoal / ash-grey tint (NEVER solid red/brown!)
  const scorchTpsColor = useMemo(() => new THREE.Color('#b4bac2'), []);
  const scorchTpsColorNoTex = useMemo(() => new THREE.Color('#23262b'), []);
  const seamScorchMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#5c4636',
        roughness: 0.82,
        metalness: 0.22,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    [],
  );
  const sparkDummy = useMemo(() => new THREE.Object3D(), []);
  const sparkColorTmp = useMemo(() => new THREE.Color(), []);
  const steelTex = useMemo(() => getSteel304LTextures(), []);
  const tpsTex = useMemo(() => getTPSTileTextures(), []);
  const solarTex = useMemo(() => getSolarArrayTextures(), []);
  const metalPlateTex = useMemo(() => getRealPBRTextures('metal_plate_02', 2, 2), []);
  const steelNormalScale = useMemo(() => new THREE.Vector2(0.42, 0.42), []);
  const tpsNormalScale = useMemo(() => new THREE.Vector2(0.78, 0.78), []);
  const solarNormalScale = useMemo(() => new THREE.Vector2(0.85, 0.85), []);
  const metalNormalScale = useMemo(() => new THREE.Vector2(0.6, 0.6), []);

  // Shared mechanical geometries & PBR materials for Pez Dispenser + all 8 Starlink V3 satellites
  const starlinkAssets = useMemo(() => {
    const waferGeo = new THREE.BoxGeometry(1.25, 0.15, 3.25);
    const guideRailGeo = new THREE.BoxGeometry(0.96, 0.065, 0.075);
    const pusherBarGeo = new THREE.BoxGeometry(0.11, 0.30, 3.32);
    const pusherRodGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.92, 8);
    const chassisGeo = new THREE.BoxGeometry(2.35, 0.22, 3.35);
    const chassisFrameGeo = new THREE.BoxGeometry(2.41, 0.15, 3.41);
    const nadirPlateGeo = new THREE.BoxGeometry(2.14, 0.025, 3.06);
    const antennaTileGeo = new THREE.BoxGeometry(0.92, 0.042, 1.28);
    const laserPodGeo = new THREE.CylinderGeometry(0.125, 0.145, 0.18, 12);
    const laserApertureGeo = new THREE.TorusGeometry(0.082, 0.02, 8, 16);
    const starTrackerGeo = new THREE.CylinderGeometry(0.135, 0.075, 0.22, 10);
    const radiatorGeo = new THREE.BoxGeometry(1.12, 0.042, 1.62);
    const kaptonCollarGeo = new THREE.BoxGeometry(1.74, 0.135, 0.15);
    const ionNozzleGeo = new THREE.CylinderGeometry(0.155, 0.185, 0.18, 16);
    const ionRingGeo = new THREE.TorusGeometry(0.105, 0.025, 8, 16);
    const ionPlumeGeo = new THREE.CylinderGeometry(0.085, 0.36, 1.75, 18, 1, true);
    const solarSegGeo = new THREE.BoxGeometry(1.78, 0.036, 1.402);
    const laserBeamGeo = new THREE.CylinderGeometry(0.055, 0.055, 1.0, 8, 1, true);

    const chassisMat = new THREE.MeshStandardMaterial({
      color: '#cfd8e3',
      map: metalPlateTex?.map ?? null,
      normalMap: metalPlateTex?.normalMap ?? null,
      normalScale: metalNormalScale,
      roughnessMap: metalPlateTex?.roughnessMap ?? null,
      metalness: 0.82,
      roughness: 0.28,
      envMapIntensity: 1.2,
    });
    const anodizedFrameMat = new THREE.MeshStandardMaterial({
      color: '#1e2632',
      metalness: 0.78,
      roughness: 0.35,
    });
    const nadirTrimMat = new THREE.MeshStandardMaterial({
      color: '#2d3744',
      metalness: 0.72,
      roughness: 0.38,
    });
    const antennaTileMat = new THREE.MeshStandardMaterial({
      color: '#5e6978',
      metalness: 0.32,
      roughness: 0.44,
    });
    const laserPodMat = new THREE.MeshStandardMaterial({
      color: '#141922',
      metalness: 0.68,
      roughness: 0.32,
    });
    const goldOpticMat = new THREE.MeshStandardMaterial({
      color: '#d4a64a',
      metalness: 0.9,
      roughness: 0.2,
    });
    const radiatorMat = new THREE.MeshStandardMaterial({
      color: '#dde5ef',
      metalness: 0.22,
      roughness: 0.38,
    });
    const kaptonMat = new THREE.MeshStandardMaterial({
      color: '#c9972e',
      metalness: 0.88,
      roughness: 0.32,
    });
    const ionNozzleMat = new THREE.MeshStandardMaterial({
      color: '#2b3340',
      metalness: 0.86,
      roughness: 0.3,
    });
    const ionChannelMat = new THREE.MeshStandardMaterial({
      color: '#5ec8ff',
      emissive: '#5ec8ff',
      emissiveIntensity: 0.95,
      roughness: 0.25,
    });
    const railMat = new THREE.MeshStandardMaterial({
      color: '#9aa6b5',
      metalness: 0.9,
      roughness: 0.22,
    });
    const solarFaceMat = new THREE.MeshStandardMaterial({
      color: '#c8d8f0',
      map: solarTex?.map ?? null,
      normalMap: solarTex?.normalMap ?? null,
      normalScale: solarNormalScale,
      roughnessMap: solarTex?.roughnessMap ?? null,
      bumpMap: solarTex?.bumpMap ?? null,
      bumpScale: 0.014,
      metalness: 0.42,
      roughness: 0.22,
      envMapIntensity: 1.5,
    });
    // 6-face material array: dark anodized edges on ±X/±Z, 1024px photovoltaic PBR on ±Y (1 draw call/segment)
    const solarSegMaterials: THREE.Material[] = [
      anodizedFrameMat,
      anodizedFrameMat,
      solarFaceMat,
      solarFaceMat,
      anodizedFrameMat,
      anodizedFrameMat,
    ];

    const laserBeamMat = new THREE.ShaderMaterial({
      vertexShader: STARLINK_LASER_VERTEX,
      fragmentShader: STARLINK_LASER_FRAGMENT,
      uniforms: { uTime: { value: 0 } },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    const ionPlumeMats = Array.from(
      { length: 8 },
      () =>
        new THREE.ShaderMaterial({
          vertexShader: STARLINK_ION_PLUME_VERTEX,
          fragmentShader: STARLINK_ION_PLUME_FRAGMENT,
          uniforms: {
            uTime: { value: 0 },
            uThrust: { value: 0 },
          },
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
    );

    return {
      waferGeo,
      guideRailGeo,
      pusherBarGeo,
      pusherRodGeo,
      chassisGeo,
      chassisFrameGeo,
      nadirPlateGeo,
      antennaTileGeo,
      laserPodGeo,
      laserApertureGeo,
      starTrackerGeo,
      radiatorGeo,
      kaptonCollarGeo,
      ionNozzleGeo,
      ionRingGeo,
      ionPlumeGeo,
      solarSegGeo,
      laserBeamGeo,
      chassisMat,
      anodizedFrameMat,
      nadirTrimMat,
      antennaTileMat,
      laserPodMat,
      goldOpticMat,
      radiatorMat,
      kaptonMat,
      ionNozzleMat,
      ionChannelMat,
      railMat,
      solarFaceMat,
      solarSegMaterials,
      laserBeamMat,
      ionPlumeMats,
    };
  }, [metalPlateTex, metalNormalScale, solarTex, solarNormalScale]);

  const noseGeo = useMemo(() => {
    const pts = buildOgivePoints(R, NOSE_H, 28);
    return new THREE.LatheGeometry(pts, 44);
  }, []);

  const noseTipCapGeo = useMemo(() => {
    const pts: THREE.Vector2[] = [];
    const steps = 12;
    const tStart = 0.865;
    for (let i = 0; i <= steps; i++) {
      const t = tStart + (i / steps) * (1 - tStart);
      const y = t * (NOSE_H + 0.045);
      const r = (R + 0.058) * Math.pow(1 - Math.pow(t, 1.85), 0.62);
      pts.push(new THREE.Vector2(Math.max(0.015, r), y));
    }
    return new THREE.LatheGeometry(pts, 32);
  }, []);

  const heatshieldNoseGeo = useMemo(() => {
    const pts = buildOgivePoints(R + 0.055, NOSE_H + 0.04, 28);
    return new THREE.LatheGeometry(pts, 28, 0, Math.PI);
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

  // Flared Prandtl-Glauert Supersonic Mach Vapor Cone anchored around forward nosecone/shoulder
  const vaporConeGeo = useMemo(() => {
    const pts: THREE.Vector2[] = [];
    const steps = 18;
    // y goes from -9.5 (trailing flared skirt) up to +6.5 (leading shoulder apex) relative to BARREL_H
    for (let i = 0; i <= steps; i++) {
      const f = i / steps; // 0 = trailing skirt (uv.y = 0), 1 = leading apex (uv.y = 1)
      const y = -9.5 + f * 16.0;
      // Sleek curved Mach shock flare: tight around nosecone shoulder -> wide swept condensation skirt
      const flare = Math.pow(1 - f, 1.18);
      const r = R + 0.25 + flare * 7.6;
      pts.push(new THREE.Vector2(r, y));
    }
    return new THREE.LatheGeometry(pts, 44);
  }, []);

  // Bow-shock plasma LatheGeometry wrapping ONLY the windward (+X) nosecone hemisphere
  const plasmaNoseGeo = useMemo(() => {
    const pts = buildOgivePoints(R + 0.98, NOSE_H + 1.35, 22);
    return new THREE.LatheGeometry(pts, 26, 0, Math.PI);
  }, []);

  // Custom GLSL Materials
  const vaporConeMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SHIP_SHELL_VERTEX,
        fragmentShader: SHIP_VAPOR_CONE_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 0 },
          uRipple: { value: 0.45 },
        },
        transparent: true,
        blending: THREE.NormalBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );

  const maxQVaporMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SHIP_SHELL_VERTEX,
        fragmentShader: SHIP_MAXQ_VAPOR_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 0 },
          uRipple: { value: 0.0 },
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
          uRipple: { value: 0.28 },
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
          uRipple: { value: 0.18 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );

  const plasmaTailOuterMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SHIP_PLASMA_WAKE_VERTEX,
        fragmentShader: SHIP_PLASMA_WAKE_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uPlasma: { value: 0 },
          uIsCore: { value: 0.0 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );

  const plasmaTailCoreMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SHIP_PLASMA_WAKE_VERTEX,
        fragmentShader: SHIP_PLASMA_WAKE_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uPlasma: { value: 0 },
          uIsCore: { value: 1.0 },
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
      noseTipCapGeo.dispose();
      heatshieldNoseGeo.dispose();
      maxQVaporGeo.dispose();
      vaporConeGeo.dispose();
      plasmaNoseGeo.dispose();
      vaporConeMat.dispose();
      maxQVaporMat.dispose();
      plasmaShellMat.dispose();
      plasmaWakeMat.dispose();
      plasmaTailOuterMat.dispose();
      plasmaTailCoreMat.dispose();
      seamScorchMat.dispose();
      starlinkAssets.waferGeo.dispose();
      starlinkAssets.guideRailGeo.dispose();
      starlinkAssets.pusherBarGeo.dispose();
      starlinkAssets.pusherRodGeo.dispose();
      starlinkAssets.chassisGeo.dispose();
      starlinkAssets.chassisFrameGeo.dispose();
      starlinkAssets.nadirPlateGeo.dispose();
      starlinkAssets.antennaTileGeo.dispose();
      starlinkAssets.laserPodGeo.dispose();
      starlinkAssets.laserApertureGeo.dispose();
      starlinkAssets.starTrackerGeo.dispose();
      starlinkAssets.radiatorGeo.dispose();
      starlinkAssets.kaptonCollarGeo.dispose();
      starlinkAssets.ionNozzleGeo.dispose();
      starlinkAssets.ionRingGeo.dispose();
      starlinkAssets.ionPlumeGeo.dispose();
      starlinkAssets.solarSegGeo.dispose();
      starlinkAssets.laserBeamGeo.dispose();
      starlinkAssets.chassisMat.dispose();
      starlinkAssets.anodizedFrameMat.dispose();
      starlinkAssets.nadirTrimMat.dispose();
      starlinkAssets.antennaTileMat.dispose();
      starlinkAssets.laserPodMat.dispose();
      starlinkAssets.goldOpticMat.dispose();
      starlinkAssets.radiatorMat.dispose();
      starlinkAssets.kaptonMat.dispose();
      starlinkAssets.ionNozzleMat.dispose();
      starlinkAssets.ionChannelMat.dispose();
      starlinkAssets.railMat.dispose();
      starlinkAssets.solarFaceMat.dispose();
      starlinkAssets.laserBeamMat.dispose();
      starlinkAssets.ionPlumeMats.forEach((m) => m.dispose());
    };
  }, [
    noseGeo,
    noseTipCapGeo,
    heatshieldNoseGeo,
    maxQVaporGeo,
    vaporConeGeo,
    plasmaNoseGeo,
    vaporConeMat,
    maxQVaporMat,
    plasmaShellMat,
    plasmaWakeMat,
    plasmaTailOuterMat,
    plasmaTailCoreMat,
    seamScorchMat,
    starlinkAssets,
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

  // 110-particle glowing friction spark & ionized plasma streak shower (strictly outside windward +X belly rim & flap tips)
  const sparkSeeds = useMemo<SparkSeed[]>(() => {
    const palette: Array<{ hex: '#ff7a18' | '#fff4d4' | '#e855ff' | '#ff4d94'; gain: number }> = [
      { hex: '#ff7a18', gain: 2.1 },
      { hex: '#fff4d4', gain: 2.4 },
      { hex: '#e855ff', gain: 2.05 },
      { hex: '#ff4d94', gain: 2.15 },
    ];
    return Array.from({ length: SPARK_COUNT }, (_, i) => {
      const mod = i % 10;
      // 40% flap-tip streaks, 40% windward belly rim streaks, 20% windward nose-shoulder streaks
      const zone: SparkSeed['zone'] = mod < 2 ? 'nose' : mod < 6 ? 'belly' : 'flap';
      let y0 = 2 + ((i * 3.73) % 32);
      let z0 = (((i * 7) % 15) - 7) * 0.52;
      let x0 = R + 0.35 + (i % 4) * 0.3; // >= +4.85 (strictly outside windward +X belly)

      if (zone === 'nose') {
        const t = ((i * 17) % 100) / 100;
        y0 = BARREL_H + t * (NOSE_H - 2.0);
        // Spawn on outer windward bow-shock rim (x0 >= +4.75) so aft -Y trajectory clears the barrel completely
        x0 = R + 0.25 + (i % 5) * 0.26;
        z0 = (((i * 13) % 11) - 5) * 0.55;
      } else if (zone === 'flap') {
        const side = i % 2 === 0 ? 1 : -1;
        const isFwd = i % 4 < 2;
        y0 = isFwd ? 35.8 + (i % 6) * 1.0 : 1.5 + (i % 10) * 1.25;
        z0 = side * (R + (isFwd ? 1.05 + (i % 4) * 0.8 : 1.55 + (i % 5) * 1.05)); // |z0| >= 5.55
        x0 = 0.85 + (i % 4) * 0.38; // strictly windward +X side of flap tips
      }

      const pal = palette[i % palette.length];
      return {
        zone,
        y0,
        z0,
        x0,
        len: 3.4 + (i % 6) * 1.85,
        rad: 0.052 + (i % 4) * 0.024,
        speed: 30 + (i % 7) * 5.8,
        phase: (i * 0.6180339) % 1,
        colorHex: pal.hex,
        colorGain: pal.gain,
      };
    });
  }, []);

  // Initialize root & CoM pivot transforms once on mount (and on stage-separation mount switch)
  // so useFrame is the SOLE owner of transforms at 60-144 FPS with zero 13 Hz React-overwrite jitter.
  useLayoutEffect(() => {
    const liveSnap = getLiveSnapshot();
    const lb = liveSnap.booster;
    const ls = liveSnap.ship;
    if (attachedPosRef.current) attachedPosRef.current.position.set(lb.pos.x, lb.pos.y, lb.pos.z);
    if (attachedRotRef.current) attachedRotRef.current.rotation.set(lb.roll, 0, lb.pitch);
    if (freePosRef.current) freePosRef.current.position.set(ls.pos.x, ls.pos.y, ls.pos.z);
    if (freeRotRef.current) freeRotRef.current.rotation.set(ls.roll, 0, ls.pitch);
  }, [ship.attachedToBooster]);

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

  const showAscentVaporGroup = false;
  const plasma = THREE.MathUtils.clamp(ship.plasmaIntensity, 0, 1);
  const showReentrySparks = visuals.showExhaustFX && plasma > 0.08;

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const liveSnap = getLiveSnapshot();
    const liveAtmo = THREE.MathUtils.clamp(liveSnap.atmosphereFactor, 0, 1);
    const liveSpeed = liveSnap.displaySpeedKmh;
    const livePlasma = THREE.MathUtils.clamp(liveSnap.ship.plasmaIntensity, 0, 1);

    // Prandtl-Glauert Max-Q Supersonic Vapor Cone intensity:
    // Smoothly forms during LIFTOFF_ASCENT (atmosphereFactor in 0.42..0.88 & speed > 260)
    // and smoothly dissolves as Starship exits into vacuum during early MAX_Q_SPACE
    let vaporIntensity = 0;
    if (visuals.showExhaustFX) {
      if (liveSnap.phase === 'LIFTOFF_ASCENT' && liveSpeed > 260) {
        const speedEnv = THREE.MathUtils.smoothstep(liveSpeed, 260, 780);
        const lowAtmoIn = THREE.MathUtils.smoothstep(liveAtmo, 0.42, 0.56);
        const highAtmoOut = 1 - THREE.MathUtils.smoothstep(liveAtmo, 0.74, 0.88);
        vaporIntensity = speedEnv * lowAtmoIn * highAtmoOut;
      } else if (liveSnap.phase === 'MAX_Q_SPACE' && liveSpeed > 260) {
        // Tail end of Max-Q condensation mist smoothly vanishing as rocket exits into vacuum
        vaporIntensity = THREE.MathUtils.smoothstep(liveAtmo, 0.06, 0.34) * 0.78;
      }
    }

    if (vaporConeGroupRef.current) {
      vaporConeGroupRef.current.visible = false;
    }

    if (livePlasma > 0.02) {
      plasmaShellMat.uniforms.uTime.value = t;
      plasmaShellMat.uniforms.uPlasma.value = livePlasma;

      plasmaWakeMat.uniforms.uTime.value = t * 1.12;
      plasmaWakeMat.uniforms.uPlasma.value = livePlasma * 0.82;

      plasmaTailOuterMat.uniforms.uTime.value = t;
      plasmaTailOuterMat.uniforms.uPlasma.value = livePlasma;

      plasmaTailCoreMat.uniforms.uTime.value = t * 1.18;
      plasmaTailCoreMat.uniforms.uPlasma.value = livePlasma;
    }

    if (shipRcsRef.current && liveSnap.rcsVentIntensity > 0.02) {
      const pulse = 0.86 + Math.sin(t * 26) * 0.14;
      shipRcsRef.current.scale.set(pulse, 1, 0.92 + Math.cos(t * 20) * 0.1);
    }

    // Animate Starlink V3 optical laser packet pulses & Argon Hall-effect ion thruster plumes
    if (liveSnap.phase === 'ORBIT_STARLINK') {
      starlinkAssets.laserBeamMat.uniforms.uTime.value = t;
      const liveSats = liveSnap.ship.starlinks;
      for (let i = 0; i < starlinkAssets.ionPlumeMats.length; i++) {
        const sat = liveSats[i];
        const plumeMat = starlinkAssets.ionPlumeMats[i];
        if (!plumeMat) continue;
        if (sat && sat.deployed) {
          const open = THREE.MathUtils.clamp(sat.panelOpen, 0, 1);
          const rawIon = (sat as unknown as { ionThrust?: number }).ionThrust;
          const thrust =
            typeof rawIon === 'number'
              ? THREE.MathUtils.clamp(rawIon, 0, 1)
              : THREE.MathUtils.clamp((open - 0.82) / 0.18, 0, 1);
          plumeMat.uniforms.uTime.value = t + i * 0.73;
          plumeMat.uniforms.uThrust.value = thrust;
        } else {
          plumeMat.uniforms.uThrust.value = 0;
        }
      }
    }

    // Dynamic Re-entry Thermal Soot & Cooled Post-Reentry TPS Scorch
    // Active during SHIP_REENTRY -> SHIP_BELLYFLOP_FLIP -> SHIP_CATCH; ZERO on fresh next-flight stack (PAD_IGNITION / STAGE0_RESTACK / MISSION_COMPLETE)
    const isFreshStackPhase =
      liveSnap.phase === 'PAD_IGNITION' ||
      liveSnap.phase === 'STAGE0_RESTACK' ||
      liveSnap.phase === 'MISSION_COMPLETE';
    const liveReentryScorch = isFreshStackPhase
      ? 0
      : THREE.MathUtils.clamp(liveSnap.ship.reentryScorch ?? 0, 0, 1);
    let sootTarget = liveReentryScorch;
    if (liveSnap.phase === 'SHIP_REENTRY') {
      sootTarget = Math.max(
        liveReentryScorch,
        THREE.MathUtils.clamp(liveSnap.phaseProgress * 0.9 + livePlasma * 0.15, 0, 0.92),
      );
    } else if (
      liveSnap.phase === 'SHIP_BELLYFLOP_FLIP' ||
      liveSnap.phase === 'SHIP_CATCH'
    ) {
      sootTarget = Math.max(liveReentryScorch, 1.0);
    }

    if (isFreshStackPhase) {
      sootLevelRef.current = 0;
    } else {
      sootLevelRef.current = THREE.MathUtils.lerp(sootLevelRef.current, sootTarget, 0.08);
    }

    const soot = sootLevelRef.current;
    const isWet = (visuals.timeOfDay as string) === 'storm' && liveAtmo > 0.5;
    const baseSteelRough = isWet ? 0.14 : 0.18;
    const wetClearcoat = isWet ? 0.44 : 0.08;
    const wetClearcoatRough = isWet ? 0.08 : 0.24;
    if (aftHullMatRef.current) {
      aftHullMatRef.current.color.copy(cleanSteelColor).lerp(aftSootColor, soot);
      aftHullMatRef.current.roughness = THREE.MathUtils.lerp(baseSteelRough, 0.44, soot);
      aftHullMatRef.current.metalness = THREE.MathUtils.lerp(0.92, 0.78, soot);
      aftHullMatRef.current.clearcoat = wetClearcoat;
      aftHullMatRef.current.clearcoatRoughness = wetClearcoatRough;
    }
    if (upperHullMatRef.current) {
      upperHullMatRef.current.color.copy(cleanSteelColor).lerp(upperSootColor, soot * 0.7);
      upperHullMatRef.current.roughness = THREE.MathUtils.lerp(baseSteelRough, 0.34, soot);
      upperHullMatRef.current.clearcoat = wetClearcoat;
      upperHullMatRef.current.clearcoatRoughness = wetClearcoatRough;
    }
    seamScorchMat.opacity = visuals.showXRay ? 0 : soot * 0.58;

    // Persistent SpaceX Flight 10/11 burnt orange-rust & white silica plasma streaks on TPS heatshield
    const tpsScorchBlend = liveReentryScorch > 0.05
      ? THREE.MathUtils.smoothstep(liveReentryScorch, 0.05, 1.0)
      : 0;
    const overlayOpacity = visuals.showXRay ? 0 : tpsScorchBlend * 0.94;
    if (scorchOverlayBarrelMatRef.current) {
      scorchOverlayBarrelMatRef.current.opacity = overlayOpacity;
    }
    if (scorchOverlayNoseMatRef.current) {
      scorchOverlayNoseMatRef.current.opacity = overlayOpacity * 0.88;
    }
    const targetTpsTint = tpsTex?.map ? scorchTpsColor : scorchTpsColorNoTex;
    const tpsRough = THREE.MathUtils.lerp(0.68, 0.86, tpsScorchBlend);
    const tpsMetal = THREE.MathUtils.lerp(0.2, 0.11, tpsScorchBlend);
    if (tpsBarrelMatRef.current) {
      tpsBarrelMatRef.current.color.copy(cleanTpsColor).lerp(targetTpsTint, tpsScorchBlend);
      tpsBarrelMatRef.current.roughness = tpsRough;
      tpsBarrelMatRef.current.metalness = tpsMetal;
      // Glow red-orange ONLY while plasma > 0 during re-entry; cools completely to 0 during catch
      tpsBarrelMatRef.current.emissiveIntensity = livePlasma * 0.55;
    }
    if (tpsNoseMatRef.current) {
      tpsNoseMatRef.current.color.copy(cleanTpsColor).lerp(targetTpsTint, tpsScorchBlend);
      tpsNoseMatRef.current.roughness = tpsRough;
      tpsNoseMatRef.current.metalness = tpsMetal;
      tpsNoseMatRef.current.emissiveIntensity = livePlasma * 0.62;
    }
    for (let i = 0; i < flapTpsMatRefs.current.length; i++) {
      const fMat = flapTpsMatRefs.current[i];
      if (!fMat) continue;
      fMat.color.copy(cleanTpsColor).lerp(targetTpsTint, tpsScorchBlend);
      fMat.roughness = tpsRough;
      fMat.metalness = tpsMetal;
    }

    // Imperative 60-144 FPS transform sync directly from liveSnapshot (zero React stutter!)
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
      const activeReentrySparks = visuals.showExhaustFX && livePlasma > 0.08;
      const activeAscentStreaks = !activeReentrySparks && vaporIntensity > 0.08;

      if (!activeReentrySparks && !activeAscentStreaks) {
        for (let i = 0; i < SPARK_COUNT; i++) {
          sparkDummy.position.set(0, -999, 0);
          sparkDummy.scale.setScalar(0.0001);
          sparkDummy.updateMatrix();
          sMesh.setMatrixAt(i, sparkDummy.matrix);
        }
        sMesh.instanceMatrix.needsUpdate = true;
      } else if (activeReentrySparks) {
        // 110 glowing re-entry friction sparks & plasma streaks streaming aft along -Y / outward
        // strictly outside the windward +X belly rim & flap tips (never piercing the silver dorsal -X hull)
        for (let i = 0; i < SPARK_COUNT; i++) {
          const sp = sparkSeeds[i];
          const life = (sp.phase + t * (sp.speed / 21)) % 1;
          const travel = life * (22 + sp.len * 1.9);
          const y = sp.y0 - travel;
          const x = sp.x0 + life * (sp.zone === 'flap' ? 1.65 : 2.15) + Math.sin(t * 8 + i) * 0.22;
          const z =
            sp.z0 +
            Math.sign(sp.z0 || 1) * life * (sp.zone === 'flap' ? 2.8 : 1.9) +
            Math.cos(t * 7 + i) * 0.22;
          const env = Math.sin(life * Math.PI);
          const streakLen = sp.len * (0.75 + livePlasma * 1.05) * Math.max(0.18, env);
          const streakRad = sp.rad * (0.75 + livePlasma * 0.65) * Math.max(0.14, env);

          sparkDummy.position.set(x, y, z);
          // Orient cylinder along aft -Y airflow with slight outward (+X, ±Z) sweep angle
          sparkDummy.rotation.set(-Math.sign(sp.z0 || 1) * 0.08, 0, 0.07);
          sparkDummy.scale.set(streakRad, streakLen, streakRad);
          sparkDummy.updateMatrix();
          sMesh.setMatrixAt(i, sparkDummy.matrix);

          sparkColorTmp.set(sp.colorHex).multiplyScalar(sp.colorGain * (0.65 + livePlasma * 0.72));
          sMesh.setColorAt(i, sparkColorTmp);
        }
        sMesh.instanceMatrix.needsUpdate = true;
        if (sMesh.instanceColor) sMesh.instanceColor.needsUpdate = true;
      } else {
        // Subtle supersonic condensation & airflow streaks during Max-Q ascent streaming down along -Y
        for (let i = 0; i < SPARK_COUNT; i++) {
          if (i >= 36) {
            sparkDummy.position.set(0, -999, 0);
            sparkDummy.scale.setScalar(0.0001);
            sparkDummy.updateMatrix();
            sMesh.setMatrixAt(i, sparkDummy.matrix);
            continue;
          }
          const sp = sparkSeeds[i];
          const life = (sp.phase + t * 2.15) % 1;
          const angle = (i / 36) * Math.PI * 2 + Math.sin(t * 1.2 + i) * 0.08;
          const ringR = R + 0.65 + life * 2.4;
          const y = BARREL_H + NOSE_H * 0.62 - life * 24;
          const x = Math.cos(angle) * ringR;
          const z = Math.sin(angle) * ringR;
          const env = Math.sin(life * Math.PI);

          sparkDummy.position.set(x, y, z);
          sparkDummy.rotation.set(0, 0, 0);
          sparkDummy.scale.set(
            0.032 * env,
            (2.8 + (i % 4) * 1.15) * env * vaporIntensity,
            0.032 * env,
          );
          sparkDummy.updateMatrix();
          sMesh.setMatrixAt(i, sparkDummy.matrix);

          sparkColorTmp
            .set(i % 4 === 0 ? '#dbeafe' : '#ffffff')
            .multiplyScalar(1.35 * vaporIntensity);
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
  const isWetSteel = (visuals.timeOfDay as string) === 'storm' && snapshot.atmosphereFactor > 0.5;
  const steelRoughness = isWetSteel ? 0.14 : 0.18;
  const steelClearcoat = isWetSteel ? 0.44 : 0.08;
  const steelClearcoatRoughness = isWetSteel ? 0.08 : 0.24;
  const shipFuelFrac = THREE.MathUtils.clamp(ship.fuelPct / 100, 0.03, 1);
  const shipLoxH = 10.2 * shipFuelFrac;
  const shipCh4H = 9.0 * shipFuelFrac;
  const remainingStarlinkWafers = Math.max(2, 10 - ship.deployedStarlinkCount);
  const rcsIntensity = THREE.MathUtils.clamp(snapshot.rcsVentIntensity, 0, 1);
  // Surface LOX frost band hugging Ship LOX tank in standby & liftoff, smoothly fading out on ascent
  const isShipCryoPhase =
    !snapshot.hasLaunched ||
    snapshot.phase === 'PAD_IGNITION' ||
    snapshot.phase === 'LIFTOFF_ASCENT';
  const shipLoxFrostAlpha =
    !showXRay && isShipCryoPhase && shipFuelFrac > 0.08
      ? THREE.MathUtils.smoothstep(snapshot.atmosphereFactor, 0.56, 0.94) * shipFuelFrac
      : 0;

  // Consecutive deployed Starlinks with panelOpen > 0.65 for Animated Optical Inter-Satellite Laser Links
  const laserLinkTransforms: Array<{
    midpoint: [number, number, number];
    length: number;
    quaternion: THREE.Quaternion;
  }> = [];
  if (snapshot.phase === 'ORBIT_STARLINK') {
    const linkedSats = ship.starlinks
      .filter((s) => s.deployed && s.panelOpen > 0.65)
      .sort((a, b) => a.id - b.id);
    const upAxis = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < linkedSats.length - 1; i++) {
      const a = linkedSats[i];
      const b = linkedSats[i + 1];
      // Connect optical laser terminal pods cleanly (slight +0.16 Y dorsal pod elevation)
      const vA = new THREE.Vector3(a.pos.x, a.pos.y + 0.16, a.pos.z);
      const vB = new THREE.Vector3(b.pos.x, b.pos.y + 0.16, b.pos.z);
      const delta = vB.clone().sub(vA);
      const len = delta.length();
      if (len > 0.2) {
        const quat = new THREE.Quaternion().setFromUnitVectors(upAxis, delta.normalize());
        laserLinkTransforms.push({
          midpoint: [(vA.x + vB.x) * 0.5, (vA.y + vB.y) * 0.5, (vA.z + vB.z) * 0.5],
          length: len,
          quaternion: quat,
        });
      }
    }
  }

  // Pez Dispenser internal wafer stack & mechanical pusher bar stroke synced with active sliding satellite
  const bayWaferCount = Math.max(0, 8 - ship.deployedStarlinkCount);
  let pusherStroke = 0;
  for (let i = 0; i < ship.starlinks.length; i++) {
    const s = ship.starlinks[i];
    if (!s.deployed) continue;
    const sp = (s as unknown as { slideProgress?: number }).slideProgress;
    if (typeof sp === 'number') {
      if (sp > 0 && sp < 1) {
        pusherStroke = Math.max(pusherStroke, Math.sin(sp * Math.PI));
      }
    } else {
      const d = Math.hypot(s.pos.x - -4.7, s.pos.y - 30.0, s.pos.z);
      if (d < 3.2) {
        const raw = THREE.MathUtils.clamp(d / 3.2, 0, 1);
        pusherStroke = Math.max(pusherStroke, Math.sin(raw * Math.PI));
      }
    }
  }

  const shipBody = (
    <group>
      {/* ===================== GLEAMING SILVER 304L STAINLESS HULL (with Dynamic Re-entry Thermal Soot) ===================== */}
      {/* Lower Aft Steel Ring (y = 0..11m) — darkens & bronze-tints during/after SHIP_REENTRY */}
      <mesh position={[0, 5.5, 0]} castShadow={!showXRay} receiveShadow={!showXRay}>
        <cylinderGeometry args={[R, R, 11, 44]} />
        <meshPhysicalMaterial
          ref={aftHullMatRef}
          color="#adb8c4"
          map={steelTex?.map}
          normalMap={steelTex?.normalMap}
          normalScale={steelNormalScale}
          roughnessMap={steelTex?.roughnessMap}
          bumpMap={steelTex?.bumpMap}
          bumpScale={0.018}
          metalness={0.92}
          roughness={steelRoughness}
          clearcoat={steelClearcoat}
          clearcoatRoughness={steelClearcoatRoughness}
          anisotropy={0.58}
          envMapIntensity={1.55}
          transparent={showXRay}
          opacity={showXRay ? 0.22 : 1}
          depthWrite={!showXRay}
        />
      </mesh>

      {/* Mid-Upper Barrel Steel Ring (y = 11..34m) */}
      <mesh position={[0, 22.5, 0]} castShadow={!showXRay} receiveShadow={!showXRay}>
        <cylinderGeometry args={[R, R, 23, 44]} />
        <meshPhysicalMaterial
          ref={upperHullMatRef}
          color="#adb8c4"
          map={steelTex?.map}
          normalMap={steelTex?.normalMap}
          normalScale={steelNormalScale}
          roughnessMap={steelTex?.roughnessMap}
          bumpMap={steelTex?.bumpMap}
          bumpScale={0.018}
          metalness={0.92}
          roughness={steelRoughness}
          clearcoat={steelClearcoat}
          clearcoatRoughness={steelClearcoatRoughness}
          anisotropy={0.58}
          envMapIntensity={1.55}
          transparent={showXRay}
          opacity={showXRay ? 0.22 : 1}
          depthWrite={!showXRay}
        />
      </mesh>

      {/* Surface LOX Frost Band hugging Starship LOX Tank Section (y = 3.2..13.8m, strictly inside heatshield radius) */}
      {shipLoxFrostAlpha > 0.01 && (
        <group>
          <mesh position={[0, 8.5, 0]}>
            <cylinderGeometry args={[R + 0.016, R + 0.016, 8.4, 36, 1, true]} />
            <meshStandardMaterial
              color="#e4eef8"
              metalness={0.04}
              roughness={0.92}
              transparent
              opacity={0.18 * shipLoxFrostAlpha}
              depthWrite={false}
            />
          </mesh>
          <mesh position={[0, 13.5, 0]}>
            <cylinderGeometry args={[R + 0.015, R + 0.015, 1.8, 36, 1, true]} />
            <meshStandardMaterial
              color="#e4eef8"
              metalness={0.04}
              roughness={0.92}
              transparent
              opacity={0.08 * shipLoxFrostAlpha}
              depthWrite={false}
            />
          </mesh>
          <mesh position={[0, 3.5, 0]}>
            <cylinderGeometry args={[R + 0.015, R + 0.015, 1.8, 36, 1, true]} />
            <meshStandardMaterial
              color="#e4eef8"
              metalness={0.04}
              roughness={0.92}
              transparent
              opacity={0.08 * shipLoxFrostAlpha}
              depthWrite={false}
            />
          </mesh>
        </group>
      )}

      {/* Subtle Heatshield-Boundary Thermal Scorch / Soot Strips (activated imperatively during re-entry) */}
      {([-1, 1] as const).map((side) => (
        <mesh
          key={`soot-seam-${side}`}
          position={[0, BARREL_H / 2, 0]}
          material={seamScorchMat}
        >
          <cylinderGeometry
            args={[
              R + 0.025,
              R + 0.025,
              BARREL_H - 0.6,
              12,
              1,
              true,
              side === 1 ? -0.24 : Math.PI - 0.02,
              0.26,
            ]}
          />
        </mesh>
      ))}

      {/* Crisp Steel-to-TPS Edge Seam Retainer Trim along both ±Z heatshield boundaries */}
      {!showXRay &&
        ([-1, 1] as const).map((side) => (
          <mesh key={`tps-edge-trim-${side}`} position={[0.02, BARREL_H / 2, side * (R + 0.04)]}>
            <boxGeometry args={[0.14, BARREL_H, 0.09]} />
            <meshStandardMaterial color="#2c333e" metalness={0.78} roughness={0.38} />
          </mesh>
        ))}

      {/* 2 Prominent 3D Aerodynamic Raceway Chines on Opposite Dorsal Flanks (clear of Pez slot, flaps & catch pins) */}
      {([-1, 1] as const).map((side) => {
        const chineAngle = side * (118 * (Math.PI / 180));
        const cx = Math.cos(chineAngle) * (R + 0.1);
        const cz = Math.sin(chineAngle) * (R + 0.1);
        return (
          <group
            key={`ship-chine-${side}`}
            position={[cx, 0, cz]}
            rotation={[0, -chineAngle, 0]}
          >
            {/* Dark thermal-blanket backing strip */}
            <mesh position={[-0.06, 18.0, 0]}>
              <boxGeometry args={[0.14, 31.4, 0.86]} />
              <meshStandardMaterial
                color="#1d232b"
                metalness={0.28}
                roughness={0.78}
                transparent={showXRay}
                opacity={showXRay ? 0.2 : 1}
                depthWrite={!showXRay}
              />
            </mesh>
            {/* Main brushed stainless aerodynamic raceway fairing */}
            <mesh position={[0.1, 18.0, 0]} castShadow={!showXRay}>
              <boxGeometry args={[0.34, 30.2, 0.62]} />
              <meshStandardMaterial
                color="#98a3b0"
                map={steelTex?.map}
                normalMap={steelTex?.normalMap}
                normalScale={steelNormalScale}
                roughnessMap={steelTex?.roughnessMap}
                bumpMap={steelTex?.bumpMap}
                bumpScale={0.016}
                metalness={0.92}
                roughness={0.22}
                envMapIntensity={1.1}
                transparent={showXRay}
                opacity={showXRay ? 0.24 : 1}
                depthWrite={!showXRay}
              />
            </mesh>
            {/* Smooth Multi-Segment Aerodynamic Tapered Top & Bottom Fairing Caps */}
            <mesh position={[0.08, 33.5, 0]} scale={[0.72, 1, 1.0]} castShadow={!showXRay}>
              <cylinderGeometry args={[0.18, 0.34, 0.85, 14]} />
              <meshStandardMaterial
                color="#98a3b0"
                metalness={0.92}
                roughness={0.22}
                envMapIntensity={1.1}
                transparent={showXRay}
                opacity={showXRay ? 0.22 : 1}
                depthWrite={!showXRay}
              />
            </mesh>
            <mesh position={[0.03, 34.2, 0]} scale={[0.68, 1, 1.0]} castShadow={!showXRay}>
              <cylinderGeometry args={[0.04, 0.18, 0.62, 14]} />
              <meshStandardMaterial
                color="#94a0ad"
                metalness={0.92}
                roughness={0.22}
                envMapIntensity={1.1}
                transparent={showXRay}
                opacity={showXRay ? 0.22 : 1}
                depthWrite={!showXRay}
              />
            </mesh>
            <mesh position={[0.08, 2.5, 0]} scale={[0.72, 1, 1.0]} castShadow={!showXRay}>
              <cylinderGeometry args={[0.34, 0.18, 0.85, 14]} />
              <meshStandardMaterial
                color="#8c97a4"
                metalness={0.9}
                roughness={0.24}
                transparent={showXRay}
                opacity={showXRay ? 0.22 : 1}
                depthWrite={!showXRay}
              />
            </mesh>
            <mesh position={[0.03, 1.8, 0]} scale={[0.68, 1, 1.0]} castShadow={!showXRay}>
              <cylinderGeometry args={[0.18, 0.04, 0.62, 14]} />
              <meshStandardMaterial
                color="#7c8794"
                metalness={0.88}
                roughness={0.28}
                transparent={showXRay}
                opacity={showXRay ? 0.22 : 1}
                depthWrite={!showXRay}
              />
            </mesh>
            {/* Structural clamping brackets */}
            {[5, 10, 15, 20, 25, 30].map((by) => (
              <mesh key={`sbr-${side}-${by}`} position={[0.14, by, 0]}>
                <boxGeometry args={[0.46, 0.28, 0.78]} />
                <meshStandardMaterial
                  color="#3b434f"
                  metalness={0.78}
                  roughness={0.36}
                  transparent={showXRay}
                  opacity={showXRay ? 0.22 : 1}
                  depthWrite={!showXRay}
                />
              </mesh>
            ))}
          </group>
        );
      })}

      {/* External Dorsal Centerline Cable Raceway & Recessed Aft Quick-Disconnect (SQD) Refueling Port (-X side) */}
      {!showXRay && (
        <group>
          {/* Sleek Centerline Avionics/Propellant Spine Conduit below Pez Dispenser (y = 2..27.4m) */}
          <mesh position={[-(R + 0.08), 14.7, 0]} castShadow>
            <boxGeometry args={[0.18, 25.4, 0.34]} />
            <meshStandardMaterial
              color="#98a3b0"
              map={steelTex?.map}
              roughnessMap={steelTex?.roughnessMap}
              metalness={0.92}
              roughness={0.22}
              envMapIntensity={1.1}
            />
          </mesh>
          {/* Recessed Ship Quick-Disconnect (SQD) Refueling Port Ring at y = 19.0m (aligns with 90m Tower SQD Arm!) */}
          <group position={[-(R + 0.04), 19.0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.68, 0.74, 0.16, 20]} />
              <meshStandardMaterial
                color="#495360"
                map={metalPlateTex?.map}
                normalMap={metalPlateTex?.normalMap}
                normalScale={metalNormalScale}
                roughnessMap={metalPlateTex?.roughnessMap}
                metalness={0.82}
                roughness={0.34}
              />
            </mesh>
            <mesh position={[0, 0.06, 0]}>
              <cylinderGeometry args={[0.52, 0.52, 0.08, 18]} />
              <meshStandardMaterial color="#181e27" metalness={0.62} roughness={0.55} />
            </mesh>
            {/* Twin Machined Cryo LOX & CH4 Quick-Disconnect Coupling Sockets */}
            {([-0.22, 0.22] as const).map((sz) => (
              <mesh key={`sqd-port-${sz}`} position={[0, 0.11, sz]}>
                <cylinderGeometry args={[0.14, 0.16, 0.12, 14]} />
                <meshStandardMaterial color="#b4c0cc" metalness={0.9} roughness={0.22} />
              </mesh>
            ))}
          </group>
        </group>
      )}

      <mesh
        geometry={noseGeo}
        position={[0, BARREL_H, 0]}
        castShadow={!showXRay}
        receiveShadow={!showXRay}
      >
        <meshPhysicalMaterial
          color="#adb8c4"
          map={steelTex?.map}
          normalMap={steelTex?.normalMap}
          normalScale={steelNormalScale}
          roughnessMap={steelTex?.roughnessMap}
          bumpMap={steelTex?.bumpMap}
          bumpScale={0.018}
          metalness={0.92}
          roughness={steelRoughness}
          clearcoat={steelClearcoat}
          clearcoatRoughness={steelClearcoatRoughness}
          anisotropy={0.58}
          envMapIntensity={1.55}
          transparent={showXRay}
          opacity={showXRay ? 0.22 : 1}
          depthWrite={!showXRay}
        />
      </mesh>

      {/* Flush Weathered Dark-Charcoal Metallic Ceramic Nosecone Tip Cap (seamless overlap with TPS nosecone) */}
      {!showXRay && (
        <group position={[0, BARREL_H, 0]}>
          <mesh geometry={noseTipCapGeo} castShadow receiveShadow>
            <meshStandardMaterial
              color="#252a32"
              normalMap={metalPlateTex?.normalMap}
              normalScale={metalNormalScale}
              roughnessMap={metalPlateTex?.roughnessMap}
              metalness={0.35}
              roughness={0.52}
              envMapIntensity={0.95}
            />
          </mesh>
        </group>
      )}

      {[6, 12, 18, 24, 30, 34].map((wy) => (
        <mesh key={wy} position={[0, wy, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[R + 0.02, 0.04, 6, 36]} />
          <meshStandardMaterial
            color="#9aa6b4"
            metalness={0.9}
            roughness={0.24}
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
        ref={heatshieldRef}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart?.('heatshield');
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
          onHoverPart?.('heatshield');
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'auto';
          onHoverPart?.(null);
        }}
      >
        <mesh position={[0, BARREL_H / 2, 0]} castShadow={!showXRay} receiveShadow={!showXRay}>
          <cylinderGeometry args={[R + 0.055, R + 0.055, BARREL_H, 32, 1, true, 0, Math.PI]} />
          <meshStandardMaterial
            ref={tpsBarrelMatRef}
            color="#e2e7ee"
            map={tpsTex?.map}
            normalMap={tpsTex?.normalMap}
            normalScale={tpsNormalScale}
            roughnessMap={tpsTex?.roughnessMap}
            bumpMap={tpsTex?.bumpMap}
            bumpScale={0.045}
            roughness={0.68}
            metalness={0.2}
            envMapIntensity={1.15}
            emissive="#ff5a1f"
            emissiveIntensity={plasma * 0.45}
            transparent={showXRay}
            opacity={showXRay ? 0.22 : 1}
            depthWrite={!showXRay}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Flight 10/11 Burnt Orange-Rust & White Silica Re-entry Scorch Overlay (Barrel) */}
        {reentryScorchTex && (
          <mesh position={[0, BARREL_H / 2, 0]} renderOrder={2}>
            <cylinderGeometry args={[R + 0.072, R + 0.072, BARREL_H, 32, 1, true, 0, Math.PI]} />
            <meshStandardMaterial
              ref={scorchOverlayBarrelMatRef}
              map={reentryScorchTex}
              transparent
              opacity={0}
              roughness={0.82}
              metalness={0.08}
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-1}
              side={THREE.FrontSide}
            />
          </mesh>
        )}

        <mesh
          geometry={heatshieldNoseGeo}
          position={[0, BARREL_H, 0]}
          castShadow={!showXRay}
        >
          <meshStandardMaterial
            ref={tpsNoseMatRef}
            color="#e2e7ee"
            map={tpsTex?.map}
            normalMap={tpsTex?.normalMap}
            normalScale={tpsNormalScale}
            roughnessMap={tpsTex?.roughnessMap}
            bumpMap={tpsTex?.bumpMap}
            bumpScale={0.045}
            roughness={0.68}
            metalness={0.2}
            envMapIntensity={1.15}
            emissive="#ff5a1f"
            emissiveIntensity={plasma * 0.52}
            transparent={showXRay}
            opacity={showXRay ? 0.22 : 1}
            depthWrite={!showXRay}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Flight 10/11 Burnt Orange-Rust & White Silica Re-entry Scorch Overlay (Nosecone) */}
        {reentryScorchTex && (
          <mesh
            geometry={heatshieldNoseGeo}
            position={[0, BARREL_H, 0]}
            scale={[1.004, 1.001, 1.004]}
            renderOrder={2}
          >
            <meshStandardMaterial
              ref={scorchOverlayNoseMatRef}
              map={reentryScorchTex}
              transparent
              opacity={0}
              roughness={0.84}
              metalness={0.06}
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-1}
              side={THREE.FrontSide}
            />
          </mesh>
        )}
      </group>

      {/* ===================== 4 ARTICULATED FLAPS (2 FORWARD + 2 AFT, Clickable -> 'flaps4') ===================== */}
      <group
        ref={flaps4Ref}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart?.('flaps4');
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
          onHoverPart?.('flaps4');
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'auto';
          onHoverPart?.(null);
        }}
      >
        {([-1, 1] as const).map((side) => {
          const fwdAngle = side * ship.forwardFlapAngle * 0.85;
          const aftAngle = side * ship.aftFlapAngle * 0.85;

          return (
            <group key={side}>
              {/* Stationary Forward Flap Metallic Thermal Aero Hinge Cover (Block 1/2 style, clear of flap rotation) */}
              {!showXRay && (
                <group position={[0.2, 38.5, side * (R - 0.82)]}>
                  <mesh position={[0.26, 0, -side * 0.14]} castShadow>
                    <cylinderGeometry args={[0.56, 0.64, 5.75, 16, 1, false, 0, Math.PI]} />
                    <meshStandardMaterial
                      color="#3a4350"
                      map={metalPlateTex?.map}
                      normalMap={metalPlateTex?.normalMap}
                      normalScale={metalNormalScale}
                      roughnessMap={metalPlateTex?.roughnessMap}
                      metalness={0.82}
                      roughness={0.36}
                    />
                  </mesh>
                  {/* Upper & Lower Tapered Hinge Shroud Caps */}
                  <mesh position={[0.14, 3.25, -side * 0.12]} scale={[0.85, 1, 0.9]}>
                    <cylinderGeometry args={[0.12, 0.54, 0.9, 14]} />
                    <meshStandardMaterial color="#4b5563" metalness={0.84} roughness={0.34} />
                  </mesh>
                  <mesh position={[0.14, -3.25, -side * 0.12]} scale={[0.85, 1, 0.9]}>
                    <cylinderGeometry args={[0.62, 0.16, 0.9, 14]} />
                    <meshStandardMaterial color="#4b5563" metalness={0.84} roughness={0.34} />
                  </mesh>
                </group>
              )}

              {/* Forward Canard Flap (y = 38.5m) */}
              <group position={[0.15, 38.5, side * (R - 0.55)]} rotation={[0, fwdAngle, 0]}>
                <mesh position={[0, 0, 0]} castShadow>
                  <cylinderGeometry args={[0.38, 0.45, 5.2, 14]} />
                  <meshStandardMaterial
                    color="#4b5563"
                    map={metalPlateTex?.map}
                    roughnessMap={metalPlateTex?.roughnessMap}
                    metalness={0.78}
                    roughness={0.36}
                  />
                </mesh>
                {/* Machined Hinge Bearing Clevis Rings */}
                {[-1.8, 0, 1.8].map((hy) => (
                  <mesh key={`fwd-clevis-${hy}`} position={[0, hy, 0]} rotation={[Math.PI / 2, 0, 0]}>
                    <torusGeometry args={[0.45, 0.055, 8, 16]} />
                    <meshStandardMaterial color="#7d8896" metalness={0.88} roughness={0.26} />
                  </mesh>
                ))}
                <mesh position={[-0.08, 0, side * 1.9]} castShadow>
                  <boxGeometry args={[0.32, 5.4, 3.8]} />
                  <meshStandardMaterial
                    color="#adb8c4"
                    map={steelTex?.map}
                    normalMap={steelTex?.normalMap}
                    normalScale={steelNormalScale}
                    roughnessMap={steelTex?.roughnessMap}
                    bumpMap={steelTex?.bumpMap}
                    bumpScale={0.018}
                    metalness={0.92}
                    roughness={0.18}
                    envMapIntensity={1.55}
                  />
                </mesh>
                <mesh position={[0.12, 0, side * 1.9]}>
                  <boxGeometry args={[0.14, 5.3, 3.72]} />
                  <meshStandardMaterial
                    ref={(el) => {
                      flapTpsMatRefs.current[side === -1 ? 0 : 1] = el;
                    }}
                    color="#e2e7ee"
                    map={tpsTex?.map}
                    normalMap={tpsTex?.normalMap}
                    normalScale={tpsNormalScale}
                    roughnessMap={tpsTex?.roughnessMap}
                    bumpMap={tpsTex?.bumpMap}
                    bumpScale={0.045}
                    roughness={0.68}
                    metalness={0.2}
                    envMapIntensity={1.15}
                    emissive="#ff6e2e"
                    emissiveIntensity={plasma * 0.82}
                  />
                </mesh>
                {/* Dark Thermal Outer Edge Perimeter Trim */}
                <mesh position={[0.02, 0, side * 3.82]}>
                  <boxGeometry args={[0.34, 5.42, 0.14]} />
                  <meshStandardMaterial color="#252c36" metalness={0.74} roughness={0.42} />
                </mesh>
              </group>

              {/* Stationary Aft Flap Metallic Thermal Aero Hinge Cover (Block 1/2 style, clear of flap rotation) */}
              {!showXRay && (
                <group position={[0.2, 7.5, side * (R - 0.36)]}>
                  <mesh position={[0.32, 0, -side * 0.14]} castShadow>
                    <cylinderGeometry args={[0.76, 0.82, 13.4, 16, 1, false, 0, Math.PI]} />
                    <meshStandardMaterial
                      color="#353e4a"
                      map={metalPlateTex?.map}
                      normalMap={metalPlateTex?.normalMap}
                      normalScale={metalNormalScale}
                      roughnessMap={metalPlateTex?.roughnessMap}
                      metalness={0.82}
                      roughness={0.36}
                    />
                  </mesh>
                  {/* Upper Tapered Aero Fairing Hood above Aft Flap Root */}
                  <mesh position={[0.18, 7.35, -side * 0.1]} scale={[0.82, 1, 0.9]}>
                    <cylinderGeometry args={[0.16, 0.74, 1.45, 16]} />
                    <meshStandardMaterial color="#485260" metalness={0.84} roughness={0.34} />
                  </mesh>
                  {/* Lower Aft Hinge Skirt Bumper */}
                  <mesh position={[0.18, -7.05, -side * 0.1]} scale={[0.82, 1, 0.9]}>
                    <cylinderGeometry args={[0.8, 0.42, 0.75, 16]} />
                    <meshStandardMaterial color="#3c4552" metalness={0.84} roughness={0.36} />
                  </mesh>
                </group>
              )}

              {/* Large Aft Aerodynamic Flap (y = 7.5m) */}
              <group position={[0.15, 7.5, side * (R - 0.15)]} rotation={[0, aftAngle, 0]}>
                <mesh position={[0, 0, 0]} castShadow>
                  <cylinderGeometry args={[0.52, 0.58, 12.2, 16]} />
                  <meshStandardMaterial
                    color="#444e5c"
                    map={metalPlateTex?.map}
                    roughnessMap={metalPlateTex?.roughnessMap}
                    metalness={0.78}
                    roughness={0.36}
                  />
                </mesh>
                {/* Machined Hinge Bearing Clevis Rings */}
                {[-4.2, -1.4, 1.4, 4.2].map((hy) => (
                  <mesh key={`aft-clevis-${hy}`} position={[0, hy, 0]} rotation={[Math.PI / 2, 0, 0]}>
                    <torusGeometry args={[0.58, 0.065, 8, 16]} />
                    <meshStandardMaterial color="#7d8896" metalness={0.88} roughness={0.26} />
                  </mesh>
                ))}
                <mesh position={[-0.1, 0, side * 2.85]} castShadow>
                  <boxGeometry args={[0.45, 13.0, 5.7]} />
                  <meshStandardMaterial
                    color="#adb8c4"
                    map={steelTex?.map}
                    normalMap={steelTex?.normalMap}
                    normalScale={steelNormalScale}
                    roughnessMap={steelTex?.roughnessMap}
                    bumpMap={steelTex?.bumpMap}
                    bumpScale={0.018}
                    metalness={0.92}
                    roughness={0.18}
                    envMapIntensity={1.55}
                  />
                </mesh>
                <mesh position={[0.16, 0, side * 2.85]}>
                  <boxGeometry args={[0.16, 12.85, 5.6]} />
                  <meshStandardMaterial
                    ref={(el) => {
                      flapTpsMatRefs.current[side === -1 ? 2 : 3] = el;
                    }}
                    color="#e2e7ee"
                    map={tpsTex?.map}
                    normalMap={tpsTex?.normalMap}
                    normalScale={tpsNormalScale}
                    roughnessMap={tpsTex?.roughnessMap}
                    bumpMap={tpsTex?.bumpMap}
                    bumpScale={0.045}
                    roughness={0.68}
                    metalness={0.2}
                    envMapIntensity={1.15}
                    emissive="#ff6e2e"
                    emissiveIntensity={plasma * 0.82}
                  />
                </mesh>
                {/* Dark Thermal Outer Edge Perimeter Trim */}
                <mesh position={[0.02, 0, side * 5.72]}>
                  <boxGeometry args={[0.46, 13.04, 0.16]} />
                  <meshStandardMaterial color="#252c36" metalness={0.74} roughness={0.42} />
                </mesh>
              </group>
            </group>
          );
        })}
      </group>

      {/* Sideways RCS vent cones removed for clean photoreal hull */}

      {/* ===================== 2 REINFORCED FORWARD CATCH PINS ON CYLINDRICAL HULL (y = 32.0m, ±5.35m along Z) ===================== */}
      {([-1, 1] as const).map((side) => (
        <group
          key={`ship-pin-${side}`}
          position={[0, SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y, side * R]}
        >
          {/* Forged Load-Spreader Gusset Plate bolted flush to hull */}
          <mesh position={[0, 0, -side * 0.04]} castShadow>
            <boxGeometry args={[1.38, 1.95, 0.22]} />
            <meshStandardMaterial
              color="#636f7c"
              map={metalPlateTex?.map}
              normalMap={metalPlateTex?.normalMap}
              normalScale={metalNormalScale}
              roughnessMap={metalPlateTex?.roughnessMap}
              metalness={0.84}
              roughness={0.34}
            />
          </mesh>
          {/* Structural root mount flush on 4.5m cylindrical hull below forward flaps */}
          <mesh position={[0, 0, side * 0.22]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.46, 0.58, 0.48, 20]} />
            <meshStandardMaterial color="#7b8794" metalness={0.84} roughness={0.28} />
          </mesh>
          {/* Load-bearing stainless catch pin shaft extending cleanly to ±5.35m */}
          <mesh position={[0, 0, side * 0.62]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.36, 0.39, 0.82, 20]} />
            <meshStandardMaterial color="#e6edf3" metalness={0.9} roughness={0.18} />
          </mesh>
          {/* Hardened bronze-steel tip cap at ±5.35m (matches Mechazilla Chopsticks) */}
          <mesh position={[0, 0, side * 0.85]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.44, 0.38, 0.16, 20]} />
            <meshStandardMaterial color="#d98c2b" metalness={0.84} roughness={0.24} />
          </mesh>
        </group>
      ))}

      {/* ===================== PEZ DISPENSER PAYLOAD BAY + STARLINK V3 SATELLITES (Clickable -> 'pez_starlink') ===================== */}
      <group ref={pezStarlinkRef}>
        <group
          position={[-4.48, 30.0, 0]}
          onClick={(e) => {
            e.stopPropagation();
            onSelectPart?.('pez_starlink');
          }}
          onPointerOver={(e) => {
            e.stopPropagation();
            document.body.style.cursor = 'pointer';
            onHoverPart?.('pez_starlink');
          }}
          onPointerOut={() => {
            document.body.style.cursor = 'auto';
            onHoverPart?.(null);
          }}
        >
          {/* Outer dark metallic bezel frame flush on -X dorsal hull */}
          <mesh position={[0.06, 0, 0]}>
            <boxGeometry args={[0.24, 2.35, 4.75]} />
            <meshStandardMaterial color="#2a323d" metalness={0.78} roughness={0.34} />
          </mesh>
          {/* Crisp Recessed Panel Seam Trim & Twin Linear Actuator Guide Rails */}
          {([-2.38, 2.38] as const).map((rz) => (
            <mesh key={`pez-rail-${rz}`} position={[-0.08, 0.95, rz]}>
              <boxGeometry args={[0.1, 4.2, 0.12]} />
              <meshStandardMaterial color="#586372" metalness={0.84} roughness={0.3} />
            </mesh>
          ))}
          {([-1.18, 1.18] as const).map((ry) => (
            <mesh key={`pez-seam-${ry}`} position={[-0.05, ry, 0]}>
              <boxGeometry args={[0.08, 0.08, 4.86]} />
              <meshStandardMaterial color="#181e26" metalness={0.7} roughness={0.42} />
            </mesh>
          ))}
          {/* Recessed dark thermal baffle cavity facing -X (zero artificial neon-blue glow) */}
          <mesh position={[0.38, 0, 0]}>
            <boxGeometry args={[0.92, 1.96, 4.36]} />
            <meshStandardMaterial color="#0a0e15" roughness={0.85} metalness={0.25} />
          </mesh>
          {/* Neutral cool-white overhead LED inspection bar inside bay ceiling */}
          <mesh position={[0.04, 0.89, 0]}>
            <boxGeometry args={[0.16, 0.055, 3.82]} />
            <meshStandardMaterial
              color="#e2eeff"
              emissive="#e2eeff"
              emissiveIntensity={pezOpen * 1.15}
              roughness={0.24}
            />
          </mesh>
          {/* Twin horizontal stainless-steel deployment guide rails */}
          {([-1.72, 1.72] as const).map((gz) => (
            <mesh
              key={`pez-guide-${gz}`}
              position={[0.14, -0.82, gz]}
              geometry={starlinkAssets.guideRailGeo}
              material={starlinkAssets.railMat}
            />
          ))}
          {/* Internal stacked Starlink V3 wafer magazine stepping down as satellites deploy */}
          {pezOpen > 0.05 &&
            Array.from({ length: bayWaferCount }, (_, wIdx) => (
              <mesh
                key={`bay-wafer-${wIdx}`}
                position={[0.32, -0.7 + wIdx * 0.19, 0]}
                geometry={starlinkAssets.waferGeo}
                material={starlinkAssets.chassisMat}
              />
            ))}
          {/* Animated mechanical pusher bar + twin linear push rods stroking outward along -X */}
          {pezOpen > 0.05 && (
            <group position={[0.42 - pusherStroke * 0.72, -0.64, 0]}>
              <mesh
                geometry={starlinkAssets.pusherBarGeo}
                material={starlinkAssets.railMat}
              />
              {([-1.24, 1.24] as const).map((rz) => (
                <mesh
                  key={`pusher-rod-${rz}`}
                  position={[0.46, 0, rz]}
                  rotation={[0, 0, Math.PI / 2]}
                  geometry={starlinkAssets.pusherRodGeo}
                  material={starlinkAssets.anodizedFrameMat}
                />
              ))}
            </group>
          )}
          {/* Animated sliding stainless-steel Pez Dispenser door */}
          <mesh position={[-0.08, pezOpen * 2.15, 0]} castShadow>
            <boxGeometry args={[0.14, 2.02, 4.42]} />
            <meshStandardMaterial
              color="#adb8c4"
              map={steelTex?.map}
              normalMap={steelTex?.normalMap}
              normalScale={steelNormalScale}
              roughnessMap={steelTex?.roughnessMap}
              bumpMap={steelTex?.bumpMap}
              bumpScale={0.018}
              metalness={0.95}
              roughness={0.18}
              envMapIntensity={1.15}
            />
          </mesh>
        </group>

        {/* SCULPTED STARLINK V3 SATELLITES IN SHIP LOCAL FRAME (PEZ DISPENSER ALIGNED) */}
        {ship.starlinks.map((sat, satIdx) => {
          if (!sat.deployed) return null;
          const open = THREE.MathUtils.clamp(sat.panelOpen, 0, 1);
          const rawIon = (sat as unknown as { ionThrust?: number }).ionThrust;
          const ionThrust =
            typeof rawIon === 'number'
              ? THREE.MathUtils.clamp(rawIon, 0, 1)
              : THREE.MathUtils.clamp((open - 0.82) / 0.18, 0, 1);

          // 3-segment Z-fold accordion solar wing unfolding stages (tightly stacked at open=0, coplanar 11.87m span at open=1)
          const SEG_LEN = 1.42;
          const p1 = THREE.MathUtils.smoothstep(open, 0.0, 0.5);
          const p2 = THREE.MathUtils.smoothstep(open, 0.2, 0.78);
          const p3 = THREE.MathUtils.smoothstep(open, 0.45, 1.0);
          const ionPlumeMat = starlinkAssets.ionPlumeMats[satIdx % starlinkAssets.ionPlumeMats.length];

          return (
            <group
              key={sat.id}
              position={[sat.pos.x, sat.pos.y, sat.pos.z]}
              rotation={[0.04 * open * ((sat.id % 3) - 1), 0, 0]}
              onClick={(e) => {
                e.stopPropagation();
                onSelectPart?.('pez_starlink');
              }}
              onPointerOver={(e) => {
                e.stopPropagation();
                document.body.style.cursor = 'pointer';
                onHoverPart?.('pez_starlink');
              }}
              onPointerOut={() => {
                document.body.style.cursor = 'auto';
                onHoverPart?.(null);
              }}
            >
              {/* Machined Aerospace Alloy Flat-Pack Bus Chassis (2.35 x 0.22 x 3.35 m) */}
              <mesh
                castShadow
                geometry={starlinkAssets.chassisGeo}
                material={starlinkAssets.chassisMat}
              />
              {/* Dark Anodized Structural Perimeter Edge Frame */}
              <mesh
                geometry={starlinkAssets.chassisFrameGeo}
                material={starlinkAssets.anodizedFrameMat}
              />

              {/* Nadir (-Y) Earth-Facing Metallic Trim & 4 Ceramic-Grey Ka/Ku/E-Band Phased-Array Tiles */}
              <mesh
                position={[0, -0.112, 0]}
                geometry={starlinkAssets.nadirPlateGeo}
                material={starlinkAssets.nadirTrimMat}
              />
              {([-0.54, 0.54] as const).map((ax) =>
                ([-0.78, 0.78] as const).map((az) => (
                  <mesh
                    key={`ant-${ax}-${az}`}
                    position={[ax, -0.128, az]}
                    geometry={starlinkAssets.antennaTileGeo}
                    material={starlinkAssets.antennaTileMat}
                  />
                )),
              )}

              {/* Dorsal (+Y) Thermal Radiator Panel & Angled Star-Tracker Optical Baffle */}
              <mesh
                position={[-0.18, 0.132, 0]}
                geometry={starlinkAssets.radiatorGeo}
                material={starlinkAssets.radiatorMat}
              />
              <mesh
                position={[0.62, 0.19, 0.85]}
                rotation={[0.25, 0, -0.3]}
                geometry={starlinkAssets.starTrackerGeo}
                material={starlinkAssets.laserPodMat}
              />

              {/* 2 Optical Inter-Satellite Laser Terminal Pods with Gold Optical Aperture Rings (±Z Edges) */}
              {([-1, 1] as const).map((endSign) => (
                <group key={`laser-pod-${endSign}`} position={[0, 0.165, endSign * 1.52]}>
                  <mesh
                    geometry={starlinkAssets.laserPodGeo}
                    material={starlinkAssets.laserPodMat}
                  />
                  <mesh
                    position={[0, 0.01, endSign * 0.11]}
                    geometry={starlinkAssets.laserApertureGeo}
                    material={starlinkAssets.goldOpticMat}
                  />
                </group>
              ))}

              {/* Gold Kapton MLI Thermal Foil Wing Hinge Collars (±Z) */}
              {([-1, 1] as const).map((side) => (
                <mesh
                  key={`kapton-${side}`}
                  position={[0, 0.03, side * 1.68]}
                  geometry={starlinkAssets.kaptonCollarGeo}
                  material={starlinkAssets.kaptonMat}
                />
              ))}

              {/* Argon Hall-Effect Ion Thruster Nozzle (+X Aft Edge) + Soft Fresnel Blue-Violet Plasma Plume */}
              <group position={[1.22, 0, 0]}>
                <mesh
                  rotation={[0, 0, Math.PI / 2]}
                  geometry={starlinkAssets.ionNozzleGeo}
                  material={starlinkAssets.ionNozzleMat}
                />
                <mesh
                  position={[0.09, 0, 0]}
                  rotation={[0, Math.PI / 2, 0]}
                  geometry={starlinkAssets.ionRingGeo}
                  material={starlinkAssets.ionChannelMat}
                />
                {ionThrust > 0.02 && (
                  <mesh
                    position={[0.96, 0, 0]}
                    rotation={[0, 0, Math.PI / 2]}
                    scale={[0.55 + ionThrust * 0.45, 0.45 + ionThrust * 0.55, 0.55 + ionThrust * 0.45]}
                    geometry={starlinkAssets.ionPlumeGeo}
                    material={ionPlumeMat}
                  />
                )}
              </group>

              {/* 3-Segment Accordion Folding Solar Array Wings (Both ±Z Sides, Total Unfolded Span ~11.87 m) */}
              {([-1, 1] as const).map((side) => {
                const rot1 = -side * Math.PI * (1 - p1);
                const rot2 = side * Math.PI * (1 - p2);
                const rot3 = -side * Math.PI * (1 - p3);
                return (
                  <group
                    key={`wing-${side}`}
                    position={[0, 0.13, side * 1.68]}
                    rotation={[rot1, 0, 0]}
                  >
                    {/* Segment 1 (Root Panel) */}
                    <mesh
                      position={[0, 0, side * (SEG_LEN * 0.5)]}
                      geometry={starlinkAssets.solarSegGeo}
                      material={starlinkAssets.solarSegMaterials}
                    />
                    {/* Segment 2 (Mid Accordion Panel) */}
                    <group
                      position={[0, -0.044 * (1 - p2), side * SEG_LEN]}
                      rotation={[rot2, 0, 0]}
                    >
                      <mesh
                        position={[0, 0, side * (SEG_LEN * 0.5)]}
                        geometry={starlinkAssets.solarSegGeo}
                        material={starlinkAssets.solarSegMaterials}
                      />
                      {/* Segment 3 (Outer Tip Accordion Panel) */}
                      <group
                        position={[0, 0.044 * (1 - p3), side * SEG_LEN]}
                        rotation={[rot3, 0, 0]}
                      >
                        <mesh
                          position={[0, 0, side * (SEG_LEN * 0.5)]}
                          geometry={starlinkAssets.solarSegGeo}
                          material={starlinkAssets.solarSegMaterials}
                        />
                      </group>
                    </group>
                  </group>
                );
              })}
            </group>
          );
        })}
      </group>

      {/* ===================== 6 SCULPTED RAPTOR ENGINES & CENTRAL THRUST PUCK (3 RVac + 3 SEA-LEVEL, Clickable -> 'raptor_vac') ===================== */}
      <group
        ref={raptorVacRef}
        position={[0, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart?.('raptor_vac');
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
          onHoverPart?.('raptor_vac');
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'auto';
          onHoverPart?.(null);
        }}
      >
        {/* Aft Bulkhead & Central Thrust-Puck Thermal Heat Shield */}
        <mesh position={[0, 0.12, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <circleGeometry args={[R - 0.06, 36]} />
          <meshStandardMaterial
            color="#242b35"
            map={metalPlateTex?.map}
            normalMap={metalPlateTex?.normalMap}
            normalScale={metalNormalScale}
            roughnessMap={metalPlateTex?.roughnessMap}
            metalness={0.76}
            roughness={0.44}
          />
        </mesh>
        {/* Central Thrust-Puck Thermal Dome & Concentric Stiffener Rings */}
        <mesh position={[0, 0.06, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[1.68, 0.09, 8, 28]} />
          <meshStandardMaterial color="#4c5563" metalness={0.86} roughness={0.32} />
        </mesh>
        <mesh position={[0, 0.08, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[3.85, 0.08, 8, 36]} />
          <meshStandardMaterial color="#444d5a" metalness={0.84} roughness={0.34} />
        </mesh>
        {[0, 1, 2].map((ri) => {
          const ang = (ri / 3) * Math.PI * 2 + Math.PI / 3;
          return (
            <mesh
              key={`puck-rib-${ri}`}
              position={[Math.cos(ang) * 2.75, 0.08, Math.sin(ang) * 2.75]}
              rotation={[0, -ang, 0]}
            >
              <boxGeometry args={[2.15, 0.16, 0.24]} />
              <meshStandardMaterial color="#3c4450" metalness={0.82} roughness={0.36} />
            </mesh>
          );
        })}

        {rVacEngines.map((eng, idx) => (
          <group key={`rvac-${idx}`} position={[eng.x, -0.75, eng.z]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.42, 1.05, 1.75, 22, 1, true]} />
              <meshStandardMaterial
                color="#473d4f"
                metalness={0.92}
                roughness={0.25}
                envMapIntensity={1.4}
                side={THREE.DoubleSide}
              />
            </mesh>
            {/* Subtle Heat-Tempered Blue-Steel Lower Radiative Nozzle Band */}
            <mesh position={[0, -0.45, 0]}>
              <cylinderGeometry args={[0.74, 1.045, 0.82, 22, 1, true]} />
              <meshStandardMaterial
                color="#4c5872"
                metalness={0.92}
                roughness={0.26}
                transparent
                opacity={0.42}
                side={THREE.DoubleSide}
              />
            </mesh>
            {/* Upper Turbopump & Powerhead Collar + Twin Feedline Manifolds */}
            <mesh position={[0, 0.74, 0]}>
              <cylinderGeometry args={[0.5, 0.46, 0.34, 16]} />
              <meshStandardMaterial color="#383645" metalness={0.88} roughness={0.3} />
            </mesh>
            {([-1, 1] as const).map((fs) => (
              <mesh key={`rvac-feed-${fs}`} position={[fs * 0.44, 0.56, 0]}>
                <cylinderGeometry args={[0.075, 0.075, 0.42, 8]} />
                <meshStandardMaterial color={fs === 1 ? '#b2744a' : '#8d98a6'} metalness={0.9} roughness={0.24} />
              </mesh>
            ))}
            {/* Heat-tempered Copper-Bronze Regenerative Cooling Manifold Collar */}
            <mesh position={[0, 0.5, 0]}>
              <cylinderGeometry args={[0.47, 0.56, 0.26, 18]} />
              <meshStandardMaterial
                color="#cc7d46"
                metalness={0.92}
                roughness={0.22}
                envMapIntensity={1.45}
              />
            </mesh>
            {/* 4 Circumferential Heat-Tempered Bronze -> Blue -> Violet Regenerative Cooling Stiffener Ribs */}
            <mesh position={[0, 0.22, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.63, 0.032, 6, 22]} />
              <meshStandardMaterial color="#b4754a" metalness={0.9} roughness={0.24} envMapIntensity={1.38} />
            </mesh>
            <mesh position={[0, -0.06, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.74, 0.03, 6, 22]} />
              <meshStandardMaterial color="#8d5e64" metalness={0.9} roughness={0.25} envMapIntensity={1.38} />
            </mesh>
            <mesh position={[0, -0.36, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.85, 0.03, 6, 22]} />
              <meshStandardMaterial color="#596985" metalness={0.91} roughness={0.25} envMapIntensity={1.38} />
            </mesh>
            <mesh position={[0, -0.64, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.96, 0.028, 6, 22]} />
              <meshStandardMaterial color="#6a506d" metalness={0.91} roughness={0.26} envMapIntensity={1.38} />
            </mesh>
            {/* Violet-Tempered Nozzle Exit Stiffening Lip */}
            <mesh position={[0, -0.87, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[1.05, 0.028, 6, 22]} />
              <meshStandardMaterial color="#5d4c68" metalness={0.92} roughness={0.24} envMapIntensity={1.4} />
            </mesh>
            {ship.activeEngines >= 4 && ship.throttle > 0.02 && (
              <mesh position={[0, -0.65, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <circleGeometry args={[0.88, 16]} />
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
              <cylinderGeometry args={[0.28, 0.54, 1.15, 16, 1, true]} />
              <meshStandardMaterial
                color="#55495a"
                metalness={0.92}
                roughness={0.25}
                envMapIntensity={1.4}
                side={THREE.DoubleSide}
              />
            </mesh>
            {/* Upper Turbopump Collar & TVC Hydraulic Gimbal Strut */}
            <mesh position={[0, 0.5, 0]}>
              <cylinderGeometry args={[0.34, 0.31, 0.24, 12]} />
              <meshStandardMaterial color="#383644" metalness={0.88} roughness={0.3} />
            </mesh>
            <mesh position={[0.28, 0.42, 0]} rotation={[0, 0, -0.22]}>
              <cylinderGeometry args={[0.045, 0.045, 0.42, 8]} />
              <meshStandardMaterial color="#dce4ec" metalness={0.94} roughness={0.14} />
            </mesh>
            {/* Heat-tempered Copper-Bronze Cooling Manifold Collar */}
            <mesh position={[0, 0.3, 0]}>
              <cylinderGeometry args={[0.32, 0.37, 0.22, 14]} />
              <meshStandardMaterial
                color="#cc7d46"
                metalness={0.92}
                roughness={0.22}
                envMapIntensity={1.45}
              />
            </mesh>
            {/* Heat-Tempered Bronze-Blue-Violet Regenerative Cooling Ribs */}
            <mesh position={[0, 0.02, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.4, 0.026, 6, 16]} />
              <meshStandardMaterial color="#a86c4d" metalness={0.9} roughness={0.24} envMapIntensity={1.38} />
            </mesh>
            <mesh position={[0, -0.28, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.47, 0.024, 6, 16]} />
              <meshStandardMaterial color="#5c6c88" metalness={0.91} roughness={0.25} envMapIntensity={1.38} />
            </mesh>
            <mesh position={[0, -0.56, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.54, 0.024, 6, 16]} />
              <meshStandardMaterial color="#65506c" metalness={0.92} roughness={0.24} envMapIntensity={1.4} />
            </mesh>
            {ship.activeEngines > 0 && ship.throttle > 0.02 && (
              <mesh position={[0, -0.35, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <circleGeometry args={[0.42, 12]} />
                <meshBasicMaterial color={[2.8, 2.5, 3.2]} toneMapped={false} />
              </mesh>
            )}
          </group>
        ))}
      </group>

      {/* ===================== ATMOSPHERE EXIT: MAX-Q PRANDTL-GLAUERT SUPERSONIC VAPOR CONE ===================== */}
      {showAscentVaporGroup && (
        <group ref={vaporConeGroupRef} visible={false}>
          {/* Flared Prandtl-Glauert Condensation Collar around forward nosecone/shoulder */}
          <mesh
            geometry={vaporConeGeo}
            position={[0, BARREL_H, 0]}
            material={vaporConeMat}
            frustumCulled={false}
          />
          {/* Soft Feathered Nosecone Compression Mist */}
          <mesh
            geometry={maxQVaporGeo}
            position={[0, BARREL_H, 0]}
            material={maxQVaporMat}
            frustumCulled={false}
          />
        </group>
      )}

      {/* ===================== HYPERSONIC RE-ENTRY IONIZED PLASMA SHEATH + AFT METEOR WAKE TAIL ===================== */}
      {plasma > 0.02 && (
        <group>
          {/* Windward (+X) Heatshield Barrel Bow-Shock Plasma Envelope (White-Gold -> Magenta-Violet -> Amber) */}
          <mesh
            position={[0.52, BARREL_H / 2, 0]}
            material={plasmaShellMat}
            frustumCulled={false}
          >
            <cylinderGeometry
              args={[R + 0.92, R + 1.08, BARREL_H + 3.2, 32, 24, true, 0, Math.PI]}
            />
          </mesh>

          {/* Outer Electric Magenta-Violet Ionized Bow-Shock Sheath (strictly +X hemisphere) */}
          <mesh
            position={[1.05, BARREL_H / 2 + 1.0, 0]}
            material={plasmaShellMat}
            frustumCulled={false}
          >
            <cylinderGeometry
              args={[R + 1.58, R + 1.85, BARREL_H + 6.4, 28, 22, true, 0, Math.PI]}
            />
          </mesh>

          {/* Ogive Nosecone Bow-Shock Plasma Cap (strictly +X windward hemisphere) */}
          <mesh
            geometry={plasmaNoseGeo}
            position={[0.52, BARREL_H, 0]}
            material={plasmaShellMat}
            frustumCulled={false}
          />

          {/* Incandescent Plasma Envelopes hugging Windward (+X) Flap Leading Edges */}
          {([-1, 1] as const).map((side) => (
            <group key={`flap-plasma-${side}`}>
              <mesh
                position={[0.98, 7.5, side * (R + 2.85)]}
                material={plasmaWakeMat}
                frustumCulled={false}
              >
                <cylinderGeometry args={[1.42, 1.75, 14.2, 16, 12, true, 0, Math.PI]} />
              </mesh>
              <mesh
                position={[0.88, 38.5, side * (R + 1.55)]}
                material={plasmaWakeMat}
                frustumCulled={false}
              >
                <cylinderGeometry args={[1.08, 1.36, 6.4, 16, 8, true, 0, Math.PI]} />
              </mesh>
            </group>
          ))}

          {/* Streaming Hypersonic Plasma Wake Tail — trails cleanly AFT behind engine skirt (y < 0, x >= +3.8) */}
          <mesh
            position={[5.2, -23.0, 0]}
            rotation={[0, 0, 0.06]}
            material={plasmaTailOuterMat}
            frustumCulled={false}
          >
            <cylinderGeometry args={[3.4, 1.15, 46, 26, 22, true]} />
          </mesh>

          {/* Inner Bright Magenta-Amber Aft Wake Core behind windward engine skirt */}
          <mesh
            position={[4.8, -17.0, 0]}
            rotation={[0, 0, 0.05]}
            material={plasmaTailCoreMat}
            frustumCulled={false}
          >
            <cylinderGeometry args={[2.1, 0.6, 34, 22, 18, true]} />
          </mesh>

          {/* Twin Windward Flap-Edge Streaming Plasma Ribbons (outside hull at z = ±5.6, x >= +3.8, trailing aft along -Y) */}
          {([-1, 1] as const).map((side) => (
            <mesh
              key={`flap-wake-ribbon-${side}`}
              position={[4.2, -13.0, side * 5.6]}
              rotation={[-side * 0.05, 0, 0.04]}
              material={plasmaTailCoreMat}
              frustumCulled={false}
            >
              <cylinderGeometry args={[1.55, 0.42, 30, 18, 14, true]} />
            </mesh>
          ))}

          <pointLight
            position={[9, 24, 0]}
            color="#ff66b2"
            intensity={185 * plasma}
            distance={125}
            decay={1.65}
          />
          <pointLight
            position={[7, -14, 0]}
            color="#d946ef"
            intensity={95 * plasma}
            distance={110}
            decay={1.7}
          />
        </group>
      )}

      {/* ===================== 110-PARTICLE GLOWING FRICTION SPARK & PLASMA STREAK SHOWER ===================== */}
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
          opacity={showReentrySparks ? 0.94 : 0.58}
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

      {/* ===================== ANIMATED OPTICAL INTER-SATELLITE LASER LINKS (ORBIT_STARLINK) ===================== */}
      {laserLinkTransforms.map((link, idx) => (
        <mesh
          key={`laser-link-${idx}`}
          position={link.midpoint}
          quaternion={link.quaternion}
          scale={[1, link.length, 1]}
          geometry={starlinkAssets.laserBeamGeo}
          material={starlinkAssets.laserBeamMat}
          renderOrder={3}
        />
      ))}
    </group>
  );

  return (
    <group>
      {ship.attachedToBooster ? (
        <group ref={attachedPosRef}>
          <group ref={attachedRotRef} position={[0, BOOSTER_COM_Y, 0]}>
            <group position={[0, SIM_CONSTANTS.BOOSTER_HEIGHT - BOOSTER_COM_Y, 0]}>
              {shipBody}
            </group>
          </group>
        </group>
      ) : (
        <group ref={freePosRef}>
          <group ref={freeRotRef} position={[0, SHIP_COM_Y, 0]}>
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
