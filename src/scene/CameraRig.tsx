import React, { type ComponentRef, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import {
  SIM_CONSTANTS,
  type CameraMode,
  type InspectablePartId,
  type SimSnapshot,
} from '../sim/types';
import { getLiveSnapshot } from '../store/useSimStore';
import { rocketAudio } from '../audio/rocketAudio';

export interface CameraRigProps {
  snapshot: SimSnapshot;
  cameraMode: CameraMode;
  autoDirector?: boolean;
  focusedLivePart?: InspectablePartId | null;
}

const BLEND_RAMP_DURATION = 0.75; // seconds to ramp damping from silky glide to tight tracking
const ZOOM_OUT_DURATION = 1.65; // seconds for silky cubic ease-in-out zoom-out in ALL modes (including 'free')
const BLEND_START_RATE = 5.5;
const TRACK_RATE_DEFAULT = 16.0;
const TRACK_RATE_MOUNTED = 28.0;
const FOCUS_TELEPORT_THRESHOLD = 150; // meters: snap instead of flying across space on timeline jump
const DEFAULT_FOV = 44;
const TELEPHOTO_FOV = 20;
const LIVE_FOCUS_FOV = 36;
const SURFACE_GROUND_CLAMP_Y = 2.2;
const BOOSTER_COM_Y = 26;
const SHIP_COM_Y = 20;

const _partEuler = new THREE.Euler();
const _partQuat = new THREE.Quaternion();
const _partLocal = new THREE.Vector3();
const _partPivot = new THREE.Vector3();

function transformVehicleLocalPoint(
  vehicle: { pos: { x: number; y: number; z: number }; pitch: number; roll: number },
  comY: number,
  localY: number,
  outPos: THREE.Vector3,
): void {
  _partPivot.set(vehicle.pos.x, vehicle.pos.y + comY, vehicle.pos.z);
  _partEuler.set(vehicle.roll, 0, vehicle.pitch);
  _partQuat.setFromEuler(_partEuler);
  _partLocal.set(0, localY - comY, 0).applyQuaternion(_partQuat);
  outPos.copy(_partPivot).add(_partLocal);
}

/**
 * Computes the exact real-time world-space position of any inspectable component
 * on the live Super Heavy / Starship / Mechazilla stack (including mid-flight pitch/roll).
 */
export function computeLivePartWorldPosition(
  part: InspectablePartId,
  snap: SimSnapshot,
  outPos: THREE.Vector3,
): { radius: number; offset: [number, number, number] } {
  switch (part) {
    case 'raptor33':
      transformVehicleLocalPoint(snap.booster, BOOSTER_COM_Y, 2.5, outPos);
      return { radius: 5.4, offset: [14, 4, 16] };
    case 'holddown20':
      outPos.set(0, 18.5, 0);
      return { radius: 6.2, offset: [16, 6, 18] };
    case 'hotstage':
      transformVehicleLocalPoint(snap.booster, BOOSTER_COM_Y, 70.5, outPos);
      return { radius: 5.2, offset: [14, 4, 16] };
    case 'gridfins':
      transformVehicleLocalPoint(snap.booster, BOOSTER_COM_Y, 66.5, outPos);
      return { radius: 6.4, offset: [15, 5, 17] };
    case 'fueltanks':
      transformVehicleLocalPoint(snap.booster, BOOSTER_COM_Y, 34, outPos);
      return { radius: 5.2, offset: [24, 6, 26] };
    case 'chopsticks':
      outPos.set(-2, snap.carriageY, 0);
      return { radius: 8.0, offset: [22, 8, 24] };
    case 'pez_starlink':
      if (snap.ship.attachedToBooster) {
        transformVehicleLocalPoint(
          snap.booster,
          BOOSTER_COM_Y,
          SIM_CONSTANTS.BOOSTER_HEIGHT + 30.0,
          outPos,
        );
      } else {
        transformVehicleLocalPoint(snap.ship, SHIP_COM_Y, 30.0, outPos);
      }
      return { radius: 5.0, offset: [-16, 4, 16] };
    case 'heatshield':
      if (snap.ship.attachedToBooster) {
        transformVehicleLocalPoint(
          snap.booster,
          BOOSTER_COM_Y,
          SIM_CONSTANTS.BOOSTER_HEIGHT + 22,
          outPos,
        );
      } else {
        transformVehicleLocalPoint(snap.ship, SHIP_COM_Y, 22, outPos);
      }
      return { radius: 5.2, offset: [18, 4, 18] };
    case 'flaps4':
      if (snap.ship.attachedToBooster) {
        transformVehicleLocalPoint(
          snap.booster,
          BOOSTER_COM_Y,
          SIM_CONSTANTS.BOOSTER_HEIGHT + 24,
          outPos,
        );
      } else {
        transformVehicleLocalPoint(snap.ship, SHIP_COM_Y, 24, outPos);
      }
      return { radius: 6.5, offset: [20, 6, 22] };
    case 'raptor_vac':
      if (snap.ship.attachedToBooster) {
        transformVehicleLocalPoint(
          snap.booster,
          BOOSTER_COM_Y,
          SIM_CONSTANTS.BOOSTER_HEIGHT + 2.5,
          outPos,
        );
      } else {
        transformVehicleLocalPoint(snap.ship, SHIP_COM_Y, 2.5, outPos);
      }
      return { radius: 5.0, offset: [13, 3, 15] };
    case 'header_tanks':
      if (snap.ship.attachedToBooster) {
        transformVehicleLocalPoint(
          snap.booster,
          BOOSTER_COM_Y,
          SIM_CONSTANTS.BOOSTER_HEIGHT + 42.5,
          outPos,
        );
      } else {
        transformVehicleLocalPoint(snap.ship, SHIP_COM_Y, 42.5, outPos);
      }
      return { radius: 4.8, offset: [14, 4, 15] };
    case 'deluge_plate':
      outPos.set(0, 2.2, 0);
      return { radius: 7.0, offset: [18, 5, 20] };
    case 'qd_arm':
      outPos.set(-6, 90, 0);
      return { radius: 6.5, offset: [18, 6, 20] };
    case 'drawworks':
      outPos.set(-13, 144, 0);
      return { radius: 6.5, offset: [20, 8, 22] };
    case 'flap_actuators':
      if (snap.ship.attachedToBooster) {
        transformVehicleLocalPoint(
          snap.booster,
          BOOSTER_COM_Y,
          SIM_CONSTANTS.BOOSTER_HEIGHT + 38.5,
          outPos,
        );
      } else {
        transformVehicleLocalPoint(snap.ship, SHIP_COM_Y, 38.5, outPos);
      }
      return { radius: 5.0, offset: [15, 4, 16] };
    case 'avionics_starlink':
      if (snap.ship.attachedToBooster) {
        transformVehicleLocalPoint(
          snap.booster,
          BOOSTER_COM_Y,
          SIM_CONSTANTS.BOOSTER_HEIGHT + 35.5,
          outPos,
        );
      } else {
        transformVehicleLocalPoint(snap.ship, SHIP_COM_Y, 35.5, outPos);
      }
      return { radius: 4.8, offset: [-15, 4, 16] };
  }
}

function pickAutoDirectorMode(snap: SimSnapshot): CameraMode {
  switch (snap.phase) {
    case 'PAD_IGNITION':
      return 'telephoto';
    case 'LIFTOFF_ASCENT':
      return snap.phaseProgress < 0.52 ? 'overview' : 'engine_bay';
    case 'MAX_Q_SPACE':
      return 'overview';
    case 'HOT_STAGING':
      return 'overview';
    case 'BOOSTER_BOOSTBACK':
      return 'overview';
    case 'BOOSTER_CATCH':
      return 'chopsticks';
    case 'ORBIT_STARLINK':
      return 'overview';
    case 'SHIP_REENTRY':
      return 'flap_cam';
    case 'SHIP_BELLYFLOP_FLIP':
      return 'return_cam';
    case 'STAGE0_RESTACK':
      return 'overview';
    case 'SHIP_CATCH':
    case 'MISSION_COMPLETE':
      return 'chopsticks';
    case 'ABORT_DIVERT':
    default:
      return 'overview';
  }
}

export const CameraRig: React.FC<CameraRigProps> = ({
  snapshot,
  cameraMode,
  autoDirector = false,
  focusedLivePart = null,
}) => {
  const { camera } = useThree();
  const orbitRef = useRef<ComponentRef<typeof OrbitControls> | null>(null);
  // Lockstep snapshot ref: matches the exact frame rendered by Booster & Ship meshes (zero 1-frame desync!)
  const snapshotRef = useRef<SimSnapshot>(snapshot);
  snapshotRef.current = snapshot;

  // Pre-allocated scratch vectors (zero per-frame GC allocations)
  const desiredPos = useMemo(() => new THREE.Vector3(), []);
  const desiredLook = useMemo(() => new THREE.Vector3(), []);
  const desiredCamOffset = useMemo(() => new THREE.Vector3(), []);
  const desiredLookOffset = useMemo(() => new THREE.Vector3(), []);

  // Persistent focus-relative offsets & look target (zero lag at any rocket speed, zero snap)
  const currentCamOffset = useRef(new THREE.Vector3(136, -2, 174));
  const currentLookOffset = useRef(new THREE.Vector3(-6, -2, 0));
  const currentLook = useRef(new THREE.Vector3(-6, 72, 0));
  const prevFocus = useRef(new THREE.Vector3(0, 74, 0));
  const hasPrevFocus = useRef(false);
  const initialized = useRef(false);
  const blendTimer = useRef(BLEND_RAMP_DURATION);
  const prevModeRef = useRef<CameraMode>(cameraMode);
  const prevEffectiveModeRef = useRef<CameraMode>(cameraMode);
  const prevPhaseRef = useRef<string>('');
  const prevFocusedPartRef = useRef<InspectablePartId | null>(focusedLivePart);
  const preInspectPosRef = useRef(new THREE.Vector3());
  const preInspectLookRef = useRef(new THREE.Vector3());
  const wasFreeModeRef = useRef(false);
  const zoomOutTimerRef = useRef(0);
  const zoomOutStartPosRef = useRef(new THREE.Vector3());
  const zoomOutStartLookRef = useRef(new THREE.Vector3());

  const tmpFocus = useMemo(() => new THREE.Vector3(), []);
  const tmpDelta = useMemo(() => new THREE.Vector3(), []);
  const tmpQuat = useMemo(() => new THREE.Quaternion(), []);
  const tmpEuler = useMemo(() => new THREE.Euler(), []);
  const tmpOffset = useMemo(() => new THREE.Vector3(), []);
  const tmpLookOffset = useMemo(() => new THREE.Vector3(), []);
  const tmpCom = useMemo(() => new THREE.Vector3(), []);
  const tmpForward = useMemo(() => new THREE.Vector3(), []);
  const tmpRight = useMemo(() => new THREE.Vector3(), []);
  const worldUp = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const prevShakeOffset = useRef(new THREE.Vector3());
  const smoothedShakeAmp = useRef(0);
  const sonicBoomTraumaRef = useRef(0);
  const prevMachRef = useRef(0);
  const tmpShake = useMemo(() => new THREE.Vector3(), []);
  // Cinematic FOV breathing spring state (zero allocations, ±2.0° smooth pulse on phase/inspect transitions)
  const baseFovRef = useRef(DEFAULT_FOV);
  const fovBreathOffsetRef = useRef(0);
  const fovBreathVelRef = useRef(0);

  const computeFocusCenter = (snap: SimSnapshot, out: THREE.Vector3): THREE.Vector3 => {
    if (snap.phase === 'HOT_STAGING' && !snap.ship.attachedToBooster) {
      // Frame midpoint between separating Starship and Super Heavy
      return out.set(
        (snap.booster.pos.x + snap.ship.pos.x) * 0.5,
        (snap.booster.pos.y + SIM_CONSTANTS.BOOSTER_HEIGHT + snap.ship.pos.y + 18) * 0.5,
        (snap.booster.pos.z + snap.ship.pos.z) * 0.5,
      );
    }
    if (snap.focusVehicle === 'STACK') {
      return out.set(snap.booster.pos.x, snap.booster.pos.y + 52, snap.booster.pos.z);
    }
    if (snap.focusVehicle === 'SHIP') {
      if (snap.ship.attachedToBooster) {
        return out.set(
          snap.booster.pos.x,
          snap.booster.pos.y + SIM_CONSTANTS.BOOSTER_HEIGHT + 24,
          snap.booster.pos.z,
        );
      }
      return out.set(snap.ship.pos.x, snap.ship.pos.y + 24, snap.ship.pos.z);
    }
    return out.set(snap.booster.pos.x, snap.booster.pos.y + 34, snap.booster.pos.z);
  };

  // Cancel any active zoom-out glide immediately if user manually grabs OrbitControls
  useEffect(() => {
    const controls = orbitRef.current;
    if (!controls) return;
    const handleStart = () => {
      zoomOutTimerRef.current = 0;
    };
    controls.addEventListener('start', handleStart);
    return () => {
      controls.removeEventListener('start', handleStart);
    };
  }, []);

  // Smoothly hand off pose when switching between any two camera modes (including 'free')
  useEffect(() => {
    const prevMode = prevModeRef.current;
    prevModeRef.current = cameraMode;
    const snap = getLiveSnapshot();
    const focusNow = computeFocusCenter(snap, tmpFocus);

    // Always strip any prior shake offset before handing off camera pose
    if (prevShakeOffset.current.lengthSq() > 0) {
      camera.position.sub(prevShakeOffset.current);
      prevShakeOffset.current.set(0, 0, 0);
    }

    if (prevMode === 'free' && orbitRef.current) {
      currentLook.current.copy(orbitRef.current.target);
    }

    if (cameraMode === 'free') {
      zoomOutTimerRef.current = 0;
      smoothedShakeAmp.current = 0;
      prevFocus.current.copy(focusNow);
      hasPrevFocus.current = true;
      // OrbitControls stays mounted continuously: sync target synchronously for ZERO 1-frame snap
      if (orbitRef.current) {
        orbitRef.current.target.copy(currentLook.current);
        orbitRef.current.update();
      }
      return;
    }

    // Re-anchor focus-relative offsets to current camera pose and ramp damping smoothly
    currentCamOffset.current.copy(camera.position).sub(focusNow);
    currentLookOffset.current.copy(currentLook.current).sub(focusNow);
    prevFocus.current.copy(focusNow);
    hasPrevFocus.current = true;
    initialized.current = true;
    blendTimer.current = 0;
  }, [camera, cameraMode, tmpFocus]);

  useFrame(({ clock }, rawDelta) => {
    // Always read the exact live 60-144 FPS snapshot updated by SimTicker (matches imperative 3D meshes!)
    const snap = getLiveSnapshot();

    const activePart = focusedLivePart ?? null;
    const prevFocusedPart = prevFocusedPartRef.current;
    const focusedPartChanged = prevFocusedPart !== activePart;
    prevFocusedPartRef.current = activePart;

    let partMeta: { radius: number; offset: [number, number, number] } | null = null;
    const focus = activePart
      ? ((partMeta = computeLivePartWorldPosition(activePart, snap, tmpFocus)), tmpFocus)
      : computeFocusCenter(snap, tmpFocus);
    const phase = snap.phase;

    const camDist = camera.position.distanceTo(focus);
    rocketAudio.update(snap, camDist);

    const curMach = snap.machNumber ?? 0;
    const prevMach = prevMachRef.current;
    prevMachRef.current = curMach;
    if (
      snap.isRunning &&
      snap.hasLaunched &&
      snap.atmosphereFactor > 0.15 &&
      Math.abs(curMach - prevMach) < 1.5 &&
      ((prevMach < 1.0 && curMach >= 1.0) || (prevMach > 1.0 && curMach <= 1.0))
    ) {
      rocketAudio.triggerDoubleSonicBoom(
        THREE.MathUtils.clamp(snap.atmosphereFactor * 1.15, 0.35, 1.1),
      );
      sonicBoomTraumaRef.current = 0.55;
    }

    // Detect phase transitions / timeline jumps
    const phaseChanged = prevPhaseRef.current !== '' && prevPhaseRef.current !== phase;
    prevPhaseRef.current = phase;
    const focusJumpDist = hasPrevFocus.current
      ? focus.distanceTo(prevFocus.current)
      : 0;
    const focusTeleported =
      !focusedPartChanged && phaseChanged && focusJumpDist > FOCUS_TELEPORT_THRESHOLD;

    // Remove previous frame's shake cleanly before updating pose or offsets
    if (prevShakeOffset.current.lengthSq() > 0) {
      camera.position.sub(prevShakeOffset.current);
      prevShakeOffset.current.set(0, 0, 0);
    }

    const dt = Math.min(rawDelta, 0.05);
    const inSurfaceWorld = snap.atmosphereFactor >= 0.35;
    const effectiveMode: CameraMode =
      autoDirector && cameraMode !== 'free'
        ? pickAutoDirectorMode(snap)
        : cameraMode;

    // Smoothly transition PerspectiveCamera FOV (36° live macro-zoom, 20° telephoto, 44° standard)
    // layered with a smooth damped ±2.0° cinematic breathing spring pulse on phase & inspect transitions
    if (camera instanceof THREE.PerspectiveCamera) {
      if (phaseChanged) {
        fovBreathVelRef.current += 11.2;
      }
      if (focusedPartChanged) {
        fovBreathVelRef.current += activePart !== null ? -11.2 : 11.2;
      }

      const targetFov = activePart
        ? LIVE_FOCUS_FOV
        : effectiveMode === 'telephoto'
          ? TELEPHOTO_FOV
          : DEFAULT_FOV;
      const fovAlpha = 1 - Math.exp(-dt * 5.2);
      baseFovRef.current = THREE.MathUtils.lerp(baseFovRef.current, targetFov, fovAlpha);

      // Critically damped spring integration (stiffness 28, damping 10.6 -> ~±2.0° peak, zero overshoot jitter)
      const springAcc = -28.0 * fovBreathOffsetRef.current - 10.6 * fovBreathVelRef.current;
      fovBreathVelRef.current += springAcc * dt;
      fovBreathOffsetRef.current = THREE.MathUtils.clamp(
        fovBreathOffsetRef.current + fovBreathVelRef.current * dt,
        -2.0,
        2.0,
      );
      if (
        Math.abs(fovBreathOffsetRef.current) < 0.002 &&
        Math.abs(fovBreathVelRef.current) < 0.005
      ) {
        fovBreathOffsetRef.current = 0;
        fovBreathVelRef.current = 0;
      }

      const nextFov = baseFovRef.current + fovBreathOffsetRef.current;
      if (Math.abs(camera.fov - nextFov) > 0.005) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }
    }

    // Re-anchor focus-relative offsets smoothly whenever live-part zoom activates, switches, or exits
    if (focusedPartChanged) {
      if (prevFocusedPart === null && activePart !== null) {
        // Save pre-inspect pose so closing LivePartGlassCard glides back cleanly in ALL modes (including 'free')
        preInspectPosRef.current.copy(camera.position);
        preInspectLookRef.current.copy(
          orbitRef.current && cameraMode === 'free'
            ? orbitRef.current.target
            : currentLook.current,
        );
        wasFreeModeRef.current = cameraMode === 'free';
        zoomOutTimerRef.current = 0;
      } else if (prevFocusedPart !== null && activePart === null) {
        // Capture close-up pose & start 1.65s cubic ease-in-out glide back in ALL modes (including 'free')
        zoomOutStartPosRef.current.copy(camera.position);
        zoomOutStartLookRef.current.copy(currentLook.current);
        zoomOutTimerRef.current = ZOOM_OUT_DURATION;
      } else {
        zoomOutTimerRef.current = 0;
      }

      if (effectiveMode === 'free' && !activePart && orbitRef.current) {
        orbitRef.current.target.copy(currentLook.current);
        orbitRef.current.update();
      } else {
        currentCamOffset.current.copy(camera.position).sub(focus);
        currentLookOffset.current.copy(currentLook.current).sub(focus);
        initialized.current = true;
        blendTimer.current = 0;
      }
      prevFocus.current.copy(focus);
      hasPrevFocus.current = true;
    }

    if (activePart !== null || focusTeleported) {
      zoomOutTimerRef.current = 0;
    }

    if (!activePart && effectiveMode === 'free') {
      smoothedShakeAmp.current = 0;
      prevEffectiveModeRef.current = 'free';
      if (zoomOutTimerRef.current > 0) {
        // Silky 1.65s cubic ease-in-out zoom-out back to pre-inspect pose in 'free' mode
        if (hasPrevFocus.current && !focusTeleported) {
          tmpDelta.copy(focus).sub(prevFocus.current);
          if (tmpDelta.lengthSq() > 1e-8) {
            preInspectPosRef.current.add(tmpDelta);
            preInspectLookRef.current.add(tmpDelta);
            zoomOutStartPosRef.current.add(tmpDelta);
            zoomOutStartLookRef.current.add(tmpDelta);
          }
        }
        zoomOutTimerRef.current = Math.max(0, zoomOutTimerRef.current - dt);
        const u = 1 - zoomOutTimerRef.current / ZOOM_OUT_DURATION;
        const eased =
          u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
        camera.position.lerpVectors(
          zoomOutStartPosRef.current,
          preInspectPosRef.current,
          eased,
        );
        currentLook.current.lerpVectors(
          zoomOutStartLookRef.current,
          preInspectLookRef.current,
          eased,
        );
        if (inSurfaceWorld && camera.position.y < SURFACE_GROUND_CLAMP_Y) {
          camera.position.y = SURFACE_GROUND_CLAMP_Y;
        }
        if (orbitRef.current) {
          orbitRef.current.target.copy(currentLook.current);
          orbitRef.current.update();
        }
        prevFocus.current.copy(focus);
        hasPrevFocus.current = true;
        return;
      }

      if (orbitRef.current) {
        if (!hasPrevFocus.current || focusTeleported) {
          // Re-center cleanly on rocket if user jumped across space while in free cam
          const offset = tmpDelta.copy(camera.position).sub(orbitRef.current.target);
          if (offset.lengthSq() < 100 || offset.lengthSq() > 400000) {
            offset.set(58, 34, 72);
          }
          orbitRef.current.target.copy(focus);
          camera.position.copy(focus).add(offset);
          if (inSurfaceWorld && camera.position.y < SURFACE_GROUND_CLAMP_Y) {
            camera.position.y = SURFACE_GROUND_CLAMP_Y;
          }
          orbitRef.current.update();
        } else {
          // Track moving rocket continuously while allowing full 360° manual orbit
          tmpDelta.copy(focus).sub(prevFocus.current);
          if (tmpDelta.lengthSq() > 1e-8) {
            camera.position.add(tmpDelta);
            orbitRef.current.target.add(tmpDelta);
          }
          if (inSurfaceWorld && camera.position.y < SURFACE_GROUND_CLAMP_Y) {
            camera.position.y = SURFACE_GROUND_CLAMP_Y;
          }
        }
        currentLook.current.copy(orbitRef.current.target);
      } else if (inSurfaceWorld && camera.position.y < SURFACE_GROUND_CLAMP_Y) {
        camera.position.y = SURFACE_GROUND_CLAMP_Y;
      }
      prevFocus.current.copy(focus);
      hasPrevFocus.current = true;
      return;
    }

    const effectiveModeChanged = prevEffectiveModeRef.current !== effectiveMode;
    prevEffectiveModeRef.current = effectiveMode;

    if (!initialized.current) {
      currentCamOffset.current.copy(camera.position).sub(focus);
      currentLookOffset.current.copy(currentLook.current).sub(focus);
      initialized.current = true;
    }

    if (activePart && partMeta) {
      desiredPos.set(
        focus.x + partMeta.offset[0],
        focus.y + partMeta.offset[1],
        focus.z + partMeta.offset[2],
      );
      if (inSurfaceWorld && desiredPos.y < SURFACE_GROUND_CLAMP_Y) {
        desiredPos.y = SURFACE_GROUND_CLAMP_Y;
      }
      // Shift look target slightly left in camera-space so the zoomed component frames cleanly on right-center, clear of the left glass card
      tmpForward.copy(focus).sub(desiredPos);
      const zoomDist = tmpForward.length();
      if (zoomDist > 0.001) {
        tmpForward.divideScalar(zoomDist);
        tmpRight.crossVectors(tmpForward, worldUp);
        if (tmpRight.lengthSq() > 1e-6) {
          tmpRight.normalize();
        } else {
          tmpRight.set(1, 0, 0);
        }
        const leftShift = zoomDist * 0.145;
        desiredLook.copy(focus).addScaledVector(tmpRight, -leftShift);
      } else {
        desiredLook.copy(focus);
      }
    } else if (effectiveMode === 'overview') {
      switch (phase) {
        case 'PAD_IGNITION':
        case 'LIFTOFF_ASCENT': {
          desiredPos.set(focus.x + 136, focus.y - 2, focus.z + 174);
          desiredLook.set(focus.x - 6, focus.y - 2, focus.z);
          break;
        }
        case 'MAX_Q_SPACE': {
          desiredPos.set(focus.x + 54, focus.y - 8, focus.z + 66);
          desiredLook.copy(focus);
          break;
        }
        case 'HOT_STAGING': {
          desiredPos.set(focus.x + 52, focus.y - 4, focus.z + 64);
          desiredLook.copy(focus);
          break;
        }
        case 'BOOSTER_BOOSTBACK': {
          desiredPos.set(focus.x + 48, focus.y - 4, focus.z + 58);
          desiredLook.copy(focus);
          break;
        }
        case 'ORBIT_STARLINK': {
          // Camera on -X/+Z dorsal side facing directly into the Pez Dispenser bay & unfolding Starlink V3 train
          const orbitPhaseTime = snap.phaseTime ?? snap.phaseProgress * 24.0;
          const t1 = THREE.MathUtils.clamp(orbitPhaseTime / 4.5, 0, 1);
          const s = t1 * t1 * (3 - 2 * t1);
          const t2 = THREE.MathUtils.clamp((orbitPhaseTime - 4.5) / 15.5, 0, 1);
          const sp = t2 * t2 * (3 - 2 * t2);
          desiredPos.set(
            focus.x + THREE.MathUtils.lerp(-26, -54, s) - 24 * sp,
            focus.y + THREE.MathUtils.lerp(12, 26, s) + 12 * sp,
            focus.z + THREE.MathUtils.lerp(26, 62, s) + 42 * sp,
          );
          desiredLook.set(
            focus.x + THREE.MathUtils.lerp(-5, -18, s) - 26 * sp,
            focus.y + THREE.MathUtils.lerp(7, 2, s) + 2 * sp,
            focus.z,
          );
          break;
        }
        case 'SHIP_REENTRY': {
          desiredPos.set(focus.x + 40, focus.y - 6, focus.z + 48);
          desiredLook.copy(focus);
          break;
        }
        case 'SHIP_BELLYFLOP_FLIP': {
          desiredPos.set(focus.x + 50, focus.y - 4, focus.z + 58);
          desiredLook.copy(focus);
          break;
        }
        case 'ABORT_DIVERT': {
          if (snap.abortStage === 'IMPACT_EXPLOSION' || snap.offshoreExplosion) {
            desiredPos.set(focus.x + 162, Math.max(54, focus.y + 48), focus.z + 192);
            desiredLook.set(focus.x - 22, 44, focus.z);
          } else {
            desiredPos.set(focus.x + 68, Math.max(28, focus.y + 16), focus.z + 82);
            desiredLook.set(focus.x, Math.max(12, focus.y), focus.z);
          }
          break;
        }
        case 'STAGE0_RESTACK': {
          // Wide turnaround framing covering OLM (x=0), 146m Mechazilla Tower (x=-20), East standby (x=+20/+44), and hoisted 150m Starship
          const restackT = snap.phaseTime ?? snap.phaseProgress * 24.0;
          const act3Lift = THREE.MathUtils.smoothstep(restackT, 12.5, 16.5);
          desiredPos.set(162, THREE.MathUtils.lerp(74, 86, act3Lift), 204);
          desiredLook.set(12, THREE.MathUtils.lerp(64, 78, act3Lift), 0);
          break;
        }
        case 'BOOSTER_CATCH':
        case 'SHIP_CATCH':
        case 'MISSION_COMPLETE':
        default: {
          desiredPos.set(focus.x + 56, Math.max(58, focus.y + 4), focus.z + 68);
          desiredLook.set(focus.x - 4, Math.max(52, focus.y), focus.z);
          break;
        }
      }
    } else if (effectiveMode === 'chopsticks') {
      if (!inSurfaceWorld) {
        desiredPos.set(focus.x + 34, focus.y + 12, focus.z + 36);
        desiredLook.copy(focus);
      } else if (phase === 'LIFTOFF_ASCENT' && focus.y > 165) {
        // Track ascending rocket cleanly from chopsticks perspective
        desiredPos.set(30, snap.carriageY + 9, 34);
        desiredLook.copy(focus);
      } else {
        desiredPos.set(30, snap.carriageY + 9, 34);
        desiredLook.set(-2, snap.carriageY + 1, 0);
      }
    } else if (effectiveMode === 'booster_onboard') {
      const isShip = snap.focusVehicle === 'SHIP' && !snap.ship.attachedToBooster;
      const veh = isShip ? snap.ship : snap.booster;
      const comY = isShip ? 20 : 26;
      const topOffset = isShip ? 45.5 : 69.5;
      tmpCom.set(veh.pos.x, veh.pos.y + comY, veh.pos.z);
      tmpEuler.set(veh.roll, 0, veh.pitch);
      tmpQuat.setFromEuler(tmpEuler);
      // Cleanly outside Grid Fin sweep radius (> 12m radial clearance) to prevent lattice/hull clipping
      tmpOffset.set(isShip ? 9.8 : 10.6, topOffset - comY, isShip ? 8.6 : 9.2).applyQuaternion(tmpQuat);
      tmpLookOffset.set(0, -8 - comY, 0).applyQuaternion(tmpQuat);
      desiredPos.copy(tmpCom).add(tmpOffset);
      desiredLook.copy(tmpCom).add(tmpLookOffset);
    } else if (effectiveMode === 'flap_cam') {
      const isShipFree =
        snap.focusVehicle === 'SHIP' && !snap.ship.attachedToBooster;
      if (isShipFree) {
        const ship = snap.ship;
        const shipComY = 20;
        tmpCom.set(ship.pos.x, ship.pos.y + shipComY, ship.pos.z);
        tmpEuler.set(ship.roll, 0, ship.pitch);
        tmpQuat.setFromEuler(tmpEuler);
        tmpOffset.set(6.8, 42.5 - shipComY, 11.2).applyQuaternion(tmpQuat);
        tmpLookOffset.set(11.5, 4.0 - shipComY, -1.8).applyQuaternion(tmpQuat);
        desiredPos.copy(tmpCom).add(tmpOffset);
        desiredLook.copy(tmpCom).add(tmpLookOffset);
      } else {
        const booster = snap.booster;
        const boosterComY = 26;
        tmpCom.set(booster.pos.x, booster.pos.y + boosterComY, booster.pos.z);
        tmpEuler.set(booster.roll, 0, booster.pitch);
        tmpQuat.setFromEuler(tmpEuler);
        // > 12m radial clearance outside Grid Fin lattice sweep radius
        tmpOffset.set(9.6, 70.5 - boosterComY, 10.2).applyQuaternion(tmpQuat);
        tmpLookOffset.set(0.6, 6.0 - boosterComY, -1.5).applyQuaternion(tmpQuat);
        desiredPos.copy(tmpCom).add(tmpOffset);
        desiredLook.copy(tmpCom).add(tmpLookOffset);
      }
    } else if (effectiveMode === 'tower_top') {
      if (!inSurfaceWorld) {
        desiredPos.set(focus.x + 12, focus.y + 42, focus.z + 24);
        desiredLook.copy(focus);
      } else if (phase === 'LIFTOFF_ASCENT' && focus.y > 165) {
        desiredPos.set(-13, 134, 0);
        desiredLook.copy(focus);
      } else {
        desiredPos.set(-13, 134, 0);
        desiredLook.set(0, snap.carriageY - 2, 0);
      }
    } else if (effectiveMode === 'return_cam') {
      if (!inSurfaceWorld) {
        desiredPos.set(focus.x + 32, focus.y - 34, focus.z + 44);
        desiredLook.copy(focus);
      } else {
        desiredPos.set(44, 12, 56);
        desiredLook.copy(focus);
      }
    } else if (effectiveMode === 'telephoto') {
      // 120mm South Padre Island coastal observation lens (FOV narrowed to 20°)
      if (!inSurfaceWorld) {
        desiredPos.set(focus.x + 165, focus.y + 18, focus.z + 210);
        desiredLook.copy(focus);
      } else {
        desiredPos.set(210, 26, 260);
        desiredLook.copy(focus);
      }
    } else if (effectiveMode === 'engine_bay') {
      // Dramatic close-up Engine Bay Cam beside 33-Raptor (or 6-Raptor Ship) skirt looking down along nozzles
      const isShipFree =
        snap.focusVehicle === 'SHIP' && !snap.ship.attachedToBooster;
      if (isShipFree) {
        const ship = snap.ship;
        const shipComY = 20;
        tmpCom.set(ship.pos.x, ship.pos.y + shipComY, ship.pos.z);
        tmpEuler.set(ship.roll, 0, ship.pitch);
        tmpQuat.setFromEuler(tmpEuler);
        tmpOffset.set(6.6, 5.8 - shipComY, 5.2).applyQuaternion(tmpQuat);
        tmpLookOffset.set(0.0, -14.0 - shipComY, -1.0).applyQuaternion(tmpQuat);
        desiredPos.copy(tmpCom).add(tmpOffset);
        desiredLook.copy(tmpCom).add(tmpLookOffset);
      } else {
        const booster = snap.booster;
        const boosterComY = 26;
        tmpCom.set(booster.pos.x, booster.pos.y + boosterComY, booster.pos.z);
        tmpEuler.set(booster.roll, 0, booster.pitch);
        tmpQuat.setFromEuler(tmpEuler);
        tmpOffset.set(7.2, 6.5 - boosterComY, 5.4).applyQuaternion(tmpQuat);
        tmpLookOffset.set(0.0, -18.0 - boosterComY, -1.2).applyQuaternion(tmpQuat);
        desiredPos.copy(tmpCom).add(tmpOffset);
        desiredLook.copy(tmpCom).add(tmpLookOffset);
      }
    }

    const isVehicleMounted =
      !activePart &&
      (effectiveMode === 'booster_onboard' ||
        effectiveMode === 'flap_cam' ||
        effectiveMode === 'engine_bay');

    // Focus-relative desired offsets (camera rides continuously with focus at any speed)
    desiredCamOffset.copy(desiredPos).sub(focus);
    desiredLookOffset.copy(desiredLook).sub(focus);

    if (zoomOutTimerRef.current > 0 && !activePart && effectiveMode !== 'free') {
      // Silky 1.65s cubic ease-in-out glide from closed LivePartGlassCard back to active flight angle
      zoomOutTimerRef.current = Math.max(0, zoomOutTimerRef.current - dt);
      const u = 1 - zoomOutTimerRef.current / ZOOM_OUT_DURATION;
      const eased = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      camera.position.lerpVectors(zoomOutStartPosRef.current, desiredPos, eased);
      currentLook.current.lerpVectors(zoomOutStartLookRef.current, desiredLook, eased);
      if (inSurfaceWorld && camera.position.y < SURFACE_GROUND_CLAMP_Y) {
        camera.position.y = SURFACE_GROUND_CLAMP_Y;
      }
      if (orbitRef.current) {
        orbitRef.current.target.copy(currentLook.current);
      }
      currentCamOffset.current.copy(camera.position).sub(focus);
      currentLookOffset.current.copy(currentLook.current).sub(focus);
      blendTimer.current = BLEND_RAMP_DURATION;
    } else {
      if (focusTeleported) {
        // Focus teleported (>150m on timeline jump): snap directly so camera never flies across empty space
        currentCamOffset.current.copy(desiredCamOffset);
        currentLookOffset.current.copy(desiredLookOffset);
        blendTimer.current = BLEND_RAMP_DURATION;
      } else if (activePart) {
        // Gentle zoom-IN lerp onto inspected live component
        const alpha = 1 - Math.exp(-3.2 * dt);
        currentCamOffset.current.lerp(desiredCamOffset, alpha);
        currentLookOffset.current.lerp(desiredLookOffset, alpha);
      } else {
        if (phaseChanged || effectiveModeChanged) {
          blendTimer.current = 0;
        }
        blendTimer.current = Math.min(BLEND_RAMP_DURATION, blendTimer.current + dt);
        const rampT = blendTimer.current / BLEND_RAMP_DURATION;
        const smoothRamp = rampT * rampT * (3 - 2 * rampT);
        const targetRate = isVehicleMounted ? TRACK_RATE_MOUNTED : TRACK_RATE_DEFAULT;
        const rate = BLEND_START_RATE + (targetRate - BLEND_START_RATE) * smoothRamp;
        const alpha = 1 - Math.exp(-dt * rate);

        currentCamOffset.current.lerp(desiredCamOffset, alpha);
        currentLookOffset.current.lerp(desiredLookOffset, alpha);
      }

      camera.position.copy(focus).add(currentCamOffset.current);
      if (inSurfaceWorld && camera.position.y < SURFACE_GROUND_CLAMP_Y) {
        camera.position.y = SURFACE_GROUND_CLAMP_Y;
        currentCamOffset.current.y = camera.position.y - focus.y;
      }
      currentLook.current.copy(focus).add(currentLookOffset.current);
    }

    prevFocus.current.copy(focus);
    hasPrevFocus.current = true;

    // Subtle, natural thrust-coupled Camera Shake (zero in Standby / Paused / Mission Complete)
    let targetShakeAmp = 0;
    if (snap.isRunning && snap.hasLaunched && phase !== 'MISSION_COMPLETE') {
      const boosterPower =
        snap.booster.visible && snap.booster.activeEngines > 0
          ? snap.booster.throttle *
            (0.35 + 0.65 * Math.min(1, snap.booster.activeEngines / 33))
          : 0;
      const shipPower =
        snap.ship.visible && snap.ship.activeEngines > 0
          ? snap.ship.throttle *
            (0.28 + 0.37 * Math.min(1, snap.ship.activeEngines / 6))
          : 0;
      const reentryBuffet = snap.ship.plasmaIntensity * 0.22;
      const activePower = Math.max(boosterPower, shipPower, reentryBuffet);

      if (activePower > 0.01) {
        const dist = camera.position.distanceTo(focus);
        const distAtten = 1 / (1 + Math.pow(dist / 105, 1.3));
        const padProximityBoost =
          snap.booster.visible && snap.booster.activeEngines >= 13 && snap.booster.pos.y < 140
            ? 1.0 + 0.45 * (1 - snap.booster.pos.y / 140)
            : 1.0;
        const maxAmp = activePart ? 0.14 : isVehicleMounted ? 0.18 : 0.48;
        targetShakeAmp = activePower * distAtten * maxAmp * padProximityBoost;
      }
    }

    sonicBoomTraumaRef.current = Math.max(0, sonicBoomTraumaRef.current - dt * 1.35);
    if (sonicBoomTraumaRef.current > 0.001) {
      targetShakeAmp += sonicBoomTraumaRef.current * 0.48;
    }

    const shakeSmooth = 1 - Math.exp(-dt * 9.0);
    smoothedShakeAmp.current +=
      (targetShakeAmp - smoothedShakeAmp.current) * shakeSmooth;

    const amp = smoothedShakeAmp.current;
    if (amp > 0.0008) {
      const t = clock.getElapsedTime();
      const preY = camera.position.y;
      tmpShake.set(
        (Math.sin(t * 13.7) * 0.6 + Math.sin(t * 31.3 + 1.1) * 0.4) * amp,
        (Math.cos(t * 11.9 + 0.7) * 0.6 + Math.cos(t * 35.9 + 2.4) * 0.4) * amp,
        (Math.sin(t * 12.5 + 2.1) * 0.6 + Math.cos(t * 28.7 + 0.4) * 0.4) *
          amp *
          0.6,
      );
      camera.position.add(tmpShake);
      if (inSurfaceWorld && camera.position.y < SURFACE_GROUND_CLAMP_Y) {
        camera.position.y = SURFACE_GROUND_CLAMP_Y;
        tmpShake.y = camera.position.y - preY;
      }
      prevShakeOffset.current.copy(tmpShake);
    }

    camera.lookAt(currentLook.current);
  });

  // Always keep OrbitControls mounted to prevent unmount/remount [0,0,0] target flashes.
  // CRITICAL: disable enableDamping whenever not in 'free' mode so drei's internal OrbitControls
  // useFrame never calls controls.update() and fights CameraRig's camera.lookAt()!
  const isFreeOrbitActive = cameraMode === 'free' && !focusedLivePart;
  return (
    <OrbitControls
      ref={orbitRef}
      enabled={isFreeOrbitActive}
      makeDefault
      enableDamping={isFreeOrbitActive}
      dampingFactor={0.08}
      minDistance={16}
      maxDistance={900}
      maxPolarAngle={Math.PI * 0.85}
    />
  );
};

export default CameraRig;
