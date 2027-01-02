import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { SimSnapshot } from '../sim/types';
import { getLiveSnapshot } from '../store/useSimStore';
import { rocketAudio } from '../audio/rocketAudio';

/* ============================================================================
 * SHARED GLSL NOISE UTILITIES (Seamless 3D Value Noise + 3-Octave FBM)
 * ========================================================================== */
const GLSL_NOISE_3D = /* glsl */ `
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

  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);

  float nxy0 = mix(nx00, nx10, f.y);
  float nxy1 = mix(nx01, nx11, f.y);

  return mix(nxy0, nxy1, f.z);
}

float fbm3(vec3 p) {
  float v = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 3; i++) {
    v += amp * noise3D(p);
    p = p * 2.04 + vec3(13.7, 7.1, 19.3);
    amp *= 0.48;
  }
  return v;
}
`;

/* ============================================================================
 * REUSABLE VOLUMETRIC GLSL ROCKET EXHAUST PLUME SHADER MATERIAL
 * Open-ended tapered cylinder/paraboloid with:
 * - Animated vertex turbulence sway along tail (zero displacement at nozzle)
 * - Soft Fresnel radial falloff (zero hard cone silhouette)
 * - Smooth axial fade-in at nozzle & turbulent wispy feather-out at tail
 * - Seamless 360-degree scrolling 3D FBM fire turbulence
 * - Pulsing Methalox Mach shock diamonds along inner core
 * - Blackbody Methalox color ramp (white-violet -> solar gold -> fiery orange)
 * ========================================================================== */
const PLUME_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

uniform float uTime;
uniform float uAtmosphere;
uniform float uVacuum;
uniform float uTurbulence;
uniform float uIsCore;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vAxisView;

void main() {
  vUv = uv;
  // t = 0 at nozzle top (uv.y = 1), t = 1 at plume tail (uv.y = 0)
  float t = 1.0 - uv.y;
  float vac = max(uVacuum, 1.0 - clamp(uAtmosphere, 0.0, 1.0));

  vec3 pos = position;

  // Sea-level: tight paraboloid compression with Mach collar; Vacuum: wide under-expanded bell bloom
  float atmoClamped = clamp(uAtmosphere, 0.0, 1.0);
  float jellyZone = smoothstep(0.02, 0.11, atmoClamped) * (1.0 - smoothstep(0.24, 0.42, atmoClamped));
  float tSafe = max(t, 0.0001);
  float atmoShape = mix(1.0 + 0.24 * sin(min(t * 2.6, 1.0) * 3.14159), 0.30, pow(tSafe, 1.28));
  float vacShape = 1.0 + pow(tSafe, 0.78) * (uIsCore > 0.5 ? 0.92 : 1.85);
  float radialProfile = mix(atmoShape, vacShape, smoothstep(0.0, 1.0, vac));
  // Dramatic upper-atmosphere Space Jellyfish lateral expansion (40-60 km, atmosphereFactor 0.04..0.28)
  radialProfile += jellyZone * pow(tSafe, 0.56) * (uIsCore > 0.5 ? 1.05 : 2.65);
  pos.xz *= radialProfile;

  // Animated roaring flame sway & flutter along plume tail (anchored at nozzle t = 0)
  float swayWeight = t * t * uTurbulence * mix(1.0, 0.55, vac);
  float angle = uv.x * 6.2831853;
  float ripple = sin(t * 15.0 - uTime * 30.0 + angle * 2.0) * 0.16
               + cos(t * 25.0 - uTime * 42.0 - angle * 3.0) * 0.09;
  pos.xz *= (1.0 + ripple * swayWeight);

  // Subtle lateral aerodynamic whip toward tail
  pos.x += sin(t * 6.0 - uTime * 19.0) * swayWeight * 0.55;
  pos.z += cos(t * 5.2 - uTime * 16.5) * swayWeight * 0.55;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  vAxisView = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));

  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const PLUME_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uTime;
uniform float uThrottle;
uniform float uAtmosphere;
uniform float uVacuum;
uniform float uIsCore;
uniform float uOpacity;
uniform float uFresnelPower;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vAxisView;

${GLSL_NOISE_3D}

void main() {
  float atmo = clamp(uAtmosphere, 0.0, 1.0);
  float vac = max(uVacuum, 1.0 - atmo);

  // Soft Fresnel radial falloff from side (softer feathered edges in vacuum),
  // PLUS axial-view lift so flame NEVER vanishes when viewed top-down!
  float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
  float axialView = abs(dot(normalize(vAxisView), normalize(vViewDir)));
  float dynFresnelPow = mix(uFresnelPower, uFresnelPower + 0.72, vac);
  float sideFresnel = pow(clamp(ndotv, 0.0, 1.0), dynFresnelPow);
  float fresnel = mix(sideFresnel, 0.78 + 0.22 * ndotv, smoothstep(0.52, 0.90, axialView));

  // Seamless 360-degree coordinates around cylinder circumference
  float angle = vUv.x * 6.2831853;
  vec2 ringPos = vec2(cos(angle), sin(angle));

  // Fast downward-scrolling 3D FBM fire turbulence (softer & wider in vacuum)
  float turbScale = mix(uIsCore > 0.5 ? 1.85 : 2.65, 1.35, vac);
  vec3 noiseCoord = vec3(ringPos * turbScale, vUv.y * mix(6.4, 3.8, vac) + uTime * mix(19.5, 13.0, vac));
  float fbm = fbm3(noiseCoord);

  // Secondary finer roaring flame tongues for torn-edge outer shell
  vec3 fineCoord = vec3(ringPos * 4.8, vUv.y * 12.5 + uTime * 29.0);
  float streaks = noise3D(fineCoord);
  float tornEdge = smoothstep(0.18, 0.82, fbm * 0.62 + streaks * 0.38);

  // Smooth axial envelope: soft fade-in right at nozzle (no hard flat cap ring!)
  float nozzleFade = smoothstep(1.0, mix(0.92, 0.87, vac), vUv.y);
  // Turbulent torn-edge wispy feather-out toward the plume tail
  float tailErosion = (fbm * 0.72 + streaks * 0.28 - 0.46) * mix(uIsCore > 0.5 ? 0.24 : 0.52, 0.54, vac);
  float tailFade = smoothstep(0.0, mix(0.46, 0.62, vac), vUv.y + tailErosion);
  float axialEnvelope = nozzleFade * tailFade;

  // Sharp pulsing Methalox Mach Shock Diamonds along inner blue-violet core (crispest at sea level > 0.75)
  float machJitter = sin(uTime * 38.0) * 0.24 + cos(uTime * 61.0) * 0.12;
  float machPulse = 0.88 + 0.12 * sin(uTime * 46.0 + vUv.y * 9.0);
  float machCoord = (1.0 - vUv.y) * 34.0 - machJitter;
  float machCos = max(0.0, 0.5 + 0.5 * cos(machCoord));
  float machNodePrimary = pow(machCos, 16.0);
  float machNodeHalo = pow(machCos, 4.2) * 0.48;
  float machAtmoVis = smoothstep(0.22, 0.76, atmo);
  float seaLevelCrisp = 1.0 + smoothstep(0.72, 0.94, atmo) * 0.55;
  float machEnvelope = smoothstep(0.14, 0.92, vUv.y) * smoothstep(0.99, 0.91, vUv.y) * machAtmoVis;
  float machWave = (machNodePrimary + machNodeHalo) * machEnvelope * machPulse * seaLevelCrisp;
  float machBoost = machWave * (uIsCore > 0.5 ? 2.45 : 0.36);

  // Layer 1 (Core): Sharp Blue-White Methalox Core (#d8f3ff -> #ffffff)
  // Layer 2 (Outer): Turbulent Torn-Edge Golden-Orange Fire Shell
  float flicker = 0.93 + 0.07 * sin(uTime * 54.0 + vUv.y * 12.0);
  vec3 coreHot    = vec3(2.55, 2.68, 2.95);  // Pure incandescent white throat (#ffffff)
  vec3 coreBlue   = vec3(1.65, 2.28, 2.85);  // Sharp Methalox blue-white (#d8f3ff)
  vec3 coreTail   = vec3(1.95, 1.55, 0.95);  // Warm golden-white core tail

  vec3 outerHot   = vec3(2.38, 1.92, 1.12);  // Blazing white-gold inner fire
  vec3 outerMid   = vec3(2.24, 1.02, 0.18);  // Vivid golden-orange fire shell
  vec3 outerDeep  = vec3(1.88, 0.54, 0.07);  // Torn-edge fiery orange-amber
  vec3 outerTail  = vec3(1.24, 0.26, 0.03);  // Ember tips

  // High-Altitude SpaceX Vacuum Ionized Plume Palette (cyan-white throat -> electric violet-blue -> luminous magenta-violet bloom)
  vec3 vacNozzle = vec3(2.15, 2.42, 3.10);  // Incandescent cyan-white ionized throat
  vec3 vacMid    = vec3(1.48, 1.32, 2.85);  // Electric blue-violet expansion zone
  vec3 vacOuter  = vec3(1.72, 0.58, 2.48);  // Luminous SpaceX violet-magenta glow
  vec3 vacTail   = vec3(0.76, 0.34, 1.72);  // Feathered ultraviolet-magenta mist

  // Temperature parameter along plume + turbulence modulation
  float heat = clamp(vUv.y * 0.92 + (fbm - 0.5) * 0.38 + (uIsCore > 0.5 ? 0.30 : 0.0), 0.0, 1.0);

  vec3 atmoColor;
  if (uIsCore > 0.5) {
    atmoColor = mix(coreTail, coreBlue, smoothstep(0.15, 0.58, heat));
    atmoColor = mix(atmoColor, coreHot, smoothstep(0.58, 0.96, heat));
  } else {
    atmoColor = mix(outerTail, outerDeep, smoothstep(0.06, 0.34, heat));
    atmoColor = mix(atmoColor, outerMid, smoothstep(0.34, 0.68, heat));
    atmoColor = mix(atmoColor, outerHot, smoothstep(0.68, 0.96, heat));
  }

  vec3 vacColor = mix(vacTail, vacOuter, smoothstep(0.08, 0.42, heat));
  vacColor = mix(vacColor, vacMid, smoothstep(0.42, 0.74, heat));
  vacColor = mix(vacColor, vacNozzle, smoothstep(0.74, 0.96, heat));

  // Subtle cyan-violet ionized edge shimmer as the plume blooms in high altitude
  float vacEdgeShimmer = pow(1.0 - clamp(ndotv, 0.0, 1.0), 1.6) * vac * smoothstep(0.15, 0.85, vUv.y);
  vacColor += vec3(0.55, 0.85, 1.65) * vacEdgeShimmer * 0.45;

  // Space Jellyfish luminous cyan-violet-magenta bloom in upper atmosphere (40-60 km, atmosphereFactor 0.04..0.28)
  float jellyZone = smoothstep(0.02, 0.11, atmo) * (1.0 - smoothstep(0.24, 0.42, atmo));
  float jellyRim = pow(max(0.0, 1.0 - clamp(ndotv, 0.0, 1.0)), 1.3);
  vec3 jellyCyan    = vec3(0.52, 2.08, 3.15);
  vec3 jellyViolet  = vec3(1.62, 0.64, 3.05);
  vec3 jellyMagenta = vec3(2.38, 0.46, 2.55);
  vec3 jellyTint = mix(jellyMagenta, jellyViolet, smoothstep(0.10, 0.54, vUv.y));
  jellyTint = mix(jellyTint, jellyCyan, smoothstep(0.50, 0.92, vUv.y));

  float colorBlend = smoothstep(0.08, 0.92, vac);
  vec3 color = mix(atmoColor, vacColor, colorBlend);
  color = mix(color, jellyTint * (0.90 + 0.35 * fbm), jellyZone * (uIsCore > 0.5 ? 0.56 : 0.82));
  color += jellyTint * jellyZone * jellyRim * 0.78 * smoothstep(0.05, 0.88, vUv.y);
  color *= flicker;

  // Add crisp incandescent blue-violet Methalox Mach shock diamond standing nodes at sea level
  vec3 machColor = vec3(1.55, 1.98, 3.65);
  color += machColor * machBoost * fresnel;

  // Break up outer sheath with roaring torn-edge fire tongues (softer gaseous veil in vacuum)
  float atmoDensity = uIsCore > 0.5
    ? mix(0.82, 1.18, fbm)
    : mix(0.28, 1.28, tornEdge);
  float vacDensity = mix(0.55, 1.05, fbm * 0.78 + streaks * 0.22);
  float fireDensity = mix(atmoDensity, vacDensity, vac);

  float throttleVis = smoothstep(0.01, 0.18, uThrottle);
  float vacAlphaSoft = mix(1.0, uIsCore > 0.5 ? 0.92 : 0.76, vac);
  float alpha = fresnel * axialEnvelope * fireDensity * uOpacity * vacAlphaSoft * throttleVis;
  alpha = clamp(alpha + machBoost * fresnel * axialEnvelope * 0.48 * throttleVis, 0.0, 1.0);

  if (alpha < 0.004) discard;

  #include <logdepthbuf_fragment>
  // Outer sheath uses NormalBlending so orange fire stays vivid even over bright white Earth clouds!
  gl_FragColor = uIsCore > 0.5 ? vec4(color * alpha, alpha) : vec4(color, alpha);
}
`;

export function createRocketPlumeMaterial(options: {
  isCore: boolean;
  opacity: number;
  fresnelPower: number;
  turbulence: number;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: PLUME_VERTEX_SHADER,
    fragmentShader: PLUME_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uThrottle: { value: 1 },
      uAtmosphere: { value: 1 },
      uVacuum: { value: 0 },
      uIsCore: { value: options.isCore ? 1.0 : 0.0 },
      uOpacity: { value: options.opacity },
      uFresnelPower: { value: options.fresnelPower },
      uTurbulence: { value: options.turbulence },
    },
    transparent: true,
    blending: options.isCore ? THREE.AdditiveBlending : THREE.NormalBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

/* ============================================================================
 * 1A. RAPTOR HEAT SHIMMER VOLUME (Single-Pass Additive Thermal Distortion Ripples)
 *     Active right beneath the 33 Raptor nozzles during pad standby/ignition & catch.
 *     Zero EffectComposer, zero pow(neg), zero per-frame allocations.
 * ========================================================================== */
const HEAT_SHIMMER_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform float uTime;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

void main() {
  vUv = uv;
  vec3 pos = position;
  float wave = sin(uv.y * 16.0 - uTime * 9.5 + uv.x * 12.566) * 0.14
             + cos(uv.y * 25.0 - uTime * 14.0 - uv.x * 6.283) * 0.08;
  pos.xz *= (1.0 + wave * (1.0 - uv.y * 0.55));
  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const HEAT_SHIMMER_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform float uIntensity;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

${GLSL_NOISE_3D}

void main() {
  if (uIntensity < 0.005) discard;
  float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
  float fresnel = pow(clamp(ndotv, 0.0, 1.0), 1.65);

  float angle = vUv.x * 6.2831853;
  vec2 ring = vec2(cos(angle), sin(angle));
  // Rising thermal convection shimmer ripples beneath 33 Raptor bells
  float n1 = fbm3(vec3(ring * 2.8, vUv.y * 6.5 - uTime * 4.8));
  float n2 = noise3D(vec3(ring * 5.6, vUv.y * 13.0 - uTime * 8.2));
  float ripple = smoothstep(0.32, 0.84, n1 * 0.65 + n2 * 0.35);

  float topFade = smoothstep(1.0, 0.82, vUv.y);
  float botFade = smoothstep(0.0, 0.38, vUv.y);
  float envelope = topFade * botFade * fresnel;

  vec3 warmHaze = mix(vec3(0.95, 0.72, 0.45), vec3(1.25, 1.08, 0.88), n2);
  float alpha = clamp(envelope * ripple * 0.24 * uIntensity, 0.0, 0.38);
  if (alpha < 0.004) discard;

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(warmHaze * alpha, alpha);
}
`;

const RaptorHeatShimmerVolume: React.FC<{ visible: boolean }> = ({ visible }) => {
  const meshRef = useRef<THREE.Mesh>(null);
  const shimmerMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: HEAT_SHIMMER_VERTEX,
        fragmentShader: HEAT_SHIMMER_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 0 },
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
      shimmerMat.dispose();
    };
  }, [shimmerMat]);

  useFrame(({ clock }) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const live = getLiveSnapshot();
    const nearGround = live.atmosphereFactor > 0.45 && live.booster.pos.y < 145;
    const isStandbyOrIgn = !live.hasLaunched || live.phase === 'PAD_IGNITION';
    const isCatchOrRestack =
      live.phase === 'BOOSTER_CATCH' ||
      live.phase === 'STAGE0_RESTACK' ||
      live.phase === 'MISSION_COMPLETE';
    const active = visible && nearGround && (isStandbyOrIgn || isCatchOrRestack);

    if (!active) {
      mesh.visible = false;
      shimmerMat.uniforms.uIntensity.value = 0;
      return;
    }

    mesh.visible = true;
    shimmerMat.uniforms.uTime.value = clock.getElapsedTime();
    const baseLevel = isStandbyOrIgn
      ? live.booster.activeEngines > 0
        ? 0.95
        : 0.48
      : live.booster.activeEngines > 0
        ? 0.9
        : 0.55;
    shimmerMat.uniforms.uIntensity.value = baseLevel * THREE.MathUtils.clamp(live.atmosphereFactor, 0, 1);
  });

  return (
    <mesh
      ref={meshRef}
      position={[0, -7.2, 0]}
      material={shimmerMat}
      visible={false}
      frustumCulled={false}
    >
      <cylinderGeometry args={[4.3, 5.4, 13.5, 24, 12, true]} />
    </mesh>
  );
};

/* ============================================================================
 * 1. BOOSTER EXHAUST FX (Dual-Shell Volumetric GLSL Methalox Raptor Plumes)
 * ========================================================================== */
export interface BoosterExhaustFXProps {
  throttle: number;
  activeEngines: number;
  gimbalPitch: number;
  gimbalRoll: number;
  atmosphereFactor: number;
  visible: boolean;
}

export const BoosterExhaustFX: React.FC<BoosterExhaustFXProps> = ({
  throttle,
  activeEngines,
  gimbalPitch,
  gimbalRoll,
  atmosphereFactor,
  visible,
}) => {
  const lightRef = useRef<THREE.PointLight>(null);
  const outerPlumeRef = useRef<THREE.Mesh>(null);
  const corePlumeRef = useRef<THREE.Mesh>(null);
  const skirtPlumeRef = useRef<THREE.Mesh>(null);
  const disc1Ref = useRef<THREE.Mesh>(null);
  const disc2Ref = useRef<THREE.Mesh>(null);
  const lightColorTmp = useMemo(() => new THREE.Color(), []);
  const seaLightColor = useMemo(() => new THREE.Color('#ffaa55'), []);
  const vacLightColor = useMemo(() => new THREE.Color('#c084fc'), []);

  const isActive = visible && activeEngines > 0 && throttle > 0.015;
  const isFullStack = activeEngines >= 20; // 33-engine liftoff
  const isBoostback = activeEngines >= 10 && activeEngines < 20; // 13-engine boostback

  const baseLength = isFullStack
    ? 52 + throttle * 52
    : isBoostback
      ? 28 + throttle * 26
      : 14 + throttle * (activeEngines >= 3 ? 21 : 13);

  // Base sea-level radius; dynamically blooms radially up to 1.85x in useFrame as uAtmosphere -> 0
  const baseRadius = isFullStack
    ? 4.45
    : isBoostback
      ? 2.85
      : activeEngines >= 3
        ? 1.55
        : 0.95;

  const outerMat = useMemo(
    () =>
      createRocketPlumeMaterial({
        isCore: false,
        opacity: 0.92,
        fresnelPower: 2.1,
        turbulence: 1.0,
      }),
    [],
  );

  const coreMat = useMemo(
    () =>
      createRocketPlumeMaterial({
        isCore: true,
        opacity: 0.98,
        fresnelPower: 1.65,
        turbulence: 0.45,
      }),
    [],
  );

  const skirtGlowMat = useMemo(
    () =>
      createRocketPlumeMaterial({
        isCore: false,
        opacity: 0.58,
        fresnelPower: 2.4,
        turbulence: 0.75,
      }),
    [],
  );

  // Radial incandescent fire disc visible from straight above (tower_top / onboard cam) & below
  const nozzleDiscMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uThrottle: { value: 1 },
          uAtmosphere: { value: 1 },
          uVacuum: { value: 0 },
        },
        vertexShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            #include <logdepthbuf_vertex>
          }
        `,
        fragmentShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_fragment>
          uniform float uTime;
          uniform float uThrottle;
          uniform float uAtmosphere;
          uniform float uVacuum;
          varying vec2 vUv;
          ${GLSL_NOISE_3D}
          void main() {
            vec2 c = vUv * 2.0 - 1.0;
            float r = length(c);
            if (r > 1.0) discard;
            float vac = max(uVacuum, 1.0 - clamp(uAtmosphere, 0.0, 1.0));
            float n = fbm3(vec3(c * 2.8, uTime * 14.0));
            float radial = pow(1.0 - r, mix(1.65, 2.05, vac)) * (0.76 + 0.48 * n);
            vec3 core = mix(vec3(2.3, 1.9, 2.6), vec3(2.05, 2.32, 3.05), vac);
            vec3 rim = mix(vec3(1.95, 0.72, 0.14), vec3(1.55, 0.56, 2.38), vac);
            vec3 col = mix(rim, core, smoothstep(0.75, 0.12, r));
            float alpha = clamp(radial * smoothstep(0.01, 0.15, uThrottle) * mix(0.95, 0.82, vac), 0.0, 1.0);
            if (alpha < 0.005) discard;
            #include <logdepthbuf_fragment>
            gl_FragColor = vec4(col, alpha);
          }
        `,
        transparent: true,
        blending: THREE.NormalBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );

  const emberRef = useRef<THREE.InstancedMesh>(null);
  const emberDummy = useMemo(() => new THREE.Object3D(), []);
  const emberSeeds = useMemo(
    () =>
      Array.from({ length: 45 }, (_, i) => ({
        phase: (i / 45) * 1.0,
        angle: (i * 2.39996) % (Math.PI * 2),
        radFrac: 0.25 + ((i * 37) % 100) / 100 * 0.95,
        speed: 1.4 + ((i * 53) % 100) / 100 * 1.3,
        size: 0.18 + ((i * 19) % 100) / 100 * 0.26,
      })),
    [],
  );

  useEffect(() => {
    return () => {
      outerMat.dispose();
      coreMat.dispose();
      skirtGlowMat.dispose();
      nozzleDiscMat.dispose();
    };
  }, [outerMat, coreMat, skirtGlowMat, nozzleDiscMat]);

  useFrame(({ clock }) => {
    if (!isActive) return;
    const t = clock.getElapsedTime();
    const liveAtmo = THREE.MathUtils.clamp(
      getLiveSnapshot().atmosphereFactor ?? atmosphereFactor,
      0,
      1,
    );
    const vac = 1 - liveAtmo;
    // Dynamic high-altitude plume under-expansion: blooms radially up to 1.85x in vacuum
    const radialBloom = 1 + vac * 0.85;
    const coreBloom = 1 + vac * 0.52;

    outerMat.uniforms.uTime.value = t;
    outerMat.uniforms.uThrottle.value = throttle;
    outerMat.uniforms.uAtmosphere.value = liveAtmo;
    outerMat.uniforms.uVacuum.value = vac;

    coreMat.uniforms.uTime.value = t * 1.15;
    coreMat.uniforms.uThrottle.value = throttle;
    coreMat.uniforms.uAtmosphere.value = liveAtmo;
    coreMat.uniforms.uVacuum.value = vac;

    skirtGlowMat.uniforms.uTime.value = t * 0.92 + 4.2;
    skirtGlowMat.uniforms.uThrottle.value = throttle;
    skirtGlowMat.uniforms.uAtmosphere.value = liveAtmo;
    skirtGlowMat.uniforms.uVacuum.value = vac;

    nozzleDiscMat.uniforms.uTime.value = t;
    nozzleDiscMat.uniforms.uThrottle.value = throttle;
    nozzleDiscMat.uniforms.uAtmosphere.value = liveAtmo;
    nozzleDiscMat.uniforms.uVacuum.value = vac;

    if (outerPlumeRef.current) {
      outerPlumeRef.current.scale.set(radialBloom, 1 + vac * 0.14, radialBloom);
    }
    if (corePlumeRef.current) {
      corePlumeRef.current.scale.set(coreBloom, 1 + vac * 0.08, coreBloom);
    }
    if (skirtPlumeRef.current) {
      skirtPlumeRef.current.scale.set(radialBloom * 1.05, 1 + vac * 0.18, radialBloom * 1.05);
    }
    if (disc1Ref.current) {
      disc1Ref.current.scale.set(radialBloom, radialBloom, 1);
    }
    if (disc2Ref.current) {
      disc2Ref.current.scale.set(radialBloom, radialBloom, 1);
    }

    if (emberRef.current) {
      for (let i = 0; i < emberSeeds.length; i++) {
        const s = emberSeeds[i];
        const age = (t * s.speed + s.phase) % 1.0;
        const spread = baseRadius * radialBloom * s.radFrac * (0.65 + age * 0.95);
        emberDummy.position.set(
          Math.cos(s.angle + age * 2.2) * spread,
          -age * baseLength * 0.92,
          Math.sin(s.angle + age * 2.2) * spread,
        );
        const fade = Math.sin(age * Math.PI) * throttle;
        emberDummy.scale.set(s.size * fade, s.size * 4.5 * fade, s.size * fade);
        emberDummy.updateMatrix();
        emberRef.current.setMatrixAt(i, emberDummy.matrix);
      }
      emberRef.current.instanceMatrix.needsUpdate = true;
    }

    if (lightRef.current) {
      const flicker = 0.92 + Math.sin(t * 54) * 0.05 + Math.cos(t * 87) * 0.03;
      const peakIntensity = isFullStack ? 300 : isBoostback ? 145 : 88;
      lightRef.current.intensity = peakIntensity * throttle * flicker;
      lightColorTmp.copy(seaLightColor).lerp(vacLightColor, vac);
      lightRef.current.color.copy(lightColorTmp);
    }
  });

  if (!isActive) {
    return visible ? <RaptorHeatShimmerVolume visible={visible} /> : null;
  }

  const effGimbalPitch = isFullStack ? gimbalPitch * 0.35 : gimbalPitch;
  const effGimbalRoll = isFullStack ? gimbalRoll * 0.35 : gimbalRoll;

  return (
    <group position={[0, -0.3, 0]} rotation={[effGimbalRoll, 0, effGimbalPitch]}>
      <RaptorHeatShimmerVolume visible={visible} />
      {/* Radial Nozzle Glow Discs (ensures blazing fire is visible even looking 90° straight down from tower_top!) */}
      <mesh
        ref={disc1Ref}
        position={[0, -0.4, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        material={nozzleDiscMat}
        frustumCulled={false}
      >
        <circleGeometry args={[baseRadius * 1.45, 32]} />
      </mesh>
      <mesh
        ref={disc2Ref}
        position={[0, -baseLength * 0.18, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        material={nozzleDiscMat}
        frustumCulled={false}
      >
        <circleGeometry args={[baseRadius * 1.65, 32]} />
      </mesh>

      {/* Outer Turbulent Roaring Methalox Sheath (open-ended cylinder, soft Fresnel + axial visibility) */}
      <mesh
        ref={outerPlumeRef}
        position={[0, -baseLength * 0.5, 0]}
        material={outerMat}
        frustumCulled={false}
      >
        <cylinderGeometry
          args={[baseRadius * 0.92, baseRadius * 0.85, baseLength, 32, 32, true]}
        />
      </mesh>

      {/* Inner Incandescent White-Violet Mach-Diamond Core Shell */}
      <mesh
        ref={corePlumeRef}
        position={[0, -baseLength * 0.36, 0]}
        material={coreMat}
        frustumCulled={false}
      >
        <cylinderGeometry
          args={[baseRadius * 0.48, baseRadius * 0.38, baseLength * 0.72, 28, 28, true]}
        />
      </mesh>

      {/* Fast-Shooting Incandescent Exhaust Sparks / Embers */}
      <instancedMesh ref={emberRef} args={[undefined, undefined, 45]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial
          color="#ffcf70"
          transparent
          opacity={0.92}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
        />
      </instancedMesh>

      {/* Wide Soft Ambient Fire Halo for 33-Raptor Full-Stack Liftoff */}
      {isFullStack && (
        <mesh
          ref={skirtPlumeRef}
          position={[0, -baseLength * 0.32, 0]}
          material={skirtGlowMat}
          frustumCulled={false}
        >
          <cylinderGeometry
            args={[baseRadius * 1.18, baseRadius * 1.35, baseLength * 0.64, 28, 20, true]}
          />
        </mesh>
      )}

      <pointLight
        ref={lightRef}
        position={[0, -6, 0]}
        color="#ffaa55"
        intensity={140}
        distance={210}
        decay={1.65}
      />
    </group>
  );
};

/* ============================================================================
 * 2. SHIP EXHAUST FX (6-Engine Space Vacuum Plume + 3-Engine Landing Plume)
 * ========================================================================== */
export interface ShipExhaustFXProps {
  throttle: number;
  activeEngines: number;
  gimbalPitch: number;
  gimbalRoll: number;
  atmosphereFactor: number;
  visible: boolean;
}

export const ShipExhaustFX: React.FC<ShipExhaustFXProps> = ({
  throttle,
  activeEngines,
  gimbalPitch,
  gimbalRoll,
  atmosphereFactor,
  visible,
}) => {
  const lightRef = useRef<THREE.PointLight>(null);
  const outerPlumeRef = useRef<THREE.Mesh>(null);
  const corePlumeRef = useRef<THREE.Mesh>(null);
  const discRef = useRef<THREE.Mesh>(null);
  const lightColorTmp = useMemo(() => new THREE.Color(), []);
  const seaLightColor = useMemo(() => new THREE.Color('#ffae5c'), []);
  const vacLightColor = useMemo(() => new THREE.Color('#d8b4fe'), []);

  const isActive = visible && activeEngines > 0 && throttle > 0.015;
  const vac = 1 - THREE.MathUtils.clamp(atmosphereFactor, 0, 1);
  const inVacuum = vac > 0.65;
  const isSixEngine = activeEngines >= 4;

  const plumeLen = isSixEngine ? 30 + throttle * 34 : 13 + throttle * 18;
  // Base sea-level radius; dynamically blooms radially up to 1.85x in useFrame as uAtmosphere -> 0
  const plumeRad = isSixEngine ? 2.45 : 1.25;

  const outerMat = useMemo(
    () =>
      createRocketPlumeMaterial({
        isCore: false,
        opacity: 0.88,
        fresnelPower: 2.15,
        turbulence: 0.9,
      }),
    [],
  );

  const coreMat = useMemo(
    () =>
      createRocketPlumeMaterial({
        isCore: true,
        opacity: 0.96,
        fresnelPower: 1.65,
        turbulence: 0.4,
      }),
    [],
  );

  const shipDiscMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uThrottle: { value: 1 },
          uAtmosphere: { value: 1 },
          uVacuum: { value: 0 },
        },
        vertexShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            #include <logdepthbuf_vertex>
          }
        `,
        fragmentShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_fragment>
          uniform float uTime;
          uniform float uThrottle;
          uniform float uAtmosphere;
          uniform float uVacuum;
          varying vec2 vUv;
          ${GLSL_NOISE_3D}
          void main() {
            vec2 c = vUv * 2.0 - 1.0;
            float r = length(c);
            if (r > 1.0) discard;
            float vac = max(uVacuum, 1.0 - clamp(uAtmosphere, 0.0, 1.0));
            float n = fbm3(vec3(c * 2.8, uTime * 14.0));
            float radial = pow(1.0 - r, mix(1.65, 2.05, vac)) * (0.76 + 0.48 * n);
            vec3 core = mix(vec3(2.3, 1.9, 2.6), vec3(2.05, 2.32, 3.05), vac);
            vec3 rim = mix(vec3(1.95, 0.72, 0.14), vec3(1.55, 0.56, 2.38), vac);
            vec3 col = mix(rim, core, smoothstep(0.75, 0.12, r));
            float alpha = clamp(radial * smoothstep(0.01, 0.15, uThrottle) * mix(0.95, 0.82, vac), 0.0, 1.0);
            if (alpha < 0.005) discard;
            #include <logdepthbuf_fragment>
            gl_FragColor = vec4(col, alpha);
          }
        `,
        transparent: true,
        blending: THREE.NormalBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      outerMat.dispose();
      coreMat.dispose();
      shipDiscMat.dispose();
    };
  }, [outerMat, coreMat, shipDiscMat]);

  useFrame(({ clock }) => {
    if (!isActive) return;
    const t = clock.getElapsedTime();
    const liveAtmo = THREE.MathUtils.clamp(
      getLiveSnapshot().atmosphereFactor ?? atmosphereFactor,
      0,
      1,
    );
    const curVac = 1 - liveAtmo;
    const radialBloom = 1 + curVac * 0.85;
    const coreBloom = 1 + curVac * 0.52;

    outerMat.uniforms.uTime.value = t;
    outerMat.uniforms.uThrottle.value = throttle;
    outerMat.uniforms.uAtmosphere.value = liveAtmo;
    outerMat.uniforms.uVacuum.value = curVac;

    coreMat.uniforms.uTime.value = t * 1.12;
    coreMat.uniforms.uThrottle.value = throttle;
    coreMat.uniforms.uAtmosphere.value = liveAtmo;
    coreMat.uniforms.uVacuum.value = curVac;

    shipDiscMat.uniforms.uTime.value = t;
    shipDiscMat.uniforms.uThrottle.value = throttle;
    shipDiscMat.uniforms.uAtmosphere.value = liveAtmo;
    shipDiscMat.uniforms.uVacuum.value = curVac;

    if (outerPlumeRef.current) {
      outerPlumeRef.current.scale.set(radialBloom, 1 + curVac * 0.15, radialBloom);
    }
    if (corePlumeRef.current) {
      corePlumeRef.current.scale.set(coreBloom, 1 + curVac * 0.08, coreBloom);
    }
    if (discRef.current) {
      discRef.current.scale.set(radialBloom, radialBloom, 1);
    }

    if (lightRef.current) {
      const flick = 0.93 + Math.sin(t * 60) * 0.05;
      lightRef.current.intensity = (isSixEngine ? 135 : 85) * throttle * flick;
      lightColorTmp.copy(seaLightColor).lerp(vacLightColor, curVac);
      lightRef.current.color.copy(lightColorTmp);
    }
  });

  if (!isActive) return null;

  return (
    <group position={[0, -0.3, 0]} rotation={[gimbalRoll, 0, gimbalPitch]}>
      {/* Radial Nozzle Glow Disc (visible straight from above in tower_top / onboard cam!) */}
      <mesh
        ref={discRef}
        position={[0, -0.45, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        material={shipDiscMat}
        frustumCulled={false}
      >
        <circleGeometry args={[plumeRad * 1.35, 28]} />
      </mesh>
      {/* Outer Volumetric Methalox / Vacuum Sheath */}
      <mesh
        ref={outerPlumeRef}
        position={[0, -plumeLen * 0.5, 0]}
        material={outerMat}
        frustumCulled={false}
      >
        <cylinderGeometry
          args={[plumeRad * 0.88, plumeRad * 0.8, plumeLen, 28, 28, true]}
        />
      </mesh>

      {/* Inner Bright Mach-Diamond Core */}
      <mesh
        ref={corePlumeRef}
        position={[0, -plumeLen * 0.34, 0]}
        material={coreMat}
        frustumCulled={false}
      >
        <cylinderGeometry
          args={[plumeRad * 0.46, plumeRad * 0.34, plumeLen * 0.68, 24, 24, true]}
        />
      </mesh>

      <pointLight
        ref={lightRef}
        position={[0, -4.5, 0]}
        color={inVacuum ? '#d8b4fe' : '#ffae5c'}
        intensity={95}
        distance={105}
        decay={1.75}
      />
    </group>
  );
};

/* ============================================================================
 * 3. SOFT TEXTURED CAMERA-FACING BILLBOARD SMOKE (3 TYPES, <= 110 INSTANCES)
 *    + VELOCITY-STRETCHED INCANDESCENT OLM TRENCH SPARKS
 *
 * - ONE cached 128x128 painterly multi-puff cloud sprite CanvasTexture (zero hard edges)
 * - Single InstancedMesh of PlaneGeometry(1, 1) facing camera.quaternion (1 draw call!)
 * - 3 distinct realistic smoke layers (Total = 108 <= 110):
 *     a. Standby Cryo Vent Mist (!hasLaunched): 22 cool pale blue-white LOX mist puffs
 *     b. Pad Water Deluge Steam (PAD_IGNITION / early LIFTOFF / catch): 60 billowing puffs
 *        tinted warm glowing orange-gold near flame core & cool sunlit white further out
 *     c. High-Altitude Ascent Contrail (atmosphereFactor > 0.35): 26 slender crisp puffs
 * - Plus 42 velocity-stretched incandescent OLM trench sparks shooting radially outward
 * ========================================================================== */
let cachedCloudSpriteTexture: THREE.CanvasTexture | null = null;

function getSoftCloudSpriteTexture(): THREE.CanvasTexture {
  if (cachedCloudSpriteTexture) return cachedCloudSpriteTexture;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, size, size);

    // 11 overlapping soft feathered radial puffs for painterly cloud silhouette (zero hard ring)
    const puffs: Array<[number, number, number, number, number]> = [
      // [cx, cy, radius, coreAlpha, warmLift]
      [64, 62, 46, 0.34, 1.0],
      [48, 56, 32, 0.30, 1.0],
      [80, 58, 30, 0.28, 0.99],
      [62, 44, 28, 0.28, 1.0],
      [56, 76, 30, 0.24, 0.92],
      [76, 74, 28, 0.22, 0.90],
      [40, 68, 24, 0.20, 0.94],
      [88, 66, 22, 0.18, 0.93],
      [66, 52, 24, 0.26, 1.0],
      [52, 48, 22, 0.22, 1.0],
      [74, 48, 20, 0.20, 1.0],
    ];

    for (const [cx, cy, r, a, shade] of puffs) {
      const grad = ctx.createRadialGradient(cx, cy, r * 0.08, cx, cy, r);
      const hi = Math.round(255 * shade);
      const mid = Math.round(244 * shade);
      const lo = Math.round(224 * shade);
      grad.addColorStop(0.0, `rgba(${hi},${hi},${hi},${a})`);
      grad.addColorStop(0.45, `rgba(${mid},${mid},${mid},${(a * 0.65).toFixed(3)})`);
      grad.addColorStop(0.78, `rgba(${lo},${lo},${lo},${(a * 0.18).toFixed(3)})`);
      grad.addColorStop(1.0, `rgba(${lo},${lo},${lo},0.0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft radial mask so border pixels are guaranteed 0 alpha
    ctx.globalCompositeOperation = 'destination-in';
    const mask = ctx.createRadialGradient(64, 64, 26, 64, 64, 62);
    mask.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    mask.addColorStop(0.72, 'rgba(255,255,255,0.82)');
    mask.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedCloudSpriteTexture = tex;
  return tex;
}

const BILLBOARD_SMOKE_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute float aAlpha;

varying vec2 vUv;
varying vec3 vInstColor;
varying float vAlpha;

void main() {
  vUv = uv;
  vAlpha = aAlpha;

  #ifdef USE_INSTANCING_COLOR
    vInstColor = instanceColor;
  #else
    vInstColor = vec3(0.96, 0.96, 0.96);
  #endif

  vec4 mvPosition;
  #ifdef USE_INSTANCING
    mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  #else
    mvPosition = modelViewMatrix * vec4(position, 1.0);
  #endif

  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const BILLBOARD_SMOKE_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform sampler2D uMap;

varying vec2 vUv;
varying vec3 vInstColor;
varying float vAlpha;

void main() {
  if (vAlpha <= 0.004) discard;
  vec4 tex = texture2D(uMap, vUv);
  float alpha = tex.a * vAlpha;
  if (alpha <= 0.006) discard;

  // Subtle sunlit vertical shading across each painterly billboard puff
  float sunGrad = mix(0.86, 1.06, smoothstep(0.12, 0.88, vUv.y));
  vec3 color = tex.rgb * vInstColor * sunGrad;

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(color, alpha);
}
`;

const CRYO_MIST_COUNT = 22;
const DELUGE_STEAM_COUNT = 60;
const CONTRAIL_COUNT = 26;
const TOTAL_SMOKE_BILLBOARDS = CRYO_MIST_COUNT + DELUGE_STEAM_COUNT + CONTRAIL_COUNT; // 108 <= 110
const OLM_SPARK_COUNT = 42;

interface CryoMistParticle {
  source: 'skirt' | 'tank';
  angle: number;
  radius: number;
  fallSpeed: number;
  driftSpeed: number;
  life: number;
  maxLife: number;
  baseScale: number;
  rollSeed: number;
}

interface DelugeSteamParticle {
  band: 'core' | 'mid' | 'outer';
  angle: number;
  radius: number;
  speed: number;
  y: number;
  vy: number;
  life: number;
  maxLife: number;
  baseScale: number;
  seed: number;
}

interface ContrailParticle {
  offsetFrac: number;
  driftAngle: number;
  driftSpeed: number;
  seed: number;
}

interface OlmSparkParticle {
  angle: number;
  speed: number;
  upSpeed: number;
  life: number;
  maxLife: number;
  width: number;
  seed: number;
}

export interface GroundSmokePlumeProps {
  snapshot: SimSnapshot;
  visible: boolean;
}

export const GroundSmokePlume: React.FC<GroundSmokePlumeProps> = ({
  snapshot,
  visible,
}) => {
  const smokeMeshRef = useRef<THREE.InstancedMesh>(null);
  const sparkMeshRef = useRef<THREE.InstancedMesh>(null);
  const padBounceLightRef = useRef<THREE.PointLight>(null);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);
  const sparkVelTmp = useMemo(() => new THREE.Vector3(), []);
  const sparkUpAxis = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const sparkQuatTmp = useMemo(() => new THREE.Quaternion(), []);

  // Per-instance alpha buffer for smooth billboard opacity fading
  const alphaArray = useMemo(() => new Float32Array(TOTAL_SMOKE_BILLBOARDS), []);
  const smokeGeometry = useMemo(() => {
    const geom = new THREE.PlaneGeometry(1, 1);
    geom.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(alphaArray, 1));
    return geom;
  }, [alphaArray]);

  const smokeMaterial = useMemo(() => {
    const spriteTex = getSoftCloudSpriteTexture();
    return new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_SMOKE_VERTEX_SHADER,
      fragmentShader: BILLBOARD_SMOKE_FRAGMENT_SHADER,
      uniforms: {
        uMap: { value: spriteTex },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }, []);

  useEffect(() => {
    const sMesh = smokeMeshRef.current;
    if (sMesh) {
      colorTmp.setRGB(0.95, 0.97, 1.0);
      dummy.position.set(0, -600, 0);
      dummy.scale.setScalar(0.001);
      dummy.updateMatrix();
      for (let i = 0; i < TOTAL_SMOKE_BILLBOARDS; i++) {
        sMesh.setMatrixAt(i, dummy.matrix);
        sMesh.setColorAt(i, colorTmp);
        alphaArray[i] = 0;
      }
      sMesh.instanceMatrix.needsUpdate = true;
      if (sMesh.instanceColor) sMesh.instanceColor.needsUpdate = true;
    }

    const spMesh = sparkMeshRef.current;
    if (spMesh) {
      colorTmp.setRGB(1.2, 0.85, 0.35);
      dummy.position.set(0, -600, 0);
      dummy.scale.setScalar(0.001);
      dummy.updateMatrix();
      for (let i = 0; i < OLM_SPARK_COUNT; i++) {
        spMesh.setMatrixAt(i, dummy.matrix);
        spMesh.setColorAt(i, colorTmp);
      }
      spMesh.instanceMatrix.needsUpdate = true;
      if (spMesh.instanceColor) spMesh.instanceColor.needsUpdate = true;
    }

    return () => {
      smokeGeometry.dispose();
      smokeMaterial.dispose();
    };
  }, [smokeGeometry, smokeMaterial, alphaArray, dummy, colorTmp]);

  // 1. Standby Cryo Vent Mist particles (22)
  const cryoParticles = useMemo<CryoMistParticle[]>(() => {
    return Array.from({ length: CRYO_MIST_COUNT }, (_, i) => ({
      source: i < 15 ? 'skirt' : 'tank',
      angle: (i / CRYO_MIST_COUNT) * Math.PI * 2 + (i % 5) * 0.31,
      radius: i < 15 ? 4.2 + (i % 6) * 0.95 : 4.6 + (i % 4) * 0.55,
      fallSpeed: 1.8 + (i % 5) * 0.55,
      driftSpeed: 1.4 + (i % 7) * 0.45,
      life: (i / CRYO_MIST_COUNT) * 4.5,
      maxLife: 3.8 + (i % 5) * 0.48,
      baseScale: i < 15 ? 8.5 + (i % 5) * 2.2 : 6.2 + (i % 4) * 1.5,
      rollSeed: i * 1.618,
    }));
  }, []);

  // 2. Pad Water Deluge Steam particles (60)
  const delugeParticles = useMemo<DelugeSteamParticle[]>(() => {
    return Array.from({ length: DELUGE_STEAM_COUNT }, (_, i) => {
      const band: DelugeSteamParticle['band'] =
        i < 22 ? 'core' : i < 44 ? 'mid' : 'outer';
      const isCore = band === 'core';
      const isOuter = band === 'outer';
      return {
        band,
        angle: (i / DELUGE_STEAM_COUNT) * Math.PI * 2 + (i % 11) * 0.21,
        radius: isCore ? 2.4 + (i % 7) * 1.1 : isOuter ? 7.0 + (i % 12) * 1.8 : 4.2 + (i % 10) * 1.4,
        speed: isCore ? 22 + (i % 9) * 2.6 : isOuter ? 38 + (i % 11) * 3.4 : 29 + (i % 10) * 3.0,
        y: isCore ? 2.2 + (i % 5) * 1.2 : isOuter ? 1.8 + (i % 5) * 1.0 : 2.6 + (i % 6) * 1.4,
        vy: isCore ? 3.2 + (i % 5) * 0.85 : isOuter ? 1.8 + (i % 5) * 0.6 : 2.5 + (i % 5) * 0.75,
        life: (i / DELUGE_STEAM_COUNT) * 3.2,
        maxLife: isCore ? 2.1 + (i % 5) * 0.24 : isOuter ? 3.2 + (i % 6) * 0.34 : 2.7 + (i % 6) * 0.28,
        baseScale: isCore ? 13.5 + (i % 5) * 2.8 : isOuter ? 19.5 + (i % 6) * 3.8 : 16.5 + (i % 6) * 3.2,
        seed: i * 1.37,
      };
    });
  }, []);

  // 3. High-Altitude Ascent Contrail particles (26)
  const contrailParticles = useMemo<ContrailParticle[]>(() => {
    return Array.from({ length: CONTRAIL_COUNT }, (_, i) => ({
      offsetFrac: i / CONTRAIL_COUNT,
      driftAngle: (i * 2.39996) % (Math.PI * 2),
      driftSpeed: 1.0 + (i % 5) * 0.45,
      seed: i * 1.73,
    }));
  }, []);

  // 4. Velocity-Stretched Incandescent OLM Trench Sparks (42)
  const olmSparks = useMemo<OlmSparkParticle[]>(() => {
    return Array.from({ length: OLM_SPARK_COUNT }, (_, i) => ({
      angle: (i / OLM_SPARK_COUNT) * Math.PI * 2 + ((i * 19) % 100) * 0.008,
      speed: 42 + ((i * 37) % 100) * 0.58,
      upSpeed: 6 + ((i * 53) % 100) * 0.22,
      life: (i / OLM_SPARK_COUNT) * 1.3,
      maxLife: 0.75 + ((i * 29) % 100) * 0.009,
      width: 0.14 + ((i * 17) % 100) * 0.0014,
      seed: i * 2.13,
    }));
  }, []);

  useFrame(({ clock, camera }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const t = clock.getElapsedTime();
    const liveSnap = getLiveSnapshot();

    // -------- Dynamic Pad / Tower / Hull Firelight Bounce PointLight --------
    const bounceLight = padBounceLightRef.current;
    if (bounceLight) {
      let activeThrust = 0;
      let lx = 0;
      let ly = 16;
      let lz = 0;

      if (visible && liveSnap.hasLaunched) {
        const boosterLit =
          liveSnap.booster.visible &&
          liveSnap.booster.activeEngines > 0 &&
          liveSnap.booster.throttle > 0.015;
        const shipLit =
          liveSnap.ship.visible &&
          liveSnap.ship.activeEngines > 0 &&
          liveSnap.ship.throttle > 0.015;

        if (boosterLit) {
          const engScale =
            liveSnap.booster.activeEngines >= 20
              ? 1.0
              : liveSnap.booster.activeEngines >= 10
                ? 0.76
                : 0.58;
          activeThrust = liveSnap.booster.throttle * engScale;
          lx = THREE.MathUtils.clamp(liveSnap.booster.pos.x, -48, 48);
          ly = THREE.MathUtils.clamp(liveSnap.booster.pos.y - 4, 6, 175);
          lz = THREE.MathUtils.clamp(liveSnap.booster.pos.z, -48, 48);
        } else if (shipLit) {
          const engScale = liveSnap.ship.activeEngines >= 4 ? 0.78 : 0.56;
          activeThrust = liveSnap.ship.throttle * engScale;
          lx = THREE.MathUtils.clamp(liveSnap.ship.pos.x, -56, 56);
          ly = THREE.MathUtils.clamp(liveSnap.ship.pos.y - 4, 6, 175);
          lz = THREE.MathUtils.clamp(liveSnap.ship.pos.z, -56, 56);
        }
      }

      const flicker = 0.90 + Math.sin(t * 47.0) * 0.06 + Math.cos(t * 79.0) * 0.04;
      bounceLight.position.set(lx, ly, lz);
      bounceLight.intensity = THREE.MathUtils.clamp(activeThrust * 240.0 * flicker, 0, 260);
    }

    const inAtmo = visible && liveSnap.atmosphereFactor >= 0.35;
    const isPadOrLiftoff =
      liveSnap.phase === 'PAD_IGNITION' || liveSnap.phase === 'LIFTOFF_ASCENT';
    const isCatchPhase =
      liveSnap.phase === 'BOOSTER_CATCH' ||
      liveSnap.phase === 'SHIP_CATCH' ||
      liveSnap.phase === 'SHIP_BELLYFLOP_FLIP';

    // -------- UNIFIED 108-INSTANCE SOFT BILLBOARD SMOKE (3 REALISTIC TYPES) --------
    const sMesh = smokeMeshRef.current;
    if (sMesh) {
      // --- Type A (0..21): Standby Cryo Vent Mist (!hasLaunched) ---
      const showCryo = inAtmo && !liveSnap.hasLaunched;
      const windX = THREE.MathUtils.clamp(liveSnap.currentWindMs * 0.45, 0.8, 7.5);

      for (let i = 0; i < CRYO_MIST_COUNT; i++) {
        const p = cryoParticles[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          p.life = 0;
        }

        if (!showCryo) {
          alphaArray[i] = 0;
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          sMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        const u = p.life / p.maxLife;
        const startY = p.source === 'skirt' ? 23.5 : 74.0;
        const radial = p.radius + u * p.driftSpeed * 4.4;
        const px = Math.cos(p.angle) * radial + u * windX * 3.8;
        const pz = Math.sin(p.angle) * radial + Math.sin(t * 0.45 + p.rollSeed) * 1.4;
        // Heavy cold LOX mist sinks lazily downward around skirt & OLM legs
        const py = Math.max(1.8, startY - u * p.fallSpeed * (p.source === 'skirt' ? 9.5 : 14.0));

        const env = Math.sin(u * Math.PI);
        const sc = p.baseScale * (0.68 + u * 1.25);

        dummy.position.set(px, py, pz);
        dummy.quaternion.copy(camera.quaternion);
        dummy.rotateZ(p.rollSeed + u * 0.55);
        dummy.scale.set(sc * 1.22, sc * 0.88, 1);
        dummy.updateMatrix();
        sMesh.setMatrixAt(i, dummy.matrix);

        // Cool pale blue-white heavy LOX mist
        colorTmp.setRGB(
          THREE.MathUtils.lerp(0.84, 0.92, u),
          THREE.MathUtils.lerp(0.93, 0.97, u),
          THREE.MathUtils.lerp(1.0, 0.99, u),
        );
        sMesh.setColorAt(i, colorTmp);
        alphaArray[i] = env * (p.source === 'skirt' ? 0.52 : 0.36);
      }

      // --- Type B (22..81): Pad Water Deluge Steam ---
      let delugeStrength = 0;
      let delugeBoost = 0;
      let originX = 0;
      let originZ = 0;
      let warmCoreTint = false;

      if (inAtmo && liveSnap.hasLaunched) {
        if (isPadOrLiftoff) {
          const altFade = THREE.MathUtils.clamp(
            1 - (liveSnap.booster.pos.y - 22) / 245,
            0,
            1,
          );
          const earlyDeluge =
            liveSnap.phase === 'PAD_IGNITION'
              ? Math.max(liveSnap.waterDelugeIntensity, 0.82)
              : Math.max(liveSnap.waterDelugeIntensity, altFade * 0.94);
          delugeBoost = earlyDeluge;
          delugeStrength = Math.max(
            earlyDeluge * 1.14,
            liveSnap.booster.throttle * altFade * 1.1,
          );
          warmCoreTint = liveSnap.booster.throttle > 0.14;
        } else if (isCatchPhase) {
          const activeVeh =
            liveSnap.focusVehicle === 'SHIP' ? liveSnap.ship : liveSnap.booster;
          if (
            activeVeh.visible &&
            activeVeh.activeEngines > 0 &&
            activeVeh.throttle > 0.04
          ) {
            const prox = THREE.MathUtils.clamp(1 - activeVeh.pos.y / 125, 0, 1);
            delugeStrength = activeVeh.throttle * prox * 0.96;
            originX = activeVeh.pos.x;
            originZ = activeVeh.pos.z;
            warmCoreTint = true;
          }
        }
      }

      for (let i = 0; i < DELUGE_STEAM_COUNT; i++) {
        const idx = CRYO_MIST_COUNT + i;
        const p = delugeParticles[i];
        p.life += dt * (0.9 + delugeStrength * 1.15);

        if (p.life >= p.maxLife) {
          p.life = 0;
          p.radius = p.band === 'core'
            ? 2.2 + ((p.seed * 13.7) % 4.5)
            : 4.0 + ((p.seed * 17.3) % 7.8);
          p.y = p.band === 'outer'
            ? 1.8 + ((p.seed * 5.3) % 2.5)
            : 2.4 + ((p.seed * 7.1) % 3.8);
        }

        if (delugeStrength <= 0.02) {
          alphaArray[idx] = 0;
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          sMesh.setMatrixAt(idx, dummy.matrix);
          continue;
        }

        const u = p.life / p.maxLife;
        const bandMult = p.band === 'outer' ? 1.18 : p.band === 'core' ? 0.72 : 0.96;
        // Tightly overlapping billowing steam collar hugging the OLM base (zero isolated ovals)
        const radialDist =
          p.radius * 0.6 +
          Math.pow(u, 0.75) * (14 + p.speed * 0.55) * bandMult * (0.85 + delugeStrength * 0.95);
        const riseMult = p.band === 'core' ? 0.85 : p.band === 'outer' ? 0.52 : 0.68;
        const curlY =
          1.8 +
          u * p.vy * riseMult * (0.9 + delugeStrength * 1.1) +
          Math.pow(u, 2.1) * (isPadOrLiftoff ? 9.5 : 5.5) * riseMult;

        const px = originX + Math.cos(p.angle) * radialDist;
        const pz = originZ + Math.sin(p.angle) * radialDist;

        const env = Math.sin(u * Math.PI);
        const sc = THREE.MathUtils.clamp(
          p.baseScale * (0.78 + u * 1.15) * (0.82 + delugeStrength * 0.38),
          4.0,
          34,
        );

        dummy.position.set(px, curlY, pz);
        dummy.quaternion.copy(camera.quaternion);
        dummy.rotateZ(p.seed + u * (i % 2 === 0 ? 0.65 : -0.65));
        dummy.scale.set(
          sc * (p.band === 'outer' ? 1.24 : 1.14),
          sc * (p.band === 'outer' ? 0.86 : 0.94),
          1,
        );
        dummy.updateMatrix();
        sMesh.setMatrixAt(idx, dummy.matrix);

        // Dynamic radial thermal lighting: rich glowing amber-orange near 33-Raptor core -> dense white steam further out
        const coreGlowFactor = warmCoreTint
          ? THREE.MathUtils.clamp(1 - radialDist / 32, 0, 1) * (1 - u * 0.45)
          : 0;
        const coolR = p.band === 'outer' ? 0.88 : 0.96;
        const coolG = p.band === 'outer' ? 0.90 : 0.97;
        const coolB = p.band === 'outer' ? 0.93 : 1.0;

        colorTmp.setRGB(
          THREE.MathUtils.lerp(coolR, 1.38, coreGlowFactor),
          THREE.MathUtils.lerp(coolG, 0.78, coreGlowFactor),
          THREE.MathUtils.lerp(coolB, 0.30, coreGlowFactor),
        );
        sMesh.setColorAt(idx, colorTmp);
        alphaArray[idx] = THREE.MathUtils.clamp(
          env * (0.42 + delugeStrength * 0.18) * (p.band === 'outer' ? 0.72 : 0.90),
          0,
          0.62,
        );
      }

      // --- Type C (82..107): High-Altitude Ascent Contrail (atmosphereFactor > 0.35) ---
      const showContrail =
        visible &&
        liveSnap.hasLaunched &&
        (liveSnap.phase === 'LIFTOFF_ASCENT' || liveSnap.phase === 'MAX_Q_SPACE') &&
        liveSnap.atmosphereFactor > 0.35 &&
        liveSnap.booster.throttle > 0.2 &&
        liveSnap.booster.pos.y > 32;

      const atmoTrailFade = THREE.MathUtils.smoothstep(liveSnap.atmosphereFactor, 0.35, 0.58);

      for (let i = 0; i < CONTRAIL_COUNT; i++) {
        const idx = CRYO_MIST_COUNT + DELUGE_STEAM_COUNT + i;
        if (!showContrail) {
          alphaArray[idx] = 0;
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          sMesh.setMatrixAt(idx, dummy.matrix);
          continue;
        }

        const tp = contrailParticles[i];
        const age = (tp.offsetFrac + t * 0.46) % 1;
        const maxColLen = Math.min(260, Math.max(24, liveSnap.booster.pos.y - 6));
        const dropDist = 28 + age * maxColLen;

        // Follow rocket pitch angle so contrail stretches cleanly behind ascending stack
        const sinPitch = Math.sin(liveSnap.booster.pitch);
        const cosPitch = Math.cos(liveSnap.booster.pitch);
        const spread = 1.4 + age * 9.5 * (tp.driftSpeed * 0.45);
        const px =
          liveSnap.booster.pos.x +
          sinPitch * dropDist +
          Math.cos(tp.driftAngle + age * 1.6) * spread;
        const py = Math.max(4, liveSnap.booster.pos.y - cosPitch * dropDist);
        const pz =
          liveSnap.booster.pos.z +
          Math.sin(tp.driftAngle + age * 1.6) * spread;

        // Crisp, slender white condensation trail
        const sc = 5.4 + age * 13.5;
        const env = Math.sin(age * Math.PI);

        dummy.position.set(px, py, pz);
        dummy.quaternion.copy(camera.quaternion);
        dummy.rotateZ(tp.seed + age * 0.9);
        dummy.scale.set(sc * 0.92, sc * 1.18, 1);
        dummy.updateMatrix();
        sMesh.setMatrixAt(idx, dummy.matrix);

        // Warm exhaust reflection right near plume, crisp sunlit white condensation along trail
        const nearPlume = THREE.MathUtils.clamp(1 - age / 0.18, 0, 1);
        colorTmp.setRGB(
          THREE.MathUtils.lerp(0.97, 1.04, nearPlume),
          THREE.MathUtils.lerp(0.98, 0.86, nearPlume),
          THREE.MathUtils.lerp(1.0, 0.66, nearPlume),
        );
        sMesh.setColorAt(idx, colorTmp);
        alphaArray[idx] = env * 0.72 * atmoTrailFade;
      }

      sMesh.instanceMatrix.needsUpdate = true;
      if (sMesh.instanceColor) {
        sMesh.instanceColor.needsUpdate = true;
      }
      const alphaAttr = smokeGeometry.getAttribute('aAlpha') as THREE.InstancedBufferAttribute;
      if (alphaAttr) {
        alphaAttr.needsUpdate = true;
      }
    }

    // -------- VELOCITY-STRETCHED INCANDESCENT OLM TRENCH SPARKS (42 INSTANCES) --------
    const spMesh = sparkMeshRef.current;
    if (spMesh) {
      let sparkIntensity = 0;
      if (inAtmo && liveSnap.hasLaunched && isPadOrLiftoff && liveSnap.booster.throttle > 0.15) {
        const altFade = THREE.MathUtils.clamp(
          1 - (liveSnap.booster.pos.y - 22) / 115,
          0,
          1,
        );
        sparkIntensity = liveSnap.booster.throttle * altFade;
      }

      for (let i = 0; i < OLM_SPARK_COUNT; i++) {
        const sp = olmSparks[i];
        sp.life += dt * (0.95 + sparkIntensity * 0.9);
        if (sp.life >= sp.maxLife) {
          sp.life = 0;
        }

        if (sparkIntensity <= 0.03) {
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          spMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        const u = sp.life / sp.maxLife;
        const tAge = sp.life;
        const horizSpeed = sp.speed * (0.75 + sparkIntensity * 0.55);
        const vx = Math.cos(sp.angle) * horizSpeed;
        const vz = Math.sin(sp.angle) * horizSpeed;
        const vy = sp.upSpeed - 14.5 * tAge; // ballistic gravity arc

        const px = Math.cos(sp.angle) * (4.5 + horizSpeed * tAge * (1 - u * 0.18));
        const pz = Math.sin(sp.angle) * (4.5 + horizSpeed * tAge * (1 - u * 0.18));
        const py = Math.max(1.2, 2.6 + sp.upSpeed * tAge - 7.25 * tAge * tAge);

        sparkVelTmp.set(vx, vy, vz);
        const speedMag = sparkVelTmp.length();
        if (speedMag > 0.01) {
          sparkVelTmp.divideScalar(speedMag);
          sparkQuatTmp.setFromUnitVectors(sparkUpAxis, sparkVelTmp);
        }

        const fade = Math.sin(u * Math.PI) * sparkIntensity;
        const streakLen = THREE.MathUtils.clamp(speedMag * 0.095 * (0.6 + fade * 0.6), 0.6, 7.5);
        const w = sp.width * (0.55 + fade * 0.7);

        dummy.position.set(px, py, pz);
        dummy.quaternion.copy(sparkQuatTmp);
        dummy.scale.set(w, streakLen, w);
        dummy.updateMatrix();
        spMesh.setMatrixAt(i, dummy.matrix);

        // Incandescent white-gold near trench -> fiery orange-red at outer tips
        colorTmp.setRGB(
          THREE.MathUtils.lerp(1.4, 1.05, u),
          THREE.MathUtils.lerp(1.15, 0.42, u),
          THREE.MathUtils.lerp(0.68, 0.1, u),
        );
        spMesh.setColorAt(i, colorTmp);
      }

      spMesh.instanceMatrix.needsUpdate = true;
      if (spMesh.instanceColor) {
        spMesh.instanceColor.needsUpdate = true;
      }
    }
  });

  const showAtmoFX = visible && snapshot.atmosphereFactor >= 0.35;

  return (
    <group>
      {/* Dynamic Warm Firelight Bounce on OLM Pad, Mechazilla Tower & Steel Hull */}
      <pointLight
        ref={padBounceLightRef}
        position={[0, 16, 0]}
        color="#ff8c38"
        intensity={0}
        distance={240}
        decay={1.6}
      />

      {/* Unified 108-instance Soft Textured Camera-Facing Billboard Smoke (Cryo Mist + Deluge Steam + Contrail) */}
      <instancedMesh
        ref={smokeMeshRef}
        visible={showAtmoFX}
        args={[smokeGeometry, smokeMaterial, TOTAL_SMOKE_BILLBOARDS]}
        frustumCulled={false}
      />

      {/* 42-instance Velocity-Stretched Incandescent OLM Trench Sparks */}
      <instancedMesh
        ref={sparkMeshRef}
        visible={showAtmoFX}
        args={[undefined, undefined, OLM_SPARK_COUNT]}
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial
          color="#ffffff"
          transparent
          opacity={0.95}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
        />
      </instancedMesh>
    </group>
  );
};

/* ============================================================================
 * 4. OFFSHORE ABORT 4-ACT CINEMATIC PYROCLASTIC CAULIFLOWER EXPLOSION & MID-AIR FIRE FX
 *    - Act 2 (MIDAIR_FIRE): 30-sprite Pyroclastic Fire & Black Smoke Trail streaming
 *      upward/behind the plunging Super Heavy or Starship + 2 early mid-air breakup hull fragments
 *    - Act 3 & 4 (IMPACT_EXPLOSION, 0..6.2s):
 *      * 65 Crisp Worley-2D + 3-Octave FBM Pyroclastic Cauliflower Billboards (dark oil-soot
 *        outer lobes + glowing incandescent blackbody crevices rising to y = 130m)
 *      * 18 Radial Parabolic Debris Smoke Trails (blazing orange tips -> wispy gray-black tails)
 *      * Impact Sky/Ocean Flash PointLight (peaks at 9500 during 0..0.35s)
 *      * Dual-Vehicle Real Flying Components:
 *        - BOOSTER: 4 waffle-lattice Grid Fins, 12 gleaming 304L stainless hull panels, 8 Raptor nozzles
 *        - SHIP: 4 dark ceramic-tiled Starship Flaps, 12 dark TPS-tiled hull panels, 6 Raptor/RVac nozzles
 *      * 140 Velocity-Stretched Ballistic Sparks & Drifting Red Embers
 *      * 18 White Ocean Splash & Mist Billboards at sea level
 *    - Zero GPU cost (visible = false) when abortStage is 'NONE' or 'TUMBLE'
 * ========================================================================== */
const MIDAIR_TRAIL_COUNT = 30;
const MIDAIR_BREAKUP_COUNT = 2;
const EXPLOSION_FIRE_SMOKE_COUNT = 65;
const EXPLOSION_SPRAY_COUNT = 18;
const DEBRIS_TRAIL_COUNT = 18;
const EXPLOSION_SPARK_COUNT = 140;
const EXPLOSION_FAST_SPARK_COUNT = 104;
const DEBRIS_GRIDFIN_COUNT = 4;
const DEBRIS_FLAP_COUNT = 4;
const DEBRIS_HULL_PANEL_COUNT = 12;
const DEBRIS_RAPTOR_NOZZLE_COUNT = 8;
const EXPLOSION_GRAVITY = 14.5;

const PYROCLASTIC_CAULIFLOWER_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute float aAlpha;
attribute float aSeed;
attribute float aProgress;
attribute float aCore;

varying vec2 vUv;
varying float vAlpha;
varying float vSeed;
varying float vProgress;
varying float vCore;

void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vSeed = aSeed;
  vProgress = aProgress;
  vCore = aCore;

  vec4 mvPosition;
  #ifdef USE_INSTANCING
    mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  #else
    mvPosition = modelViewMatrix * vec4(position, 1.0);
  #endif

  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const PYROCLASTIC_CAULIFLOWER_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uTime;

varying vec2 vUv;
varying float vAlpha;
varying float vSeed;
varying float vProgress;
varying float vCore;

${GLSL_NOISE_3D}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2D(vec2 x) {
  vec2 i = floor(x);
  vec2 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 3; i++) {
    v += amp * noise2D(p);
    p = p * 2.03 + vec2(11.7, 7.3);
    amp *= 0.48;
  }
  return v;
}

vec2 hash22(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}

// Fast 9-tap 2D Worley cellular distance for organic cauliflower smoke lobes & internal fissures
float worley2D(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      o = 0.5 + 0.42 * sin(6.2831853 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < md) md = d;
    }
  }
  return sqrt(md);
}

void main() {
  if (vAlpha <= 0.004) discard;

  vec2 centered = vUv * 2.0 - 1.0;
  float r = length(centered);
  if (r > 1.0) discard;

  // Domain-warped FBM + Worley pyroclastic turbulence (eliminates uniform spotted/leopard artifacts)
  vec2 p = vUv;
  vec2 drift = vec2(vSeed * 1.91 + uTime * 0.14, -uTime * 0.36 + vSeed * 0.73);
  vec2 warp = vec2(
    fbm2(p * 1.8 + vec2(vSeed * 0.67, -uTime * 0.45)),
    fbm2(p * 1.8 + vec2(5.2 + vSeed * 0.41, 1.3 - uTime * 0.35))
  ) - 0.5;
  float w = worley2D((p + warp * 0.65) * 3.1 + drift);
  float fbm = fbm3(vec3((p + warp * 0.28) * 3.0 + drift * 0.65, vSeed * 0.83 + uTime * 0.32));

  // Softened organic cellular contrast for natural cinema pyroclastic billows
  float f = fbm * 0.72 + (1.0 - w) * 0.28;
  float radialShape = 1.0 - smoothstep(0.28, 0.98, r + (0.48 - f) * 0.46);
  float rawDensity = (f * 0.92 + (1.0 - r) * 0.44) * radialShape;

  // Crisp organically turbulent cauliflower cloud edge
  float density = smoothstep(0.20, 0.46, rawDensity);
  float alpha = density * vAlpha;
  if (alpha <= 0.008) discard;

  // Organic billow volume shading vs turbulent internal glowing fissures (no repeating polka dots)
  float lobeShade = mix(smoothstep(0.84, 0.14, w), fbm, 0.48) * mix(0.66, 1.18, smoothstep(0.10, 0.90, vUv.y));
  float fissureNoise = fbm * 0.58 + w * 0.42;
  float creviceMask = smoothstep(0.46, 0.82, fissureNoise) * smoothstep(0.92, 0.16, r);

  float prog = clamp(vProgress, 0.0, 1.0);
  // Inner core stays incandescent longer than outer smoke billows
  float heat = clamp(1.0 - prog * mix(1.38, 0.88, vCore), 0.0, 1.0);

  // Dark charcoal / oil-soot outer cauliflower billows
  vec3 deepSoot = vec3(0.05, 0.04, 0.04);
  vec3 warmSoot = vec3(0.13, 0.10, 0.09);
  vec3 sootCol = mix(deepSoot, warmSoot, clamp(lobeShade * (0.55 + 0.45 * fbm), 0.0, 1.0));

  // Blazing blackbody crevice palette: white-yellow -> fiery orange -> deep crimson lava
  vec3 fireWhite  = vec3(3.15, 2.78, 1.72);
  vec3 fireOrange = vec3(2.55, 0.96, 0.12);
  vec3 fireRed    = vec3(1.55, 0.22, 0.03);

  vec3 creviceFire = mix(fireRed, fireOrange, smoothstep(0.08, 0.52, heat));
  creviceFire = mix(creviceFire, fireWhite, smoothstep(0.55, 0.94, heat));

  // Early detonation (0..0.9s): incandescent core bursts through lobes;
  // Mid (0.9..3.2s): dark charcoal outer lobes framed by glowing lava-orange internal crevices;
  // Late (3.2..6.2s): billowing dark oil-soot mushroom cloud with warm orange base under-lighting
  float coreFlood = smoothstep(0.58, 0.96, heat) * (0.45 + 0.55 * (1.0 - r));
  float creviceGlow = creviceMask * smoothstep(0.06, 0.72, heat) * mix(1.12, 1.42, vCore);
  float fireMix = clamp(max(coreFlood, creviceGlow), 0.0, 1.0);

  vec3 color = mix(sootCol, creviceFire, fireMix);

  // Warm orange under-lighting on lower belly of rising dark mushroom smoke from sea-level fire
  float underLight = smoothstep(0.72, 0.08, vUv.y) * smoothstep(0.95, 0.18, prog);
  color += vec3(0.52, 0.17, 0.025) * underLight * (1.0 - fireMix * 0.7) * (0.5 + 0.5 * creviceMask);

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(color, alpha);
}
`;

const OCEAN_SPLASH_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute float aAlpha;
attribute float aSeed;

varying vec2 vUv;
varying vec3 vInstColor;
varying float vAlpha;
varying float vSeed;

void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vSeed = aSeed;

  #ifdef USE_INSTANCING_COLOR
    vInstColor = instanceColor;
  #else
    vInstColor = vec3(1.0);
  #endif

  vec4 mvPosition;
  #ifdef USE_INSTANCING
    mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  #else
    mvPosition = modelViewMatrix * vec4(position, 1.0);
  #endif

  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const OCEAN_SPLASH_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform sampler2D uMap;
uniform float uTime;

varying vec2 vUv;
varying vec3 vInstColor;
varying float vAlpha;
varying float vSeed;

${GLSL_NOISE_3D}

void main() {
  if (vAlpha <= 0.004) discard;
  vec4 tex = texture2D(uMap, vUv);
  if (tex.a <= 0.01) discard;

  vec2 centered = vUv * 2.0 - 1.0;
  float r = length(centered);
  float radialSoft = smoothstep(1.0, 0.20, r);
  float n = fbm3(vec3(vUv * 3.6 + vec2(vSeed * 1.37, -uTime * 0.48), vSeed * 0.73 + uTime * 0.35));
  float spray = smoothstep(0.16, 0.82, tex.a * (0.62 + 0.72 * n));

  float alpha = spray * radialSoft * vAlpha;
  if (alpha <= 0.006) discard;

  vec3 color = vInstColor * mix(0.86, 1.12, smoothstep(0.15, 0.85, vUv.y)) * (0.88 + 0.24 * n);

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(color, alpha);
}
`;

const DEBRIS_TRAIL_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute vec3 aStart;
attribute vec3 aVel;
attribute vec4 aParams; // x: age, y: maxLife, z: width, w: seed

varying vec2 vUv;
varying float vAge;
varying float vMaxLife;
varying float vSeed;

void main() {
  vUv = uv;
  vAge = aParams.x;
  vMaxLife = max(aParams.y, 0.001);
  vSeed = aParams.w;

  if (vAge <= 0.14 || vAge >= vMaxLife) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }

  float t = uv.y; // 0 = wispy trailing tail, 1 = blazing leading tip
  float lifeT = clamp(vAge / vMaxLife, 0.0, 1.0);
  // Grow each trail's length physically from the blast origin with elapsed time
  float speed = max(length(aVel), 1.0);
  float maxLen = speed * (0.58 + 0.55 * lifeT);
  float trailLen = min(maxLen, speed * vAge * 0.42);
  float trailSpan = min(vAge, trailLen / speed);
  float sampleAge = max(0.0, vAge - (1.0 - t) * trailSpan);

  // Exact ballistic parabolic arc in local explosion space
  vec3 arcPos = aStart + aVel * sampleAge - vec3(0.0, 0.5 * 14.5 * sampleAge * sampleAge, 0.0);
  arcPos.y = max(arcPos.y, 0.35);

  vec3 tang = aVel - vec3(0.0, 14.5 * sampleAge, 0.0);
  float tangLen = length(tang);
  tang = tangLen > 0.001 ? tang / tangLen : vec3(0.0, 1.0, 0.0);

  vec3 refUp = abs(tang.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 sideA = normalize(cross(tang, refUp));
  vec3 sideB = normalize(cross(tang, sideA));

  // Tapered ribbon: tight hot tip (t=1), softly billowing wider wispy smoke tail (t=0)
  float widthTaper = mix(2.35, 0.28, pow(t, 0.72));
  float w = aParams.z * widthTaper * (0.75 + 0.45 * lifeT);
  // Subtle aerodynamic curl along smoke tail
  float curl = (1.0 - t) * (1.0 - t) * 1.45;
  vec3 curlOffset = sideA * sin(sampleAge * 5.2 + vSeed * 4.0) * curl
                  + sideB * cos(sampleAge * 4.6 + vSeed * 3.1) * curl;

  // Crossed-plane ribbon (position.x uses sideA, position.z uses sideB)
  vec3 worldLocal = arcPos + curlOffset + sideA * (position.x * w) + sideB * (position.z * w);

  vec4 mvPosition = modelViewMatrix * vec4(worldLocal, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const DEBRIS_TRAIL_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uTime;

varying vec2 vUv;
varying float vAge;
varying float vMaxLife;
varying float vSeed;

${GLSL_NOISE_3D}

void main() {
  if (vAge <= 0.14 || vAge >= vMaxLife) discard;

  float lifeT = clamp(vAge / vMaxLife, 0.0, 1.0);
  float t = vUv.y; // 0 = trailing tail, 1 = blazing tip
  float across = clamp(1.0 - abs(vUv.x * 2.0 - 1.0), 0.0, 1.0);
  float edgeFeather = smoothstep(0.0, 0.62, across);
  float coreProfile = pow(across, 2.05);

  float wisp = fbm3(vec3(vUv.x * 2.4 + vSeed, t * 5.2 - uTime * 1.8, vSeed * 0.7));
  float tailFade = smoothstep(0.0, 0.45, t) * smoothstep(1.0, 0.88, t);
  float tipEndFade = smoothstep(1.0, 0.94, t);
  // Smooth fade-in over 0.15..0.55s so trails never cut harshly across the initial impact flash
  float lifeFade = smoothstep(0.15, 0.55, vAge) * (1.0 - smoothstep(0.58, 1.0, lifeT));

  // Blazing orange-white glowing tip transitioning smoothly into soft translucent gray-smoke
  float tipMask = smoothstep(0.74, 0.96, t) * tipEndFade * (1.0 - smoothstep(0.50, 0.94, lifeT));
  float hotWake = smoothstep(0.42, 0.86, t) * (1.0 - smoothstep(0.40, 0.90, lifeT));

  vec3 smokeSoftDark = vec3(0.30, 0.30, 0.32);
  vec3 smokeSoftLight = vec3(0.54, 0.54, 0.56);
  vec3 smokeCol = mix(smokeSoftDark, smokeSoftLight, clamp(wisp * 0.78 + coreProfile * 0.30, 0.0, 1.0));
  vec3 hotOrange = vec3(2.35, 0.88, 0.16);
  vec3 hotTip = vec3(3.05, 2.38, 1.28);

  vec3 color = mix(smokeCol, hotOrange, hotWake * 0.82);
  color = mix(color, hotTip, tipMask);

  float smokeAlpha = edgeFeather * (0.42 + 0.58 * wisp) * tailFade * 0.46;
  float tipAlpha = tipMask * coreProfile * edgeFeather * 0.90;
  float alpha = max(smokeAlpha, tipAlpha) * lifeFade;
  if (alpha <= 0.006) discard;

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(color, alpha);
}
`;

let cachedGridFinTex: THREE.CanvasTexture | null = null;
function getGridFinWaffleTexture(): THREE.CanvasTexture {
  if (cachedGridFinTex) return cachedGridFinTex;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#181c22';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#5a6472';
    ctx.lineWidth = 4;
    const step = 20;
    for (let x = 0; x <= size; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size);
      ctx.stroke();
    }
    for (let y = 0; y <= size; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
    ctx.strokeStyle = '#7b8796';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, size - 8, size - 8);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedGridFinTex = tex;
  return tex;
}

let cachedCharredSteelTex: THREE.CanvasTexture | null = null;
function getCharredSteelHullTexture(): THREE.CanvasTexture {
  if (cachedCharredSteelTex) return cachedCharredSteelTex;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 16, 64, 64, 72);
    grad.addColorStop(0.0, '#dce5ef');
    grad.addColorStop(0.55, '#a8b4c2');
    grad.addColorStop(0.82, '#3a3330');
    grad.addColorStop(1.0, '#141110');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(40,46,54,0.45)';
    ctx.lineWidth = 2;
    for (let y = 24; y < size; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedCharredSteelTex = tex;
  return tex;
}

let cachedShipTpsTileTex: THREE.CanvasTexture | null = null;
function getShipTpsTileTexture(): THREE.CanvasTexture {
  if (cachedShipTpsTileTex) return cachedShipTpsTileTex;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#14161a';
    ctx.fillRect(0, 0, size, size);
    // Dark ceramic hexagonal/staggered Starship TPS heatshield tiles
    const tileW = 22;
    const tileH = 16;
    ctx.strokeStyle = '#2d323b';
    ctx.lineWidth = 1.6;
    for (let row = 0; row * tileH < size + tileH; row++) {
      const offsetX = (row % 2) * (tileW * 0.5);
      for (let col = -1; col * tileW < size + tileW; col++) {
        const x = col * tileW + offsetX;
        const y = row * tileH;
        const shade = 18 + ((row * 7 + col * 13) & 15);
        ctx.fillStyle = `rgb(${shade},${shade + 1},${shade + 3})`;
        ctx.fillRect(x + 1, y + 1, tileW - 2, tileH - 2);
        ctx.strokeRect(x + 0.5, y + 0.5, tileW - 1, tileH - 1);
      }
    }
    // Charred scorch vignette around torn panel edges
    const grad = ctx.createRadialGradient(64, 64, 24, 64, 64, 74);
    grad.addColorStop(0.0, 'rgba(0,0,0,0)');
    grad.addColorStop(1.0, 'rgba(5,4,4,0.72)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedShipTpsTileTex = tex;
  return tex;
}

interface MidAirTrailSeed {
  phase: number;
  speed: number;
  lateralAngle: number;
  lateralSpread: number;
  baseScale: number;
  maxScale: number;
  rollSeed: number;
  rollSpeed: number;
  isHotCore: boolean;
}

interface ExplosionPuffSeed {
  clusterIdx: number;
  originX: number;
  originY: number;
  originZ: number;
  isInnerCore: boolean;
  angle: number;
  radialSpeed: number;
  riseTargetY: number;
  riseRate: number;
  delay: number;
  baseScale: number;
  maxScale: number;
  rollSeed: number;
  rollSpeed: number;
  windDrift: number;
}

interface OceanSplashSeed {
  isColumn: boolean;
  angle: number;
  radialStart: number;
  radialSpeed: number;
  upSpeed: number;
  delay: number;
  baseScale: number;
  maxScale: number;
  rollSeed: number;
}

interface DebrisTrailSeed {
  startX: number;
  startY: number;
  startZ: number;
  vx: number;
  vy: number;
  vz: number;
  width: number;
  maxLife: number;
  delay: number;
  seed: number;
}

interface ExplosionSparkSeed {
  isEmber: boolean;
  angle: number;
  originX: number;
  originZ: number;
  horizSpeed: number;
  upSpeed: number;
  width: number;
  maxLife: number;
  delay: number;
  driftSeed: number;
}

interface DebrisComponentSeed {
  originX: number;
  originY: number;
  originZ: number;
  vx: number;
  vy: number;
  vz: number;
  rotX0: number;
  rotY0: number;
  rotZ0: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  scale: number;
  delay: number;
}

const SUB_DETONATION_CLUSTERS: ReadonlyArray<{
  x: number;
  y: number;
  z: number;
  baseDelay: number;
}> = [
  { x: 0.0, y: 4.0, z: 0.0, baseDelay: 0.0 },
  { x: -12.5, y: 6.5, z: 8.5, baseDelay: 0.14 },
  { x: 15.0, y: 8.5, z: -6.5, baseDelay: 0.27 },
  { x: 5.5, y: 12.5, z: 13.0, baseDelay: 0.39 },
];

export const OffshoreExplosionFX: React.FC<{ visible: boolean }> = ({ visible }) => {
  const rootRef = useRef<THREE.Group>(null);
  const midAirGroupRef = useRef<THREE.Group>(null);
  const impactGroupRef = useRef<THREE.Group>(null);

  const midAirTrailMeshRef = useRef<THREE.InstancedMesh>(null);
  const midAirBoosterFragRef = useRef<THREE.InstancedMesh>(null);
  const midAirShipFragRef = useRef<THREE.InstancedMesh>(null);
  const midAirLightRef = useRef<THREE.PointLight>(null);

  const pyroMeshRef = useRef<THREE.InstancedMesh>(null);
  const splashMeshRef = useRef<THREE.InstancedMesh>(null);
  const debrisTrailMeshRef = useRef<THREE.InstancedMesh>(null);
  const sparkMeshRef = useRef<THREE.InstancedMesh>(null);

  // Dual-vehicle real flying debris meshes
  const gridFinMeshRef = useRef<THREE.InstancedMesh>(null);
  const shipFlapMeshRef = useRef<THREE.InstancedMesh>(null);
  const boosterHullMeshRef = useRef<THREE.InstancedMesh>(null);
  const shipHullMeshRef = useRef<THREE.InstancedMesh>(null);
  const raptorNozzleMeshRef = useRef<THREE.InstancedMesh>(null);
  const flashLightRef = useRef<THREE.PointLight>(null);

  const triggeredRef = useRef(false);
  const midAirStartTimeRef = useRef<number | null>(null);
  const originRef = useRef(new THREE.Vector3(120, 0, 0));

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);
  const sparkVelTmp = useMemo(() => new THREE.Vector3(), []);
  const sparkUpAxis = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const sparkQuatTmp = useMemo(() => new THREE.Quaternion(), []);
  const trailDirTmp = useMemo(() => new THREE.Vector3(), []);
  const trailSideATmp = useMemo(() => new THREE.Vector3(), []);
  const trailSideBTmp = useMemo(() => new THREE.Vector3(), []);
  const worldRefUp = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const worldRefRight = useMemo(() => new THREE.Vector3(1, 0, 0), []);

  // ---- Mid-Air 30-Sprite Pyroclastic Fire & Black Smoke Trail buffers ----
  const midAirAlphaArr = useMemo(() => new Float32Array(MIDAIR_TRAIL_COUNT), []);
  const midAirSeedArr = useMemo(() => {
    const arr = new Float32Array(MIDAIR_TRAIL_COUNT);
    for (let i = 0; i < MIDAIR_TRAIL_COUNT; i++) arr[i] = (i * 1.6180339 + 2.3) % 10.0;
    return arr;
  }, []);
  const midAirProgressArr = useMemo(() => new Float32Array(MIDAIR_TRAIL_COUNT), []);
  const midAirCoreArr = useMemo(() => new Float32Array(MIDAIR_TRAIL_COUNT), []);

  const midAirTrailGeometry = useMemo(() => {
    const geom = new THREE.PlaneGeometry(1, 1);
    geom.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(midAirAlphaArr, 1));
    geom.setAttribute('aSeed', new THREE.InstancedBufferAttribute(midAirSeedArr, 1));
    geom.setAttribute('aProgress', new THREE.InstancedBufferAttribute(midAirProgressArr, 1));
    geom.setAttribute('aCore', new THREE.InstancedBufferAttribute(midAirCoreArr, 1));
    return geom;
  }, [midAirAlphaArr, midAirSeedArr, midAirProgressArr, midAirCoreArr]);

  // ---- Impact 65-Sprite Pyroclastic Cauliflower buffers ----
  const pyroAlphaArr = useMemo(() => new Float32Array(EXPLOSION_FIRE_SMOKE_COUNT), []);
  const pyroSeedArr = useMemo(() => {
    const arr = new Float32Array(EXPLOSION_FIRE_SMOKE_COUNT);
    for (let i = 0; i < EXPLOSION_FIRE_SMOKE_COUNT; i++) arr[i] = (i * 1.6180339) % 10.0;
    return arr;
  }, []);
  const pyroProgressArr = useMemo(() => new Float32Array(EXPLOSION_FIRE_SMOKE_COUNT), []);
  const pyroCoreArr = useMemo(() => new Float32Array(EXPLOSION_FIRE_SMOKE_COUNT), []);

  const pyroGeometry = useMemo(() => {
    const geom = new THREE.PlaneGeometry(1, 1);
    geom.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(pyroAlphaArr, 1));
    geom.setAttribute('aSeed', new THREE.InstancedBufferAttribute(pyroSeedArr, 1));
    geom.setAttribute('aProgress', new THREE.InstancedBufferAttribute(pyroProgressArr, 1));
    geom.setAttribute('aCore', new THREE.InstancedBufferAttribute(pyroCoreArr, 1));
    return geom;
  }, [pyroAlphaArr, pyroSeedArr, pyroProgressArr, pyroCoreArr]);

  const pyroMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: PYROCLASTIC_CAULIFLOWER_VERTEX_SHADER,
        fragmentShader: PYROCLASTIC_CAULIFLOWER_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
        },
        transparent: true,
        blending: THREE.NormalBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );

  // ---- 18 White Ocean Splash / Mist Billboards ----
  const splashAlphaArr = useMemo(() => new Float32Array(EXPLOSION_SPRAY_COUNT), []);
  const splashSeedArr = useMemo(() => {
    const arr = new Float32Array(EXPLOSION_SPRAY_COUNT);
    for (let i = 0; i < EXPLOSION_SPRAY_COUNT; i++) arr[i] = (i * 2.137) % 10.0;
    return arr;
  }, []);

  const splashGeometry = useMemo(() => {
    const geom = new THREE.PlaneGeometry(1, 1);
    geom.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(splashAlphaArr, 1));
    geom.setAttribute('aSeed', new THREE.InstancedBufferAttribute(splashSeedArr, 1));
    return geom;
  }, [splashAlphaArr, splashSeedArr]);

  const splashMaterial = useMemo(() => {
    const spriteTex = getSoftCloudSpriteTexture();
    return new THREE.ShaderMaterial({
      vertexShader: OCEAN_SPLASH_VERTEX_SHADER,
      fragmentShader: OCEAN_SPLASH_FRAGMENT_SHADER,
      uniforms: {
        uMap: { value: spriteTex },
        uTime: { value: 0 },
      },
      transparent: true,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
  }, []);

  // ---- 18 Radial Parabolic Debris Smoke Trails (Crossed 2-Plane Ballistic Ribbon Geometry) ----
  const trailStartArr = useMemo(() => new Float32Array(DEBRIS_TRAIL_COUNT * 3), []);
  const trailVelArr = useMemo(() => new Float32Array(DEBRIS_TRAIL_COUNT * 3), []);
  const trailParamsArr = useMemo(() => new Float32Array(DEBRIS_TRAIL_COUNT * 4), []);

  const debrisTrailGeometry = useMemo(() => {
    const p1 = new THREE.PlaneGeometry(1, 1, 1, 14);
    const p2 = new THREE.PlaneGeometry(1, 1, 1, 14);
    p2.rotateY(Math.PI / 2);

    const pos1 = p1.attributes.position.array as Float32Array;
    const pos2 = p2.attributes.position.array as Float32Array;
    const uv1 = p1.attributes.uv.array as Float32Array;
    const uv2 = p2.attributes.uv.array as Float32Array;
    const idx1 = p1.index!.array;
    const idx2 = p2.index!.array;
    const vCount = pos1.length / 3;

    const mergedPos = new Float32Array(pos1.length + pos2.length);
    mergedPos.set(pos1, 0);
    mergedPos.set(pos2, pos1.length);

    const mergedUv = new Float32Array(uv1.length + uv2.length);
    mergedUv.set(uv1, 0);
    mergedUv.set(uv2, uv1.length);

    const mergedIdx = new Uint16Array(idx1.length + idx2.length);
    mergedIdx.set(idx1, 0);
    for (let i = 0; i < idx2.length; i++) {
      mergedIdx[idx1.length + i] = idx2[i] + vCount;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(mergedUv, 2));
    geom.setIndex(new THREE.BufferAttribute(mergedIdx, 1));
    geom.setAttribute('aStart', new THREE.InstancedBufferAttribute(trailStartArr, 3));
    geom.setAttribute('aVel', new THREE.InstancedBufferAttribute(trailVelArr, 3));
    geom.setAttribute('aParams', new THREE.InstancedBufferAttribute(trailParamsArr, 4));

    p1.dispose();
    p2.dispose();
    return geom;
  }, [trailStartArr, trailVelArr, trailParamsArr]);

  const debrisTrailMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: DEBRIS_TRAIL_VERTEX_SHADER,
        fragmentShader: DEBRIS_TRAIL_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
        },
        transparent: true,
        blending: THREE.NormalBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );

  // ---- Dual-Vehicle Real Component Materials ----
  const gridFinMaterial = useMemo(() => {
    const waffle = getGridFinWaffleTexture();
    return new THREE.MeshStandardMaterial({
      map: waffle,
      bumpMap: waffle,
      bumpScale: 0.08,
      color: '#5c6673',
      metalness: 0.88,
      roughness: 0.36,
    });
  }, []);

  const shipFlapMaterial = useMemo(() => {
    const tps = getShipTpsTileTexture();
    return new THREE.MeshStandardMaterial({
      map: tps,
      bumpMap: tps,
      bumpScale: 0.06,
      color: '#22262e',
      metalness: 0.35,
      roughness: 0.72,
    });
  }, []);

  const boosterHullMaterial = useMemo(() => {
    const charred = getCharredSteelHullTexture();
    return new THREE.MeshStandardMaterial({
      map: charred,
      color: '#e2eaf2',
      metalness: 0.92,
      roughness: 0.24,
      envMapIntensity: 1.5,
      side: THREE.DoubleSide,
    });
  }, []);

  const shipHullMaterial = useMemo(() => {
    const tps = getShipTpsTileTexture();
    return new THREE.MeshStandardMaterial({
      map: tps,
      bumpMap: tps,
      bumpScale: 0.05,
      color: '#24272d',
      metalness: 0.28,
      roughness: 0.76,
      envMapIntensity: 0.8,
      side: THREE.DoubleSide,
    });
  }, []);

  const raptorNozzleMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#63493b',
        metalness: 0.9,
        roughness: 0.32,
        envMapIntensity: 1.35,
        side: THREE.DoubleSide,
      }),
    [],
  );

  // ---- Deterministic Seeds ----
  const midAirTrailSeeds = useMemo<MidAirTrailSeed[]>(() => {
    return Array.from({ length: MIDAIR_TRAIL_COUNT }, (_, i) => ({
      phase: i / MIDAIR_TRAIL_COUNT,
      speed: 0.78 + ((i * 23) % 100) * 0.0048,
      lateralAngle: (i * 2.399963) % (Math.PI * 2),
      lateralSpread: 1.6 + ((i * 31) % 100) * 0.055,
      baseScale: 8.5 + (i % 5) * 1.9,
      maxScale: 24.0 + (i % 6) * 3.8,
      rollSeed: i * 1.43,
      rollSpeed: (i % 2 === 0 ? 1 : -1) * (0.45 + (i % 4) * 0.16),
      isHotCore: i % 3 === 0,
    }));
  }, []);

  const midAirBreakupSeeds = useMemo<DebrisComponentSeed[]>(() => {
    return Array.from({ length: MIDAIR_BREAKUP_COUNT }, (_, i) => ({
      originX: i === 0 ? 3.8 : -3.5,
      originY: i === 0 ? 14.0 : 24.0,
      originZ: i === 0 ? 3.2 : -3.4,
      vx: i === 0 ? 11.5 : -9.8,
      vy: i === 0 ? 16.5 : 13.0,
      vz: i === 0 ? 8.2 : -9.4,
      rotX0: i * 1.1,
      rotY0: i * 2.1,
      rotZ0: i * 0.7,
      spinX: i === 0 ? 3.8 : -3.1,
      spinY: i === 0 ? -2.9 : 3.4,
      spinZ: 2.6,
      scale: 0.95,
      delay: i * 0.22,
    }));
  }, []);

  // 65 asymmetric multi-cluster pyroclastic cauliflower puffs rising up to y = 130m over 6.2s
  const fireSmokeSeeds = useMemo<ExplosionPuffSeed[]>(() => {
    return Array.from({ length: EXPLOSION_FIRE_SMOKE_COUNT }, (_, i) => {
      const clusterIdx = i % SUB_DETONATION_CLUSTERS.length;
      const cl = SUB_DETONATION_CLUSTERS[clusterIdx];
      const isInnerCore = i < 18;
      const isCrown = i >= 38;
      const jitterAngle = (i * 2.399963) % (Math.PI * 2);
      const jitterR = ((i * 19) % 100) * 0.055;
      return {
        clusterIdx,
        originX: cl.x + Math.cos(jitterAngle) * jitterR,
        originY: cl.y + ((i * 13) % 10) * 0.45,
        originZ: cl.z + Math.sin(jitterAngle) * jitterR,
        isInnerCore,
        angle: jitterAngle + (clusterIdx - 1.5) * 0.28,
        radialSpeed: isInnerCore
          ? 7.8 + (i % 6) * 2.4
          : isCrown
            ? 15.5 + (i % 8) * 4.0
            : 10.5 + (i % 7) * 3.2,
        riseTargetY: isInnerCore
          ? 28 + (i % 6) * 3.8
          : isCrown
            ? 102 + (i % 8) * 4.0 // 102..130m cauliflower mushroom crown
            : 62 + (i % 8) * 5.6,
        riseRate: isInnerCore
          ? 0.56 + (i % 4) * 0.08
          : isCrown
            ? 0.48 + (i % 5) * 0.07
            : 0.44 + (i % 5) * 0.06,
        delay: cl.baseDelay + ((i * 7) % 10) * 0.006,
        baseScale: isInnerCore ? 16 + (i % 5) * 2.8 : isCrown ? 20 + (i % 6) * 3.6 : 15 + (i % 5) * 3.0,
        maxScale: isInnerCore ? 44 + (i % 5) * 5.8 : isCrown ? 66 + (i % 6) * 8.4 : 52 + (i % 5) * 7.2,
        rollSeed: i * 1.71,
        rollSpeed: (i % 2 === 0 ? 1 : -1) * (0.24 + (i % 5) * 0.11),
        windDrift: 2.8 + (i % 6) * 0.85,
      };
    });
  }, []);

  // 18 radial ballistic debris smoke-streak ribbons
  const debrisTrailSeeds = useMemo<DebrisTrailSeed[]>(() => {
    return Array.from({ length: DEBRIS_TRAIL_COUNT }, (_, i) => {
      const azim = (i / DEBRIS_TRAIL_COUNT) * Math.PI * 2 + (i % 3) * 0.14;
      const elev = 0.42 + ((i * 37) % 100) / 100 * 0.72; // 24°..65° dramatic radial fan
      const speed = 46 + ((i * 29) % 100) * 0.48; // 46..94 m/s parabolic arcs
      const horiz = Math.cos(elev) * speed;
      return {
        startX: Math.cos(azim) * 3.5,
        startY: 5.5 + (i % 4) * 2.0,
        startZ: Math.sin(azim) * 3.5,
        vx: Math.cos(azim) * horiz + 2.5,
        vy: Math.sin(elev) * speed,
        vz: Math.sin(azim) * horiz,
        width: 1.55 + (i % 4) * 0.42,
        maxLife: 2.6 + ((i * 17) % 100) * 0.022, // 2.6..4.8s
        delay: (i % 6) * 0.035,
        seed: i * 1.37 + 0.5,
      };
    });
  }, []);

  // 18 tall white ocean splash & surface-fanning mist billboards at sea level
  const splashSeeds = useMemo<OceanSplashSeed[]>(() => {
    return Array.from({ length: EXPLOSION_SPRAY_COUNT }, (_, i) => {
      const isColumn = i < 10;
      return {
        isColumn,
        angle: (i / EXPLOSION_SPRAY_COUNT) * Math.PI * 2 + (i % 5) * 0.22,
        radialStart: isColumn ? 2.5 + (i % 4) * 2.4 : 10.0 + (i % 5) * 3.2,
        radialSpeed: isColumn ? 10.0 + (i % 5) * 3.2 : 34.0 + (i % 6) * 6.5,
        upSpeed: isColumn ? 32.0 + (i % 5) * 3.8 : 9.5 + (i % 4) * 2.2,
        delay: (i % 4) * 0.025,
        baseScale: isColumn ? 13.5 + (i % 4) * 2.8 : 16.0 + (i % 4) * 3.5,
        maxScale: isColumn ? 34.0 + (i % 4) * 4.5 : 44.0 + (i % 4) * 6.0,
        rollSeed: i * 2.13,
      };
    });
  }, []);

  // 140 sparks & drifting red embers (104 velocity-stretched ballistic sparks + 36 drifting embers)
  const sparkSeeds = useMemo<ExplosionSparkSeed[]>(() => {
    return Array.from({ length: EXPLOSION_SPARK_COUNT }, (_, i) => {
      const isEmber = i >= EXPLOSION_FAST_SPARK_COUNT;
      const cl = SUB_DETONATION_CLUSTERS[i % SUB_DETONATION_CLUSTERS.length];
      return {
        isEmber,
        angle: (i * 2.399963) % (Math.PI * 2),
        originX: cl.x * 0.5,
        originZ: cl.z * 0.5,
        horizSpeed: isEmber
          ? 5.5 + ((i * 29) % 100) * 0.16
          : 26 + ((i * 37) % 100) * 0.82,
        upSpeed: isEmber
          ? 14 + ((i * 41) % 100) * 0.20
          : 22 + ((i * 53) % 100) * 0.62,
        width: isEmber
          ? 0.34 + ((i * 17) % 100) * 0.003
          : 0.19 + ((i * 19) % 100) * 0.0024,
        maxLife: isEmber
          ? 4.0 + ((i * 23) % 100) * 0.020
          : 1.60 + ((i * 29) % 100) * 0.020,
        delay: isEmber
          ? 0.2 + ((i * 11) % 100) * 0.006
          : ((i * 13) % 100) * 0.0035,
        driftSeed: i * 1.91,
      };
    });
  }, []);

  // Real Dual-Vehicle Component Debris seeds (ballistic y = y0 + vy*t - 0.5*14.5*t^2)
  const gridFinSeeds = useMemo<DebrisComponentSeed[]>(() => {
    return Array.from({ length: DEBRIS_GRIDFIN_COUNT }, (_, i) => {
      const a = (i / DEBRIS_GRIDFIN_COUNT) * Math.PI * 2 + 0.42;
      const spd = 24 + i * 5.2;
      return {
        originX: Math.cos(a) * 4.5,
        originY: 16 + i * 2.5,
        originZ: Math.sin(a) * 4.5,
        vx: Math.cos(a) * spd + 4.0,
        vy: 28 + (i % 3) * 6.5,
        vz: Math.sin(a) * spd,
        rotX0: i * 0.9,
        rotY0: a,
        rotZ0: i * 0.6,
        spinX: (i % 2 === 0 ? 1 : -1) * (3.2 + i * 0.6),
        spinY: (i % 2 === 0 ? -1 : 1) * (2.4 + i * 0.5),
        spinZ: 2.9 + i * 0.4,
        scale: 1.0,
        delay: 0.06 + i * 0.04,
      };
    });
  }, []);

  const hullPanelSeeds = useMemo<DebrisComponentSeed[]>(() => {
    return Array.from({ length: DEBRIS_HULL_PANEL_COUNT }, (_, i) => {
      const a = (i / DEBRIS_HULL_PANEL_COUNT) * Math.PI * 2 + (i % 3) * 0.19;
      const spd = 20 + ((i * 29) % 26);
      return {
        originX: Math.cos(a) * 4.2,
        originY: 8 + (i % 5) * 4.2,
        originZ: Math.sin(a) * 4.2,
        vx: Math.cos(a) * spd + 3.2,
        vy: 24 + ((i * 17) % 22),
        vz: Math.sin(a) * spd,
        rotX0: i * 0.7,
        rotY0: a,
        rotZ0: i * 1.1,
        spinX: (i % 2 === 0 ? 1 : -1) * (2.6 + (i % 4) * 0.85),
        spinY: (i % 3 === 0 ? 1 : -1) * (3.1 + (i % 3) * 0.7),
        spinZ: (i % 2 === 0 ? -1 : 1) * (2.2 + (i % 5) * 0.6),
        scale: 0.82 + (i % 4) * 0.14,
        delay: 0.04 + (i % 6) * 0.045,
      };
    });
  }, []);

  const raptorNozzleSeeds = useMemo<DebrisComponentSeed[]>(() => {
    return Array.from({ length: DEBRIS_RAPTOR_NOZZLE_COUNT }, (_, i) => {
      const a = (i / DEBRIS_RAPTOR_NOZZLE_COUNT) * Math.PI * 2 + 0.25;
      const spd = 26 + ((i * 23) % 24);
      return {
        originX: Math.cos(a) * 3.0,
        originY: 5 + (i % 4) * 2.2,
        originZ: Math.sin(a) * 3.0,
        vx: Math.cos(a) * spd + 2.5,
        vy: 26 + ((i * 19) % 18),
        vz: Math.sin(a) * spd,
        rotX0: i * 1.2,
        rotY0: a,
        rotZ0: i * 0.8,
        spinX: (i % 2 === 0 ? 1 : -1) * (4.4 + (i % 3) * 1.1),
        spinY: 3.6 + (i % 4) * 0.8,
        spinZ: (i % 2 === 0 ? -1 : 1) * (4.0 + (i % 3) * 0.9),
        scale: 0.95 + (i % 3) * 0.12,
        delay: 0.02 + (i % 5) * 0.035,
      };
    });
  }, []);

  useEffect(() => {
    const hideInstanced = (
      mesh: THREE.InstancedMesh | null,
      count: number,
      initColor?: [number, number, number],
    ) => {
      if (!mesh) return;
      dummy.position.set(0, -600, 0);
      dummy.scale.setScalar(0.001);
      dummy.updateMatrix();
      if (initColor) colorTmp.setRGB(initColor[0], initColor[1], initColor[2]);
      for (let i = 0; i < count; i++) {
        mesh.setMatrixAt(i, dummy.matrix);
        if (initColor) mesh.setColorAt(i, colorTmp);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (initColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };

    hideInstanced(midAirTrailMeshRef.current, MIDAIR_TRAIL_COUNT);
    hideInstanced(midAirBoosterFragRef.current, MIDAIR_BREAKUP_COUNT);
    hideInstanced(midAirShipFragRef.current, MIDAIR_BREAKUP_COUNT);
    hideInstanced(pyroMeshRef.current, EXPLOSION_FIRE_SMOKE_COUNT);
    hideInstanced(splashMeshRef.current, EXPLOSION_SPRAY_COUNT, [1, 1, 1]);
    hideInstanced(sparkMeshRef.current, EXPLOSION_SPARK_COUNT, [1.8, 1.2, 0.4]);
    hideInstanced(gridFinMeshRef.current, DEBRIS_GRIDFIN_COUNT);
    hideInstanced(shipFlapMeshRef.current, DEBRIS_FLAP_COUNT);
    hideInstanced(boosterHullMeshRef.current, DEBRIS_HULL_PANEL_COUNT);
    hideInstanced(shipHullMeshRef.current, DEBRIS_HULL_PANEL_COUNT);
    hideInstanced(raptorNozzleMeshRef.current, DEBRIS_RAPTOR_NOZZLE_COUNT);

    // Initialize static start/vel attributes for 18 radial debris smoke trails
    for (let i = 0; i < DEBRIS_TRAIL_COUNT; i++) {
      const tr = debrisTrailSeeds[i];
      trailStartArr[i * 3] = tr.startX;
      trailStartArr[i * 3 + 1] = tr.startY;
      trailStartArr[i * 3 + 2] = tr.startZ;
      trailVelArr[i * 3] = tr.vx;
      trailVelArr[i * 3 + 1] = tr.vy;
      trailVelArr[i * 3 + 2] = tr.vz;
      trailParamsArr[i * 4] = 0;
      trailParamsArr[i * 4 + 1] = tr.maxLife;
      trailParamsArr[i * 4 + 2] = tr.width;
      trailParamsArr[i * 4 + 3] = tr.seed;
    }
    const startAttr = debrisTrailGeometry.getAttribute('aStart') as THREE.InstancedBufferAttribute;
    const velAttr = debrisTrailGeometry.getAttribute('aVel') as THREE.InstancedBufferAttribute;
    const paramsAttr = debrisTrailGeometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    if (startAttr) startAttr.needsUpdate = true;
    if (velAttr) velAttr.needsUpdate = true;
    if (paramsAttr) paramsAttr.needsUpdate = true;

    midAirAlphaArr.fill(0);
    pyroAlphaArr.fill(0);
    splashAlphaArr.fill(0);

    return () => {
      midAirTrailGeometry.dispose();
      pyroGeometry.dispose();
      pyroMaterial.dispose();
      splashGeometry.dispose();
      splashMaterial.dispose();
      debrisTrailGeometry.dispose();
      debrisTrailMaterial.dispose();
      gridFinMaterial.dispose();
      shipFlapMaterial.dispose();
      boosterHullMaterial.dispose();
      shipHullMaterial.dispose();
      raptorNozzleMaterial.dispose();
    };
  }, [
    midAirTrailGeometry,
    pyroGeometry,
    pyroMaterial,
    splashGeometry,
    splashMaterial,
    debrisTrailGeometry,
    debrisTrailMaterial,
    gridFinMaterial,
    shipFlapMaterial,
    boosterHullMaterial,
    shipHullMaterial,
    raptorNozzleMaterial,
    debrisTrailSeeds,
    trailStartArr,
    trailVelArr,
    trailParamsArr,
    midAirAlphaArr,
    pyroAlphaArr,
    splashAlphaArr,
    dummy,
    colorTmp,
  ]);

  useFrame(({ camera, clock }) => {
    const live = getLiveSnapshot();
    const isMidAirFire =
      visible &&
      live.abortStage === 'MIDAIR_FIRE' &&
      (live.midAirFireIntensity ?? 0) > 0.02;
    const isImpact =
      visible &&
      (live.abortStage === 'IMPACT_EXPLOSION' || Boolean(live.offshoreExplosion));

    // Zero GPU cost whenever abortStage is 'NONE' or 'TUMBLE'
    if (!isMidAirFire && !isImpact) {
      triggeredRef.current = false;
      midAirStartTimeRef.current = null;
      if (rootRef.current) rootRef.current.visible = false;
      return;
    }

    const tClock = clock.getElapsedTime();
    const isShipAbort = live.abortVehicle === 'SHIP';
    const abortVeh = isShipAbort ? live.ship : live.booster;

    if (rootRef.current) rootRef.current.visible = true;

    // =========================================================================
    // ACT 2: MID-AIR TANK RUPTURE FIRE & BLACK SMOKE TRAIL + 2 BREAKUP FRAGMENTS
    // =========================================================================
    if (midAirGroupRef.current) midAirGroupRef.current.visible = isMidAirFire;
    if (isMidAirFire) {
      if (midAirStartTimeRef.current === null) {
        midAirStartTimeRef.current = tClock;
      }
      const midAge = Math.max(0, tClock - midAirStartTimeRef.current);
      const fireInt = THREE.MathUtils.clamp(live.midAirFireIntensity ?? 0, 0, 1);

      const ruptureX = abortVeh.pos.x;
      const ruptureY = Math.max(4, abortVeh.pos.y + (isShipAbort ? 22 : 32));
      const ruptureZ = abortVeh.pos.z;

      if (midAirGroupRef.current) {
        midAirGroupRef.current.position.set(ruptureX, ruptureY, ruptureZ);
      }

      pyroMaterial.uniforms.uTime.value = tClock;

      // Trailing wake vector strictly upward & behind the plunging vehicle
      trailDirTmp.set(
        -abortVeh.vel.x * 0.45,
        Math.max(18, -abortVeh.vel.y * 0.9 + 14),
        -abortVeh.vel.z * 0.45,
      );
      if (trailDirTmp.lengthSq() < 0.01) {
        trailDirTmp.set(0, 1, 0);
      } else {
        trailDirTmp.normalize();
      }
      const refAxis = Math.abs(trailDirTmp.y) > 0.9 ? worldRefRight : worldRefUp;
      trailSideATmp.crossVectors(trailDirTmp, refAxis).normalize();
      trailSideBTmp.crossVectors(trailDirTmp, trailSideATmp).normalize();

      const mMesh = midAirTrailMeshRef.current;
      if (mMesh) {
        const wakeLen = THREE.MathUtils.lerp(28, 64, fireInt);
        for (let i = 0; i < MIDAIR_TRAIL_COUNT; i++) {
          const s = midAirTrailSeeds[i];
          const u = (tClock * s.speed + s.phase) % 1.0;
          const dist = Math.pow(u, 0.88) * wakeLen;
          const swirlAngle = s.lateralAngle + u * 3.2;
          const spread = s.lateralSpread * (0.25 + u * 2.35);

          const px =
            trailDirTmp.x * dist +
            (trailSideATmp.x * Math.cos(swirlAngle) + trailSideBTmp.x * Math.sin(swirlAngle)) *
              spread;
          const py =
            trailDirTmp.y * dist +
            (trailSideATmp.y * Math.cos(swirlAngle) + trailSideBTmp.y * Math.sin(swirlAngle)) *
              spread;
          const pz =
            trailDirTmp.z * dist +
            (trailSideATmp.z * Math.cos(swirlAngle) + trailSideBTmp.z * Math.sin(swirlAngle)) *
              spread;

          const sc = THREE.MathUtils.lerp(s.baseScale, s.maxScale, Math.pow(u, 0.65)) * (0.65 + 0.45 * fireInt);
          dummy.position.set(px, py, pz);
          dummy.quaternion.copy(camera.quaternion);
          dummy.rotateZ(s.rollSeed + tClock * s.rollSpeed);
          dummy.scale.set(sc * 1.12, sc * 0.96, 1);
          dummy.updateMatrix();
          mMesh.setMatrixAt(i, dummy.matrix);

          // Near hull (u=0..0.30): blazing orange-yellow pyroclastic fire;
          // Trailing behind (u=0.30..1.0): thick dark oil-soot ribbons
          midAirProgressArr[i] = THREE.MathUtils.clamp(u * 1.12, 0.02, 0.96);
          midAirCoreArr[i] = s.isHotCore && u < 0.42 ? 1.0 : 0.0;
          const env =
            THREE.MathUtils.smoothstep(u, 0.0, 0.08) *
            (1 - THREE.MathUtils.smoothstep(u, 0.62, 1.0));
          midAirAlphaArr[i] = THREE.MathUtils.clamp(env * fireInt * 0.94, 0, 0.95);
        }

        mMesh.instanceMatrix.needsUpdate = true;
        const mAlphaAttr = midAirTrailGeometry.getAttribute('aAlpha') as THREE.InstancedBufferAttribute;
        const mProgAttr = midAirTrailGeometry.getAttribute('aProgress') as THREE.InstancedBufferAttribute;
        const mCoreAttr = midAirTrailGeometry.getAttribute('aCore') as THREE.InstancedBufferAttribute;
        if (mAlphaAttr) mAlphaAttr.needsUpdate = true;
        if (mProgAttr) mProgAttr.needsUpdate = true;
        if (mCoreAttr) mCoreAttr.needsUpdate = true;
      }

      // 2 early structural breakup hull fragments detaching mid-air
      if (midAirBoosterFragRef.current) midAirBoosterFragRef.current.visible = !isShipAbort;
      if (midAirShipFragRef.current) midAirShipFragRef.current.visible = isShipAbort;
      const activeBreakupMesh = isShipAbort ? midAirShipFragRef.current : midAirBoosterFragRef.current;
      if (activeBreakupMesh) {
        for (let i = 0; i < MIDAIR_BREAKUP_COUNT; i++) {
          const d = midAirBreakupSeeds[i];
          const age = midAge - d.delay;
          if (age <= 0.001) {
            dummy.position.set(0, -600, 0);
            dummy.scale.setScalar(0.001);
          } else {
            dummy.position.set(
              d.originX + d.vx * age,
              d.originY + d.vy * age - 0.5 * 6.5 * age * age,
              d.originZ + d.vz * age,
            );
            dummy.rotation.set(
              d.rotX0 + d.spinX * age,
              d.rotY0 + d.spinY * age,
              d.rotZ0 + d.spinZ * age,
            );
            dummy.scale.setScalar(d.scale);
          }
          dummy.updateMatrix();
          activeBreakupMesh.setMatrixAt(i, dummy.matrix);
        }
        activeBreakupMesh.instanceMatrix.needsUpdate = true;
      }

      if (midAirLightRef.current) {
        const flicker = 0.88 + Math.sin(tClock * 48) * 0.08 + Math.cos(tClock * 77) * 0.04;
        midAirLightRef.current.intensity = 2400 * fireInt * flicker;
      }
    }

    // =========================================================================
    // ACT 3 & 4: PYROCLASTIC CAULIFLOWER EXPLOSION + 18 DEBRIS TRAILS + REAL PARTS
    // =========================================================================
    if (impactGroupRef.current) impactGroupRef.current.visible = isImpact;
    if (!isImpact) return;

    if (!triggeredRef.current) {
      triggeredRef.current = true;
      originRef.current.set(abortVeh.pos.x, 0, abortVeh.pos.z);
      rocketAudio.triggerExplosionSound();
    }

    if (impactGroupRef.current) {
      impactGroupRef.current.position.copy(originRef.current);
    }

    const elapsed = Math.max(0, live.offshoreImpactTime ?? 0);
    pyroMaterial.uniforms.uTime.value = elapsed;
    splashMaterial.uniforms.uTime.value = elapsed;
    debrisTrailMaterial.uniforms.uTime.value = elapsed;

    // ---- IMPACT SKY/OCEAN FLASH POINTLIGHT (Peaks at 9500 during 0..0.35s, decays smoothly) ----
    if (flashLightRef.current) {
      let intensity = 0;
      if (elapsed < 0.07) {
        intensity = 9500 * (elapsed / 0.07);
      } else if (elapsed < 0.35) {
        const plateauT = (elapsed - 0.07) / 0.28;
        const flicker = 0.94 + Math.sin(elapsed * 62.0) * 0.06;
        intensity = THREE.MathUtils.lerp(9500, 7400, plateauT) * flicker;
      } else if (elapsed < 4.2) {
        const decayT = (elapsed - 0.35) / 3.85;
        const flicker = 0.92 + Math.sin(elapsed * 44.0) * 0.05 + Math.cos(elapsed * 73.0) * 0.03;
        intensity = 7400 * Math.pow(1 - decayT, 2.3) * flicker;
      }
      flashLightRef.current.intensity = intensity;
    }

    // ---- 65 PYROCLASTIC WORLEY+FBM CAULIFLOWER BILLBOARDS (0..6.2s, rising to y = 130m) ----
    const pMesh = pyroMeshRef.current;
    if (pMesh) {
      for (let i = 0; i < EXPLOSION_FIRE_SMOKE_COUNT; i++) {
        const s = fireSmokeSeeds[i];
        const age = elapsed - s.delay;
        const lifeT = THREE.MathUtils.clamp(age / 6.2, 0, 1);

        if (age <= 0.001 || lifeT >= 1) {
          pyroAlphaArr[i] = 0;
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          pMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        const burstDrag = 1 - Math.exp(-age * 1.18);
        const mushroomSpread = s.isInnerCore ? 0.85 : 1.0 + Math.pow(lifeT, 0.76) * 1.48;
        const radial = s.radialSpeed * burstDrag * 1.95 * mushroomSpread;

        const downwindX = age * s.windDrift + Math.max(0, age - 0.7) * Math.max(0, age - 0.7) * 0.42;
        const riseProgress = 1 - Math.exp(-age * s.riseRate);
        const py = Math.min(130, s.originY + (s.riseTargetY - s.originY) * riseProgress);
        const px = s.originX + Math.cos(s.angle) * radial + downwindX;
        const pz = s.originZ + Math.sin(s.angle) * radial;

        const sc = THREE.MathUtils.lerp(s.baseScale, s.maxScale, Math.pow(lifeT, 0.56));
        dummy.position.set(px, py, pz);
        dummy.quaternion.copy(camera.quaternion);
        dummy.rotateZ(s.rollSeed + age * s.rollSpeed);
        dummy.scale.set(sc * 1.14, sc * 0.98, 1);
        dummy.updateMatrix();
        pMesh.setMatrixAt(i, dummy.matrix);

        pyroProgressArr[i] = lifeT;
        pyroCoreArr[i] = s.isInnerCore ? 1.0 : 0.0;

        const fadeIn = THREE.MathUtils.smoothstep(age, 0.0, 0.12);
        const fadeOut = 1 - THREE.MathUtils.smoothstep(lifeT, 0.72, 1.0);
        pyroAlphaArr[i] = THREE.MathUtils.clamp(fadeIn * fadeOut * (s.isInnerCore ? 0.96 : 0.93), 0, 0.96);
      }

      pMesh.instanceMatrix.needsUpdate = true;
      const pAlphaAttr = pyroGeometry.getAttribute('aAlpha') as THREE.InstancedBufferAttribute;
      const pProgAttr = pyroGeometry.getAttribute('aProgress') as THREE.InstancedBufferAttribute;
      const pCoreAttr = pyroGeometry.getAttribute('aCore') as THREE.InstancedBufferAttribute;
      if (pAlphaAttr) pAlphaAttr.needsUpdate = true;
      if (pProgAttr) pProgAttr.needsUpdate = true;
      if (pCoreAttr) pCoreAttr.needsUpdate = true;
    }

    // ---- 18 RADIAL BALLISTIC DEBRIS SMOKE TRAILS ----
    if (debrisTrailMeshRef.current) {
      for (let i = 0; i < DEBRIS_TRAIL_COUNT; i++) {
        const tr = debrisTrailSeeds[i];
        const age = Math.max(0, elapsed - tr.delay);
        const growScale = THREE.MathUtils.smoothstep(age, 0.15, 0.65);
        trailParamsArr[i * 4] = age;
        trailParamsArr[i * 4 + 2] = tr.width * (0.45 + 0.55 * growScale);
      }
      const paramsAttr = debrisTrailGeometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
      if (paramsAttr) paramsAttr.needsUpdate = true;
    }

    // ---- 18 WHITE OCEAN SPLASH & MIST BILLBOARDS AT SEA LEVEL ----
    const splMesh = splashMeshRef.current;
    if (splMesh) {
      for (let i = 0; i < EXPLOSION_SPRAY_COUNT; i++) {
        const sp = splashSeeds[i];
        const age = elapsed - sp.delay;
        const maxDur = sp.isColumn ? 3.2 : 3.9;
        const lifeT = THREE.MathUtils.clamp(age / maxDur, 0, 1);

        if (age <= 0.001 || lifeT >= 1) {
          splashAlphaArr[i] = 0;
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          splMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        const drag = 1 - Math.exp(-age * 1.15);
        const radial = sp.radialStart + sp.radialSpeed * drag * (sp.isColumn ? 1.15 : 2.25);
        const rawY = sp.isColumn
          ? 3.0 + sp.upSpeed * age - 10.2 * age * age
          : 2.2 + sp.upSpeed * age - 2.8 * age * age;
        const py = Math.min(46, Math.max(2.2, rawY));
        const px = Math.cos(sp.angle) * radial + age * 1.6;
        const pz = Math.sin(sp.angle) * radial;
        const sc = THREE.MathUtils.lerp(sp.baseScale, sp.maxScale, Math.pow(lifeT, 0.65));

        dummy.position.set(px, py, pz);
        dummy.quaternion.copy(camera.quaternion);
        dummy.rotateZ(sp.rollSeed + age * 0.35);
        dummy.scale.set(
          sc * (sp.isColumn ? 0.88 : 1.48),
          sc * (sp.isColumn ? 1.38 : 0.72),
          1,
        );
        dummy.updateMatrix();
        splMesh.setMatrixAt(i, dummy.matrix);

        const flashMix = 1 - THREE.MathUtils.clamp(age / 0.85, 0, 1);
        colorTmp.setRGB(
          THREE.MathUtils.lerp(0.92, 1.48, flashMix),
          THREE.MathUtils.lerp(0.97, 1.22, flashMix),
          THREE.MathUtils.lerp(1.02, 0.90, flashMix),
        );
        splMesh.setColorAt(i, colorTmp);

        const env =
          THREE.MathUtils.smoothstep(age, 0.0, 0.1) *
          (1 - THREE.MathUtils.smoothstep(lifeT, 0.45, 1.0));
        splashAlphaArr[i] = THREE.MathUtils.clamp(env * (sp.isColumn ? 0.86 : 0.76), 0, 0.88);
      }

      splMesh.instanceMatrix.needsUpdate = true;
      if (splMesh.instanceColor) splMesh.instanceColor.needsUpdate = true;
      const splAlphaAttr = splashGeometry.getAttribute('aAlpha') as THREE.InstancedBufferAttribute;
      if (splAlphaAttr) splAlphaAttr.needsUpdate = true;
    }

    // ---- DUAL-VEHICLE REAL FLYING COMPONENT DEBRIS ----
    const updateDebrisMesh = (
      mesh: THREE.InstancedMesh | null,
      seeds: DebrisComponentSeed[],
      activeCount: number,
    ) => {
      if (!mesh) return;
      for (let i = 0; i < seeds.length; i++) {
        if (i >= activeCount) {
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
          continue;
        }
        const d = seeds[i];
        const age = elapsed - d.delay;
        if (age <= 0.001) {
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
          continue;
        }
        const py = d.originY + d.vy * age - 0.5 * EXPLOSION_GRAVITY * age * age;
        if (py <= 0.0) {
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
          continue;
        }
        const px = d.originX + d.vx * age;
        const pz = d.originZ + d.vz * age;
        dummy.position.set(px, py, pz);
        dummy.rotation.set(
          d.rotX0 + d.spinX * age,
          d.rotY0 + d.spinY * age,
          d.rotZ0 + d.spinZ * age,
        );
        dummy.scale.setScalar(d.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    };

    if (gridFinMeshRef.current) gridFinMeshRef.current.visible = !isShipAbort;
    if (boosterHullMeshRef.current) boosterHullMeshRef.current.visible = !isShipAbort;
    if (shipFlapMeshRef.current) shipFlapMeshRef.current.visible = isShipAbort;
    if (shipHullMeshRef.current) shipHullMeshRef.current.visible = isShipAbort;

    if (isShipAbort) {
      updateDebrisMesh(shipFlapMeshRef.current, gridFinSeeds, DEBRIS_FLAP_COUNT);
      updateDebrisMesh(shipHullMeshRef.current, hullPanelSeeds, DEBRIS_HULL_PANEL_COUNT);
      updateDebrisMesh(raptorNozzleMeshRef.current, raptorNozzleSeeds, 6);
    } else {
      updateDebrisMesh(gridFinMeshRef.current, gridFinSeeds, DEBRIS_GRIDFIN_COUNT);
      updateDebrisMesh(boosterHullMeshRef.current, hullPanelSeeds, DEBRIS_HULL_PANEL_COUNT);
      updateDebrisMesh(raptorNozzleMeshRef.current, raptorNozzleSeeds, DEBRIS_RAPTOR_NOZZLE_COUNT);
    }

    // ---- 140 VELOCITY-STRETCHED BALLISTIC SPARKS (104) + DRIFTING RED EMBERS (36) ----
    const spMesh = sparkMeshRef.current;
    if (spMesh) {
      for (let i = 0; i < EXPLOSION_SPARK_COUNT; i++) {
        const sk = sparkSeeds[i];
        const age = elapsed - sk.delay;
        if (age <= 0.001 || age >= sk.maxLife) {
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          spMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        const u = age / sk.maxLife;
        if (sk.isEmber) {
          const swirlAngle = sk.angle + age * 0.65;
          const rad = 6.0 + sk.horizSpeed * age * 1.15;
          const px = sk.originX + Math.cos(swirlAngle) * rad + age * 4.2;
          const pz = sk.originZ + Math.sin(swirlAngle) * rad + Math.sin(age * 2.4 + sk.driftSeed) * 2.6;
          const py = Math.max(2.0, 6.0 + sk.upSpeed * age * (1 - u * 0.25));
          const fade = Math.sin(u * Math.PI);
          const pulse = 0.72 + 0.28 * Math.sin(elapsed * 16.0 + sk.driftSeed);
          const sz = sk.width * (0.65 + fade * 0.85);

          dummy.position.set(px, py, pz);
          dummy.rotation.set(age * 2.1, age * 1.7, 0);
          dummy.scale.set(sz, sz * 1.4, sz);
          dummy.updateMatrix();
          spMesh.setMatrixAt(i, dummy.matrix);

          colorTmp.setRGB(
            (1.95 - u * 0.65) * pulse,
            (0.48 - u * 0.28) * pulse,
            0.05 * pulse,
          );
          spMesh.setColorAt(i, colorTmp);
        } else {
          const vx = Math.cos(sk.angle) * sk.horizSpeed;
          const vz = Math.sin(sk.angle) * sk.horizSpeed;
          const vy = sk.upSpeed - EXPLOSION_GRAVITY * age;

          const px = sk.originX + Math.cos(sk.angle) * 4.0 + vx * age;
          const pz = sk.originZ + Math.sin(sk.angle) * 4.0 + vz * age;
          const py = 3.5 + sk.upSpeed * age - 0.5 * EXPLOSION_GRAVITY * age * age;

          if (py <= 0.2) {
            dummy.position.set(0, -600, 0);
            dummy.scale.setScalar(0.001);
            dummy.updateMatrix();
            spMesh.setMatrixAt(i, dummy.matrix);
            continue;
          }

          sparkVelTmp.set(vx, vy, vz);
          const speedMag = sparkVelTmp.length();
          if (speedMag > 0.01) {
            sparkVelTmp.divideScalar(speedMag);
            sparkQuatTmp.setFromUnitVectors(sparkUpAxis, sparkVelTmp);
          }

          const fade = Math.sin(u * Math.PI);
          const streakLen = THREE.MathUtils.clamp(speedMag * 0.13 * (0.55 + fade * 0.65), 0.7, 10.5);
          const w = sk.width * (0.45 + fade * 0.65);

          dummy.position.set(px, py, pz);
          dummy.quaternion.copy(sparkQuatTmp);
          dummy.scale.set(w, streakLen, w);
          dummy.updateMatrix();
          spMesh.setMatrixAt(i, dummy.matrix);

          colorTmp.setRGB(
            THREE.MathUtils.lerp(2.4, 1.2, u),
            THREE.MathUtils.lerp(1.9, 0.36, u),
            THREE.MathUtils.lerp(0.95, 0.06, u),
          );
          spMesh.setColorAt(i, colorTmp);
        }
      }

      spMesh.instanceMatrix.needsUpdate = true;
      if (spMesh.instanceColor) spMesh.instanceColor.needsUpdate = true;
    }
  });

  return (
    <group ref={rootRef} visible={false}>
      {/* ACT 2: Mid-Air Tank Rupture Fire & Black Smoke Trail + 2 Breakup Hull Fragments */}
      <group ref={midAirGroupRef} visible={false}>
        <instancedMesh
          ref={midAirTrailMeshRef}
          args={[midAirTrailGeometry, pyroMaterial, MIDAIR_TRAIL_COUNT]}
          frustumCulled={false}
        />
        <instancedMesh
          ref={midAirBoosterFragRef}
          args={[undefined, boosterHullMaterial, MIDAIR_BREAKUP_COUNT]}
          frustumCulled={false}
        >
          <cylinderGeometry args={[4.5, 4.5, 3.8, 8, 1, true, 0, 0.85]} />
        </instancedMesh>
        <instancedMesh
          ref={midAirShipFragRef}
          args={[undefined, shipHullMaterial, MIDAIR_BREAKUP_COUNT]}
          frustumCulled={false}
          visible={false}
        >
          <cylinderGeometry args={[4.5, 4.5, 3.8, 8, 1, true, 0, 0.85]} />
        </instancedMesh>
        <pointLight
          ref={midAirLightRef}
          position={[0, 4, 0]}
          color="#ff8828"
          intensity={0}
          distance={260}
          decay={1.6}
        />
      </group>

      {/* ACT 3 & 4: Pyroclastic Cauliflower Explosion + 18 Radial Debris Trails + Dual-Vehicle Debris */}
      <group ref={impactGroupRef} visible={false}>
        {/* 65 Crisp Worley-2D + FBM Pyroclastic Cauliflower Fire & Oil-Soot Billboards */}
        <instancedMesh
          ref={pyroMeshRef}
          args={[pyroGeometry, pyroMaterial, EXPLOSION_FIRE_SMOKE_COUNT]}
          frustumCulled={false}
        />

        {/* 18 Radial Parabolic Debris Smoke-Streak Ribbons */}
        <instancedMesh
          ref={debrisTrailMeshRef}
          args={[debrisTrailGeometry, debrisTrailMaterial, DEBRIS_TRAIL_COUNT]}
          frustumCulled={false}
        />

        {/* 18 White Ocean Splash & Sea-Level Mist Billboards */}
        <instancedMesh
          ref={splashMeshRef}
          args={[splashGeometry, splashMaterial, EXPLOSION_SPRAY_COUNT]}
          frustumCulled={false}
        />

        {/* BOOSTER Debris 1: 4 Waffle-Lattice Forged Steel Grid Fins */}
        <instancedMesh
          ref={gridFinMeshRef}
          args={[undefined, gridFinMaterial, DEBRIS_GRIDFIN_COUNT]}
          frustumCulled={false}
        >
          <boxGeometry args={[3.6, 2.8, 0.35]} />
        </instancedMesh>

        {/* SHIP Debris 1: 4 Dark Ceramic-Tiled Starship Flaps */}
        <instancedMesh
          ref={shipFlapMeshRef}
          args={[undefined, shipFlapMaterial, DEBRIS_FLAP_COUNT]}
          frustumCulled={false}
          visible={false}
        >
          <boxGeometry args={[4.8, 7.2, 0.38]} />
        </instancedMesh>

        {/* BOOSTER Debris 2: 12 Curved 304L Stainless Steel Hull Arc Panels */}
        <instancedMesh
          ref={boosterHullMeshRef}
          args={[undefined, boosterHullMaterial, DEBRIS_HULL_PANEL_COUNT]}
          frustumCulled={false}
        >
          <cylinderGeometry args={[4.5, 4.5, 3.8, 8, 1, true, 0, 0.9]} />
        </instancedMesh>

        {/* SHIP Debris 2: 12 Curved Dark TPS-Tiled Starship Hull Arc Panels */}
        <instancedMesh
          ref={shipHullMeshRef}
          args={[undefined, shipHullMaterial, DEBRIS_HULL_PANEL_COUNT]}
          frustumCulled={false}
          visible={false}
        >
          <cylinderGeometry args={[4.5, 4.5, 3.8, 8, 1, true, 0, 0.9]} />
        </instancedMesh>

        {/* SHARED Debris 3: 8 Copper-Inconel Raptor / 6 Ship Raptor & RVac Bell Nozzles */}
        <instancedMesh
          ref={raptorNozzleMeshRef}
          args={[undefined, raptorNozzleMaterial, DEBRIS_RAPTOR_NOZZLE_COUNT]}
          frustumCulled={false}
        >
          <cylinderGeometry args={[0.28, 0.68, 1.8, 10, 1, true]} />
        </instancedMesh>

        {/* 140 Velocity-Stretched Ballistic Sparks & Drifting Glowing Red Embers */}
        <instancedMesh
          ref={sparkMeshRef}
          args={[undefined, undefined, EXPLOSION_SPARK_COUNT]}
          frustumCulled={false}
        >
          <cylinderGeometry args={[0.35, 0.55, 1, 5]} />
          <meshBasicMaterial
            color="#ffffff"
            transparent
            opacity={0.95}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </instancedMesh>

        {/* Impact Sky/Ocean Illumination Flash PointLight (peaks at 9500 during 0..0.35s) */}
        <pointLight
          ref={flashLightRef}
          position={[0, 28, 0]}
          color="#ffad52"
          intensity={0}
          distance={540}
          decay={1.5}
        />
      </group>
    </group>
  );
};

/* ============================================================================
 * 5. PROGRESSIVE AERODYNAMIC SLIPSTREAM & WINGTIP CONDENSATION FX
 *    - STRICTLY ZERO coneGeometry nose cones!
 *    - STRICTLY ZERO visibility when stationary on pad (v < 160 km/h)!
 *    - Scales count, length & opacity smoothly with speed & atmosphere:
 *        aeroFactor = smoothstep(160, 2200, displaySpeedKmh) * smoothstep(0.05, 0.45, atmosphereFactor)
 *    - Layer A: 72 Soft Slipstream Wind Streaks (tapered soft-fade ribbons, r = 5.4..10.5m)
 *    - Layer B: 4 Soft Wingtip Condensation Wisps trailing off 4 Grid Fins / 4 Flaps
 * ========================================================================== */
const AERO_STREAK_COUNT = 72;

const AERO_STREAK_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute float aAlpha;

varying vec2 vUv;
varying float vAlpha;

void main() {
  vUv = uv;
  vAlpha = aAlpha;

  vec3 pos = position;
  // Taper ribbon width smoothly toward front leading edge and trailing tail
  float taper = sin(uv.y * 3.14159265);
  pos.x *= (0.35 + 0.65 * taper);
  // Subtle aerodynamic bow curve along streak length
  pos.z += sin(uv.y * 3.14159265) * 0.12;

  vec4 mvPosition;
  #ifdef USE_INSTANCING
    mvPosition = modelViewMatrix * instanceMatrix * vec4(pos, 1.0);
  #else
    mvPosition = modelViewMatrix * vec4(pos, 1.0);
  #endif

  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const AERO_STREAK_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uTime;

varying vec2 vUv;
varying float vAlpha;

void main() {
  if (vAlpha <= 0.003) discard;

  // Soft fade-in at front (vUv.y -> 0) and smooth feather-out at tail (vUv.y -> 1)
  float frontFade = smoothstep(0.0, 0.28, vUv.y);
  float tailFade = smoothstep(1.0, 0.35, vUv.y);
  // Soft cross-ribbon Gaussian profile (zero harsh stick edges)
  float across = pow(max(0.0, 1.0 - abs(vUv.x * 2.0 - 1.0)), 1.85);
  float shimmer = 0.85 + 0.15 * sin(vUv.y * 12.0 - uTime * 24.0);

  float alpha = frontFade * tailFade * across * shimmer * vAlpha;
  if (alpha <= 0.004) discard;

  // Soft translucent white-mist aerodynamic condensation color (NOT harsh cyan)
  vec3 col = mix(vec3(0.86, 0.92, 0.98), vec3(0.98, 0.99, 1.0), across * frontFade);

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col, alpha);
}
`;

const WINGTIP_WISP_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

uniform float uTime;
uniform float uCurveX;
uniform float uCurveZ;
uniform float uPhase;

varying vec2 vUv;

void main() {
  vUv = uv;
  // t = 0 at wingtip anchor (uv.y = 0), t = 1 at trailing tail (uv.y = 1)
  float t = uv.y;
  vec3 pos = position;

  // Expand slightly as the wingtip vortex diffuses downstream
  pos.x *= (0.38 + t * 1.45);
  // Curve naturally with live gridFinAngle / flapAngle + gentle vortex curl
  float bend = t * t;
  pos.x += uCurveX * bend + sin(t * 9.0 - uTime * 18.0 + uPhase) * 0.28 * t;
  pos.z += uCurveZ * bend + cos(t * 8.5 - uTime * 16.0 + uPhase) * 0.24 * t;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const WINGTIP_WISP_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uTime;
uniform float uOpacity;
uniform float uPhase;

varying vec2 vUv;

${GLSL_NOISE_3D}

void main() {
  if (uOpacity <= 0.003) discard;

  float t = vUv.y;
  // Smooth fade-in right behind wingtip & long wispy fade-out along tail
  float tipFade = smoothstep(0.0, 0.16, t);
  float tailFade = smoothstep(1.0, 0.18, t);
  float across = pow(max(0.0, 1.0 - abs(vUv.x * 2.0 - 1.0)), 1.65);

  float wispNoise = fbm3(vec3(vUv.x * 2.4 + uPhase, t * 4.5 - uTime * 11.5, uPhase * 0.7));
  float density = smoothstep(0.22, 0.82, wispNoise * 0.65 + across * 0.45);

  float alpha = tipFade * tailFade * across * density * uOpacity;
  if (alpha <= 0.004) discard;

  vec3 col = mix(vec3(0.88, 0.93, 0.99), vec3(1.0, 1.0, 1.0), across);

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col, alpha);
}
`;

const MAXQ_COLLAR_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform float uTime;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

void main() {
  vUv = uv;
  vec3 pos = position;
  float ripple = sin(uv.x * 18.8495 + uTime * 18.0) * 0.12 * (1.0 - uv.y);
  pos.xz *= (1.0 + ripple * 0.08);
  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const MAXQ_COLLAR_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform float uIntensity;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

${GLSL_NOISE_3D}

void main() {
  if (uIntensity < 0.005) discard;
  float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
  float fresnel = pow(clamp(ndotv, 0.0, 1.0), 1.35);

  float angle = vUv.x * 6.2831853;
  vec2 ring = vec2(cos(angle), sin(angle));
  float mist = fbm3(vec3(ring * 3.6, vUv.y * 5.8 + uTime * 19.0));
  float apexFade = smoothstep(1.0, 0.80, vUv.y);
  float skirtFade = smoothstep(0.0, 0.56, vUv.y + (mist - 0.45) * 0.32);

  vec3 col = mix(vec3(0.84, 0.94, 1.12), vec3(1.22, 1.26, 1.32), smoothstep(0.28, 0.78, mist));
  float alpha = clamp(fresnel * apexFade * skirtFade * (0.40 + mist * 0.80) * 0.58 * uIntensity, 0.0, 0.72);
  if (alpha < 0.004) discard;

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col, alpha);
}
`;

const AIRFLOW_RIBBON_COUNT = 48;

const AIRFLOW_RIBBON_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute float aPressure;
attribute float aAlpha;
attribute float aBendSign;

uniform float uTime;
uniform float uBendAmount;

varying vec2 vUv;
varying float vPressure;
varying float vAlpha;

void main() {
  vUv = uv;
  vPressure = aPressure;
  vAlpha = aAlpha;

  vec3 pos = position;
  // Bend dynamically along ribbon length with live forwardFlapAngle / aftFlapAngle / gridFinAngle
  float t = uv.y;
  float curve = t * t * uBendAmount * aBendSign;
  pos.x += curve * 2.8 + sin(t * 7.0 - uTime * 12.0 + aBendSign) * 0.24 * t;
  pos.z += sin(t * 5.0 - uTime * 9.5 + aPressure * 6.283) * 0.18 * t;

  vec4 mvPosition;
  #ifdef USE_INSTANCING
    mvPosition = modelViewMatrix * instanceMatrix * vec4(pos, 1.0);
  #else
    mvPosition = modelViewMatrix * vec4(pos, 1.0);
  #endif

  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const AIRFLOW_RIBBON_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uTime;

varying vec2 vUv;
varying float vPressure;
varying float vAlpha;

void main() {
  if (vAlpha <= 0.004) discard;

  float headFade = smoothstep(0.0, 0.18, vUv.y);
  float tailFade = smoothstep(1.0, 0.20, vUv.y);
  float across = pow(max(0.0, 1.0 - abs(vUv.x * 2.0 - 1.0)), 1.6);

  // Flowing streamline pulse moving along ribbon
  float pulse = 0.65 + 0.35 * sin(vUv.y * 16.0 - uTime * 22.0 + vPressure * 6.283);

  // Cool blue (low pressure leeward/dorsal) -> cyan-white -> fiery red-orange (high compression windward/belly)
  vec3 lowPressureCol  = vec3(0.22, 0.74, 1.05);
  vec3 midPressureCol  = vec3(0.95, 0.85, 0.42);
  vec3 highPressureCol = vec3(1.45, 0.36, 0.12);

  vec3 col = mix(lowPressureCol, midPressureCol, smoothstep(0.15, 0.58, vPressure));
  col = mix(col, highPressureCol, smoothstep(0.55, 0.92, vPressure));

  float alpha = clamp(headFade * tailFade * across * pulse * vAlpha, 0.0, 0.85);
  if (alpha < 0.004) discard;

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col, alpha);
}
`;

interface AeroStreakSeed {
  angle: number;
  radius: number; // strictly 5.4..10.5m outside 4.5m hull
  yFrac: number;
  phase: number;
  speed: number;
  baseLen: number;
  width: number;
  rollAngle: number;
  activationThreshold: number; // 0..1 for progressive count buildup ("từ từ rồi nhiều")
}

export const ProgressiveAerodynamicFX: React.FC<{ visible: boolean; showAirflow?: boolean }> = ({
  visible,
  showAirflow = false,
}) => {
  const rootRef = useRef<THREE.Group>(null);
  const comPivotRef = useRef<THREE.Group>(null);
  const localBodyRef = useRef<THREE.Group>(null);
  const streakMeshRef = useRef<THREE.InstancedMesh>(null);
  const airflowMeshRef = useRef<THREE.InstancedMesh>(null);
  const maxQCollarRef = useRef<THREE.Mesh>(null);
  const wispGroupRefs = useRef<Array<THREE.Group | null>>([null, null, null, null]);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const dirTmp = useMemo(() => new THREE.Vector3(), []);
  const upAxis = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const flowQuatTmp = useMemo(() => new THREE.Quaternion(), []);
  const spinQuatTmp = useMemo(() => new THREE.Quaternion(), []);

  const streakAlphaArray = useMemo(() => new Float32Array(AERO_STREAK_COUNT), []);
  const airflowPressureArray = useMemo(() => new Float32Array(AIRFLOW_RIBBON_COUNT), []);
  const airflowAlphaArray = useMemo(() => new Float32Array(AIRFLOW_RIBBON_COUNT), []);
  const airflowBendSignArray = useMemo(() => new Float32Array(AIRFLOW_RIBBON_COUNT), []);

  // Crossed 2-plane ribbon geometry so streaks stay smoothly visible from every camera orbit angle
  const streakGeometry = useMemo(() => {
    const p1 = new THREE.PlaneGeometry(1, 1, 1, 6);
    const p2 = new THREE.PlaneGeometry(1, 1, 1, 6);
    p2.rotateY(Math.PI / 2);

    const pos1 = p1.attributes.position.array as Float32Array;
    const pos2 = p2.attributes.position.array as Float32Array;
    const uv1 = p1.attributes.uv.array as Float32Array;
    const uv2 = p2.attributes.uv.array as Float32Array;
    const idx1 = p1.index!.array;
    const idx2 = p2.index!.array;
    const vCount = pos1.length / 3;

    const mergedPos = new Float32Array(pos1.length + pos2.length);
    mergedPos.set(pos1, 0);
    mergedPos.set(pos2, pos1.length);

    const mergedUv = new Float32Array(uv1.length + uv2.length);
    mergedUv.set(uv1, 0);
    mergedUv.set(uv2, uv1.length);

    const mergedIdx = new Uint16Array(idx1.length + idx2.length);
    mergedIdx.set(idx1, 0);
    for (let i = 0; i < idx2.length; i++) {
      mergedIdx[idx1.length + i] = idx2[i] + vCount;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(mergedUv, 2));
    geom.setIndex(new THREE.BufferAttribute(mergedIdx, 1));
    geom.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(streakAlphaArray, 1));

    p1.dispose();
    p2.dispose();
    return geom;
  }, [streakAlphaArray]);

  const streakMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: AERO_STREAK_VERTEX_SHADER,
        fragmentShader: AERO_STREAK_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
        },
        transparent: true,
        blending: THREE.NormalBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    [],
  );

  // Wingtip wisp geometry anchored at y = 0 and extending to y = +1 along local +Y
  const wispGeometry = useMemo(() => {
    const geom = new THREE.PlaneGeometry(1.15, 1, 1, 12);
    geom.translate(0, 0.5, 0);
    return geom;
  }, []);

  const wispMaterials = useMemo(
    () =>
      [0, 1, 2, 3].map(
        (idx) =>
          new THREE.ShaderMaterial({
            vertexShader: WINGTIP_WISP_VERTEX_SHADER,
            fragmentShader: WINGTIP_WISP_FRAGMENT_SHADER,
            uniforms: {
              uTime: { value: 0 },
              uOpacity: { value: 0 },
              uCurveX: { value: 0 },
              uCurveZ: { value: 0 },
              uPhase: { value: idx * 1.57 + 0.4 },
            },
            transparent: true,
            blending: THREE.NormalBlending,
            depthWrite: false,
            side: THREE.DoubleSide,
          }),
      ),
    [],
  );

  const streakSeeds = useMemo<AeroStreakSeed[]>(() => {
    return Array.from({ length: AERO_STREAK_COUNT }, (_, i) => ({
      angle: (i * 2.399963) % (Math.PI * 2),
      radius: 5.4 + ((i * 37) % 100) / 100 * 5.1, // strictly 5.4..10.5m outside hull
      yFrac: ((i * 53) % 100) / 100,
      phase: ((i * 19) % 100) / 100,
      speed: 0.72 + ((i * 29) % 100) / 100 * 0.65,
      baseLen: 5.5 + ((i * 41) % 100) / 100 * 7.5,
      width: 0.14 + ((i * 17) % 100) / 100 * 0.16,
      rollAngle: ((i * 13) % 100) * 0.0628,
      activationThreshold: i / AERO_STREAK_COUNT,
    }));
  }, []);

  const maxQCollarGeometry = useMemo(() => {
    const pts: THREE.Vector2[] = [];
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const y = -8.5 + f * 14.5;
      const flare = Math.pow(Math.max(0, 1 - f), 1.15);
      const r = 4.75 + flare * 7.2;
      pts.push(new THREE.Vector2(r, y));
    }
    return new THREE.LatheGeometry(pts, 40);
  }, []);

  const maxQCollarMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: MAXQ_COLLAR_VERTEX_SHADER,
        fragmentShader: MAXQ_COLLAR_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 0 },
        },
        transparent: true,
        blending: THREE.NormalBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );

  const airflowGeometry = useMemo(() => {
    const geom = new THREE.PlaneGeometry(0.42, 1, 1, 10);
    geom.translate(0, 0.5, 0);
    geom.setAttribute('aPressure', new THREE.InstancedBufferAttribute(airflowPressureArray, 1));
    geom.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(airflowAlphaArray, 1));
    geom.setAttribute('aBendSign', new THREE.InstancedBufferAttribute(airflowBendSignArray, 1));
    return geom;
  }, [airflowPressureArray, airflowAlphaArray, airflowBendSignArray]);

  const airflowMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: AIRFLOW_RIBBON_VERTEX_SHADER,
        fragmentShader: AIRFLOW_RIBBON_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
          uBendAmount: { value: 0 },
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
    const sMesh = streakMeshRef.current;
    if (sMesh) {
      dummy.position.set(0, -600, 0);
      dummy.scale.setScalar(0.001);
      dummy.updateMatrix();
      for (let i = 0; i < AERO_STREAK_COUNT; i++) {
        sMesh.setMatrixAt(i, dummy.matrix);
        streakAlphaArray[i] = 0;
      }
      sMesh.instanceMatrix.needsUpdate = true;
    }
    const aMesh = airflowMeshRef.current;
    if (aMesh) {
      dummy.position.set(0, -600, 0);
      dummy.scale.setScalar(0.001);
      dummy.updateMatrix();
      for (let i = 0; i < AIRFLOW_RIBBON_COUNT; i++) {
        aMesh.setMatrixAt(i, dummy.matrix);
        airflowAlphaArray[i] = 0;
        airflowPressureArray[i] = 0.2;
        airflowBendSignArray[i] = i % 2 === 0 ? 1 : -1;
      }
      aMesh.instanceMatrix.needsUpdate = true;
    }
    return () => {
      streakGeometry.dispose();
      streakMaterial.dispose();
      wispGeometry.dispose();
      wispMaterials.forEach((m) => m.dispose());
      maxQCollarGeometry.dispose();
      maxQCollarMaterial.dispose();
      airflowGeometry.dispose();
      airflowMaterial.dispose();
    };
  }, [
    streakGeometry,
    streakMaterial,
    wispGeometry,
    wispMaterials,
    maxQCollarGeometry,
    maxQCollarMaterial,
    airflowGeometry,
    airflowMaterial,
    streakAlphaArray,
    airflowAlphaArray,
    airflowPressureArray,
    airflowBendSignArray,
    dummy,
  ]);

  useFrame(({ clock }) => {
    const live = getLiveSnapshot();

    // STRICTLY ZERO visibility when stationary on pad or during explosion
    const speedKmh = live.displaySpeedKmh ?? 0;
    const atmo = live.atmosphereFactor ?? 0;
    const mach = live.machNumber ?? 0;
    const aeroFactor =
      THREE.MathUtils.smoothstep(speedKmh, 160, 2200) *
      THREE.MathUtils.smoothstep(atmo, 0.05, 0.45);

    const maxQActive =
      visible &&
      live.hasLaunched &&
      !live.offshoreExplosion &&
      atmo > 0.2 &&
      mach >= 0.92 &&
      mach <= 1.18;

    const airflowActive =
      showAirflow &&
      live.hasLaunched &&
      !live.offshoreExplosion &&
      atmo > 0.05 &&
      live.phase !== 'ORBIT_STARLINK' &&
      live.phase !== 'STAGE0_RESTACK' &&
      live.phase !== 'MISSION_COMPLETE';

    const streaksActive =
      visible &&
      live.hasLaunched &&
      !live.offshoreExplosion &&
      speedKmh >= 160 &&
      aeroFactor > 0.004;

    if (!streaksActive && !maxQActive && !airflowActive) {
      if (rootRef.current) rootRef.current.visible = false;
      return;
    }

    const t = clock.getElapsedTime();
    const trackShip =
      live.focusVehicle === 'SHIP' && !live.ship.attachedToBooster && live.ship.visible;
    const veh = trackShip ? live.ship : live.booster;
    if (!veh.visible) {
      if (rootRef.current) rootRef.current.visible = false;
      return;
    }

    const comY = trackShip ? 20 : 26;
    const vehHeight = trackShip ? 50 : live.ship.attachedToBooster ? 121 : 71;

    if (rootRef.current) {
      rootRef.current.visible = true;
      rootRef.current.position.set(veh.pos.x, veh.pos.y, veh.pos.z);
    }
    if (comPivotRef.current) {
      comPivotRef.current.position.set(0, comY, 0);
      comPivotRef.current.rotation.set(veh.roll, 0, veh.pitch);
    }
    if (localBodyRef.current) {
      localBodyRef.current.position.set(0, -comY, 0);
    }

    // Determine local airflow streaming direction (strictly opposite flight direction)
    const isAscent =
      live.phase === 'PAD_IGNITION' ||
      live.phase === 'LIFTOFF_ASCENT' ||
      live.phase === 'MAX_Q_SPACE' ||
      live.phase === 'HOT_STAGING';
    const isBellyflop =
      trackShip &&
      (live.phase === 'SHIP_REENTRY' ||
        (live.phase === 'SHIP_BELLYFLOP_FLIP' && Math.abs(live.ship.pitch) > 0.55));

    if (isBellyflop) {
      // Belly-first plunge (+X windward) -> airflow streams aft-dorsal (-X, slight -Y)
      dirTmp.set(-0.96, -0.28, 0).normalize();
    } else if (isAscent) {
      // Nose-first ascent (+Y) -> airflow streams downward (-Y)
      dirTmp.set(0, -1, 0);
    } else {
      // Tail-first descent (-Y) -> airflow streams upward (+Y)
      dirTmp.set(0, 1, 0);
    }

    flowQuatTmp.setFromUnitVectors(upAxis, dirTmp);
    streakMaterial.uniforms.uTime.value = t;

    // ---- Layer A: 72 Soft Slipstream Wind Streaks (progressive count, length & opacity) ----
    const sMesh = streakMeshRef.current;
    if (sMesh) {
      sMesh.visible = streaksActive;
    }
    if (sMesh && streaksActive) {
      // Smooth progressive density buildup ("từ từ rồi nhiều")
      const densityFrac = THREE.MathUtils.lerp(0.08, 1.0, Math.pow(aeroFactor, 0.72));
      const speedMult = THREE.MathUtils.lerp(0.85, 2.95, aeroFactor);
      const lenMult = THREE.MathUtils.lerp(0.55, 2.35, aeroFactor);

      for (let i = 0; i < AERO_STREAK_COUNT; i++) {
        const s = streakSeeds[i];
        if (s.activationThreshold > densityFrac) {
          streakAlphaArray[i] = 0;
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          sMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        const u = (t * s.speed * speedMult + s.phase) % 1.0;
        const streakLen = s.baseLen * lenMult;
        let px: number;
        let py: number;
        let pz: number;

        if (isBellyflop) {
          // Stream past hull from windward (+X) around to dorsal (-X) outside radius 5.4..10.5m
          const spanY = 3.0 + s.yFrac * (vehHeight - 6.0);
          const sideSign = Math.cos(s.angle) >= 0 ? 1 : -1;
          const lateralZ = sideSign * (5.4 + ((s.radius - 5.4) / 5.1) * 5.1);
          const travelX = THREE.MathUtils.lerp(11.0, -26.0, u);
          px = travelX;
          py = spanY - u * 6.5;
          pz = lateralZ;
        } else {
          // Vertical slipstream cylinder strictly outside hull radius r = 5.4..10.5m
          const travelSpan = vehHeight + 28;
          const yCoord = isAscent
            ? vehHeight + 14 - u * travelSpan
            : -14 + u * travelSpan;
          px = Math.cos(s.angle) * s.radius;
          py = yCoord;
          pz = Math.sin(s.angle) * s.radius;
        }

        dummy.position.set(px, py, pz);
        spinQuatTmp.setFromAxisAngle(upAxis, s.rollAngle);
        dummy.quaternion.copy(flowQuatTmp).multiply(spinQuatTmp);
        dummy.scale.set(s.width, streakLen, s.width);
        dummy.updateMatrix();
        sMesh.setMatrixAt(i, dummy.matrix);

        // Soft lifecycle fade * progressive aeroFactor opacity
        const lifeEnv = Math.sin(u * Math.PI);
        const slotRamp = THREE.MathUtils.clamp((densityFrac - s.activationThreshold) * 6.0, 0, 1);
        streakAlphaArray[i] = lifeEnv * slotRamp * THREE.MathUtils.lerp(0.08, 0.34, aeroFactor);
      }

      sMesh.instanceMatrix.needsUpdate = true;
      const alphaAttr = streakGeometry.getAttribute('aAlpha') as THREE.InstancedBufferAttribute;
      if (alphaAttr) alphaAttr.needsUpdate = true;
    }

    // ---- Layer B: 4 Soft Wingtip Condensation Wisps (4 Grid Fins on Booster / 4 Flaps on Ship) ----
    const showWingtips =
      (trackShip && (isBellyflop || live.phase === 'SHIP_CATCH' || live.phase === 'SHIP_BELLYFLOP_FLIP')) ||
      (!trackShip && !live.ship.attachedToBooster && !isAscent);

    const wispLen = THREE.MathUtils.lerp(9.0, 26.0, aeroFactor);
    const wispOpacity = showWingtips ? THREE.MathUtils.lerp(0.06, 0.38, aeroFactor) : 0;

    for (let i = 0; i < 4; i++) {
      const grp = wispGroupRefs.current[i];
      const mat = wispMaterials[i];
      if (!grp || !mat) continue;

      if (!showWingtips || wispOpacity <= 0.005) {
        grp.visible = false;
        mat.uniforms.uOpacity.value = 0;
        continue;
      }

      grp.visible = true;
      mat.uniforms.uTime.value = t;
      mat.uniforms.uOpacity.value = wispOpacity;

      if (trackShip) {
        // 4 Starship Flaps: 0,1 = Forward flaps (y=38, z=±7.6), 2,3 = Aft flaps (y=6.5, z=±8.8)
        const isFwd = i < 2;
        const side = i % 2 === 0 ? 1 : -1;
        const flapAngle = isFwd ? live.ship.forwardFlapAngle : live.ship.aftFlapAngle;
        const tipY = isFwd ? 38.0 : 6.5;
        const tipZ = side * (isFwd ? 7.6 : 8.8);
        const tipX = 0.4 - Math.sin(flapAngle) * 1.1;

        grp.position.set(tipX, tipY, tipZ);
        grp.quaternion.copy(flowQuatTmp);
        grp.scale.set(1.0, wispLen * (isFwd ? 0.85 : 1.08), 1.0);

        mat.uniforms.uCurveX.value = Math.sin(flapAngle) * 2.4;
        mat.uniforms.uCurveZ.value = side * (0.85 + Math.abs(flapAngle) * 1.4);
      } else {
        // 4 Super Heavy Grid Fins near top of Booster (y = 64.5m, 4 diagonal azimuths, r = 7.6m)
        const finAzim = (i * Math.PI) / 2 + Math.PI / 4;
        const finAngle = live.booster.gridFinAngle;
        grp.position.set(Math.cos(finAzim) * 7.6, 64.5, Math.sin(finAzim) * 7.6);
        grp.quaternion.copy(flowQuatTmp);
        grp.scale.set(1.0, wispLen, 1.0);

        mat.uniforms.uCurveX.value = Math.sin(finAngle) * 3.1 + Math.cos(finAzim) * 0.65;
        mat.uniforms.uCurveZ.value = Math.sin(finAzim) * 0.65;
      }
    }

    // ---- Layer C: Crisp Brief Max-Q Condensation Vapor Collar (Mach 0.92..1.18) ----
    if (maxQCollarRef.current) {
      maxQCollarRef.current.visible = maxQActive;
      if (maxQActive) {
        const machNorm = THREE.MathUtils.clamp((mach - 0.92) / 0.26, 0, 1);
        const bell = Math.sin(machNorm * Math.PI);
        maxQCollarMaterial.uniforms.uTime.value = t;
        maxQCollarMaterial.uniforms.uIntensity.value = bell * THREE.MathUtils.smoothstep(atmo, 0.2, 0.55);
        maxQCollarRef.current.position.set(0, vehHeight - 16, 0);
      } else {
        maxQCollarMaterial.uniforms.uIntensity.value = 0;
      }
    }

    // ---- Layer D: Toggleable GPU Airflow Streamline Ribbons (visuals.showAirflow) ----
    const aMesh = airflowMeshRef.current;
    if (aMesh) {
      aMesh.visible = airflowActive;
      if (airflowActive) {
        airflowMaterial.uniforms.uTime.value = t;
        // Dynamic aerodynamic deflection driven by live flaps & grid fins
        const controlBend = trackShip
          ? (live.ship.forwardFlapAngle * 0.55 + live.ship.aftFlapAngle * 0.75) * 1.45
          : live.booster.gridFinAngle * 1.85;
        airflowMaterial.uniforms.uBendAmount.value = controlBend;

        const speedFactor = THREE.MathUtils.clamp(speedKmh / 1400, 0.35, 2.2);
        const ribbonLen = THREE.MathUtils.lerp(10.0, 22.0, THREE.MathUtils.clamp(speedKmh / 2400, 0, 1));

        for (let i = 0; i < AIRFLOW_RIBBON_COUNT; i++) {
          const ringIdx = i % 16;
          const layerIdx = Math.floor(i / 16); // 0, 1, 2
          const ang = (ringIdx / 16) * Math.PI * 2 + layerIdx * 0.22;
          const u = (t * (0.62 + layerIdx * 0.14) * speedFactor + i / AIRFLOW_RIBBON_COUNT) % 1.0;

          let px: number;
          let py: number;
          let pz: number;
          let pressure = 0.18;

          if (isBellyflop) {
            // Windward (+X belly) = high compression red-orange; leeward (-X dorsal) = cool blue
            const spanY = 4.0 + ((i * 37) % 100) / 100 * (vehHeight - 8.0);
            const zSpan = Math.sin(ang) * (5.2 + layerIdx * 1.65);
            const windwardBias = Math.cos(ang); // +1 on windward belly, -1 on dorsal
            const travelX = THREE.MathUtils.lerp(9.5, -20.0, u);
            px = travelX + windwardBias * 1.4;
            py = spanY - u * 4.5;
            pz = zSpan;
            pressure = THREE.MathUtils.clamp(
              0.55 + windwardBias * 0.42 + (1 - u) * 0.22 + live.ship.plasmaIntensity * 0.35,
              0.05,
              1.0,
            );
            airflowBendSignArray[i] = zSpan >= 0 ? 1 : -1;
          } else {
            // Ascent or vertical catch descent: streamlines wrap hull & compress at leading/control surfaces
            const r = 5.3 + layerIdx * 1.45;
            const span = vehHeight + 22;
            const yCoord = isAscent ? vehHeight + 10 - u * span : -10 + u * span;
            px = Math.cos(ang) * r;
            py = yCoord;
            pz = Math.sin(ang) * r;
            const noseOrSkirtProx = isAscent
              ? THREE.MathUtils.smoothstep(yCoord, vehHeight * 0.55, vehHeight)
              : THREE.MathUtils.smoothstep(yCoord, 28, 0);
            pressure = THREE.MathUtils.clamp(
              0.16 + noseOrSkirtProx * 0.62 + Math.abs(controlBend) * 0.28 + (mach > 0.85 ? 0.22 : 0),
              0.08,
              1.0,
            );
            airflowBendSignArray[i] = Math.cos(ang) >= 0 ? 1 : -1;
          }

          dummy.position.set(px, py, pz);
          spinQuatTmp.setFromAxisAngle(upAxis, ang);
          dummy.quaternion.copy(flowQuatTmp).multiply(spinQuatTmp);
          dummy.scale.set(1.0, ribbonLen, 1.0);
          dummy.updateMatrix();
          aMesh.setMatrixAt(i, dummy.matrix);

          const lifeEnv = Math.sin(u * Math.PI);
          airflowPressureArray[i] = pressure;
          airflowAlphaArray[i] = lifeEnv * (0.42 + pressure * 0.36) * THREE.MathUtils.smoothstep(atmo, 0.05, 0.35);
        }

        aMesh.instanceMatrix.needsUpdate = true;
        const pAttr = airflowGeometry.getAttribute('aPressure') as THREE.InstancedBufferAttribute;
        const aAttr = airflowGeometry.getAttribute('aAlpha') as THREE.InstancedBufferAttribute;
        const bAttr = airflowGeometry.getAttribute('aBendSign') as THREE.InstancedBufferAttribute;
        if (pAttr) pAttr.needsUpdate = true;
        if (aAttr) aAttr.needsUpdate = true;
        if (bAttr) bAttr.needsUpdate = true;
      }
    }
  });

  return (
    <group ref={rootRef} visible={false}>
      <group ref={comPivotRef}>
        <group ref={localBodyRef}>
          {/* Layer A: 72 Soft Slipstream Wind Streaks (strictly outside hull radius 5.4..10.5m) */}
          <instancedMesh
            ref={streakMeshRef}
            args={[streakGeometry, streakMaterial, AERO_STREAK_COUNT]}
            frustumCulled={false}
          />

          {/* Layer B: 4 Soft Wingtip Condensation Wisps (crossed ribbons for 360-deg visibility) */}
          {[0, 1, 2, 3].map((idx) => (
            <group
              key={`wingtip-wisp-${idx}`}
              ref={(el) => {
                wispGroupRefs.current[idx] = el;
              }}
              visible={false}
            >
              <mesh
                geometry={wispGeometry}
                material={wispMaterials[idx]}
                frustumCulled={false}
              />
              <mesh
                geometry={wispGeometry}
                material={wispMaterials[idx]}
                rotation={[0, Math.PI / 2, 0]}
                frustumCulled={false}
              />
            </group>
          ))}

          {/* Layer C: Crisp Brief Max-Q Supersonic Condensation Vapor Collar (Mach 0.92..1.18) */}
          <mesh
            ref={maxQCollarRef}
            geometry={maxQCollarGeometry}
            material={maxQCollarMaterial}
            visible={false}
            frustumCulled={false}
          />

          {/* Layer D: Toggleable GPU Airflow Streamline Ribbons (cool blue -> red-orange pressure) */}
          <instancedMesh
            ref={airflowMeshRef}
            args={[airflowGeometry, airflowMaterial, AIRFLOW_RIBBON_COUNT]}
            visible={false}
            frustumCulled={false}
          />
        </group>
      </group>
    </group>
  );
};

/* ============================================================================
 * 6. POST-CATCH COOLING & CRYOGENIC VENT MIST FX (64 Soft Camera-Facing Billboards)
 *    - ZERO cones, ZERO hard spheres — soft feathered FBM + painterly cloud sprites
 *    - 40 Gravity-Biased Cryogenic LOX Vent Mist Billboards (20 left -X, 20 right +X)
 *      emitting sideways from upper vent ports (y = veh.pos.y + (isShip ? 30 : 58)),
 *      billowing outward 1..14m while curling downward gently under cold-gas gravity
 *    - 24 Post-Catch Cooling Steam Billboards rising & billowing gently around the
 *      hot Raptor engine skirt (y = veh.pos.y + 2) and Chopsticks catch rails
 *      (y = live.carriageY - 1.5)
 *    - Zero GPU cost (visible = false) whenever inactive or in space
 * ========================================================================== */
const POST_CATCH_LOX_VENT_COUNT = 40;
const POST_CATCH_COOL_STEAM_COUNT = 24;
const POST_CATCH_TOTAL_BILLBOARDS =
  POST_CATCH_LOX_VENT_COUNT + POST_CATCH_COOL_STEAM_COUNT; // 64

const POST_CATCH_MIST_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute float aAlpha;
attribute float aSeed;

varying vec2 vUv;
varying vec3 vInstColor;
varying float vAlpha;
varying float vSeed;

void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vSeed = aSeed;

  #ifdef USE_INSTANCING_COLOR
    vInstColor = instanceColor;
  #else
    vInstColor = vec3(0.92, 0.96, 1.0);
  #endif

  vec4 mvPosition;
  #ifdef USE_INSTANCING
    mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  #else
    mvPosition = modelViewMatrix * vec4(position, 1.0);
  #endif

  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const POST_CATCH_MIST_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform sampler2D uMap;
uniform float uTime;

varying vec2 vUv;
varying vec3 vInstColor;
varying float vAlpha;
varying float vSeed;

${GLSL_NOISE_3D}

void main() {
  if (vAlpha <= 0.004) discard;

  vec4 tex = texture2D(uMap, vUv);
  if (tex.a <= 0.005) discard;

  // Soft 3D FBM wispy breakup so every billboard reads as organic curling vapor (zero geometric edges)
  float fbm = fbm3(vec3(vUv * 2.6 + vec2(vSeed * 1.37, -uTime * 0.22), vSeed * 0.71 + uTime * 0.18));
  float wispMod = mix(0.62, 1.24, smoothstep(0.18, 0.84, fbm));
  float alpha = clamp(tex.a * wispMod * vAlpha, 0.0, 0.92);
  if (alpha <= 0.006) discard;

  // Gentle sunlit top-to-bottom shading across each volumetric mist puff
  float sunGrad = mix(0.84, 1.08, smoothstep(0.10, 0.90, vUv.y));
  vec3 color = tex.rgb * vInstColor * sunGrad;

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(color, alpha);
}
`;

interface PostCatchLoxParticle {
  side: -1 | 1;
  phase: number;
  speed: number;
  spreadMult: number;
  fallRate: number;
  zJitter: number;
  yJitter: number;
  baseScale: number;
  rollSeed: number;
}

interface PostCatchSteamParticle {
  zone: 'skirt' | 'rail';
  side: -1 | 1;
  angle: number;
  phase: number;
  speed: number;
  riseHeight: number;
  outwardDist: number;
  xOffset: number;
  baseScale: number;
  rollSeed: number;
}

export const PostCatchCoolingVentFX: React.FC<{ visible: boolean }> = ({ visible }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);

  const { geometry, alphaArray, seedArray } = useMemo(() => {
    const geom = new THREE.PlaneGeometry(1, 1);
    const alphas = new Float32Array(POST_CATCH_TOTAL_BILLBOARDS);
    const seeds = new Float32Array(POST_CATCH_TOTAL_BILLBOARDS);
    for (let i = 0; i < POST_CATCH_TOTAL_BILLBOARDS; i++) {
      seeds[i] = (i * 1.6180339) % 17.0;
    }
    geom.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(alphas, 1));
    geom.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    return { geometry: geom, alphaArray: alphas, seedArray: seeds };
  }, []);

  const material = useMemo(() => {
    const spriteTex = getSoftCloudSpriteTexture();
    return new THREE.ShaderMaterial({
      vertexShader: POST_CATCH_MIST_VERTEX_SHADER,
      fragmentShader: POST_CATCH_MIST_FRAGMENT_SHADER,
      uniforms: {
        uMap: { value: spriteTex },
        uTime: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }, []);

  // 40 Gravity-Biased Cryogenic LOX Vent Mist particles (20 left -X, 20 right +X)
  const loxParticles = useMemo<PostCatchLoxParticle[]>(() => {
    return Array.from({ length: POST_CATCH_LOX_VENT_COUNT }, (_, i) => {
      const side: -1 | 1 = i < 20 ? -1 : 1;
      const localIdx = i % 20;
      return {
        side,
        phase: localIdx / 20,
        speed: 0.42 + ((i * 29) % 100) * 0.0028,
        spreadMult: 0.78 + ((i * 43) % 100) * 0.0038,
        fallRate: 0.65 + ((i * 31) % 100) * 0.0075,
        zJitter: (((i * 53) % 100) / 100 - 0.5) * 3.8,
        yJitter: (((i * 19) % 100) / 100 - 0.5) * 1.6,
        baseScale: 2.8 + ((i * 37) % 100) * 0.026,
        rollSeed: i * 1.37,
      };
    });
  }, []);

  // 24 Post-Catch Cooling Steam particles (12 around hot Raptor skirt, 12 around Chopsticks catch rails)
  const steamParticles = useMemo<PostCatchSteamParticle[]>(() => {
    return Array.from({ length: POST_CATCH_COOL_STEAM_COUNT }, (_, i) => {
      const zone: 'skirt' | 'rail' = i < 12 ? 'skirt' : 'rail';
      const localIdx = i % 12;
      const side: -1 | 1 = localIdx % 2 === 0 ? -1 : 1;
      return {
        zone,
        side,
        angle: (localIdx / 12) * Math.PI * 2 + (localIdx % 3) * 0.27,
        phase: localIdx / 12,
        speed: 0.34 + ((i * 23) % 100) * 0.0022,
        riseHeight: zone === 'skirt' ? 6.5 + (localIdx % 5) * 1.6 : 4.5 + (localIdx % 5) * 1.35,
        outwardDist: zone === 'skirt' ? 3.5 + (localIdx % 4) * 1.45 : 2.2 + (localIdx % 4) * 1.15,
        xOffset: (((localIdx * 41) % 100) / 100 - 0.5) * 7.2,
        baseScale: zone === 'skirt' ? 3.6 + (localIdx % 4) * 0.95 : 3.1 + (localIdx % 4) * 0.85,
        rollSeed: (i + 40) * 1.49,
      };
    });
  }, []);

  useEffect(() => {
    const mesh = meshRef.current;
    if (mesh) {
      colorTmp.setRGB(0.92, 0.96, 1.0);
      dummy.position.set(0, -600, 0);
      dummy.scale.setScalar(0.001);
      dummy.updateMatrix();
      for (let i = 0; i < POST_CATCH_TOTAL_BILLBOARDS; i++) {
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, colorTmp);
        alphaArray[i] = 0;
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material, alphaArray, seedArray, dummy, colorTmp]);

  useFrame(({ clock, camera }) => {
    const mesh = meshRef.current;
    if (!mesh) return;

    const live = getLiveSnapshot();
    const intensity = live.rcsVentIntensity;
    const isActive = visible && intensity > 0.01 && live.atmosphereFactor > 0.5;

    if (!isActive) {
      mesh.visible = false;
      return;
    }

    const isShip =
      live.focusVehicle === 'SHIP' && !live.ship.attachedToBooster && live.ship.visible;
    const veh = isShip ? live.ship : live.booster;
    if (!veh.visible) {
      mesh.visible = false;
      return;
    }

    mesh.visible = true;
    const t = clock.getElapsedTime();
    material.uniforms.uTime.value = t;

    const ventPortY = veh.pos.y + (isShip ? 30 : 58);
    const skirtY = veh.pos.y + 2;
    const railY = live.carriageY - 1.5;
    const halfArmGap = live.armGapZ * 0.5;
    const windDriftX = THREE.MathUtils.clamp(live.currentWindMs * 0.16, -2.5, 3.2);

    // 1. 40 Gravity-Biased Cryogenic LOX Vent Mist Billboards (20 left -X, 20 right +X)
    for (let i = 0; i < POST_CATCH_LOX_VENT_COUNT; i++) {
      const p = loxParticles[i];
      const u = (t * p.speed + p.phase) % 1.0;

      // Billow sideways 1..14m from hull vent port (r = 4.5m), decelerating into ambient air
      const lateralDist = 1.0 + Math.pow(u, 0.72) * 13.0 * p.spreadMult;
      const px = veh.pos.x + p.side * (4.35 + lateralDist) + windDriftX * u * 1.4;
      // Cold dense LOX vapor curls gently downward under gravity
      const py =
        ventPortY +
        p.yJitter -
        Math.pow(u, 1.45) * (5.2 + p.fallRate * 6.8) +
        Math.sin(t * 1.1 + p.rollSeed) * 0.45 * u;
      const pz =
        veh.pos.z +
        p.zJitter * (0.25 + u * 1.35) +
        Math.cos(t * 0.85 + p.rollSeed) * 0.75 * u;

      // Expand softly from tight vent jet into wide feathered mist
      const sc = p.baseScale * (0.62 + u * 2.35);
      const lifeEnv = Math.sin(u * Math.PI);
      const smoothTail = 1.0 - THREE.MathUtils.smoothstep(u, 0.65, 1.0) * 0.35;

      dummy.position.set(px, py, pz);
      dummy.quaternion.copy(camera.quaternion);
      dummy.rotateZ(p.rollSeed + u * p.side * 0.75);
      dummy.scale.set(sc * 1.24, sc * 0.92, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      // Cool pale icy blue-white cryogenic LOX vapor
      colorTmp.setRGB(
        THREE.MathUtils.lerp(0.86, 0.95, u),
        THREE.MathUtils.lerp(0.94, 0.98, u),
        1.0,
      );
      mesh.setColorAt(i, colorTmp);
      alphaArray[i] = lifeEnv * smoothTail * intensity * 0.48;
    }

    // 2. 24 Post-Catch Cooling Steam Billboards (12 hot Raptor skirt + 12 Chopsticks catch rails)
    for (let i = 0; i < POST_CATCH_COOL_STEAM_COUNT; i++) {
      const idx = POST_CATCH_LOX_VENT_COUNT + i;
      const p = steamParticles[i];
      const u = (t * p.speed + p.phase) % 1.0;

      let px: number;
      let py: number;
      let pz: number;

      if (p.zone === 'skirt') {
        // Billow gently up and outward from around the hot Raptor engine skirt (y = veh.pos.y + 2)
        const radial = 3.8 + Math.pow(u, 0.82) * p.outwardDist * 1.35;
        px = veh.pos.x + Math.cos(p.angle + u * 0.45) * radial + windDriftX * u;
        py = skirtY + Math.pow(u, 0.9) * p.riseHeight;
        pz = veh.pos.z + Math.sin(p.angle + u * 0.45) * radial;
      } else {
        // Billow gently up and outward along the Chopsticks catch rails (y = live.carriageY - 1.5)
        px = veh.pos.x + p.xOffset * (0.6 + u * 0.55) + windDriftX * u;
        py = railY + Math.pow(u, 0.88) * p.riseHeight;
        pz = veh.pos.z + p.side * (halfArmGap + 0.7 + Math.pow(u, 0.8) * p.outwardDist);
      }

      const sc = p.baseScale * (0.68 + u * 1.95);
      const lifeEnv = Math.sin(u * Math.PI);

      dummy.position.set(px, py, pz);
      dummy.quaternion.copy(camera.quaternion);
      dummy.rotateZ(p.rollSeed + u * (i % 2 === 0 ? 0.6 : -0.6));
      dummy.scale.set(sc * 1.16, sc * 0.96, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);

      // Soft sunlit warm-white cooling steam
      colorTmp.setRGB(
        THREE.MathUtils.lerp(0.95, 0.93, u),
        THREE.MathUtils.lerp(0.96, 0.95, u),
        THREE.MathUtils.lerp(0.98, 0.99, u),
      );
      mesh.setColorAt(idx, colorTmp);
      alphaArray[idx] = lifeEnv * intensity * (p.zone === 'skirt' ? 0.44 : 0.38);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    const alphaAttr = geometry.getAttribute('aAlpha') as THREE.InstancedBufferAttribute;
    if (alphaAttr) alphaAttr.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      visible={false}
      args={[geometry, material, POST_CATCH_TOTAL_BILLBOARDS]}
      frustumCulled={false}
    />
  );
};

export default BoosterExhaustFX;
