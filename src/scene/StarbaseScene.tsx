import React, { Suspense, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Environment, Stars } from '@react-three/drei';
import * as THREE from 'three';
import type {
  CameraMode,
  InspectablePartId,
  SimSnapshot,
  VisualOptions,
} from '../sim/types';
import { StarbaseTerrain } from './StarbaseTerrain';
import { MechazillaTower } from './MechazillaTower';
import { SuperHeavyBooster } from './SuperHeavyBooster';
import { StarshipUpperStage } from './StarshipUpperStage';
import { GroundSmokePlume } from './ExhaustFX';
import { TelemetryOverlay3D } from './TelemetryOverlay3D';
import { CameraRig } from './CameraRig';
import { SceneAnnotations } from './SceneAnnotations';
import { getSeamlessNoiseTexture } from './noiseTexture';

export interface StarbaseSceneProps {
  snapshot: SimSnapshot;
  visuals: VisualOptions;
  cameraMode: CameraMode;
  onTick?: (delta: number) => void;
  onSelectPart?: (id: InspectablePartId) => void;
}

interface SimTickerProps {
  onTick?: (delta: number) => void;
}

const SimTicker: React.FC<SimTickerProps> = ({ onTick }) => {
  useFrame((_, delta) => {
    if (onTick) {
      onTick(Math.min(delta, 0.05));
    }
  });
  return null;
};

const SKY_DAY_BG = new THREE.Color('#5282b5');
const SKY_SPACE_BG = new THREE.Color('#000000');
const FOG_DAY_COLOR = new THREE.Color('#f0c294');
const SUN_DAY_COLOR = new THREE.Color('#ffd0a0');
const SUN_SPACE_COLOR = new THREE.Color('#ffffff');

const SKY_VERTEX_SHADER = `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vWorldPosition;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
    #include <logdepthbuf_vertex>
  }
`;

const SKY_FRAGMENT_SHADER = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uZenithColor;
  uniform vec3 uMidColor;
  uniform vec3 uHorizonColor;
  uniform float uAtmosphere;
  uniform float uTime;
  uniform sampler2D uNoiseTex;
  varying vec3 vWorldPosition;

  void main() {
    vec3 dir = normalize(vWorldPosition);
    float h = clamp(dir.y, -0.15, 1.0);

    // Authentic Texas Golden Hour gradient: warm golden-peach horizon -> cerulean mid -> cobalt zenith
    float lowMix = smoothstep(-0.02, 0.22, h);
    float highMix = smoothstep(0.16, 0.76, h);

    vec3 skyCol = mix(uHorizonColor, uMidColor, lowMix);
    skyCol = mix(skyCol, uZenithColor, highMix);

    // Warm Golden Hour solar scatter & corona toward low-angle sun (260, 115, 190)
    vec3 sunDir = normalize(vec3(260.0, 115.0, 190.0));
    float sunDot = max(dot(dir, sunDir), 0.0);
    float horizonBoost = 1.0 - smoothstep(0.0, 0.45, max(h, 0.0));
    skyCol += vec3(0.42, 0.24, 0.10) * pow(sunDot, 7.0) * (0.65 + 0.55 * horizonBoost) * uAtmosphere;
    skyCol += vec3(0.55, 0.38, 0.20) * pow(sunDot, 48.0) * uAtmosphere;

    // ===================== ULTRA-FAST HARDWARE-TEXTURED GOLDEN HOUR CLOUDS (3 fetches!) =====================
    float horizonCloudFade = smoothstep(0.02, 0.24, dir.y);
    if (horizonCloudFade > 0.001) {
      vec2 cloudUv = dir.xz / (max(dir.y, 0.04) + 0.14);
      vec2 windDrift = vec2(uTime * 0.0024, uTime * 0.0009);

      // Single hardware bilinear fetch gives macro FBM (R), fine FBM (G), and precomputed gradients (B, A)
      vec4 n1 = texture2D(uNoiseTex, cloudUv * 0.14 + windDrift);
      vec4 n2 = texture2D(uNoiseTex, cloudUv * 0.34 - windDrift * 0.7 + vec2(n1.r * 0.14, -n1.g * 0.10));

      // Layer 1: High wispy cirrus streaks
      vec4 cirrusSample = texture2D(uNoiseTex, cloudUv * vec2(0.16, 0.38) + windDrift * 1.4 + vec2(n1.r * 0.12, 0.0));
      float cirrusMask = smoothstep(0.55, 0.80, cirrusSample.r * 0.7 + cirrusSample.g * 0.3) * 0.38;

      // Layer 2: Scattered golden-lit coastal cumulus bands
      float cumVal = n1.r * 0.68 + n2.g * 0.32;
      float cumDensity = smoothstep(0.50, 0.78, cumVal);

      // Instant directional Golden Hour self-shadowing from precomputed gradient (B, A)
      vec2 grad = (n1.ba * 2.0 - 1.0);
      float selfShadow = clamp(dot(grad, normalize(sunDir.xz)) * 0.9 + 0.54, 0.0, 1.0);

      vec3 cloudShadowCol = vec3(0.427, 0.478, 0.580);
      vec3 cloudSunRimCol = vec3(1.0, 0.843, 0.639);
      float sunFacing = pow(sunDot, 2.2) * 0.55 + selfShadow * 0.62;
      vec3 cumCol = mix(cloudShadowCol, cloudSunRimCol, clamp(sunFacing, 0.0, 1.0));

      float silverLining = pow(sunDot, 6.0) * (1.0 - cumDensity * 0.48) * 0.58;
      cumCol += vec3(1.0, 0.76, 0.48) * silverLining;

      vec3 cirrusCol = mix(vec3(0.76, 0.78, 0.86), cloudSunRimCol, 0.55 + 0.45 * pow(sunDot, 1.8));
      cirrusCol += vec3(0.30, 0.18, 0.09) * pow(sunDot, 5.0);

      skyCol = mix(skyCol, cirrusCol, cirrusMask * horizonCloudFade * 0.70);
      skyCol = mix(skyCol, cumCol, cumDensity * horizonCloudFade * 0.84);
    }

    // Fade cleanly to pure cosmic black (#000000) as atmosphereFactor approaches 0
    vec3 finalCol = mix(vec3(0.0), skyCol, uAtmosphere);
    gl_FragColor = vec4(finalCol, uAtmosphere);
    #include <logdepthbuf_fragment>
  }
`;

const STRATOSPHERE_VEIL_FRAGMENT = `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uVeilOpacity;
  uniform float uTime;
  uniform float uReentry;
  varying vec3 vWorldPosition;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.5);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += a * valueNoise(p);
      p = rot * p * 2.05 + vec2(9.2, 17.4);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldPosition);

    // Curved luminous stratosphere limb band wrapping smoothly around the horizon
    float limbCore = exp(-pow((dir.y - 0.02) * 6.2, 2.0));
    float wideBand = 1.0 - smoothstep(0.0, 0.78, abs(dir.y));

    // Rushing high-altitude stratospheric cloud-deck & atmospheric shear haze
    vec2 stratUv = dir.xz / (abs(dir.y) + 0.24);
    float rush1 = fbm3(stratUv * 1.15 + vec2(uTime * 0.22, -uTime * 0.16));
    float rush2 = fbm3(stratUv * 2.6 + vec2(-uTime * 0.34, uTime * 0.26));
    float wispyDeck = smoothstep(0.32, 0.84, rush1 * 0.68 + rush2 * 0.32);

    // Standard high-altitude azure stratosphere limb palette
    vec3 deepStrat = vec3(0.05, 0.24, 0.58);
    vec3 azureLimb = vec3(0.24, 0.72, 0.98);
    vec3 brightHorizon = vec3(0.80, 0.93, 1.0);

    vec3 col = mix(deepStrat, azureLimb, wideBand);
    col = mix(col, brightHorizon, limbCore * (0.55 + 0.45 * wispyDeck));

    // During SHIP_REENTRY: subtle ionized orange-magenta upper-atmosphere scatter
    vec3 reentryWarm = mix(vec3(0.96, 0.42, 0.22), vec3(0.86, 0.24, 0.54), smoothstep(0.25, 0.85, rush1));
    col = mix(col, col * 0.45 + reentryWarm * 0.88, uReentry * (0.38 + 0.52 * limbCore));

    float alpha = (0.20 + wideBand * 0.34 + limbCore * 0.42 + wispyDeck * wideBand * 0.24) * uVeilOpacity;
    alpha = clamp(alpha, 0.0, 0.92);
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(col, alpha);
    #include <logdepthbuf_fragment>
  }
`;

interface DynamicAtmosphereProps {
  atmosphereFactor: number;
  isReentry: boolean;
}

const DynamicAtmosphere: React.FC<DynamicAtmosphereProps> = ({
  atmosphereFactor,
  isReentry,
}) => {
  const bgRef = useRef<THREE.Color>(null);
  const fogRef = useRef<THREE.FogExp2>(null);
  const skyMatRef = useRef<THREE.ShaderMaterial>(null);
  const veilMatRef = useRef<THREE.ShaderMaterial>(null);

  const atm = THREE.MathUtils.clamp(atmosphereFactor, 0, 1);
  const isSpaceWorld = atmosphereFactor < 0.35;
  // Dramatic stratosphere cloud-deck & limb breakthrough veil across atmosphereFactor ∈ [0.22, 0.62]
  const veilIntensity =
    atmosphereFactor > 0.22 && atmosphereFactor < 0.62
      ? Math.pow(
          Math.sin(((atmosphereFactor - 0.22) / (0.62 - 0.22)) * Math.PI),
          0.85,
        ) * 0.72
      : 0;

  const skyUniforms = useMemo(
    () => ({
      uZenithColor: { value: new THREE.Color('#1f4f8a') },
      uMidColor: { value: new THREE.Color('#6da0cc') },
      uHorizonColor: { value: new THREE.Color('#f4be8c') },
      uAtmosphere: { value: atm },
      uTime: { value: 0 },
      uNoiseTex: { value: getSeamlessNoiseTexture() },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const veilUniforms = useMemo(
    () => ({
      uVeilOpacity: { value: 0 },
      uTime: { value: 0 },
      uReentry: { value: 0 },
    }),
    [],
  );

  const currentBg = useMemo(
    () => (isSpaceWorld ? SKY_SPACE_BG.clone() : SKY_SPACE_BG.clone().lerp(SKY_DAY_BG, atm)),
    [atm, isSpaceWorld],
  );

  const currentFogColor = useMemo(
    () => (isSpaceWorld ? SKY_SPACE_BG.clone() : SKY_SPACE_BG.clone().lerp(FOG_DAY_COLOR, atm)),
    [atm, isSpaceWorld],
  );

  const sunColor = useMemo(
    () => (isSpaceWorld ? SUN_SPACE_COLOR.clone() : SUN_SPACE_COLOR.clone().lerp(SUN_DAY_COLOR, atm)),
    [atm, isSpaceWorld],
  );

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (bgRef.current) {
      bgRef.current.copy(currentBg);
    }
    if (fogRef.current) {
      fogRef.current.color.copy(currentFogColor);
      fogRef.current.density = isSpaceWorld ? 0 : atm * 0.00014;
    }
    if (skyMatRef.current) {
      skyMatRef.current.uniforms.uAtmosphere.value = isSpaceWorld ? 0 : atm;
      skyMatRef.current.uniforms.uTime.value = t;
    }
    if (veilMatRef.current) {
      veilMatRef.current.uniforms.uVeilOpacity.value = veilIntensity;
      veilMatRef.current.uniforms.uTime.value = t;
      veilMatRef.current.uniforms.uReentry.value = isReentry ? 1.0 : 0.0;
    }
  });

  // Texas Golden Hour sunlight in daylight (3.4) and crisp orbital sunlight in space (3.0)
  const keySunIntensity = isSpaceWorld ? 3.0 : THREE.MathUtils.lerp(3.1, 3.4, atm);
  const hemiIntensity = isSpaceWorld ? 0.26 : THREE.MathUtils.lerp(0.28, 0.95, atm);
  const rimIntensity = isSpaceWorld ? 0.55 : THREE.MathUtils.lerp(0.55, 0.75, atm);

  return (
    <>
      <color ref={bgRef} attach="background" args={[currentBg.getStyle()]} />
      <fogExp2
        ref={fogRef}
        attach="fog"
        args={[currentFogColor.getStyle(), isSpaceWorld ? 0 : atm * 0.00014]}
      />

      {/* Procedural Daylight Coastal Sky Dome (GROUND WORLD ONLY) */}
      {!isSpaceWorld && (
        <mesh frustumCulled={false} renderOrder={-10}>
          <sphereGeometry args={[14000, 40, 28]} />
          <shaderMaterial
            ref={skyMatRef}
            vertexShader={SKY_VERTEX_SHADER}
            fragmentShader={SKY_FRAGMENT_SHADER}
            uniforms={skyUniforms}
            side={THREE.BackSide}
            depthWrite={false}
            transparent
          />
        </mesh>
      )}

      {/* Dramatic Stratosphere Cloud-Deck & Limb Breakthrough Veil across atmosphereFactor ∈ [0.22, 0.62] */}
      {veilIntensity > 0.005 && (
        <mesh frustumCulled={false} renderOrder={-5}>
          <sphereGeometry args={[12000, 32, 24]} />
          <shaderMaterial
            ref={veilMatRef}
            vertexShader={SKY_VERTEX_SHADER}
            fragmentShader={STRATOSPHERE_VEIL_FRAGMENT}
            uniforms={veilUniforms}
            side={THREE.BackSide}
            depthWrite={false}
            transparent
          />
        </mesh>
      )}

      {/* Deep Space Starfield (SPACE WORLD ONLY — pure #000000 cosmos) */}
      {isSpaceWorld && (
        <Stars
          radius={9000}
          depth={2500}
          count={4500}
          factor={6.5}
          saturation={0.1}
          fade
          speed={0.25}
        />
      )}

      {/* Coastal Sky / Warm Sand Hemisphere Bounce Light / Orbital Earthshine */}
      <hemisphereLight
        args={[
          !isSpaceWorld ? '#8cb8e8' : '#a8d0ff',
          !isSpaceWorld ? '#a67c52' : '#1b4f8c',
          hemiIntensity,
        ]}
      />

      {/* Primary Texas Golden Hour Low-Angle Sun Directional Light */}
      <directionalLight
        position={[260, 115, 190]}
        intensity={keySunIntensity}
        color={sunColor}
      />

      {/* Cool-Warm Rim Directional Light for crisp 304L steel shadow-side edge definition */}
      <directionalLight
        position={[-200, 90, -180]}
        intensity={rimIntensity}
        color="#b8d4ff"
      />
    </>
  );
};

export const StarbaseScene: React.FC<StarbaseSceneProps> = ({
  snapshot,
  visuals,
  cameraMode,
  onTick,
  onSelectPart,
}) => {
  return (
    <Canvas
      dpr={[1, 1.1]}
      gl={{
        antialias: true,
        powerPreference: 'high-performance',
        logarithmicDepthBuffer: true,
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.08,
      }}
      camera={{ fov: 44, near: 0.8, far: 25000, position: [56, 72, 74] }}
      className="h-full w-full"
    >
      <Suspense fallback={null}>
        <Environment
          files="/assets/texas_golden_hour.hdr"
          resolution={128}
          background={false}
          environmentIntensity={1.15}
        />
      </Suspense>

      <DynamicAtmosphere
        atmosphereFactor={snapshot.atmosphereFactor}
        isReentry={snapshot.phase === 'SHIP_REENTRY'}
      />

      <StarbaseTerrain snapshot={snapshot} onSelectPart={onSelectPart} />
      <MechazillaTower
        snapshot={snapshot}
        visuals={visuals}
        onSelectPart={onSelectPart}
      />
      <SuperHeavyBooster
        snapshot={snapshot}
        visuals={visuals}
        onSelectPart={onSelectPart}
      />
      <StarshipUpperStage
        snapshot={snapshot}
        visuals={visuals}
        onSelectPart={onSelectPart}
      />
      <GroundSmokePlume snapshot={snapshot} visible={visuals.showExhaustFX} />
      <TelemetryOverlay3D snapshot={snapshot} visuals={visuals} />
      <SceneAnnotations
        snapshot={snapshot}
        visuals={visuals}
        onSelectPart={onSelectPart}
      />

      <SimTicker onTick={onTick} />
      <CameraRig snapshot={snapshot} cameraMode={cameraMode} />
    </Canvas>
  );
};

export default StarbaseScene;
