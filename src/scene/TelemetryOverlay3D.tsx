import React, { useMemo } from 'react';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import { SIM_CONSTANTS, type SimSnapshot, type VisualOptions } from '../sim/types';

export interface TelemetryOverlay3DProps {
  snapshot: SimSnapshot;
  visuals: VisualOptions;
}

interface ForceArrowProps {
  origin: [number, number, number];
  vector: [number, number, number];
  color: string;
  minLength?: number;
}

const ForceArrow: React.FC<ForceArrowProps> = ({
  origin,
  vector,
  color,
  minLength = 0.8,
}) => {
  const arrowData = useMemo(() => {
    const dir = new THREE.Vector3(vector[0], vector[1], vector[2]);
    const length = dir.length();
    if (length < minLength) return null;

    const clampedLen = Math.min(length, 38);
    const unit = dir.normalize();
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      unit,
    );
    return { length: clampedLen, quat };
  }, [vector, minLength]);

  if (!arrowData) return null;

  const shaftLen = Math.max(0.2, arrowData.length - 1.8);

  return (
    <group position={origin} quaternion={arrowData.quat}>
      {/* Vector Shaft */}
      <mesh position={[0, shaftLen / 2, 0]}>
        <cylinderGeometry args={[0.16, 0.16, shaftLen, 8]} />
        <meshBasicMaterial color={color} toneMapped={false} />
      </mesh>
      {/* Vector Cone Head */}
      <mesh position={[0, shaftLen + 0.9, 0]}>
        <coneGeometry args={[0.52, 1.8, 10]} />
        <meshBasicMaterial color={color} toneMapped={false} />
      </mesh>
    </group>
  );
};

export const TelemetryOverlay3D: React.FC<TelemetryOverlay3DProps> = ({
  snapshot,
  visuals,
}) => {
  const trajectoryPoints = useMemo<[number, number, number][]>(() => {
    if (!visuals.showTrajectory || snapshot.trajectory.length < 2) return [];
    return snapshot.trajectory.map((p) => [p.x, p.y, p.z]);
  }, [visuals.showTrajectory, snapshot.trajectory]);

  const showCatchEnvelope =
    visuals.showCatchEnvelope &&
    (snapshot.phase === 'BOOSTER_CATCH' ||
      snapshot.phase === 'SHIP_CATCH' ||
      snapshot.phase === 'ABORT_DIVERT');

  const envelopeColor = useMemo(() => {
    if (snapshot.phase === 'ABORT_DIVERT' || snapshot.safetyScore < 45) {
      return '#ef4444';
    }
    if (snapshot.safetyScore < 75) {
      return '#f59e0b';
    }
    return '#22c55e';
  }, [snapshot.phase, snapshot.safetyScore]);

  // Select active focus vehicle for 3D force vectors
  const activeVeh =
    snapshot.focusVehicle === 'SHIP' ? snapshot.ship : snapshot.booster;
  const comOffsetY = snapshot.focusVehicle === 'SHIP' ? 20 : 26;

  // Compute thrust vector direction from vehicle attitude + gimbal
  const thrustVector = useMemo<[number, number, number]>(() => {
    if (activeVeh.thrustMN <= 0.1) return [0, 0, 0];
    const scale = Math.min(34, activeVeh.thrustMN * 1.45);
    const totalPitch = activeVeh.pitch + activeVeh.gimbalPitch;
    const totalRoll = activeVeh.roll + activeVeh.gimbalRoll;
    const tx = -Math.sin(totalPitch) * scale;
    const ty = Math.cos(totalPitch) * Math.cos(totalRoll) * scale;
    const tz = Math.sin(totalRoll) * scale;
    return [tx, ty, tz];
  }, [
    activeVeh.thrustMN,
    activeVeh.pitch,
    activeVeh.roll,
    activeVeh.gimbalPitch,
    activeVeh.gimbalRoll,
  ]);

  const windVector = useMemo<[number, number, number]>(() => {
    if (snapshot.atmosphereFactor < 0.25) return [0, 0, 0];
    const scale = snapshot.currentWindMs * 1.25;
    return [scale, 0, 0];
  }, [snapshot.currentWindMs, snapshot.atmosphereFactor]);

  const velocityVector = useMemo<[number, number, number]>(() => {
    return [
      activeVeh.vel.x * 0.45,
      activeVeh.vel.y * 0.45,
      activeVeh.vel.z * 0.45,
    ];
  }, [activeVeh.vel.x, activeVeh.vel.y, activeVeh.vel.z]);

  return (
    <group>
      {/* ===================== 3D TRAJECTORY RIBBON LINE ===================== */}
      {trajectoryPoints.length >= 2 && (
        <Line
          points={trajectoryPoints}
          color={snapshot.phase === 'ABORT_DIVERT' ? '#f87171' : '#38bdf8'}
          lineWidth={2.2}
          transparent
          opacity={0.78}
        />
      )}

      {/* ===================== SAFETY CATCH ENVELOPE WIREFRAME ===================== */}
      {showCatchEnvelope && (
        <group position={[0, SIM_CONSTANTS.CATCH_TARGET_Y, 0]}>
          {/* Outer Cylindrical Safety Corridor */}
          <mesh position={[0, 12, 0]}>
            <cylinderGeometry args={[9.5, 6.2, 48, 24, 4, true]} />
            <meshBasicMaterial
              color={envelopeColor}
              wireframe
              transparent
              opacity={0.28}
              depthWrite={false}
            />
          </mesh>

          {/* Target Catch Plane Ring */}
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[5.1, 5.65, 32]} />
            <meshBasicMaterial
              color={envelopeColor}
              toneMapped={false}
              transparent
              opacity={0.75}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
        </group>
      )}

      {/* ===================== 3D FORCE & VELOCITY VECTORS ===================== */}
      {visuals.showVectors && activeVeh.visible && (
        <group>
          {/* Thrust Vector (Amber-Orange from Engine Plane) */}
          <ForceArrow
            origin={[activeVeh.pos.x, activeVeh.pos.y, activeVeh.pos.z]}
            vector={thrustVector}
            color="#fb923c"
          />

          {/* Crosswind Vector (Cyan at Vehicle CoM) */}
          <ForceArrow
            origin={[
              activeVeh.pos.x,
              activeVeh.pos.y + comOffsetY,
              activeVeh.pos.z,
            ]}
            vector={windVector}
            color="#22d3ee"
          />

          {/* Velocity Vector (Emerald Green at Vehicle CoM) */}
          <ForceArrow
            origin={[
              activeVeh.pos.x,
              activeVeh.pos.y + comOffsetY,
              activeVeh.pos.z,
            ]}
            vector={velocityVector}
            color="#34d399"
          />
        </group>
      )}
    </group>
  );
};

export default TelemetryOverlay3D;
