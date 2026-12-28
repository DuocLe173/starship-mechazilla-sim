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
  float turbScale = mix(uIsCore > 0.5 ? 1.85 : 2.4, 1.35, vac);
  vec3 noiseCoord = vec3(ringPos * turbScale, vUv.y * mix(6.2, 3.8, vac) + uTime * mix(18.5, 13.0, vac));
  float fbm = fbm3(noiseCoord);

  // Secondary finer roaring streak layer
  vec3 fineCoord = vec3(ringPos * 4.2, vUv.y * 11.0 + uTime * 27.0);
  float streaks = noise3D(fineCoord);

  // Smooth axial envelope: soft fade-in right at nozzle (no hard flat cap ring!)
  float nozzleFade = smoothstep(1.0, mix(0.92, 0.87, vac), vUv.y);
  // Turbulent wispy feather-out toward the plume tail (more gossamer in vacuum)
  float tailErosion = (fbm - 0.48) * mix(uIsCore > 0.5 ? 0.22 : 0.42, 0.52, vac);
  float tailFade = smoothstep(0.0, mix(0.46, 0.62, vac), vUv.y + tailErosion);
  float axialEnvelope = nozzleFade * tailFade;

  // Crisp standing Methalox Mach Shock Diamonds along inner core at sea level (fades out cleanly in vacuum)
  float machJitter = sin(uTime * 36.0) * 0.22 + cos(uTime * 58.0) * 0.10;
  float machCoord = (1.0 - vUv.y) * 30.0 - machJitter;
  float machNodePrimary = pow(0.5 + 0.5 * cos(machCoord), 11.0);
  float machNodeHalo = pow(0.5 + 0.5 * cos(machCoord), 3.2) * 0.38;
  float machAtmoVis = smoothstep(0.16, 0.72, atmo);
  float machEnvelope = smoothstep(0.18, 0.88, vUv.y) * smoothstep(0.99, 0.90, vUv.y) * machAtmoVis;
  float machWave = (machNodePrimary + machNodeHalo) * machEnvelope;
  float machBoost = machWave * (uIsCore > 0.5 ? 1.85 : 0.36);

  // Sea-level Blackbody Methalox Color Ramp (blue-white methane core -> solar gold -> fiery golden-orange)
  float flicker = 0.93 + 0.07 * sin(uTime * 52.0 + vUv.y * 12.0);
  vec3 colNozzle = vec3(1.96, 2.24, 2.92);  // Blinding blue-white methane throat
  vec3 colMid    = vec3(2.46, 1.80, 0.90);  // Intense solar white-gold
  vec3 colOuter  = vec3(2.12, 0.78, 0.14);  // Roaring golden-orange outer fire
  vec3 colTail   = vec3(1.38, 0.36, 0.05);  // Ember wisps

  // High-Altitude SpaceX Vacuum Ionized Plume Palette (cyan-white throat -> electric violet-blue -> luminous magenta-violet bloom)
  vec3 vacNozzle = vec3(2.15, 2.42, 3.10);  // Incandescent cyan-white ionized throat
  vec3 vacMid    = vec3(1.48, 1.32, 2.85);  // Electric blue-violet expansion zone
  vec3 vacOuter  = vec3(1.72, 0.58, 2.48);  // Luminous SpaceX violet-magenta glow
  vec3 vacTail   = vec3(0.76, 0.34, 1.72);  // Feathered ultraviolet-magenta mist

  // Temperature parameter along plume + turbulence modulation
  float heat = clamp(vUv.y * 0.92 + (fbm - 0.5) * 0.38 + (uIsCore > 0.5 ? 0.30 : 0.0), 0.0, 1.0);

  vec3 atmoColor = mix(colTail, colOuter, smoothstep(0.08, 0.42, heat));
  atmoColor = mix(atmoColor, colMid, smoothstep(0.42, 0.76, heat));
  atmoColor = mix(atmoColor, colNozzle, smoothstep(0.76, 0.98, heat));

  vec3 vacColor = mix(vacTail, vacOuter, smoothstep(0.08, 0.42, heat));
  vacColor = mix(vacColor, vacMid, smoothstep(0.42, 0.74, heat));
  vacColor = mix(vacColor, vacNozzle, smoothstep(0.74, 0.96, heat));

  // Subtle cyan-violet ionized edge shimmer as the plume blooms in high altitude
  float vacEdgeShimmer = pow(1.0 - clamp(ndotv, 0.0, 1.0), 1.6) * vac * smoothstep(0.15, 0.85, vUv.y);
  vacColor += vec3(0.55, 0.85, 1.65) * vacEdgeShimmer * 0.45;

  float colorBlend = smoothstep(0.08, 0.92, vac);
  vec3 color = mix(atmoColor, vacColor, colorBlend) * flicker;

  // Add crisp incandescent blue-white Mach shock diamond standing nodes at sea level
  vec3 machColor = vec3(1.92, 2.22, 3.05);
  color += machColor * machBoost * fresnel;

  // Break up outer sheath with roaring longitudinal fire streaks (softer gaseous veil in vacuum)
  float atmoDensity = uIsCore > 0.5
    ? mix(0.78, 1.15, fbm)
    : mix(0.42, 1.22, fbm * 0.68 + streaks * 0.32);
  float vacDensity = mix(0.55, 1.05, fbm * 0.78 + streaks * 0.22);
  float fireDensity = mix(atmoDensity, vacDensity, vac);

  float throttleVis = smoothstep(0.01, 0.18, uThrottle);
  float vacAlphaSoft = mix(1.0, uIsCore > 0.5 ? 0.92 : 0.76, vac);
  float alpha = fresnel * axialEnvelope * fireDensity * uOpacity * vacAlphaSoft * throttleVis;
  alpha = clamp(alpha + machBoost * fresnel * axialEnvelope * 0.45 * throttleVis, 0.0, 1.0);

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
 * 3. SOFT FEATHERED BILLOWING CLOUD SHADER (Ground Smoke + Ascent Trail)
 * Custom Fresnel + 3D Noise cloud ShaderMaterial on instanced spheres so every
 * smoke puff has soft feathered sunlit cloud edges instead of hard golf balls!
 * ========================================================================== */
const CLOUD_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

uniform float uTime;

varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec3 vInstColor;

void main() {
  vLocalPos = position;

  #ifdef USE_INSTANCING_COLOR
    vInstColor = instanceColor;
  #else
    vInstColor = vec3(0.96, 0.94, 0.91);
  #endif

  vec3 pos = position;
  vec4 mvPosition;

  #ifdef USE_INSTANCING
    mat4 instMat = instanceMatrix;
    mvPosition = modelViewMatrix * instMat * vec4(pos, 1.0);
    mat3 normalInst = mat3(instMat);
    vNormalView = normalize(normalMatrix * (normalInst * normal));
    vWorldNormal = normalize(mat3(modelMatrix) * (normalInst * normal));
  #else
    mvPosition = modelViewMatrix * vec4(pos, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
  #endif

  vViewDir = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const CLOUD_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uTime;
uniform float uBaseOpacity;

varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec3 vInstColor;

${GLSL_NOISE_3D}

void main() {
  // Soft Fresnel edge feathering: outer rim smoothly dissolves to 0.0 alpha!
  float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
  float softEdge = pow(clamp(ndotv, 0.0, 1.0), 1.85);

  // Fast 1-octave volumetric cloud wisps (3x faster GPU fragment shader on integrated laptops!)
  float puffNoise = noise3D(vLocalPos * 4.2 + vec3(0.0, -uTime * 0.45, uTime * 0.25));
  float wispEdge = smoothstep(0.06, 0.68, softEdge * (0.68 + puffNoise * 0.62));

  // Warm Boca Chica sunlight shading (bright sunlit top, soft warm-taupe/gray shadow underside)
  vec3 sunDir = normalize(vec3(0.55, 0.78, 0.35));
  float sunLit = dot(normalize(vWorldNormal), sunDir) * 0.5 + 0.5;
  vec3 shadowTint = vInstColor * vec3(0.75, 0.72, 0.71);
  vec3 highlightTint = vInstColor * vec3(1.06, 1.04, 1.00);
  vec3 finalColor = mix(shadowTint, highlightTint, smoothstep(0.12, 0.86, sunLit + (puffNoise - 0.5) * 0.28));

  float alpha = wispEdge * uBaseOpacity;
  if (alpha < 0.01) discard;

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(finalColor, alpha);
}
`;

const GROUND_SMOKE_COUNT = 68;
const TRAIL_SMOKE_COUNT = 28;

interface SmokeParticle {
  layer: 'core_steam' | 'mid_billow' | 'outer_dust';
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

interface TrailParticle {
  offsetFrac: number;
  driftAngle: number;
  driftSpeed: number;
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
  const groundMeshRef = useRef<THREE.InstancedMesh>(null);
  const trailMeshRef = useRef<THREE.InstancedMesh>(null);
  const padBounceLightRef = useRef<THREE.PointLight>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);

  const groundCloudMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: CLOUD_VERTEX_SHADER,
        fragmentShader: CLOUD_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
          uBaseOpacity: { value: 0.84 },
        },
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  const trailCloudMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: CLOUD_VERTEX_SHADER,
        fragmentShader: CLOUD_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
          uBaseOpacity: { value: 0.72 },
        },
        transparent: true,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      groundCloudMat.dispose();
      trailCloudMat.dispose();
    };
  }, [groundCloudMat, trailCloudMat]);

  const groundParticles = useMemo<SmokeParticle[]>(() => {
    const list: SmokeParticle[] = [];
    for (let i = 0; i < GROUND_SMOKE_COUNT; i++) {
      const layer: SmokeParticle['layer'] =
        i < 24 ? 'core_steam' : i < 48 ? 'mid_billow' : 'outer_dust';
      const a = (i / GROUND_SMOKE_COUNT) * Math.PI * 2 + (i % 11) * 0.23;
      const isCore = layer === 'core_steam';
      const isOuter = layer === 'outer_dust';
      list.push({
        layer,
        angle: a,
        radius: isCore ? 2 + (i % 9) * 1.15 : isOuter ? 6.5 + (i % 15) * 2.0 : 3.8 + (i % 13) * 1.6,
        speed: isCore ? 17 + (i % 11) * 2.3 : isOuter ? 31 + (i % 13) * 3.6 : 23 + (i % 12) * 3.0,
        y: isCore ? 2.4 + (i % 6) * 1.35 : isOuter ? 1.6 + (i % 5) * 1.05 : 2.8 + (i % 7) * 1.55,
        vy: isCore ? 3.5 + (i % 6) * 0.9 : isOuter ? 1.5 + (i % 5) * 0.6 : 2.6 + (i % 6) * 0.8,
        life: (i / GROUND_SMOKE_COUNT) * 3.8,
        maxLife: isCore ? 2.3 + (i % 6) * 0.28 : isOuter ? 3.4 + (i % 8) * 0.38 : 2.9 + (i % 7) * 0.34,
        baseScale: isCore ? 12.6 + (i % 6) * 2.9 : isOuter ? 16.5 + (i % 7) * 3.8 : 14.5 + (i % 7) * 3.4,
        seed: i * 1.37,
      });
    }
    return list;
  }, []);

  const trailParticles = useMemo<TrailParticle[]>(() => {
    return Array.from({ length: TRAIL_SMOKE_COUNT }, (_, i) => ({
      offsetFrac: i / TRAIL_SMOKE_COUNT,
      driftAngle: (i * 2.39996) % (Math.PI * 2),
      driftSpeed: 1.8 + (i % 6) * 0.9,
      seed: i * 1.73,
    }));
  }, []);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const t = clock.getElapsedTime();
    const liveSnap = getLiveSnapshot();

    groundCloudMat.uniforms.uTime.value = t;
    trailCloudMat.uniforms.uTime.value = t;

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

    const isPadOrLiftoff =
      liveSnap.phase === 'PAD_IGNITION' || liveSnap.phase === 'LIFTOFF_ASCENT';
    const isCatchPhase =
      liveSnap.phase === 'BOOSTER_CATCH' ||
      liveSnap.phase === 'SHIP_CATCH' ||
      liveSnap.phase === 'SHIP_BELLYFLOP_FLIP';

    // -------- A. 68-INSTANCE SOFT BILLOWING GROUND SMOKE & WATER DELUGE STEAM --------
    const gMesh = groundMeshRef.current;
    if (gMesh) {
      let emissionStrength = 0;
      let delugeBoost = 0;
      let originX = 0;
      let originZ = 0;
      let warmCoreTint = false;

      if (visible && liveSnap.atmosphereFactor >= 0.35) {
        if (isPadOrLiftoff) {
          const altFade = THREE.MathUtils.clamp(
            1 - (liveSnap.booster.pos.y - 22) / 245,
            0,
            1,
          );
          const earlyLiftoffDeluge =
            liveSnap.phase === 'PAD_IGNITION'
              ? Math.max(liveSnap.waterDelugeIntensity, 0.78)
              : Math.max(liveSnap.waterDelugeIntensity, altFade * 0.92);
          delugeBoost = earlyLiftoffDeluge;
          emissionStrength = Math.max(
            earlyLiftoffDeluge * 1.12,
            liveSnap.booster.throttle * altFade * 1.08,
          );
          warmCoreTint = liveSnap.booster.throttle > 0.18;
        } else if (isCatchPhase) {
          const activeVeh =
            liveSnap.focusVehicle === 'SHIP' ? liveSnap.ship : liveSnap.booster;
          if (
            activeVeh.visible &&
            activeVeh.activeEngines > 0 &&
            activeVeh.throttle > 0.04
          ) {
            const prox = THREE.MathUtils.clamp(1 - activeVeh.pos.y / 125, 0, 1);
            emissionStrength = activeVeh.throttle * prox * 0.95;
            originX = activeVeh.pos.x;
            originZ = activeVeh.pos.z;
            warmCoreTint = true;
          }
        }
      }

      for (let i = 0; i < GROUND_SMOKE_COUNT; i++) {
        const p = groundParticles[i];
        p.life += dt * (0.88 + emissionStrength * 1.12);

        if (p.life >= p.maxLife) {
          p.life = 0;
          p.radius = p.layer === 'core_steam'
            ? 2.0 + ((p.seed * 13.7) % 4.8)
            : 3.8 + ((p.seed * 17.3) % 8.2);
          p.y = p.layer === 'outer_dust'
            ? 1.5 + ((p.seed * 5.3) % 2.6)
            : 2.3 + ((p.seed * 7.1) % 4.0);
        }

        if (emissionStrength <= 0.02) {
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          gMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        const tNorm = p.life / p.maxLife;
        const delugeOutward = 1.0 + delugeBoost * 0.42;
        const radialBoost =
          (p.layer === 'outer_dust' ? 1.62 : p.layer === 'core_steam' ? 1.05 : 1.35) *
          delugeOutward;
        const radialDist =
          p.radius + tNorm * p.speed * radialBoost * (1.22 + emissionStrength * 2.15);
        const riseBoost = p.layer === 'core_steam' ? 1.42 : p.layer === 'outer_dust' ? 0.70 : 1.12;
        const curlY =
          p.y +
          tNorm * p.vy * riseBoost * (3.4 + emissionStrength * 5.6) +
          Math.pow(tNorm, 1.9) * (isPadOrLiftoff ? 32 : 14) * riseBoost;

        const x = originX + Math.cos(p.angle) * radialDist;
        const z = originZ + Math.sin(p.angle) * radialDist;

        const envelope = Math.sin(tNorm * Math.PI);
        const rawScale =
          p.baseScale *
          (0.76 + tNorm * 1.75) *
          Math.max(0.01, envelope) *
          (0.84 + emissionStrength * 0.78);
        const scale = THREE.MathUtils.clamp(rawScale, 0.01, 54);

        dummy.position.set(x, curlY, z);
        dummy.rotation.set(p.seed + tNorm * 0.65, p.angle, tNorm * 0.45);
        dummy.scale.set(
          scale * (p.layer === 'outer_dust' ? 1.2 : 1.04),
          scale * (p.layer === 'outer_dust' ? 0.7 : 0.85),
          scale * (p.layer === 'outer_dust' ? 1.2 : 1.04),
        );
        dummy.updateMatrix();
        gMesh.setMatrixAt(i, dummy.matrix);

        // Multi-layered sunlit palette: bright white deluge steam -> warm fire-lit billows -> light-taupe outer dust
        if (p.layer === 'core_steam') {
          if (warmCoreTint && tNorm < 0.30) {
            colorTmp.setRGB(1.0, 0.89, 0.70); // warm fire-lit inner steam
          } else {
            const r = THREE.MathUtils.lerp(0.995, 0.95, tNorm);
            const g = THREE.MathUtils.lerp(0.995, 0.945, tNorm);
            const b = THREE.MathUtils.lerp(0.99, 0.935, tNorm);
            colorTmp.setRGB(r, g, b); // bright sunlit white deluge steam
          }
        } else if (p.layer === 'mid_billow') {
          if (warmCoreTint && tNorm < 0.22) {
            colorTmp.setRGB(0.99, 0.87, 0.69);
          } else {
            const r = THREE.MathUtils.lerp(0.97, 0.89, tNorm);
            const g = THREE.MathUtils.lerp(0.95, 0.85, tNorm);
            const b = THREE.MathUtils.lerp(0.92, 0.80, tNorm);
            colorTmp.setRGB(r, g, b); // warm cream billows
          }
        } else {
          const r = THREE.MathUtils.lerp(0.90, 0.80, tNorm);
          const g = THREE.MathUtils.lerp(0.85, 0.74, tNorm);
          const b = THREE.MathUtils.lerp(0.78, 0.66, tNorm);
          colorTmp.setRGB(r, g, b); // light-taupe Boca Chica dust skirt
        }
        gMesh.setColorAt(i, colorTmp);
      }

      gMesh.instanceMatrix.needsUpdate = true;
      if (gMesh.instanceColor) {
        gMesh.instanceColor.needsUpdate = true;
      }
    }

    // -------- B. 28-INSTANCE ASCENDING EXHAUST SMOKE COLUMN (LIFTOFF_ASCENT) --------
    const tMesh = trailMeshRef.current;
    if (tMesh) {
      const showTrail =
        visible &&
        liveSnap.phase === 'LIFTOFF_ASCENT' &&
        liveSnap.atmosphereFactor >= 0.35 &&
        liveSnap.booster.throttle > 0.2 &&
        liveSnap.booster.pos.y > 26;

      for (let i = 0; i < TRAIL_SMOKE_COUNT; i++) {
        if (!showTrail) {
          dummy.position.set(0, -600, 0);
          dummy.scale.setScalar(0.001);
          dummy.updateMatrix();
          tMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        const tp = trailParticles[i];
        const age = (tp.offsetFrac + t * 0.42) % 1;
        const maxColLen = Math.min(220, Math.max(20, liveSnap.booster.pos.y - 2));
        const dropY = 26 + age * maxColLen;
        const py = Math.max(4, liveSnap.booster.pos.y - dropY);

        const spread = 2.5 + age * 14.5 * (tp.driftSpeed * 0.35);
        const px = liveSnap.booster.pos.x + Math.cos(tp.driftAngle + age * 2.0) * spread;
        const pz = liveSnap.booster.pos.z + Math.sin(tp.driftAngle + age * 2.0) * spread;

        const env = Math.sin(age * Math.PI);
        const sc = (7.4 + age * 19.5) * Math.max(0.05, env);

        dummy.position.set(px, py, pz);
        dummy.rotation.set(tp.seed + age, tp.driftAngle, age * 0.5);
        dummy.scale.set(sc, sc * 0.88, sc);
        dummy.updateMatrix();
        tMesh.setMatrixAt(i, dummy.matrix);

        if (age < 0.2) {
          colorTmp.setRGB(1.0, 0.89, 0.72);
        } else {
          const r = THREE.MathUtils.lerp(0.965, 0.875, age);
          const g = THREE.MathUtils.lerp(0.953, 0.86, age);
          const b = THREE.MathUtils.lerp(0.928, 0.83, age);
          colorTmp.setRGB(r, g, b);
        }
        tMesh.setColorAt(i, colorTmp);
      }

      tMesh.instanceMatrix.needsUpdate = true;
      if (tMesh.instanceColor) {
        tMesh.instanceColor.needsUpdate = true;
      }
    }
  });

  const showAtmoSmoke = visible && snapshot.atmosphereFactor >= 0.35;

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

      {/* 68-instance Soft Fresnel-Feathered Billowing Ground Smoke & Deluge Steam */}
      <instancedMesh
        ref={groundMeshRef}
        visible={showAtmoSmoke}
        args={[undefined, undefined, GROUND_SMOKE_COUNT]}
        material={groundCloudMat}
        frustumCulled={false}
      >
        <sphereGeometry args={[0.5, 16, 12]} />
      </instancedMesh>

      {/* 28-instance Soft Fresnel-Feathered Ascending Smoke Column (Total = 96 <= 96) */}
      <instancedMesh
        ref={trailMeshRef}
        visible={showAtmoSmoke}
        args={[undefined, undefined, TRAIL_SMOKE_COUNT]}
        material={trailCloudMat}
        frustumCulled={false}
      >
        <sphereGeometry args={[0.5, 14, 10]} />
      </instancedMesh>
    </group>
  );
};

export default BoosterExhaustFX;
