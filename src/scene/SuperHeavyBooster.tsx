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
import { BoosterExhaustFX } from './ExhaustFX';
import { getRealPBRTextures, getSteel304LTextures } from './pbrTextures';
import { usePartHighlight } from './usePartHighlight';

export interface SuperHeavyBoosterProps {
  snapshot: SimSnapshot;
  visuals: VisualOptions;
  focusedLivePart?: InspectablePartId | null;
  hoveredLivePart?: InspectablePartId | null;
  onSelectPart?: (id: InspectablePartId) => void;
  onHoverPart?: (part: InspectablePartId | null) => void;
}

const COM_Y = 26; // True Center of Mass height from booster bottom (m)
const R = SIM_CONSTANTS.BOOSTER_RADIUS; // 4.5 m

interface RaptorPos {
  x: number;
  z: number;
  ring: 'outer' | 'mid' | 'center';
}

/* ============================================================================
 * GLSL SHADERS FOR BOOSTER VFX:
 * 1. Soft Feathered Max-Q Airflow Vapor/Condensation Shader (zero hard lines)
 * 2. Soft Feathered Orange-Amber Boostback Entry Heating Shader
 * 3. Soft Feathered Radial Hot-Staging Plasma Vent Jet Shader
 * ========================================================================== */
const BOOSTER_GLSL_NOISE = /* glsl */ `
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
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * noise3D(p);
    p = p * 2.03 + vec3(11.3, 5.7, 17.1);
    a *= 0.5;
  }
  return v;
}
`;

const SHELL_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

void main() {
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const MAXQ_VAPOR_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform float uIntensity;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

${BOOSTER_GLSL_NOISE}

void main() {
  float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
  // Soft grazing-to-mid Fresnel feathering — never a hard solid white collar
  float fresnel = pow(clamp(ndotv, 0.0, 1.0), 1.75);

  float angle = vUv.x * 6.2831853;
  vec2 ring = vec2(cos(angle), sin(angle));

  // Fast downward-streaming aerodynamic condensation wisps
  float wisps = fbm3(vec3(ring * 3.8, vUv.y * 4.5 + uTime * 14.0));
  float streaks = smoothstep(0.36, 0.82, wisps);

  // Smooth fade-out at both top and bottom ends of the shell
  float axialFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.72, vUv.y);

  vec3 vaporColor = mix(vec3(0.88, 0.94, 1.05), vec3(1.15, 1.08, 0.96), streaks);
  float alpha = fresnel * axialFade * streaks * 0.28 * uIntensity;

  if (alpha < 0.004) discard;
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(vaporColor * alpha, alpha);
}
`;

const ENTRY_HEAT_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform float uIntensity;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

${BOOSTER_GLSL_NOISE}

void main() {
  float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
  float fresnel = pow(clamp(ndotv, 0.0, 1.0), 1.85);

  float angle = vUv.x * 6.2831853;
  vec2 ring = vec2(cos(angle), sin(angle));

  // Upward-rushing atmospheric re-entry fire noise past the aft skirt
  float fire = fbm3(vec3(ring * 2.8, vUv.y * 5.2 - uTime * 12.5));
  float detail = noise3D(vec3(ring * 5.5, vUv.y * 9.0 - uTime * 19.0));

  // Intense at aft bottom (vUv.y ~ 0.15), softly feathering upward to 0
  float bottomFade = smoothstep(0.0, 0.14, vUv.y);
  float topFade = smoothstep(1.0, 0.18, vUv.y + (fire - 0.5) * 0.35);
  float envelope = bottomFade * topFade;

  vec3 hotCore = vec3(2.2, 1.35, 0.45);
  vec3 orangeFlame = vec3(1.75, 0.62, 0.12);
  vec3 emberTail = vec3(1.1, 0.25, 0.04);

  float heat = clamp((1.0 - vUv.y) * 0.85 + (fire - 0.45) * 0.45, 0.0, 1.0);
  vec3 col = mix(emberTail, orangeFlame, smoothstep(0.1, 0.55, heat));
  col = mix(col, hotCore, smoothstep(0.55, 0.92, heat));

  float density = mix(0.45, 1.25, fire * 0.7 + detail * 0.3);
  float alpha = fresnel * envelope * density * 0.62 * uIntensity;

  if (alpha < 0.004) discard;
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

const HOTSTAGE_JET_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform float uGlow;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;

${BOOSTER_GLSL_NOISE}

void main() {
  float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
  float fresnel = pow(clamp(ndotv, 0.0, 1.0), 1.9);

  float angle = vUv.x * 6.2831853;
  float turb = fbm3(vec3(cos(angle) * 2.0, sin(angle) * 2.0, vUv.y * 5.0 + uTime * 22.0));

  float rootFade = smoothstep(1.0, 0.88, vUv.y);
  float tipFade = smoothstep(0.0, 0.52, vUv.y + (turb - 0.5) * 0.32);

  vec3 col = mix(vec3(1.7, 0.62, 0.14), vec3(2.4, 1.85, 1.15), smoothstep(0.25, 0.88, vUv.y));
  float alpha = fresnel * rootFade * tipFade * (0.65 + turb * 0.55) * uGlow * 0.85;

  if (alpha < 0.004) discard;
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

export const SuperHeavyBooster: React.FC<SuperHeavyBoosterProps> = ({
  snapshot,
  visuals,
  focusedLivePart = null,
  hoveredLivePart = null,
  onSelectPart,
  onHoverPart,
}) => {
  const { booster } = snapshot;
  const rcsPlumeRef = useRef<THREE.Group>(null);
  const rootPosRef = useRef<THREE.Group>(null);
  const comPivotRef = useRef<THREE.Group>(null);
  const fuelTanksRef = useRef<THREE.Group>(null);
  const hotStageRef = useRef<THREE.Group>(null);
  const gridFinsRef = useRef<THREE.Group>(null);
  const raptor33Ref = useRef<THREE.Group>(null);
  const steelTex = useMemo(() => getSteel304LTextures(), []);
  const metalPlateTex = useMemo(() => getRealPBRTextures('metal_plate_02', 3, 1.5), []);
  const finMetalTex = useMemo(() => getRealPBRTextures('metal_plate_02', 1.5, 1.5), []);
  const steelNormalScale = useMemo(() => new THREE.Vector2(0.45, 0.45), []);
  const metalNormalScale = useMemo(() => new THREE.Vector2(0.65, 0.65), []);

  // 20 aft hold-down clamp structural load pads matching the 20 OLM clamps
  const holdDownAngles = useMemo(() => {
    const arr: number[] = [];
    for (let i = 0; i < 20; i++) {
      arr.push((i / 20) * Math.PI * 2);
    }
    return arr;
  }, []);

  usePartHighlight(raptor33Ref, focusedLivePart === 'raptor33', hoveredLivePart === 'raptor33');
  usePartHighlight(hotStageRef, focusedLivePart === 'hotstage', hoveredLivePart === 'hotstage');
  usePartHighlight(gridFinsRef, focusedLivePart === 'gridfins', hoveredLivePart === 'gridfins');
  usePartHighlight(fuelTanksRef, focusedLivePart === 'fueltanks', hoveredLivePart === 'fueltanks');

  // Accurate 33-Raptor layout: 20 outer + 10 middle + 3 center gimbaling
  const raptors = useMemo<RaptorPos[]>(() => {
    const list: RaptorPos[] = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      list.push({ x: Math.cos(a) * 3.85, z: Math.sin(a) * 3.85, ring: 'outer' });
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.16;
      list.push({ x: Math.cos(a) * 2.45, z: Math.sin(a) * 2.45, ring: 'mid' });
    }
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      list.push({ x: Math.cos(a) * 1.02, z: Math.sin(a) * 1.02, ring: 'center' });
    }
    return list;
  }, []);

  // Circumferential weld seam rings along 304L stainless fuselage
  const weldRingsY = useMemo(() => {
    const ys: number[] = [];
    for (let y = 6; y <= 64; y += 5.8) {
      ys.push(y);
    }
    return ys;
  }, []);

  // 16 radial vent bays around the Hot-Staging Ring (y = 68..71m)
  const ventAngles = useMemo(() => {
    const arr: number[] = [];
    for (let i = 0; i < 16; i++) {
      arr.push((i / 16) * Math.PI * 2);
    }
    return arr;
  }, []);

  // 4 Titanium Waffle Grid Fins at 45° / 135° / 225° / 315°
  const gridFinAngles = useMemo(
    () => [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75],
    [],
  );

  // Custom GLSL Materials
  const maxQVaporMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SHELL_VERTEX_SHADER,
        fragmentShader: MAXQ_VAPOR_FRAGMENT,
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

  const entryHeatMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SHELL_VERTEX_SHADER,
        fragmentShader: ENTRY_HEAT_FRAGMENT,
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

  const hotStageJetMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SHELL_VERTEX_SHADER,
        fragmentShader: HOTSTAGE_JET_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uGlow: { value: 0 },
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
      maxQVaporMat.dispose();
      entryHeatMat.dispose();
      hotStageJetMat.dispose();
    };
  }, [maxQVaporMat, entryHeatMat, hotStageJetMat]);

  const showAscentFriction =
    visuals.showExhaustFX && snapshot.phase === 'MAX_Q_SPACE';
  const showEntryHeating =
    visuals.showExhaustFX &&
    snapshot.phase === 'BOOSTER_BOOSTBACK' &&
    snapshot.atmosphereFactor > 0.25 &&
    snapshot.atmosphereFactor < 0.92;

  const hotGlow = THREE.MathUtils.clamp(booster.hotStageGlow, 0, 1);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (showAscentFriction) {
      maxQVaporMat.uniforms.uTime.value = t;
      maxQVaporMat.uniforms.uIntensity.value = THREE.MathUtils.clamp(
        snapshot.atmosphereFactor * 1.4,
        0.2,
        1.0,
      );
    }
    if (showEntryHeating) {
      entryHeatMat.uniforms.uTime.value = t;
      // Smooth bell-curve intensity across 0.25..0.92 atmosphereFactor
      const norm = (snapshot.atmosphereFactor - 0.25) / (0.92 - 0.25);
      entryHeatMat.uniforms.uIntensity.value = Math.sin(
        THREE.MathUtils.clamp(norm, 0, 1) * Math.PI,
      );
    }
    if (hotGlow > 0.02) {
      hotStageJetMat.uniforms.uTime.value = t;
      hotStageJetMat.uniforms.uGlow.value = hotGlow;
    }
    if (rcsPlumeRef.current && snapshot.rcsVentIntensity > 0.02) {
      const pulse = 0.88 + Math.sin(t * 28) * 0.14;
      rcsPlumeRef.current.scale.set(pulse, 1, 0.92 + Math.cos(t * 22) * 0.1);
    }
    // Imperative 60-144 FPS transform sync directly from liveSnapshot (zero React stutter!)
    const live = getLiveSnapshot().booster;
    if (rootPosRef.current) {
      rootPosRef.current.position.set(live.pos.x, live.pos.y, live.pos.z);
    }
    if (comPivotRef.current) {
      comPivotRef.current.rotation.set(live.roll, 0, live.pitch);
    }
  });

  // Initialize frame-0 transform imperatively on mount / visibility toggle; useFrame owns 100% of updates
  useLayoutEffect(() => {
    const live = getLiveSnapshot().booster;
    if (rootPosRef.current) {
      rootPosRef.current.position.set(live.pos.x, live.pos.y, live.pos.z);
    }
    if (comPivotRef.current) {
      comPivotRef.current.rotation.set(live.roll, 0, live.pitch);
    }
  }, [booster.visible]);

  if (!booster.visible) return null;

  const showXRay = visuals.showXRay;
  const isWetSteel = (visuals.timeOfDay as string) === 'storm' && snapshot.atmosphereFactor > 0.5;
  const steelRoughness = isWetSteel ? 0.14 : 0.18;
  const steelClearcoat = isWetSteel ? 0.44 : 0.08;
  const steelClearcoatRoughness = isWetSteel ? 0.08 : 0.24;
  const fuelFrac = THREE.MathUtils.clamp(booster.fuelPct / 100, 0.03, 1);
  const loxLiquidH = 26 * fuelFrac;
  const ch4LiquidH = 22 * fuelFrac;
  const rcsIntensity = THREE.MathUtils.clamp(snapshot.rcsVentIntensity, 0, 1);
  // Surface LOX frost band visible in standby & early liftoff, smoothly sublimating during ascent
  const isCryoAscentPhase =
    !snapshot.hasLaunched ||
    snapshot.phase === 'PAD_IGNITION' ||
    snapshot.phase === 'LIFTOFF_ASCENT';
  const loxFrostAlpha =
    !showXRay && isCryoAscentPhase && fuelFrac > 0.08
      ? THREE.MathUtils.smoothstep(snapshot.atmosphereFactor, 0.56, 0.94) * fuelFrac
      : 0;

  return (
    <group ref={rootPosRef}>
      {/* CRITICAL CoM PIVOT: translate up to COM_Y, rotate around CoM, translate back down */}
      <group ref={comPivotRef} position={[0, COM_Y, 0]}>
        <group position={[0, -COM_Y, 0]}>
          {/* ===================== GLEAMING BRUSHED 304L STAINLESS FUSELAGE / FUEL TANKS (Clickable -> 'fueltanks') ===================== */}
          <group
            ref={fuelTanksRef}
            onClick={(e) => {
              e.stopPropagation();
              onSelectPart?.('fueltanks');
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              document.body.style.cursor = 'pointer';
              onHoverPart?.('fueltanks');
            }}
            onPointerOut={() => {
              document.body.style.cursor = 'auto';
              onHoverPart?.(null);
            }}
          >
            {/* Lower Thermal Section (y = 0..20m) */}
            <mesh position={[0, 10, 0]} castShadow={!showXRay} receiveShadow={!showXRay}>
              <cylinderGeometry args={[R, R, 20, 48]} />
              <meshPhysicalMaterial
                color="#adb8c4"
                map={steelTex?.map}
                normalMap={steelTex?.normalMap}
                normalScale={steelNormalScale}
                roughnessMap={steelTex?.roughnessMap}
                bumpMap={steelTex?.bumpMap}
                bumpScale={0.02}
                metalness={0.92}
                roughness={steelRoughness}
                clearcoat={steelClearcoat}
                clearcoatRoughness={steelClearcoatRoughness}
                anisotropy={0.58}
                envMapIntensity={1.55}
                transparent={showXRay}
                opacity={showXRay ? 0.2 : 1}
                depthWrite={!showXRay}
              />
            </mesh>

            {/* Mid-Upper Gleaming Brushed 304L Stainless Steel Hull (y = 20..68m) */}
            <mesh position={[0, 44, 0]} castShadow={!showXRay} receiveShadow={!showXRay}>
              <cylinderGeometry args={[R, R, 48, 48]} />
              <meshPhysicalMaterial
                color="#adb8c4"
                map={steelTex?.map}
                normalMap={steelTex?.normalMap}
                normalScale={steelNormalScale}
                roughnessMap={steelTex?.roughnessMap}
                bumpMap={steelTex?.bumpMap}
                bumpScale={0.02}
                metalness={0.92}
                roughness={steelRoughness}
                clearcoat={steelClearcoat}
                clearcoatRoughness={steelClearcoatRoughness}
                anisotropy={0.58}
                envMapIntensity={1.55}
                transparent={showXRay}
                opacity={showXRay ? 0.2 : 1}
                depthWrite={!showXRay}
              />
            </mesh>

            {/* Subtle Heat-Tempered Soot & Thermal Tint Band above Aft Engine Skirt (y = 2.6..6.2m) */}
            {!showXRay && (
              <group>
                <mesh position={[0, 3.6, 0]}>
                  <cylinderGeometry args={[R + 0.014, R + 0.014, 2.2, 40, 1, true]} />
                  <meshStandardMaterial
                    color="#3f3632"
                    metalness={0.52}
                    roughness={0.62}
                    transparent
                    opacity={0.42}
                    depthWrite={false}
                  />
                </mesh>
                <mesh position={[0, 5.4, 0]}>
                  <cylinderGeometry args={[R + 0.012, R + 0.012, 1.6, 40, 1, true]} />
                  <meshStandardMaterial
                    color="#6b594b"
                    metalness={0.64}
                    roughness={0.46}
                    transparent
                    opacity={0.2}
                    depthWrite={false}
                  />
                </mesh>
              </group>
            )}

            {/* Realistic Surface LOX Frost Band hugging LOX Tank Section (y = 7..30m, fades smoothly on ascent) */}
            {loxFrostAlpha > 0.01 && (
              <group>
                <mesh position={[0, 18.5, 0]}>
                  <cylinderGeometry args={[R + 0.016, R + 0.016, 17.5, 36, 1, true]} />
                  <meshStandardMaterial
                    color="#e4eef8"
                    metalness={0.04}
                    roughness={0.92}
                    transparent
                    opacity={0.18 * loxFrostAlpha}
                    depthWrite={false}
                  />
                </mesh>
                <mesh position={[0, 28.8, 0]}>
                  <cylinderGeometry args={[R + 0.015, R + 0.015, 3.2, 36, 1, true]} />
                  <meshStandardMaterial
                    color="#e4eef8"
                    metalness={0.04}
                    roughness={0.92}
                    transparent
                    opacity={0.08 * loxFrostAlpha}
                    depthWrite={false}
                  />
                </mesh>
                <mesh position={[0, 8.2, 0]}>
                  <cylinderGeometry args={[R + 0.015, R + 0.015, 3.2, 36, 1, true]} />
                  <meshStandardMaterial
                    color="#e4eef8"
                    metalness={0.04}
                    roughness={0.92}
                    transparent
                    opacity={0.08 * loxFrostAlpha}
                    depthWrite={false}
                  />
                </mesh>
              </group>
            )}
          </group>

          {/* Internal X-Ray Cutaway Propellant Tanks (LOX lower + CH4 upper) */}
          {showXRay && (
            <group>
              {/* Lower LOX Tank Outer Casing (y = 5..33m) */}
              <mesh position={[0, 19, 0]}>
                <cylinderGeometry args={[3.9, 3.9, 28, 28]} />
                <meshStandardMaterial
                  color="#38bdf8"
                  emissive="#0ea5e9"
                  emissiveIntensity={0.25}
                  transparent
                  opacity={0.14}
                  depthWrite={false}
                />
              </mesh>
              {/* Dynamic Liquid Oxygen (LOX) Column scaling with booster.fuelPct */}
              <mesh position={[0, 5 + loxLiquidH / 2, 0]}>
                <cylinderGeometry args={[3.72, 3.72, loxLiquidH, 28]} />
                <meshStandardMaterial
                  color="#38bdf8"
                  emissive="#38bdf8"
                  emissiveIntensity={0.75}
                  transparent
                  opacity={0.62}
                  depthWrite={false}
                />
              </mesh>

              {/* Common Bulkhead Dome Separator */}
              <mesh position={[0, 35, 0]}>
                <sphereGeometry args={[3.88, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.45]} />
                <meshStandardMaterial
                  color="#94a3b8"
                  metalness={0.7}
                  roughness={0.3}
                  transparent
                  opacity={0.55}
                  depthWrite={false}
                />
              </mesh>

              {/* Upper CH4 Tank Outer Casing (y = 37..61m) */}
              <mesh position={[0, 49, 0]}>
                <cylinderGeometry args={[3.9, 3.9, 24, 28]} />
                <meshStandardMaterial
                  color="#fbbf24"
                  emissive="#f59e0b"
                  emissiveIntensity={0.22}
                  transparent
                  opacity={0.14}
                  depthWrite={false}
                />
              </mesh>
              {/* Dynamic Liquid Methane (CH4) Column scaling with booster.fuelPct */}
              <mesh position={[0, 37 + ch4LiquidH / 2, 0]}>
                <cylinderGeometry args={[3.72, 3.72, ch4LiquidH, 28]} />
                <meshStandardMaterial
                  color="#fbbf24"
                  emissive="#fbbf24"
                  emissiveIntensity={0.72}
                  transparent
                  opacity={0.62}
                  depthWrite={false}
                />
              </mesh>

              {/* Central CH4 Transfer Downcomer Pipe through LOX Tank */}
              <mesh position={[0, 20, 0]}>
                <cylinderGeometry args={[0.38, 0.38, 34, 12]} />
                <meshStandardMaterial
                  color="#cbd5e1"
                  emissive="#38bdf8"
                  emissiveIntensity={0.3}
                  metalness={0.75}
                  roughness={0.25}
                />
              </mesh>
            </group>
          )}

          {/* Heat-Tempered Aft Engine Skirt Protective Collar & 20 Hold-Down Load Pads (Clickable -> 'raptor33') */}
          <group
            onClick={(e) => {
              e.stopPropagation();
              onSelectPart?.('raptor33');
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              document.body.style.cursor = 'pointer';
              onHoverPart?.('raptor33');
            }}
            onPointerOut={() => {
              document.body.style.cursor = 'auto';
              onHoverPart?.(null);
            }}
          >
            <mesh position={[0, 1.4, 0]} castShadow={!showXRay} receiveShadow={!showXRay}>
              <cylinderGeometry args={[R + 0.08, R + 0.14, 2.8, 44]} />
              <meshStandardMaterial
                color="#6a737f"
                map={metalPlateTex?.map}
                normalMap={metalPlateTex?.normalMap}
                normalScale={metalNormalScale}
                roughnessMap={metalPlateTex?.roughnessMap}
                aoMap={metalPlateTex?.aoMap}
                aoMapIntensity={0.65}
                metalness={0.78}
                roughness={0.42}
                envMapIntensity={1.15}
                transparent={showXRay}
                opacity={showXRay ? 0.28 : 1}
                depthWrite={!showXRay}
              />
            </mesh>
            {/* Beveled Lower Thrust-Structure Rim & Upper Skirt Transition Lip */}
            <mesh position={[0, 0.08, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[R + 0.14, 0.09, 8, 44]} />
              <meshStandardMaterial
                color="#4d5561"
                metalness={0.82}
                roughness={0.34}
                transparent={showXRay}
                opacity={showXRay ? 0.25 : 1}
                depthWrite={!showXRay}
              />
            </mesh>
            <mesh position={[0, 2.82, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[R + 0.08, 0.055, 8, 44]} />
              <meshStandardMaterial
                color="#7c8794"
                metalness={0.84}
                roughness={0.3}
                transparent={showXRay}
                opacity={showXRay ? 0.25 : 1}
                depthWrite={!showXRay}
              />
            </mesh>
            {/* 20 Machined Aft Hold-Down Load Pads matching the 20 OLM Clamps */}
            {!showXRay &&
              holdDownAngles.map((ang, i) => (
                <mesh
                  key={`hd-pad-${i}`}
                  position={[Math.cos(ang) * (R + 0.16), 0.72, Math.sin(ang) * (R + 0.16)]}
                  rotation={[0, -ang, 0]}
                >
                  <boxGeometry args={[0.14, 0.85, 0.34]} />
                  <meshStandardMaterial
                    color="#444c57"
                    metalness={0.82}
                    roughness={0.36}
                  />
                </mesh>
              ))}
          </group>

          {/* Subtle Circumferential Stainless Steel Weld Seam Rings */}
          {weldRingsY.map((wy, idx) => (
            <mesh key={idx} position={[0, wy, 0]} rotation={[Math.PI / 2, 0, 0]}>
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

          {/* 2 Prominent 3D Aerodynamic Raceway Chines & COPV/LOX Shrouds along ±X */}
          {([-1, 1] as const).map((side) => (
            <group key={side} position={[side * (R + 0.14), 0, 0]}>
              {/* Base dark thermal-blanket flange hugging hull */}
              <mesh position={[-side * 0.06, 34, 0]}>
                <boxGeometry args={[0.16, 61.2, 1.04]} />
                <meshStandardMaterial
                  color="#1f252e"
                  metalness={0.28}
                  roughness={0.78}
                  transparent={showXRay}
                  opacity={showXRay ? 0.2 : 1}
                  depthWrite={!showXRay}
                />
              </mesh>
              {/* Main brushed 304L stainless aerodynamic raceway spine */}
              <mesh position={[side * 0.12, 34, 0]} castShadow={!showXRay}>
                <boxGeometry args={[0.42, 60, 0.74]} />
                <meshPhysicalMaterial
                  color="#98a3b0"
                  map={steelTex?.map}
                  normalMap={steelTex?.normalMap}
                  normalScale={steelNormalScale}
                  roughnessMap={steelTex?.roughnessMap}
                  bumpMap={steelTex?.bumpMap}
                  bumpScale={0.018}
                  metalness={0.92}
                  roughness={isWetSteel ? 0.16 : 0.2}
                  clearcoat={steelClearcoat}
                  clearcoatRoughness={steelClearcoatRoughness}
                  anisotropy={0.52}
                  envMapIntensity={1.5}
                  transparent={showXRay}
                  opacity={showXRay ? 0.25 : 1}
                  depthWrite={!showXRay}
                />
              </mesh>
              {/* Outer chamfered COPV/cable conduit ridge */}
              <mesh position={[side * 0.34, 34, 0]} castShadow={!showXRay}>
                <boxGeometry args={[0.16, 58.6, 0.44]} />
                <meshStandardMaterial
                  color="#98a3b0"
                  map={steelTex?.map}
                  normalMap={steelTex?.normalMap}
                  normalScale={steelNormalScale}
                  roughnessMap={steelTex?.roughnessMap}
                  metalness={0.92}
                  roughness={0.22}
                  envMapIntensity={1.1}
                  transparent={showXRay}
                  opacity={showXRay ? 0.22 : 1}
                  depthWrite={!showXRay}
                />
              </mesh>
              {/* Sleek Multi-Segment Sculpted Aerodynamic Top & Bottom Fairing Caps */}
              <mesh position={[side * 0.1, 64.55, 0]} scale={[0.72, 1, 1.0]} castShadow={!showXRay}>
                <cylinderGeometry args={[0.24, 0.42, 1.15, 16]} />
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
              <mesh position={[side * 0.04, 65.5, 0]} scale={[0.68, 1, 1.0]} castShadow={!showXRay}>
                <cylinderGeometry args={[0.04, 0.24, 0.85, 16]} />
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
              <mesh position={[side * 0.1, 3.45, 0]} scale={[0.72, 1, 1.0]} castShadow={!showXRay}>
                <cylinderGeometry args={[0.42, 0.24, 1.15, 16]} />
                <meshStandardMaterial
                  color="#8c97a4"
                  metalness={0.9}
                  roughness={0.24}
                  transparent={showXRay}
                  opacity={showXRay ? 0.22 : 1}
                  depthWrite={!showXRay}
                />
              </mesh>
              <mesh position={[side * 0.04, 2.5, 0]} scale={[0.68, 1, 1.0]} castShadow={!showXRay}>
                <cylinderGeometry args={[0.24, 0.04, 0.85, 16]} />
                <meshStandardMaterial
                  color="#7c8794"
                  metalness={0.88}
                  roughness={0.28}
                  transparent={showXRay}
                  opacity={showXRay ? 0.22 : 1}
                  depthWrite={!showXRay}
                />
              </mesh>
              {/* Pressure-Relief Vent Louvers & Cryo Purge Ports along Upper Tank Raceway */}
              {!showXRay &&
                [35.2, 57.5, 62.6].map((vy) => (
                  <group key={`vent-${side}-${vy}`} position={[side * 0.42, vy, 0]}>
                    <mesh>
                      <boxGeometry args={[0.08, 0.92, 0.34]} />
                      <meshStandardMaterial color="#1b2028" metalness={0.62} roughness={0.5} />
                    </mesh>
                    {[-0.26, 0, 0.26].map((ly) => (
                      <mesh key={ly} position={[side * 0.03, ly, 0]}>
                        <boxGeometry args={[0.05, 0.07, 0.28]} />
                        <meshStandardMaterial color="#9aa6b4" metalness={0.86} roughness={0.28} />
                      </mesh>
                    ))}
                  </group>
                ))}
              {/* Machined structural clamping brackets along raceway */}
              {[8, 14, 20, 26, 32, 38, 44, 50, 56, 62].map((by) => (
                <mesh key={`br-${side}-${by}`} position={[side * 0.16, by, 0]}>
                  <boxGeometry args={[0.56, 0.32, 0.92]} />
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
          ))}

          {/* Sideways RCS vent cones removed for clean photoreal hull */}

          {/* ===================== VENTED SILVER-TITANIUM HOT-STAGING RING (y = 68..71m) ===================== */}
          <group
            ref={hotStageRef}
            position={[0, 68, 0]}
            onClick={(e) => {
              e.stopPropagation();
              onSelectPart?.('hotstage');
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              document.body.style.cursor = 'pointer';
              onHoverPart?.('hotstage');
            }}
            onPointerOut={() => {
              document.body.style.cursor = 'auto';
              onHoverPart?.(null);
            }}
          >
            {/* Lower Reinforced Steel Flange Ring */}
            <mesh position={[0, 0.35, 0]} castShadow receiveShadow>
              <cylinderGeometry args={[R + 0.06, R + 0.08, 0.7, 44]} />
              <meshStandardMaterial
                color="#8c97a4"
                map={metalPlateTex?.map}
                normalMap={metalPlateTex?.normalMap}
                normalScale={metalNormalScale}
                roughnessMap={metalPlateTex?.roughnessMap}
                aoMap={metalPlateTex?.aoMap}
                aoMapIntensity={0.7}
                metalness={0.82}
                roughness={0.36}
                envMapIntensity={1.2}
              />
            </mesh>
            <mesh position={[0, 0.72, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[R + 0.08, 0.055, 8, 44]} />
              <meshStandardMaterial color="#b4bec9" metalness={0.86} roughness={0.28} />
            </mesh>

            {/* Internal Curved Thermal Blast-Deflector Dome & Concentric Stiffening Ribs */}
            <mesh position={[0, 1.05, 0]}>
              <sphereGeometry args={[R * 0.91, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.4]} />
              <meshStandardMaterial
                color="#4d5764"
                map={metalPlateTex?.map}
                normalMap={metalPlateTex?.normalMap}
                normalScale={metalNormalScale}
                roughnessMap={metalPlateTex?.roughnessMap}
                emissive="#ff7a2e"
                emissiveIntensity={hotGlow * 2.8}
                metalness={0.76}
                roughness={0.42}
                toneMapped={false}
              />
            </mesh>
            {[0.45, 0.72].map((f, rIdx) => (
              <mesh
                key={`dome-rib-${rIdx}`}
                position={[0, 1.05 + Math.cos(f * Math.PI * 0.38) * (R * 0.91), 0]}
                rotation={[Math.PI / 2, 0, 0]}
              >
                <torusGeometry args={[Math.sin(f * Math.PI * 0.38) * (R * 0.915), 0.05, 8, 32]} />
                <meshStandardMaterial
                  color="#7a8592"
                  emissive="#ff6b20"
                  emissiveIntensity={hotGlow * 1.4}
                  metalness={0.82}
                  roughness={0.34}
                />
              </mesh>
            ))}

            {/* 16 Vertical Reinforced Truss Struts + Diagonal Shear Braces */}
            {ventAngles.map((angle, idx) => {
              const nextAngle = ventAngles[(idx + 1) % ventAngles.length];
              const midAngle = (angle + nextAngle) * 0.5;
              const tiltDir = idx % 2 === 0 ? 1 : -1;
              return (
                <group key={idx}>
                  <mesh
                    position={[Math.cos(angle) * (R - 0.08), 1.55, Math.sin(angle) * (R - 0.08)]}
                    rotation={[0, -angle, 0]}
                    castShadow
                  >
                    <boxGeometry args={[0.34, 2.2, 0.34]} />
                    <meshStandardMaterial
                      color="#98a4b1"
                      map={finMetalTex?.map}
                      normalMap={finMetalTex?.normalMap}
                      normalScale={metalNormalScale}
                      roughnessMap={finMetalTex?.roughnessMap}
                      metalness={0.82}
                      roughness={0.34}
                    />
                  </mesh>
                  {/* Machined Gusset Foot & Crown Flanges on Each Strut */}
                  <mesh
                    position={[Math.cos(angle) * (R - 0.06), 0.82, Math.sin(angle) * (R - 0.06)]}
                    rotation={[0, -angle, 0]}
                  >
                    <boxGeometry args={[0.42, 0.22, 0.46]} />
                    <meshStandardMaterial color="#67727f" metalness={0.82} roughness={0.34} />
                  </mesh>
                  {/* Angled Diagonal K-Truss Shear Brace */}
                  <mesh
                    position={[
                      Math.cos(midAngle) * (R - 0.12),
                      1.55,
                      Math.sin(midAngle) * (R - 0.12),
                    ]}
                    rotation={[0, -midAngle, 0]}
                  >
                    <group rotation={[tiltDir * 0.54, 0, 0]}>
                      <mesh>
                        <boxGeometry args={[0.16, 2.42, 0.16]} />
                        <meshStandardMaterial
                          color="#7b8794"
                          metalness={0.8}
                          roughness={0.36}
                        />
                      </mesh>
                    </group>
                  </mesh>
                </group>
              );
            })}

            {/* Upper Mating Ring & Flange Lip (y = 71m exact) */}
            <mesh position={[0, 2.8, 0]} castShadow receiveShadow>
              <cylinderGeometry args={[R + 0.04, R + 0.06, 0.42, 44]} />
              <meshStandardMaterial
                color="#a4b0bc"
                map={metalPlateTex?.map}
                normalMap={metalPlateTex?.normalMap}
                normalScale={metalNormalScale}
                roughnessMap={metalPlateTex?.roughnessMap}
                aoMap={metalPlateTex?.aoMap}
                aoMapIntensity={0.65}
                metalness={0.84}
                roughness={0.34}
              />
            </mesh>
            <mesh position={[0, 2.58, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[R + 0.06, 0.05, 8, 44]} />
              <meshStandardMaterial color="#c0cad4" metalness={0.86} roughness={0.28} />
            </mesh>

            {/* Soft GLSL Radial Hot-Staging Plasma Vent Jets */}
            {hotGlow > 0.02 && (
              <group position={[0, 1.55, 0]}>
                <mesh material={hotStageJetMat}>
                  <cylinderGeometry args={[R + 0.15, R + 0.15, 2.1, 32, 8, true]} />
                </mesh>

                {ventAngles.map((angle, idx) => (
                  <mesh
                    key={`jet-${idx}`}
                    position={[
                      Math.cos(angle) * (R + 2.4 * hotGlow),
                      0,
                      Math.sin(angle) * (R + 2.4 * hotGlow),
                    ]}
                    rotation={[0, -angle, Math.PI / 2]}
                    material={hotStageJetMat}
                  >
                    <cylinderGeometry
                      args={[0.42, 1.05, 5.2 * hotGlow + 1.1, 12, 8, true]}
                    />
                  </mesh>
                ))}
              </group>
            )}
          </group>

          {/* ===================== 4 DARK TITANIUM WAFFLE GRID FINS (y = 66.5m, Clickable -> 'gridfins') ===================== */}
          <group
            ref={gridFinsRef}
            position={[0, SIM_CONSTANTS.GRID_FIN_LOCAL_Y, 0]}
            onClick={(e) => {
              e.stopPropagation();
              onSelectPart?.('gridfins');
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              document.body.style.cursor = 'pointer';
              onHoverPart?.('gridfins');
            }}
            onPointerOut={() => {
              document.body.style.cursor = 'auto';
              onHoverPart?.(null);
            }}
          >
            {gridFinAngles.map((angle, idx) => (
              <group key={idx} rotation={[0, angle, 0]}>
                {/* Sculpted Aerodynamic Grid-Fin Rotary Actuator Housing & Bolted Root Collar */}
                <mesh position={[R + 0.28, 0, 0]} castShadow>
                  <boxGeometry args={[0.92, 1.38, 1.24]} />
                  <meshStandardMaterial
                    color="#313842"
                    map={finMetalTex?.map}
                    normalMap={finMetalTex?.normalMap}
                    normalScale={metalNormalScale}
                    roughnessMap={finMetalTex?.roughnessMap}
                    aoMap={finMetalTex?.aoMap}
                    aoMapIntensity={0.7}
                    metalness={0.82}
                    roughness={0.38}
                    envMapIntensity={1.15}
                  />
                </mesh>
                {/* Upper & Lower Tapered Actuator Shroud Fairings */}
                <mesh position={[R + 0.18, 0.92, 0]} scale={[0.72, 1, 1.0]}>
                  <cylinderGeometry args={[0.25, 0.56, 0.55, 12]} />
                  <meshStandardMaterial color="#424a56" metalness={0.84} roughness={0.34} />
                </mesh>
                <mesh position={[R + 0.18, -0.92, 0]} scale={[0.72, 1, 1.0]}>
                  <cylinderGeometry args={[0.56, 0.25, 0.55, 12]} />
                  <meshStandardMaterial color="#424a56" metalness={0.84} roughness={0.34} />
                </mesh>
                {/* Machined Rotary Drive Shaft Collar */}
                <mesh position={[R + 0.78, 0, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
                  <cylinderGeometry args={[0.38, 0.44, 0.42, 16]} />
                  <meshStandardMaterial color="#677280" metalness={0.88} roughness={0.28} />
                </mesh>

                {/* Open-Frame Forged Steel Waffle Grid Fin (true hollow aerodynamic waffle cells!) */}
                <group
                  position={[R + 0.92, 0, 0]}
                  rotation={[booster.gridFinAngle * (idx % 2 === 0 ? 1 : -1), 0, 0]}
                >
                  {/* Root & Tip Perimeter Beams */}
                  <mesh position={[0.16, 0, 0]} castShadow>
                    <boxGeometry args={[0.24, 0.46, 3.16]} />
                    <meshStandardMaterial
                      color="#3a424d"
                      map={finMetalTex?.map}
                      normalMap={finMetalTex?.normalMap}
                      normalScale={metalNormalScale}
                      roughnessMap={finMetalTex?.roughnessMap}
                      metalness={0.86}
                      roughness={0.34}
                      emissive="#ff7b24"
                      emissiveIntensity={showEntryHeating ? 0.55 : 0}
                    />
                  </mesh>
                  <mesh position={[4.42, 0, 0]} castShadow>
                    <boxGeometry args={[0.22, 0.46, 3.16]} />
                    <meshStandardMaterial
                      color="#3a424d"
                      map={finMetalTex?.map}
                      normalMap={finMetalTex?.normalMap}
                      normalScale={metalNormalScale}
                      roughnessMap={finMetalTex?.roughnessMap}
                      metalness={0.86}
                      roughness={0.34}
                      emissive="#ff7b24"
                      emissiveIntensity={showEntryHeating ? 0.75 : 0}
                    />
                  </mesh>
                  {/* Leading & Trailing Side Perimeter Rails */}
                  {([-1.52, 1.52] as const).map((sz) => (
                    <mesh key={`rail-${sz}`} position={[2.29, 0, sz]} castShadow>
                      <boxGeometry args={[4.46, 0.46, 0.2]} />
                      <meshStandardMaterial
                        color="#3d4550"
                        map={finMetalTex?.map}
                        normalMap={finMetalTex?.normalMap}
                        normalScale={metalNormalScale}
                        roughnessMap={finMetalTex?.roughnessMap}
                        metalness={0.86}
                        roughness={0.34}
                        emissive="#ff7b24"
                        emissiveIntensity={showEntryHeating ? 0.65 : 0}
                      />
                    </mesh>
                  ))}
                  {/* 5 Longitudinal Waffle Blades */}
                  {[-1.02, -0.51, 0, 0.51, 1.02].map((wz) => (
                    <mesh key={`wz-${wz}`} position={[2.29, 0, wz]} castShadow>
                      <boxGeometry args={[4.14, 0.42, 0.085]} />
                      <meshStandardMaterial
                        color="#4a5360"
                        metalness={0.86}
                        roughness={0.32}
                        envMapIntensity={1.2}
                        emissive="#ff7b24"
                        emissiveIntensity={showEntryHeating ? 0.55 : 0}
                      />
                    </mesh>
                  ))}
                  {/* 6 Transverse Waffle Blades */}
                  {[0.76, 1.37, 1.98, 2.59, 3.2, 3.81].map((wx) => (
                    <mesh key={`wx-${wx}`} position={[wx, 0, 0]} castShadow>
                      <boxGeometry args={[0.085, 0.42, 2.94]} />
                      <meshStandardMaterial
                        color="#4a5360"
                        metalness={0.86}
                        roughness={0.32}
                        envMapIntensity={1.2}
                        emissive="#ff7b24"
                        emissiveIntensity={showEntryHeating ? 0.55 : 0}
                      />
                    </mesh>
                  ))}
                </group>
              </group>
            ))}
          </group>

          {/* ===================== 2 REINFORCED FORGED CATCH PINS (y = 61.5m, ±5.35m along Z) ===================== */}
          {([-1, 1] as const).map((side) => (
            <group
              key={side}
              position={[0, SIM_CONSTANTS.CATCH_PIN_LOCAL_Y, side * R]}
            >
              {/* Forged Structural Load-Spreader Gusset Plate bolted flush to forward tank ring */}
              <mesh position={[0, 0, -side * 0.04]} castShadow>
                <boxGeometry args={[1.65, 2.35, 0.24]} />
                <meshStandardMaterial
                  color="#64707d"
                  map={finMetalTex?.map}
                  normalMap={finMetalTex?.normalMap}
                  normalScale={metalNormalScale}
                  roughnessMap={finMetalTex?.roughnessMap}
                  metalness={0.84}
                  roughness={0.34}
                />
              </mesh>
              {/* Upper & Lower Vertical Load-Transfer Shear Gusset Ribs */}
              {([-1, 1] as const).map((vDir) => (
                <mesh
                  key={`gusset-${side}-${vDir}`}
                  position={[0, vDir * 0.85, side * 0.16]}
                  rotation={[vDir * side * 0.42, 0, 0]}
                  castShadow
                >
                  <boxGeometry args={[0.32, 0.92, 0.44]} />
                  <meshStandardMaterial color="#75818f" metalness={0.84} roughness={0.3} />
                </mesh>
              ))}
              {/* Machined Bolted Structural Root Boss Collar (z = ±4.5m -> ±4.9m) */}
              <mesh position={[0, 0, side * 0.22]} rotation={[Math.PI / 2, 0, 0]} castShadow>
                <cylinderGeometry args={[0.62, 0.8, 0.5, 20]} />
                <meshStandardMaterial color="#7b8794" metalness={0.84} roughness={0.28} />
              </mesh>
              <mesh position={[0, 0, side * 0.46]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.52, 0.055, 8, 20]} />
                <meshStandardMaterial color="#9aa6b4" metalness={0.88} roughness={0.24} />
              </mesh>
              {/* Load-bearing machined stainless catch pin shaft reaching ±5.35m */}
              <mesh position={[0, 0, side * 0.62]} rotation={[Math.PI / 2, 0, 0]} castShadow>
                <cylinderGeometry args={[0.42, 0.45, 0.85, 20]} />
                <meshStandardMaterial color="#e6edf3" metalness={0.9} roughness={0.18} />
              </mesh>
              {/* Chamfered hardened bronze-titanium wear bushing end cap at ±5.35m */}
              <mesh position={[0, 0, side * 0.85]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.49, 0.44, 0.16, 20]} />
                <meshStandardMaterial color="#d98c2b" metalness={0.84} roughness={0.24} />
              </mesh>
              <mesh position={[0, 0, side * 0.94]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.38, 0.48, 0.05, 20]} />
                <meshStandardMaterial color="#b9721e" metalness={0.84} roughness={0.26} />
              </mesh>
            </group>
          ))}

          {/* ===================== 33 SCULPTED RAPTOR BELLS & THRUST PUCK (Clickable -> 'raptor33') ===================== */}
          <group
            ref={raptor33Ref}
            position={[0, 0, 0]}
            onClick={(e) => {
              e.stopPropagation();
              onSelectPart?.('raptor33');
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              document.body.style.cursor = 'pointer';
              onHoverPart?.('raptor33');
            }}
            onPointerOut={() => {
              document.body.style.cursor = 'auto';
              onHoverPart?.(null);
            }}
          >
            {/* Aft Engine Bulkhead Thermal Shield & Concentric Thrust-Puck Baffle Rings */}
            <mesh position={[0, 0.15, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <circleGeometry args={[R - 0.05, 36]} />
              <meshStandardMaterial
                color="#262d36"
                map={metalPlateTex?.map}
                roughnessMap={metalPlateTex?.roughnessMap}
                metalness={0.74}
                roughness={0.44}
              />
            </mesh>
            {[1.65, 3.18].map((ringR, rIdx) => (
              <mesh key={`puck-ring-${rIdx}`} position={[0, 0.1, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[ringR, 0.075, 8, 32]} />
                <meshStandardMaterial color="#4a5360" metalness={0.84} roughness={0.34} />
              </mesh>
            ))}

            {raptors.map((eng, idx) => {
              const isCenter = eng.ring === 'center';
              const isInner13 = eng.ring === 'center' || eng.ring === 'mid';
              const isLit =
                booster.activeEngines >= 20 ||
                (booster.activeEngines >= 10 && eng.ring !== 'outer') ||
                (booster.activeEngines > 0 && isCenter);

              const highlightInner = showXRay && isInner13;

              return (
                <group
                  key={idx}
                  position={[eng.x, -0.45, eng.z]}
                  rotation={
                    isCenter ? [booster.gimbalRoll, 0, booster.gimbalPitch] : [0, 0, 0]
                  }
                >
                  {/* Regenerative-Cooled Inconel Nozzle Bell */}
                  <mesh castShadow>
                    <cylinderGeometry args={[0.28, 0.52, 1.15, 16, 1, true]} />
                    <meshStandardMaterial
                      color={highlightInner ? '#e0f2fe' : '#584b5c'}
                      emissive={highlightInner ? '#38bdf8' : '#000000'}
                      emissiveIntensity={highlightInner ? 0.9 : 0}
                      metalness={0.92}
                      roughness={0.24}
                      envMapIntensity={1.4}
                      side={THREE.DoubleSide}
                    />
                  </mesh>
                  {/* Upper Turbopump & Powerhead Manifold Shroud */}
                  <mesh position={[0, 0.54, 0]}>
                    <cylinderGeometry args={[0.35, 0.31, 0.28, 12]} />
                    <meshStandardMaterial
                      color={highlightInner ? '#7dd3fc' : '#353442'}
                      emissive={highlightInner ? '#38bdf8' : '#000000'}
                      emissiveIntensity={highlightInner ? 0.5 : 0}
                      metalness={0.86}
                      roughness={0.32}
                      envMapIntensity={1.25}
                    />
                  </mesh>
                  {/* Twin External Turbopump Downcomer Feedline Elbows */}
                  <mesh position={[0.27, 0.38, 0]}>
                    <cylinderGeometry args={[0.055, 0.055, 0.34, 8]} />
                    <meshStandardMaterial color="#8f9aa8" metalness={0.9} roughness={0.24} />
                  </mesh>
                  <mesh position={[-0.27, 0.38, 0]}>
                    <cylinderGeometry args={[0.055, 0.055, 0.34, 8]} />
                    <meshStandardMaterial color="#b07348" metalness={0.9} roughness={0.24} />
                  </mesh>
                  {/* Heat-Tempered Copper-Bronze Regenerative Cooling Manifold Collar */}
                  <mesh position={[0, 0.32, 0]}>
                    <cylinderGeometry args={[0.32, 0.37, 0.22, 14]} />
                    <meshStandardMaterial
                      color={highlightInner ? '#bae6fd' : '#cc7d46'}
                      emissive={highlightInner ? '#38bdf8' : '#000000'}
                      emissiveIntensity={highlightInner ? 0.7 : 0}
                      metalness={0.92}
                      roughness={0.22}
                      envMapIntensity={1.45}
                    />
                  </mesh>
                  {/* 3 External Machined Regenerative-Cooling Reinforcement Bands (Copper -> Gunmetal-Blue -> Violet) */}
                  <mesh position={[0, 0.06, 0]} rotation={[Math.PI / 2, 0, 0]}>
                    <torusGeometry args={[0.39, 0.028, 6, 16]} />
                    <meshStandardMaterial
                      color={highlightInner ? '#bae6fd' : '#a86c4d'}
                      metalness={0.9}
                      roughness={0.24}
                      envMapIntensity={1.35}
                    />
                  </mesh>
                  <mesh position={[0, -0.24, 0]} rotation={[Math.PI / 2, 0, 0]}>
                    <torusGeometry args={[0.455, 0.026, 6, 16]} />
                    <meshStandardMaterial
                      color={highlightInner ? '#bae6fd' : '#586985'}
                      metalness={0.91}
                      roughness={0.25}
                      envMapIntensity={1.35}
                    />
                  </mesh>
                  {/* Heat-Tempered Blue-Violet Nozzle Exit Stiffening Rim */}
                  <mesh position={[0, -0.56, 0]} rotation={[Math.PI / 2, 0, 0]}>
                    <torusGeometry args={[0.52, 0.024, 6, 16]} />
                    <meshStandardMaterial
                      color={highlightInner ? '#e0f2fe' : '#65516c'}
                      metalness={0.92}
                      roughness={0.24}
                      envMapIntensity={1.4}
                    />
                  </mesh>
                  {isLit && booster.throttle > 0.02 && (
                    <mesh position={[0, -0.35, 0]} rotation={[Math.PI / 2, 0, 0]}>
                      <circleGeometry args={[0.42, 12]} />
                      <meshBasicMaterial color={[2.8, 2.5, 3.2]} toneMapped={false} />
                    </mesh>
                  )}
                </group>
              );
            })}
          </group>

          {/* ===================== MAX-Q SOFT FEATHERED GLSL AIRFLOW VAPOR ===================== */}
          {showAscentFriction && (
            <mesh position={[0, 38, 0]} material={maxQVaporMat} frustumCulled={false}>
              <cylinderGeometry args={[R + 0.55, R + 0.85, 58, 32, 16, true]} />
            </mesh>
          )}

          {/* ===================== BOOSTER BOOSTBACK GLSL ENTRY HEATING ENVELOPE ===================== */}
          {showEntryHeating && (
            <group>
              {/* Soft GLSL glowing orange-amber entry heating envelope around aft skirt */}
              <mesh position={[0, 14, 0]} material={entryHeatMat} frustumCulled={false}>
                <cylinderGeometry args={[R + 1.1, R + 0.45, 32, 32, 20, true]} />
              </mesh>

              {/* Soft aft bow-shock glow under the 33 Raptor skirt */}
              <mesh
                position={[0, -0.6, 0]}
                rotation={[Math.PI, 0, 0]}
                material={entryHeatMat}
                frustumCulled={false}
              >
                <sphereGeometry
                  args={[R + 0.72, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.44]}
                />
              </mesh>

              {/* Soft GLSL leading-edge heating glow around the 4 Grid Fins */}
              {gridFinAngles.map((angle, idx) => (
                <mesh
                  key={`fin-heat-${idx}`}
                  position={[
                    Math.cos(angle) * (R + 2.75),
                    SIM_CONSTANTS.GRID_FIN_LOCAL_Y + 0.4,
                    Math.sin(angle) * (R + 2.75),
                  ]}
                  material={entryHeatMat}
                  frustumCulled={false}
                >
                  <cylinderGeometry args={[1.65, 1.15, 5.2, 16, 8, true]} />
                </mesh>
              ))}
            </group>
          )}

          {/* ===================== BOOSTER EXHAUST PLUME FX ===================== */}
          <BoosterExhaustFX
            throttle={booster.throttle}
            activeEngines={booster.activeEngines}
            gimbalPitch={booster.gimbalPitch}
            gimbalRoll={booster.gimbalRoll}
            atmosphereFactor={snapshot.atmosphereFactor}
            visible={visuals.showExhaustFX}
          />
        </group>
      </group>
    </group>
  );
};

export default SuperHeavyBooster;
