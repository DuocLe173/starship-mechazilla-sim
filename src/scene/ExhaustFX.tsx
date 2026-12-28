import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { SimSnapshot } from '../sim/types';
import { getLiveSnapshot } from '../store/useSimStore';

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
  float atmoShape = mix(1.0 + 0.24 * sin(min(t * 2.6, 1.0) * 3.14159), 0.30, pow(t, 1.28));
  float vacShape = 1.0 + pow(t, 0.78) * (uIsCore > 0.5 ? 0.92 : 1.85);
  float radialProfile = mix(atmoShape, vacShape, smoothstep(0.0, 1.0, vac));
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

  // Sharp pulsing Methalox Mach Shock Diamonds along inner blue-white core (fades cleanly in vacuum)
  float machJitter = sin(uTime * 38.0) * 0.24 + cos(uTime * 61.0) * 0.12;
  float machPulse = 0.86 + 0.14 * sin(uTime * 46.0 + vUv.y * 9.0);
  float machCoord = (1.0 - vUv.y) * 32.0 - machJitter;
  float machNodePrimary = pow(0.5 + 0.5 * cos(machCoord), 13.0);
  float machNodeHalo = pow(0.5 + 0.5 * cos(machCoord), 3.6) * 0.42;
  float machAtmoVis = smoothstep(0.16, 0.72, atmo);
  float machEnvelope = smoothstep(0.16, 0.90, vUv.y) * smoothstep(0.99, 0.91, vUv.y) * machAtmoVis;
  float machWave = (machNodePrimary + machNodeHalo) * machEnvelope * machPulse;
  float machBoost = machWave * (uIsCore > 0.5 ? 2.15 : 0.32);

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

  float colorBlend = smoothstep(0.08, 0.92, vac);
  vec3 color = mix(atmoColor, vacColor, colorBlend) * flicker;

  // Add crisp incandescent blue-white Methalox Mach shock diamond standing nodes at sea level
  vec3 machColor = vec3(1.85, 2.38, 3.15);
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

  if (!isActive) return null;

  const effGimbalPitch = isFullStack ? gimbalPitch * 0.35 : gimbalPitch;
  const effGimbalRoll = isFullStack ? gimbalRoll * 0.35 : gimbalRoll;

  return (
    <group position={[0, -0.3, 0]} rotation={[effGimbalRoll, 0, effGimbalPitch]}>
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

      const flicker = 0.91 + Math.sin(t * 47.0) * 0.06 + Math.cos(t * 79.0) * 0.03;
      bounceLight.position.set(lx, ly, lz);
      bounceLight.intensity = THREE.MathUtils.clamp(activeThrust * 28.0 * flicker, 0, 28);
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
        const horizShoot = 1.0 + delugeBoost * 0.48;
        const bandMult = p.band === 'outer' ? 1.58 : p.band === 'core' ? 1.02 : 1.32;
        // Shoots horizontally out of the OLM flame trench then curls upward
        const radialDist =
          p.radius + Math.pow(u, 0.85) * p.speed * bandMult * horizShoot * (1.15 + delugeStrength * 1.95);
        const riseMult = p.band === 'core' ? 1.32 : p.band === 'outer' ? 0.72 : 1.05;
        const curlY =
          p.y +
          u * p.vy * riseMult * (2.6 + delugeStrength * 4.4) +
          Math.pow(u, 2.15) * (isPadOrLiftoff ? 28 : 13) * riseMult;

        const px = originX + Math.cos(p.angle) * radialDist;
        const pz = originZ + Math.sin(p.angle) * radialDist;

        const env = Math.sin(u * Math.PI);
        const sc = THREE.MathUtils.clamp(
          p.baseScale * (0.72 + u * 1.85) * (0.85 + delugeStrength * 0.65),
          1.0,
          62,
        );

        dummy.position.set(px, curlY, pz);
        dummy.quaternion.copy(camera.quaternion);
        dummy.rotateZ(p.seed + u * (i % 2 === 0 ? 0.85 : -0.85));
        dummy.scale.set(
          sc * (p.band === 'outer' ? 1.32 : 1.14),
          sc * (p.band === 'outer' ? 0.82 : 0.96),
          1,
        );
        dummy.updateMatrix();
        sMesh.setMatrixAt(idx, dummy.matrix);

        // Dynamic radial thermal lighting: glowing orange-gold near flame core -> cool white further out
        const coreGlowFactor = warmCoreTint
          ? THREE.MathUtils.clamp(1 - radialDist / 38, 0, 1) * (1 - u * 0.65)
          : 0;
        const coolR = p.band === 'outer' ? 0.92 : 0.97;
        const coolG = p.band === 'outer' ? 0.93 : 0.98;
        const coolB = p.band === 'outer' ? 0.95 : 1.0;

        colorTmp.setRGB(
          THREE.MathUtils.lerp(coolR, 1.08, coreGlowFactor),
          THREE.MathUtils.lerp(coolG, 0.72, coreGlowFactor),
          THREE.MathUtils.lerp(coolB, 0.36, coreGlowFactor),
        );
        sMesh.setColorAt(idx, colorTmp);
        alphaArray[idx] = THREE.MathUtils.clamp(
          env * (0.68 + delugeStrength * 0.22) * (p.band === 'outer' ? 0.78 : 0.92),
          0,
          0.92,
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

export default BoosterExhaustFX;
