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
import {
  getConcreteFormworkTextures,
  getGalvanizedSteelTextures,
  type PBRTextureSet,
} from './pbrTextures';
import { usePartHighlight } from './usePartHighlight';

export interface MechazillaTowerProps {
  snapshot: SimSnapshot;
  visuals?: VisualOptions;
  focusedLivePart?: InspectablePartId | null;
  onSelectPart?: (id: InspectablePartId) => void;
}

const TOWER_HALF_W = 5.2;
const TOWER_BAYS = 12;
const BAY_HEIGHT = 12; // 12 * 12 = 144m

// Scissor-pivot Chopsticks geometry constants
const PIVOT_X = -13.5;
const PIVOT_Z = 5.6;
const MAX_OPEN_RAD = 0.42; // ±24.06° wide-open V-shape clear of 121m stack
const ARM_MAIN_LEN = 24.5; // 10 open lattice bays (2.45m each)
const ARM_TIP_LEN = 4.5;   // tapered structural steel nose tip (total = 29.0m -> x = +15.5)
const ARM_BAYS = 10;
const ARM_HALF_W = 0.8;    // 1.6m truss width in local Z
const ARM_Y_TOP = -0.85;   // truss top chord centerline
const ARM_Y_BOT = -3.45;   // truss bottom chord centerline

// Ship Quick Disconnect (SQD) Swing Arm constants (mounted at y = 90m)
const QD_ARM_Y = 90;
const QD_ARM_LEN = 10.2;
const QD_CLOSED_RAD = -0.412; // hugs Starship side in pre-launch Standby
const QD_OPEN_RAD = QD_CLOSED_RAD + (75 * Math.PI) / 180; // swings open 75° away from rocket
const CROWN_SHEAVE_Y = 144;
const DRAWWORKS_DRUM_Y = 6.8;

interface StrutTransform {
  pos: [number, number, number];
  quat: THREE.Quaternion;
  length: number;
  radius: number;
}

function buildStrut(
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
): StrutTransform {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const dir = b.clone().sub(a);
  const length = dir.length();
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize(),
  );
  return { pos: [mid.x, mid.y, mid.z], quat, length, radius };
}

/**
 * Generates an open steel lattice truss girder for a single Chopsticks arm
 * in the arm's local frame (origin at pivot knuckle, extending along +X).
 */
function buildChopsticksArmTruss(): StrutTransform[] {
  const list: StrutTransform[] = [];
  const bayLen = ARM_MAIN_LEN / ARM_BAYS;

  const yT = ARM_Y_TOP;
  const yB = ARM_Y_BOT;
  const zN = -ARM_HALF_W;
  const zP = ARM_HALF_W;

  // 4 heavy continuous longitudinal steel chords along main span
  list.push(buildStrut(new THREE.Vector3(0, yT, zN), new THREE.Vector3(ARM_MAIN_LEN, yT, zN), 0.2));
  list.push(buildStrut(new THREE.Vector3(0, yT, zP), new THREE.Vector3(ARM_MAIN_LEN, yT, zP), 0.2));
  list.push(buildStrut(new THREE.Vector3(0, yB, zN), new THREE.Vector3(ARM_MAIN_LEN, yB, zN), 0.2));
  list.push(buildStrut(new THREE.Vector3(0, yB, zP), new THREE.Vector3(ARM_MAIN_LEN, yB, zP), 0.2));

  // 10 open lattice bays with vertical posts, cross ties, and alternating Warren diagonals
  for (let i = 0; i <= ARM_BAYS; i++) {
    const x = i * bayLen;
    const pTN = new THREE.Vector3(x, yT, zN);
    const pTP = new THREE.Vector3(x, yT, zP);
    const pBN = new THREE.Vector3(x, yB, zN);
    const pBP = new THREE.Vector3(x, yB, zP);

    // Vertical & transverse frame members
    list.push(buildStrut(pBN, pTN, 0.13));
    list.push(buildStrut(pBP, pTP, 0.13));
    list.push(buildStrut(pTN, pTP, 0.12));
    list.push(buildStrut(pBN, pBP, 0.12));

    if (i < ARM_BAYS) {
      const xNext = (i + 1) * bayLen;
      const nTN = new THREE.Vector3(xNext, yT, zN);
      const nTP = new THREE.Vector3(xNext, yT, zP);
      const nBN = new THREE.Vector3(xNext, yB, zN);
      const nBP = new THREE.Vector3(xNext, yB, zP);

      // Alternating side diagonals (both faces)
      if (i % 2 === 0) {
        list.push(buildStrut(pBN, nTN, 0.11));
        list.push(buildStrut(pBP, nTP, 0.11));
        list.push(buildStrut(pTN, nTP, 0.095));
        list.push(buildStrut(pBN, nBP, 0.095));
      } else {
        list.push(buildStrut(pTN, nBN, 0.11));
        list.push(buildStrut(pTP, nBP, 0.11));
        list.push(buildStrut(pTP, nTN, 0.095));
        list.push(buildStrut(pBP, nBN, 0.095));
      }
    }
  }

  // Tapered steel nose tip (x = ARM_MAIN_LEN -> ARM_MAIN_LEN + ARM_TIP_LEN)
  const xEnd = ARM_MAIN_LEN + ARM_TIP_LEN;
  const tipYT = -1.35;
  const tipYB = -2.65;
  const tipZN = -0.36;
  const tipZP = 0.36;

  const bTN = new THREE.Vector3(ARM_MAIN_LEN, yT, zN);
  const bTP = new THREE.Vector3(ARM_MAIN_LEN, yT, zP);
  const bBN = new THREE.Vector3(ARM_MAIN_LEN, yB, zN);
  const bBP = new THREE.Vector3(ARM_MAIN_LEN, yB, zP);

  const eTN = new THREE.Vector3(xEnd, tipYT, tipZN);
  const eTP = new THREE.Vector3(xEnd, tipYT, tipZP);
  const eBN = new THREE.Vector3(xEnd, tipYB, tipZN);
  const eBP = new THREE.Vector3(xEnd, tipYB, tipZP);

  // Tapered corner chords + cross diagonals + tip end frame
  list.push(buildStrut(bTN, eTN, 0.16));
  list.push(buildStrut(bTP, eTP, 0.16));
  list.push(buildStrut(bBN, eBN, 0.16));
  list.push(buildStrut(bBP, eBP, 0.16));
  list.push(buildStrut(bBN, eTN, 0.1));
  list.push(buildStrut(bBP, eTP, 0.1));
  list.push(buildStrut(eBN, eTN, 0.13));
  list.push(buildStrut(eBP, eTP, 0.13));
  list.push(buildStrut(eTN, eTP, 0.12));
  list.push(buildStrut(eBN, eBP, 0.12));

  return list;
}

interface HydraulicCylinderProps {
  side: -1 | 1;
  start: [number, number, number];
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);

const HydraulicCylinder: React.FC<HydraulicCylinderProps> = ({ side, start }) => {
  const groupRef = useRef<THREE.Group>(null);
  const barrelRef = useRef<THREE.Mesh>(null);
  const rodRef = useRef<THREE.Mesh>(null);

  const scratch = useMemo(
    () => ({
      a: new THREE.Vector3(),
      b: new THREE.Vector3(),
      mid: new THREE.Vector3(),
      dir: new THREE.Vector3(),
    }),
    [],
  );

  const syncCylinder = () => {
    const grp = groupRef.current;
    if (!grp) return;
    const clampProgress = THREE.MathUtils.clamp(getLiveSnapshot().clampProgress, 0, 1);
    const openRad = (1 - clampProgress) * MAX_OPEN_RAD;
    const rotY = -side * openRad;
    const cosA = Math.cos(rotY);
    const sinA = Math.sin(rotY);
    const lx = 8.0;
    const lz = -side * 0.55;
    const wx = PIVOT_X + lx * cosA + lz * sinA;
    const wz = side * PIVOT_Z - lx * sinA + lz * cosA;

    scratch.a.set(start[0], start[1], start[2]);
    scratch.b.set(wx, -2.15, wz);
    scratch.mid.copy(scratch.a).add(scratch.b).multiplyScalar(0.5);
    scratch.dir.copy(scratch.b).sub(scratch.a);
    const length = Math.max(0.01, scratch.dir.length());
    scratch.dir.divideScalar(length);

    grp.position.copy(scratch.mid);
    grp.quaternion.setFromUnitVectors(UP_AXIS, scratch.dir);

    if (barrelRef.current) {
      barrelRef.current.position.y = -length * 0.22;
      barrelRef.current.scale.y = length * 0.56;
    }
    if (rodRef.current) {
      rodRef.current.position.y = length * 0.24;
      rodRef.current.scale.y = length * 0.52;
    }
  };

  useLayoutEffect(() => {
    syncCylinder();
  });

  useFrame(() => {
    syncCylinder();
  });

  return (
    <group ref={groupRef}>
      {/* Industrial dark-gunmetal hydraulic barrel */}
      <mesh ref={barrelRef} castShadow>
        <cylinderGeometry args={[0.36, 0.36, 1, 12]} />
        <meshStandardMaterial
          color="#303842"
          metalness={0.78}
          roughness={0.28}
          envMapIntensity={1.15}
        />
      </mesh>
      {/* Gleaming silver chrome piston rod */}
      <mesh ref={rodRef}>
        <cylinderGeometry args={[0.2, 0.2, 1, 12]} />
        <meshStandardMaterial
          color="#eef3f8"
          metalness={0.96}
          roughness={0.08}
          envMapIntensity={1.55}
        />
      </mesh>
    </group>
  );
};

interface ChopsticksArmTrussProps {
  side: -1 | 1;
  armStruts: StrutTransform[];
  galvTex: PBRTextureSet | null;
  showAlignmentLasers: boolean;
  worklightGlow: number;
  onSelectPart?: (id: InspectablePartId) => void;
}

const ChopsticksArmTruss: React.FC<ChopsticksArmTrussProps> = ({
  side,
  armStruts,
  galvTex,
  showAlignmentLasers,
  worklightGlow,
  onSelectPart,
}) => {
  const armGroupRef = useRef<THREE.Group>(null);
  const trussRef = useRef<THREE.InstancedMesh>(null);
  const shockRailGroupRef = useRef<THREE.Group>(null);
  const shockRailMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const damperPistonsRef = useRef<THREE.Group>(null);
  const contactSparkGroupRef = useRef<THREE.Group>(null);
  const contactDustMatRef = useRef<THREE.MeshBasicMaterial>(null);

  const springDeflectRef = useRef(0);
  const impactPulseRef = useRef(0);
  const prevShockActiveRef = useRef(false);
  const baseRailColor = useMemo(() => new THREE.Color('#d99b38'), []); // golden-amber cushioned rail
  const hotRailColor = useMemo(() => new THREE.Color('#f97316'), []); // heated amber-orange under peak load
  const contactSparkMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.6, 1.85, 0.75),
        toneMapped: false,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      contactSparkMat.dispose();
    };
  }, [contactSparkMat]);

  useLayoutEffect(() => {
    if (armGroupRef.current) {
      const clampProgress = THREE.MathUtils.clamp(getLiveSnapshot().clampProgress, 0, 1);
      armGroupRef.current.rotation.y = -side * (1 - clampProgress) * MAX_OPEN_RAD;
    }
    const mesh = trussRef.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < armStruts.length; i++) {
      const s = armStruts[i];
      dummy.position.set(s.pos[0], s.pos[1], s.pos[2]);
      dummy.quaternion.copy(s.quat);
      dummy.scale.set(s.radius, s.length, s.radius);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [armStruts, side]);

  useFrame(({ clock }, delta) => {
    const dt = Math.min(delta, 0.05);
    const live = getLiveSnapshot();

    // Imperative 60-144 FPS scissor-arm rotation (zero 13 Hz React stepping!)
    if (armGroupRef.current) {
      const clampProgress = THREE.MathUtils.clamp(live.clampProgress, 0, 1);
      armGroupRef.current.rotation.y = -side * (1 - clampProgress) * MAX_OPEN_RAD;
    }

    const forceMN = live.shockForceMN;
    const isContact = forceMN > 0.2;

    // Trigger brief contact spark/vent burst when shock load crosses 0.2 MN
    if (isContact && !prevShockActiveRef.current) {
      impactPulseRef.current = 1.0;
    }
    prevShockActiveRef.current = isContact;

    // Sustain a subtle spark/vent shimmer during peak impact, then decay smoothly
    if (isContact && forceMN > 2.0) {
      impactPulseRef.current = Math.max(impactPulseRef.current, Math.min(0.65, forceMN / 7.0));
    }
    impactPulseRef.current = Math.max(0, impactPulseRef.current - dt * 1.65);

    // Smooth 0..0.45m spring compression of the golden-amber cushioned shock rails
    const normalizedForce = isContact ? THREE.MathUtils.clamp((forceMN - 0.2) / 5.5, 0, 1) : 0;
    const targetDeflect = normalizedForce * 0.45;
    springDeflectRef.current = THREE.MathUtils.lerp(
      springDeflectRef.current,
      targetDeflect,
      Math.min(1, dt * 14),
    );
    const deflect = springDeflectRef.current;

    if (shockRailGroupRef.current) {
      shockRailGroupRef.current.position.y = -0.22 - deflect;
    }
    if (damperPistonsRef.current) {
      const pistonScale = Math.max(0.45, 1 - deflect * 0.95);
      damperPistonsRef.current.scale.y = pistonScale;
      damperPistonsRef.current.position.y = deflect * 0.48;
    }
    if (shockRailMatRef.current) {
      shockRailMatRef.current.color.copy(baseRailColor).lerp(hotRailColor, normalizedForce);
      shockRailMatRef.current.emissive.copy(baseRailColor).lerp(hotRailColor, normalizedForce);
      shockRailMatRef.current.emissiveIntensity = 0.1 + normalizedForce * 1.15;
    }

    const pulse = impactPulseRef.current;
    if (contactSparkGroupRef.current) {
      contactSparkGroupRef.current.visible = pulse > 0.015;
      if (pulse > 0.015) {
        const t = clock.getElapsedTime();
        const expand = 1.0 + (1 - pulse) * 1.45;
        contactSparkGroupRef.current.scale.set(expand, 0.75 + pulse * 0.65, expand);
        contactSparkGroupRef.current.rotation.y = t * 4.5 * side;
      }
    }
    contactSparkMat.opacity = pulse * 0.92;
    if (contactDustMatRef.current) {
      contactDustMatRef.current.opacity = pulse * 0.42;
    }
  });

  // Inner edge sits at localZ = -side * 0.95 -> worldZ = side * 4.65m when closed (9.3m gap!)
  const innerRailZ = -side * 0.95;

  return (
    <group
      ref={armGroupRef}
      position-x={PIVOT_X}
      position-z={side * PIVOT_Z}
      onClick={(e) => {
        e.stopPropagation();
        onSelectPart?.('chopsticks');
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
      }}
    >
      {/* Heavy Steel Pivot Hinge Knuckle & Gusset Collar */}
      <mesh position={[0, (ARM_Y_TOP + ARM_Y_BOT) * 0.5, 0]} castShadow>
        <cylinderGeometry args={[1.05, 1.05, 3.4, 16]} />
        <meshStandardMaterial
          color="#3a434f"
          map={galvTex?.map}
          roughnessMap={galvTex?.roughnessMap}
          bumpMap={galvTex?.bumpMap}
          bumpScale={0.035}
          metalness={0.68}
          roughness={0.48}
          envMapIntensity={1.1}
        />
      </mesh>
      <mesh position={[0.9, (ARM_Y_TOP + ARM_Y_BOT) * 0.5, 0]} castShadow>
        <boxGeometry args={[2.0, 2.8, 1.85]} />
        <meshStandardMaterial
          color="#4c5663"
          map={galvTex?.map}
          roughnessMap={galvTex?.roughnessMap}
          bumpMap={galvTex?.bumpMap}
          bumpScale={0.04}
          metalness={0.68}
          roughness={0.48}
          envMapIntensity={1.1}
        />
      </mesh>

      {/* Instanced Open Steel Lattice Truss Girder */}
      <instancedMesh
        ref={trussRef}
        args={[undefined, undefined, armStruts.length]}
        castShadow
        receiveShadow
      >
        <cylinderGeometry args={[1, 1, 1, 8]} />
        <meshStandardMaterial
          color="#525d6a"
          map={galvTex?.map}
          roughnessMap={galvTex?.roughnessMap}
          bumpMap={galvTex?.bumpMap}
          bumpScale={0.04}
          metalness={0.68}
          roughness={0.48}
          envMapIntensity={1.1}
        />
      </instancedMesh>

      {/* Hydraulic Actuator Attachment Lug on Inner Truss Face */}
      <mesh position={[8.0, -2.15, -side * 0.55]} castShadow>
        <boxGeometry args={[1.1, 0.9, 0.7]} />
        <meshStandardMaterial color="#586473" metalness={0.68} roughness={0.3} />
      </mesh>

      {/* Internal Structural Catch Rail Support Beam (runs along inner top chord) */}
      <mesh position={[13.5, ARM_Y_TOP + 0.18, innerRailZ]} castShadow>
        <boxGeometry args={[15.2, 0.34, 0.55]} />
        <meshStandardMaterial color="#4a5563" metalness={0.68} roughness={0.32} />
      </mesh>

      {/* Golden-Amber Cushioned Catch Pad / Shock Absorber Shoe (imperative 0..0.45m spring deflection) */}
      <group ref={shockRailGroupRef} position={[13.5, -0.22, innerRailZ]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[13.6, 0.44, 0.78]} />
          <meshStandardMaterial
            ref={shockRailMatRef}
            color="#d99b38"
            emissive="#d99b38"
            emissiveIntensity={0.1}
            metalness={0.72}
            roughness={0.28}
          />
        </mesh>

        {/* Heavy steel end bumpers on the catch rail */}
        {[-6.9, 6.9].map((bx) => (
          <mesh key={bx} position={[bx, 0.08, 0]} castShadow>
            <boxGeometry args={[0.45, 0.56, 0.86]} />
            <meshStandardMaterial color="#3b444f" metalness={0.68} roughness={0.32} />
          </mesh>
        ))}

        {/* Chrome hydraulic shock-absorber damper pistons beneath catch rail */}
        <group ref={damperPistonsRef}>
          {[-5.2, -2.6, 0, 2.6, 5.2].map((px) => (
            <mesh key={px} position={[px, -0.42, 0]}>
              <cylinderGeometry args={[0.17, 0.21, 0.68, 10]} />
              <meshStandardMaterial
                color="#eef3f8"
                metalness={0.94}
                roughness={0.1}
                envMapIntensity={1.45}
              />
            </mesh>
          ))}
        </group>

        {/* Brief Contact Spark & Dust/Vent Pulse at Pin Contact Point (x = 13.5 -> world x = 0) */}
        <group ref={contactSparkGroupRef} position={[0, 0.28, 0]} visible={false}>
          {[0, 1, 2, 3, 4, 5].map((idx) => {
            const ang = (idx / 6) * Math.PI * 2;
            return (
              <mesh
                key={`spark-${idx}`}
                position={[Math.cos(ang) * 0.55, 0.14, Math.sin(ang) * 0.55]}
                rotation={[0, -ang, Math.PI * 0.34]}
                material={contactSparkMat}
              >
                <cylinderGeometry args={[0.025, 0.06, 0.95, 5]} />
              </mesh>
            );
          })}
          {/* Subtle expanding contact dust / pneumatic vent ring */}
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.68, 0.22, 8, 18]} />
            <meshBasicMaterial
              ref={contactDustMatRef}
              color="#f8efe2"
              transparent
              opacity={0}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
            />
          </mesh>
        </group>
      </group>

      {/* Industrial Night & Sunset LED Worklights along Chopsticks Arm Lattice */}
      {worklightGlow > 0.05 && (
        <group>
          {[5.2, 11.4, 17.6, 23.2].map((lx) => (
            <group key={`arm-light-${lx}`} position={[lx, ARM_Y_BOT - 0.16, -side * 0.42]}>
              <mesh>
                <boxGeometry args={[1.15, 0.16, 0.28]} />
                <meshStandardMaterial color="#2a313b" metalness={0.75} roughness={0.38} />
              </mesh>
              <mesh position={[0, -0.09, 0]}>
                <boxGeometry args={[0.98, 0.07, 0.22]} />
                <meshStandardMaterial
                  color="#fff3d6"
                  emissive="#ffcf82"
                  emissiveIntensity={2.4 * worklightGlow}
                  toneMapped={false}
                />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* Alignment Beacons ONLY when visuals.showCatchEnvelope is true */}
      {showAlignmentLasers && (
        <>
          <mesh position={[ARM_MAIN_LEN + ARM_TIP_LEN + 0.2, -1.9, 0]}>
            <sphereGeometry args={[0.28, 12, 12]} />
            <meshStandardMaterial
              color="#22d3ee"
              emissive="#22d3ee"
              emissiveIntensity={2.0}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[13.5, -0.6, innerRailZ - side * 0.35]}>
            <boxGeometry args={[1.6, 0.22, 0.12]} />
            <meshStandardMaterial
              color="#06b6d4"
              emissive="#22d3ee"
              emissiveIntensity={1.8}
              toneMapped={false}
            />
          </mesh>
        </>
      )}
    </group>
  );
};

export const MechazillaTower: React.FC<MechazillaTowerProps> = ({
  snapshot,
  visuals,
  focusedLivePart = null,
  onSelectPart,
}) => {
  const latticeRef = useRef<THREE.InstancedMesh>(null);
  const beaconRef = useRef<THREE.MeshStandardMaterial>(null);
  const carriageGroupRef = useRef<THREE.Group>(null);
  usePartHighlight(carriageGroupRef, focusedLivePart === 'chopsticks');
  const upperCableLRef = useRef<THREE.Mesh>(null);
  const upperCableRRef = useRef<THREE.Mesh>(null);
  const lowerCableLRef = useRef<THREE.Mesh>(null);
  const lowerCableRRef = useRef<THREE.Mesh>(null);
  const crownSheavesRef = useRef<THREE.Group>(null);
  const drawworksDrumRef = useRef<THREE.Mesh>(null);
  const qdArmRef = useRef<THREE.Group>(null);
  const qdVentGroupRef = useRef<THREE.Group>(null);
  const galvTex = useMemo(() => getGalvanizedSteelTextures(), []);
  const concreteTex = useMemo(() => getConcreteFormworkTextures(), []);
  const amberBeaconMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#fbbf24',
        emissiveIntensity: 1.65,
        toneMapped: false,
      }),
    [],
  );
  const qdVentMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#e6f4ff',
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      amberBeaconMat.dispose();
      qdVentMat.dispose();
    };
  }, [amberBeaconMat, qdVentMat]);

  const struts = useMemo<StrutTransform[]>(() => {
    const list: StrutTransform[] = [];
    const corners: ReadonlyArray<[number, number]> = [
      [-TOWER_HALF_W, -TOWER_HALF_W],
      [TOWER_HALF_W, -TOWER_HALF_W],
      [TOWER_HALF_W, TOWER_HALF_W],
      [-TOWER_HALF_W, TOWER_HALF_W],
    ];

    for (let bay = 0; bay < TOWER_BAYS; bay++) {
      const y0 = bay * BAY_HEIGHT;
      const y1 = (bay + 1) * BAY_HEIGHT;

      for (let f = 0; f < 4; f++) {
        const [xA, zA] = corners[f];
        const [xB, zB] = corners[(f + 1) % 4];

        const p00 = new THREE.Vector3(xA, y0, zA);
        const p10 = new THREE.Vector3(xB, y0, zB);
        const p01 = new THREE.Vector3(xA, y1, zA);
        const p11 = new THREE.Vector3(xB, y1, zB);

        list.push(buildStrut(p01, p11, 0.28));
        list.push(buildStrut(p00, p11, 0.2));
        list.push(buildStrut(p10, p01, 0.2));
      }
    }
    return list;
  }, []);

  const armStruts = useMemo<StrutTransform[]>(() => buildChopsticksArmTruss(), []);

  const isSpaceWorld = snapshot.atmosphereFactor < 0.35;
  const visible = !isSpaceWorld;

  useLayoutEffect(() => {
    if (!visible) return;
    const mesh = latticeRef.current;
    if (mesh) {
      const dummy = new THREE.Object3D();
      for (let i = 0; i < struts.length; i++) {
        const s = struts[i];
        dummy.position.set(s.pos[0], s.pos[1], s.pos[2]);
        dummy.quaternion.copy(s.quat);
        dummy.scale.set(s.radius, s.length, s.radius);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    // Initialize frame-0 moving transforms imperatively from liveSnapshot (useFrame owns 100% of updates)
    const live = getLiveSnapshot();
    const liveCarriageY = live.carriageY;
    if (carriageGroupRef.current) {
      carriageGroupRef.current.position.y = liveCarriageY;
    }
    const carriageTopY = liveCarriageY + 4.8;
    const upperLen = Math.max(1.0, CROWN_SHEAVE_Y - carriageTopY);
    const upperMidY = carriageTopY + upperLen * 0.5;
    if (upperCableLRef.current) {
      upperCableLRef.current.position.y = upperMidY;
      upperCableLRef.current.scale.y = upperLen;
    }
    if (upperCableRRef.current) {
      upperCableRRef.current.position.y = upperMidY;
      upperCableRRef.current.scale.y = upperLen;
    }
    const carriageBotY = Math.max(DRAWWORKS_DRUM_Y + 0.8, liveCarriageY - 7.4);
    const lowerLen = Math.max(0.8, carriageBotY - DRAWWORKS_DRUM_Y);
    const lowerMidY = DRAWWORKS_DRUM_Y + lowerLen * 0.5;
    if (lowerCableLRef.current) {
      lowerCableLRef.current.position.y = lowerMidY;
      lowerCableLRef.current.scale.y = lowerLen;
    }
    if (lowerCableRRef.current) {
      lowerCableRRef.current.position.y = lowerMidY;
      lowerCableRRef.current.scale.y = lowerLen;
    }
    const qdOpen = live.qdArmOpen ?? (live.hasLaunched ? 1.0 : 0.0);
    if (qdArmRef.current) {
      qdArmRef.current.rotation.y = THREE.MathUtils.lerp(QD_CLOSED_RAD, QD_OPEN_RAD, qdOpen);
    }
  }, [struts, visible]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const live = getLiveSnapshot();
    const liveCarriageY = live.carriageY;

    if (beaconRef.current) {
      beaconRef.current.emissiveIntensity = Math.sin(t * 3.5) > 0.15 ? 3.2 : 0.25;
    }
    amberBeaconMat.emissiveIntensity = 1.15 + Math.sin(t * 2.4) * 0.65;

    // 1. Imperatively sync Chopsticks carriage Y and 4 taut steel hoist/tension cables at 60-144 FPS
    if (carriageGroupRef.current) {
      carriageGroupRef.current.position.y = liveCarriageY;
    }

    const carriageTopY = liveCarriageY + 4.8;
    const upperLen = Math.max(1.0, CROWN_SHEAVE_Y - carriageTopY);
    const upperMidY = carriageTopY + upperLen * 0.5;
    if (upperCableLRef.current) {
      upperCableLRef.current.position.y = upperMidY;
      upperCableLRef.current.scale.y = upperLen;
    }
    if (upperCableRRef.current) {
      upperCableRRef.current.position.y = upperMidY;
      upperCableRRef.current.scale.y = upperLen;
    }

    const carriageBotY = Math.max(DRAWWORKS_DRUM_Y + 0.8, liveCarriageY - 7.4);
    const lowerLen = Math.max(0.8, carriageBotY - DRAWWORKS_DRUM_Y);
    const lowerMidY = DRAWWORKS_DRUM_Y + lowerLen * 0.5;
    if (lowerCableLRef.current) {
      lowerCableLRef.current.position.y = lowerMidY;
      lowerCableLRef.current.scale.y = lowerLen;
    }
    if (lowerCableRRef.current) {
      lowerCableRRef.current.position.y = lowerMidY;
      lowerCableRRef.current.scale.y = lowerLen;
    }

    // Rotate crown sheaves & ground drawworks drum proportionally to carriage travel
    if (crownSheavesRef.current) {
      crownSheavesRef.current.children.forEach((child) => {
        child.rotation.z = liveCarriageY * 0.65;
      });
    }
    if (drawworksDrumRef.current) {
      drawworksDrumRef.current.rotation.y = liveCarriageY * 0.85;
    }

    // 2. Articulated Ship Quick Disconnect (SQD) Swing Arm (y = 90m)
    // Standby (!hasLaunched): hugs Starship side with cryo frost vent
    // PAD_IGNITION (t = 0..4s): smoothly swings open 75° away from rocket & stays retracted during flight/catch
    const qdOpen = live.qdArmOpen ?? (live.hasLaunched ? 1.0 : 0.0);
    if (qdArmRef.current) {
      qdArmRef.current.rotation.y = THREE.MathUtils.lerp(QD_CLOSED_RAD, QD_OPEN_RAD, qdOpen);
    }

    const ventStrength = Math.max(0, 1 - qdOpen * 1.6);
    if (qdVentGroupRef.current) {
      qdVentGroupRef.current.visible = ventStrength > 0.02;
      if (ventStrength > 0.02) {
        const billow = 0.88 + Math.sin(t * 2.8) * 0.16;
        qdVentGroupRef.current.scale.set(billow, 0.92 + Math.cos(t * 2.1) * 0.12, billow);
      }
    }
    qdVentMat.opacity = ventStrength * (0.28 + Math.sin(t * 3.4) * 0.06);
  });

  if (!visible) return null;

  const showAlignmentLasers = Boolean(visuals?.showCatchEnvelope);
  const timeOfDay = visuals?.timeOfDay ?? 'golden';
  const worklightGlow =
    timeOfDay === 'night' ? 1.0 : timeOfDay === 'golden' ? 0.58 : 0.06;

  return (
    <group>
      {/* ===================== 146M GALVANIZED SILVER-GREY LATTICE TOWER ===================== */}
      <group position={[SIM_CONSTANTS.TOWER_X, 0, SIM_CONSTANTS.TOWER_Z]}>
        {/* Reinforced Concrete Pedestal Base with Cast-in-Place Formwork PBR Detail */}
        <mesh position={[0, 3, 0]} receiveShadow castShadow>
          <boxGeometry args={[14.5, 6, 14.5]} />
          <meshStandardMaterial
            color="#b4b0a8"
            map={concreteTex?.map}
            roughnessMap={concreteTex?.roughnessMap}
            bumpMap={concreteTex?.bumpMap}
            bumpScale={0.055}
            roughness={0.88}
            metalness={0.06}
          />
        </mesh>

        {/* Industrial Worklights & Floodlight Bars along Mechazilla Tower Bays (dramatic at night & sunset) */}
        {worklightGlow > 0.05 && (
          <group>
            {[18, 42, 66, 90, 114, 138].map((by, idx) => (
              <group key={`tower-bay-light-${by}`} position={[0, by, 0]}>
                {/* +X Pad-facing warm sodium/LED industrial worklight bar */}
                <mesh position={[TOWER_HALF_W + 0.18, 0, 0]}>
                  <boxGeometry args={[0.24, 0.26, 4.6]} />
                  <meshStandardMaterial color="#272e38" metalness={0.76} roughness={0.38} />
                </mesh>
                <mesh position={[TOWER_HALF_W + 0.31, 0, 0]}>
                  <boxGeometry args={[0.08, 0.16, 4.2]} />
                  <meshStandardMaterial
                    color={idx % 2 === 0 ? '#fff2d2' : '#e0f0ff'}
                    emissive={idx % 2 === 0 ? '#ffca78' : '#a8d4ff'}
                    emissiveIntensity={2.6 * worklightGlow}
                    toneMapped={false}
                  />
                </mesh>
                {/* ±Z Side bay industrial service worklights */}
                {([-1, 1] as const).map((zSide) => (
                  <mesh
                    key={`bay-side-${zSide}`}
                    position={[0, 0, zSide * (TOWER_HALF_W + 0.22)]}
                  >
                    <boxGeometry args={[3.2, 0.14, 0.08]} />
                    <meshStandardMaterial
                      color="#ffe8bc"
                      emissive="#ffbe66"
                      emissiveIntensity={2.1 * worklightGlow}
                      toneMapped={false}
                    />
                  </mesh>
                ))}
              </group>
            ))}
          </group>
        )}

        {/* 4 Galvanized Steel Corner Columns */}
        {[
          [-TOWER_HALF_W, -TOWER_HALF_W],
          [TOWER_HALF_W, -TOWER_HALF_W],
          [TOWER_HALF_W, TOWER_HALF_W],
          [-TOWER_HALF_W, TOWER_HALF_W],
        ].map(([cx, cz], idx) => (
          <mesh
            key={idx}
            position={[cx, SIM_CONSTANTS.TOWER_HEIGHT / 2 - 1, cz]}
            castShadow
            receiveShadow
          >
            <cylinderGeometry args={[0.62, 0.68, SIM_CONSTANTS.TOWER_HEIGHT - 2, 12]} />
            <meshStandardMaterial
              color="#d4dce4"
              map={galvTex?.map}
              roughnessMap={galvTex?.roughnessMap}
              bumpMap={galvTex?.bumpMap}
              bumpScale={0.04}
              metalness={0.68}
              roughness={0.48}
              envMapIntensity={1.1}
            />
          </mesh>
        ))}

        {/* Instanced Weathered Galvanized Steel Lattice Truss */}
        <instancedMesh
          ref={latticeRef}
          args={[undefined, undefined, struts.length]}
          castShadow
          receiveShadow
        >
          <cylinderGeometry args={[1, 1, 1, 8]} />
          <meshStandardMaterial
            color="#cad3dc"
            map={galvTex?.map}
            roughnessMap={galvTex?.roughnessMap}
            bumpMap={galvTex?.bumpMap}
            bumpScale={0.04}
            metalness={0.68}
            roughness={0.48}
            envMapIntensity={1.1}
          />
        </instancedMesh>

        {/* Vertical Carriage Guide Rails on +X face */}
        <mesh position={[TOWER_HALF_W + 0.55, SIM_CONSTANTS.TOWER_HEIGHT / 2 - 1, -3.4]}>
          <boxGeometry args={[0.45, SIM_CONSTANTS.TOWER_HEIGHT - 6, 0.55]} />
          <meshStandardMaterial color="#dbe3ea" metalness={0.78} roughness={0.24} envMapIntensity={1.2} />
        </mesh>
        <mesh position={[TOWER_HALF_W + 0.55, SIM_CONSTANTS.TOWER_HEIGHT / 2 - 1, 3.4]}>
          <boxGeometry args={[0.45, SIM_CONSTANTS.TOWER_HEIGHT - 6, 0.55]} />
          <meshStandardMaterial color="#dbe3ea" metalness={0.78} roughness={0.24} envMapIntensity={1.2} />
        </mesh>

        {/* Tower Crown Deck & Draw-Works Sheave Housing */}
        <mesh position={[0, SIM_CONSTANTS.TOWER_HEIGHT - 1, 0]} castShadow>
          <boxGeometry args={[12.8, 2.4, 12.8]} />
          <meshStandardMaterial
            color="#b8c2cc"
            map={galvTex?.map}
            roughnessMap={galvTex?.roughnessMap}
            bumpMap={galvTex?.bumpMap}
            bumpScale={0.04}
            metalness={0.68}
            roughness={0.48}
            envMapIntensity={1.1}
          />
        </mesh>

        {/* 4 Subtle Amber Aviation Obstruction Beacons at Top Corners of 146m Tower */}
        {[
          [-TOWER_HALF_W - 0.65, -TOWER_HALF_W - 0.65],
          [TOWER_HALF_W + 0.65, -TOWER_HALF_W - 0.65],
          [TOWER_HALF_W + 0.65, TOWER_HALF_W + 0.65],
          [-TOWER_HALF_W - 0.65, TOWER_HALF_W + 0.65],
        ].map(([bx, bz], idx) => (
          <group key={`amber-beacon-${idx}`} position={[bx, SIM_CONSTANTS.TOWER_HEIGHT + 0.45, bz]}>
            <mesh position={[0, -0.22, 0]}>
              <cylinderGeometry args={[0.14, 0.18, 0.32, 8]} />
              <meshStandardMaterial color="#2c333d" metalness={0.72} roughness={0.36} />
            </mesh>
            <mesh material={amberBeaconMat}>
              <sphereGeometry args={[0.24, 10, 10]} />
            </mesh>
          </group>
        ))}

        {/* Lightning Arrestor Mast & Aviation Beacon */}
        <mesh position={[0, SIM_CONSTANTS.TOWER_HEIGHT + 6, 0]}>
          <cylinderGeometry args={[0.08, 0.28, 12, 8]} />
          <meshStandardMaterial color="#dce4ec" metalness={0.7} roughness={0.26} />
        </mesh>
        <mesh position={[0, SIM_CONSTANTS.TOWER_HEIGHT + 12.3, 0]}>
          <sphereGeometry args={[0.45, 12, 12]} />
          <meshStandardMaterial
            ref={beaconRef}
            color="#ef4444"
            emissive="#ff2a2a"
            emissiveIntensity={2.4}
            toneMapped={false}
          />
        </mesh>

        {/* ===================== ARTICULATED SHIP QUICK DISCONNECT (SQD) SWING ARM (y = 90m) ===================== */}
        <group
          ref={qdArmRef}
          position={[TOWER_HALF_W + 0.6, QD_ARM_Y, -4.2]}
        >
          {/* Heavy Vertical Pivot Hinge Column */}
          <mesh castShadow>
            <cylinderGeometry args={[0.55, 0.55, 3.4, 12]} />
            <meshStandardMaterial color="#3c4552" metalness={0.74} roughness={0.34} />
          </mesh>

          {/* Upper & Lower Steel Lattice Boom Chords */}
          {[-0.75, 0.75].map((cy) =>
            [-0.48, 0.48].map((cz) => (
              <mesh
                key={`qd-chord-${cy}-${cz}`}
                position={[QD_ARM_LEN * 0.5, cy, cz]}
                rotation={[0, 0, Math.PI / 2]}
                castShadow
              >
                <cylinderGeometry args={[0.11, 0.11, QD_ARM_LEN, 8]} />
                <meshStandardMaterial
                  color="#7f8b98"
                  map={galvTex?.map}
                  metalness={0.68}
                  roughness={0.42}
                />
              </mesh>
            )),
          )}

          {/* Lattice Vertical & Diagonal Cross-Bracing Bays */}
          {[1.4, 3.0, 4.6, 6.2, 7.8, 9.4].map((bx, idx) => (
            <group key={`qd-bay-${idx}`} position={[bx, 0, 0]}>
              <mesh position={[0, 0, -0.48]}>
                <boxGeometry args={[0.14, 1.5, 0.14]} />
                <meshStandardMaterial color="#677380" metalness={0.66} roughness={0.44} />
              </mesh>
              <mesh position={[0, 0, 0.48]}>
                <boxGeometry args={[0.14, 1.5, 0.14]} />
                <meshStandardMaterial color="#677380" metalness={0.66} roughness={0.44} />
              </mesh>
              <mesh position={[0, 0.75, 0]}>
                <boxGeometry args={[0.14, 0.14, 1.0]} />
                <meshStandardMaterial color="#677380" metalness={0.66} roughness={0.44} />
              </mesh>
              <mesh position={[0, -0.75, 0]}>
                <boxGeometry args={[0.14, 0.14, 1.0]} />
                <meshStandardMaterial color="#677380" metalness={0.66} roughness={0.44} />
              </mesh>
            </group>
          ))}

          {/* Twin Insulated Stainless Cryogenic Propellant Feedlines */}
          {[-0.22, 0.22].map((pz) => (
            <mesh
              key={`qd-pipe-${pz}`}
              position={[QD_ARM_LEN * 0.5, 0.05, pz]}
              rotation={[0, 0, Math.PI / 2]}
            >
              <cylinderGeometry args={[0.14, 0.14, QD_ARM_LEN - 0.3, 10]} />
              <meshStandardMaterial color="#d8e2ec" metalness={0.84} roughness={0.24} />
            </mesh>
          ))}

          {/* Articulated Umbilical Claw / Quick Disconnect Hood at Arm Tip */}
          <group position={[QD_ARM_LEN, 0, 0]}>
            <mesh castShadow>
              <boxGeometry args={[0.95, 1.85, 1.65]} />
              <meshStandardMaterial color="#46505e" metalness={0.74} roughness={0.34} />
            </mesh>
            {/* Left & Right Curved Clamping Jaws hugging Starship */}
            {([-1, 1] as const).map((jside) => (
              <mesh
                key={`qd-jaw-${jside}`}
                position={[0.62, 0, jside * 0.72]}
                rotation={[0, -jside * 0.35, 0]}
                castShadow
              >
                <boxGeometry args={[1.05, 1.25, 0.24]} />
                <meshStandardMaterial color="#96a3b0" metalness={0.78} roughness={0.28} />
              </mesh>
            ))}

            {/* Subtle Cryo Frost Vent Plume in Standby (!hasLaunched) */}
            <group ref={qdVentGroupRef} position={[0.55, -0.4, 0]}>
              <mesh position={[0.3, -0.45, 0.2]} material={qdVentMat}>
                <sphereGeometry args={[0.78, 10, 10]} />
              </mesh>
              <mesh position={[0.85, -1.05, 0.45]} material={qdVentMat}>
                <sphereGeometry args={[1.15, 10, 10]} />
              </mesh>
              <mesh position={[1.45, -1.65, 0.65]} material={qdVentMat}>
                <sphereGeometry args={[1.45, 10, 10]} />
              </mesh>
            </group>
          </group>
        </group>

        {/* ===================== CROWN PULLEY SHEAVES (y = 144m) & GROUND DRAWWORKS DRUM ===================== */}
        <group ref={crownSheavesRef} position={[0, CROWN_SHEAVE_Y, 0]}>
          {/* Front 2 Hoist Sheaves above Carriage & Back 2 Return Sheaves above Drawworks */}
          {[
            [TOWER_HALF_W + 1.1, -2.2],
            [TOWER_HALF_W + 1.1, 2.2],
            [TOWER_HALF_W - 1.4, -2.2],
            [TOWER_HALF_W - 1.4, 2.2],
          ].map(([sx, sz], idx) => (
            <group key={`sheave-${idx}`} position={[sx, 0, sz]}>
              <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
                <cylinderGeometry args={[0.92, 0.92, 0.38, 16]} />
                <meshStandardMaterial color="#3f4956" metalness={0.82} roughness={0.3} />
              </mesh>
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.88, 0.1, 8, 16]} />
                <meshStandardMaterial color="#98a4b2" metalness={0.86} roughness={0.24} />
              </mesh>
            </group>
          ))}
        </group>

        {/* Ground Drawworks Hoist Drum & Electric Winch Drive at Tower Pedestal Base */}
        <group position={[TOWER_HALF_W - 1.4, DRAWWORKS_DRUM_Y, 0]}>
          <mesh ref={drawworksDrumRef} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[1.25, 1.25, 5.4, 18]} />
            <meshStandardMaterial color="#4a5562" metalness={0.82} roughness={0.32} />
          </mesh>
          {/* Twin Industrial Winch Drive Housings */}
          {([-1, 1] as const).map((mside) => (
            <mesh key={`winch-${mside}`} position={[0, 0, mside * 3.35]} castShadow>
              <boxGeometry args={[2.1, 2.2, 1.4]} />
              <meshStandardMaterial color="#343d48" metalness={0.72} roughness={0.42} />
            </mesh>
          ))}
        </group>

        {/* 4 Dynamic Taut Steel Hoist & Tension Cables (imperatively scaled in useFrame as carriageY moves) */}
        {/* Upper Hoist Cables: Crown Sheaves (y = 144m) -> Moving Carriage Top */}
        <mesh ref={upperCableLRef} position-x={TOWER_HALF_W + 1.1} position-z={-2.2}>
          <cylinderGeometry args={[0.095, 0.095, 1, 6]} />
          <meshStandardMaterial color="#dce4ec" metalness={0.82} roughness={0.22} />
        </mesh>
        <mesh ref={upperCableRRef} position-x={TOWER_HALF_W + 1.1} position-z={2.2}>
          <cylinderGeometry args={[0.095, 0.095, 1, 6]} />
          <meshStandardMaterial color="#dce4ec" metalness={0.82} roughness={0.22} />
        </mesh>
        {/* Lower Tension Cables: Moving Carriage Bottom -> Ground Tension Base */}
        <mesh ref={lowerCableLRef} position-x={TOWER_HALF_W + 1.1} position-z={-2.2}>
          <cylinderGeometry args={[0.085, 0.085, 1, 6]} />
          <meshStandardMaterial color="#c6d0da" metalness={0.8} roughness={0.26} />
        </mesh>
        <mesh ref={lowerCableRRef} position-x={TOWER_HALF_W + 1.1} position-z={2.2}>
          <cylinderGeometry args={[0.085, 0.085, 1, 6]} />
          <meshStandardMaterial color="#c6d0da" metalness={0.8} roughness={0.26} />
        </mesh>
        {/* Continuous Return Lines from Crown Sheaves (y = 144m) down to Ground Drawworks Drum */}
        {([-2.2, 2.2] as const).map((cz) => (
          <mesh
            key={`return-cable-${cz}`}
            position={[TOWER_HALF_W - 1.4, (CROWN_SHEAVE_Y + DRAWWORKS_DRUM_Y) * 0.5, cz]}
          >
            <cylinderGeometry args={[0.085, 0.085, CROWN_SHEAVE_Y - DRAWWORKS_DRUM_Y, 6]} />
            <meshStandardMaterial color="#b9c4cf" metalness={0.78} roughness={0.28} />
          </mesh>
        ))}
      </group>

      {/* ===================== SCISSOR-PIVOT LATTICE CHOPSTICKS CARRIAGE & ARMS ===================== */}
      <group ref={carriageGroupRef}>
        {/* Structural Carriage Frame wrapping the tower +X face */}
        <group position={[SIM_CONSTANTS.TOWER_X, -2.15, 0]}>
          <mesh position={[5.8, 0, 0]} castShadow receiveShadow>
            <boxGeometry args={[2.2, 11.5, 13.8]} />
            <meshStandardMaterial
              color="#4f5a67"
              map={galvTex?.map}
              roughnessMap={galvTex?.roughnessMap}
              bumpMap={galvTex?.bumpMap}
              bumpScale={0.04}
              metalness={0.68}
              roughness={0.48}
              envMapIntensity={1.1}
            />
          </mesh>
          <mesh position={[1.5, 0, -6.4]} castShadow>
            <boxGeometry args={[9.5, 9.5, 1.4]} />
            <meshStandardMaterial
              color="#444e5b"
              map={galvTex?.map}
              roughnessMap={galvTex?.roughnessMap}
              bumpMap={galvTex?.bumpMap}
              bumpScale={0.04}
              metalness={0.68}
              roughness={0.48}
              envMapIntensity={1.1}
            />
          </mesh>
          <mesh position={[1.5, 0, 6.4]} castShadow>
            <boxGeometry args={[9.5, 9.5, 1.4]} />
            <meshStandardMaterial
              color="#444e5b"
              map={galvTex?.map}
              roughnessMap={galvTex?.roughnessMap}
              bumpMap={galvTex?.bumpMap}
              bumpScale={0.04}
              metalness={0.68}
              roughness={0.48}
              envMapIntensity={1.1}
            />
          </mesh>
          <mesh position={[5.6, 6.2, 0]} castShadow>
            <boxGeometry args={[2.8, 2.2, 7.6]} />
            <meshStandardMaterial
              color="#8b97a4"
              map={galvTex?.map}
              roughnessMap={galvTex?.roughnessMap}
              bumpMap={galvTex?.bumpMap}
              bumpScale={0.035}
              metalness={0.68}
              roughness={0.48}
              envMapIntensity={1.1}
            />
          </mesh>
        </group>

        {/* Gleaming Silver Hydraulic Actuator Pistons driving Scissor Pivot */}
        <HydraulicCylinder side={-1} start={[-14.2, -2.15, -3.1]} />
        <HydraulicCylinder side={1} start={[-14.2, -2.15, 3.1]} />

        {/* Left (-Z) and Right (+Z) Open Steel Lattice Truss Arms */}
        {([-1, 1] as const).map((side) => (
          <ChopsticksArmTruss
            key={side}
            side={side}
            armStruts={armStruts}
            galvTex={galvTex}
            showAlignmentLasers={showAlignmentLasers}
            worklightGlow={worklightGlow}
            onSelectPart={onSelectPart}
          />
        ))}

        {/* Dynamic Carriage & Chopsticks Industrial Worklight Illumination at Night & Golden Hour */}
        {worklightGlow > 0.2 && (
          <pointLight
            position={[-2, -4.5, 0]}
            color={timeOfDay === 'night' ? '#ffd596' : '#ffbe78'}
            intensity={timeOfDay === 'night' ? 420 : 180}
            distance={85}
            decay={1.65}
          />
        )}

        {/* Alignment Cross-Beam ONLY when visuals.showCatchEnvelope is true */}
        {showAlignmentLasers && (
          <mesh position={[0, -0.1, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.07, 0.07, snapshot.armGapZ, 8]} />
            <meshBasicMaterial
              color={[0.2, 1.6, 2.0]}
              toneMapped={false}
              transparent
              opacity={0.45}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
            />
          </mesh>
        )}
      </group>
    </group>
  );
};

export default MechazillaTower;
