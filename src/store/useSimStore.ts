import { create } from 'zustand';
import { MechazillaEngine } from '../sim/physicsEngine';
import {
  CameraMode,
  DEFAULT_PARAMS,
  InspectablePartId,
  MissionPhase,
  SCENARIO_PRESETS,
  SIM_CONSTANTS,
  ScenarioId,
  SimParams,
  SimSnapshot,
  VisualOptions,
} from '../sim/types';

export interface SimStoreState {
  params: SimParams;
  visuals: VisualOptions;
  cameraMode: CameraMode;
  activeScenario: ScenarioId;
  snapshot: SimSnapshot;
  inspectedPart: InspectablePartId | null;
  focusedLivePart: InspectablePartId | null;
  isPrinciplesOpen: boolean;
  isTelemetryOpen: boolean;
  isControlOpen: boolean;

  setParams: (patch: Partial<SimParams>) => void;
  applyScenario: (id: ScenarioId) => void;
  jumpToPhase: (phase: MissionPhase) => void;
  launchMission: () => void;
  setVisuals: (patch: Partial<VisualOptions>) => void;
  setCameraMode: (mode: CameraMode) => void;
  setInspectedPart: (part: InspectablePartId | null) => void;
  setFocusedLivePart: (part: InspectablePartId | null) => void;
  setPrinciplesOpen: (open: boolean) => void;
  setTelemetryOpen: (open: boolean) => void;
  setControlOpen: (open: boolean) => void;
  toggleRun: () => void;
  reset: () => void;
  stepOnce: () => void;
  tick: (deltaSec: number) => void;
  triggerGust: (strengthMs?: number) => void;
  triggerAbort: (reason?: string) => void;
}

const DEFAULT_SCENARIO: ScenarioId = 'full_mission';

const DEFAULT_VISUALS: VisualOptions = {
  showVectors: false,
  showTrajectory: false,
  showCatchEnvelope: false,
  showExhaustFX: true,
  showAirflow: false,
  showXRay: false,
  showAnnotations: false,
  thermalMode: false,
  timeScale: 1.0,
  timeOfDay: 'dawn',
  autoDirector: false,
};

const initialPreset = SCENARIO_PRESETS[DEFAULT_SCENARIO];
const initialParams: SimParams = {
  ...DEFAULT_PARAMS,
  ...initialPreset.patch,
  stormWeather: false,
  stormLaunchOutcome: 'auto',
};

const initialAutoLaunch = initialPreset.startPhase !== 'PAD_IGNITION';
const engine = new MechazillaEngine(initialParams, initialPreset.startPhase, initialAutoLaunch);
const initialSnapshot: SimSnapshot = engine.getSnapshot(initialAutoLaunch);

let liveSnapshot: SimSnapshot = initialSnapshot;
let lastUiSyncMs = 0;

/** Zero-allocation live snapshot reader for 60-144 FPS Three.js useFrame loops */
export function getLiveSnapshot(): SimSnapshot {
  return liveSnapshot;
}

export const useSimStore = create<SimStoreState>((set, get) => ({
  params: initialParams,
  visuals: DEFAULT_VISUALS,
  cameraMode: 'overview',
  activeScenario: DEFAULT_SCENARIO,
  snapshot: initialSnapshot,
  inspectedPart: null,
  focusedLivePart: null,
  isPrinciplesOpen: false,
  isTelemetryOpen: false,
  isControlOpen: false,

  setParams: (patch) =>
    set((state) => ({
      params: {
        ...state.params,
        ...patch,
        pidPos: patch.pidPos ? { ...state.params.pidPos, ...patch.pidPos } : state.params.pidPos,
        pidAtt: patch.pidAtt ? { ...state.params.pidAtt, ...patch.pidAtt } : state.params.pidAtt,
        pidVert: patch.pidVert
          ? { ...state.params.pidVert, ...patch.pidVert }
          : state.params.pidVert,
        failures: patch.failures
          ? { ...state.params.failures, ...patch.failures }
          : state.params.failures,
      },
    })),

  applyScenario: (id) => {
    const preset = SCENARIO_PRESETS[id];
    const nextParams: SimParams = {
      ...DEFAULT_PARAMS,
      ...preset.patch,
      stormWeather: get().visuals.timeOfDay === 'storm',
      stormLaunchOutcome: get().params.stormLaunchOutcome,
      failures: {
        ...DEFAULT_PARAMS.failures,
        ...preset.patch.failures,
      },
    };
    const autoLaunch = preset.startPhase !== 'PAD_IGNITION';
    const snap = engine.reset(nextParams, preset.startPhase, autoLaunch);
    liveSnapshot = { ...snap, isRunning: autoLaunch };
    lastUiSyncMs = performance.now();
    set({
      activeScenario: id,
      params: nextParams,
      snapshot: liveSnapshot,
    });
  },

  jumpToPhase: (phase) => {
    const { params } = get();
    const autoLaunch = phase !== 'PAD_IGNITION';
    const snap = engine.jumpToPhase(phase, params, autoLaunch);
    liveSnapshot = { ...snap, isRunning: autoLaunch };
    lastUiSyncMs = performance.now();
    set({
      snapshot: liveSnapshot,
    });
  },

  launchMission: () => {
    const snap = engine.launch();
    liveSnapshot = { ...snap, isRunning: true };
    lastUiSyncMs = performance.now();
    set({
      snapshot: liveSnapshot,
    });
  },

  setVisuals: (patch) =>
    set((state) => ({
      visuals: { ...state.visuals, ...patch },
      ...(patch.timeOfDay !== undefined
        ? {
            params: {
              ...state.params,
              stormWeather: patch.timeOfDay === 'storm',
            },
          }
        : {}),
    })),

  setCameraMode: (mode) => set({ cameraMode: mode }),

  setInspectedPart: (part) =>
    set((state) => ({
      inspectedPart: part,
      focusedLivePart: part !== null ? null : state.focusedLivePart,
    })),

  setFocusedLivePart: (part) =>
    set((state) => ({
      focusedLivePart: part,
      inspectedPart: part !== null ? null : state.inspectedPart,
    })),

  setPrinciplesOpen: (open) => set({ isPrinciplesOpen: open }),
  setTelemetryOpen: (open) => set({ isTelemetryOpen: open }),
  setControlOpen: (open) => set({ isControlOpen: open }),

  toggleRun: () => {
    const { snapshot } = get();
    if (!snapshot.isRunning && snapshot.phase === 'PAD_IGNITION' && !snapshot.hasLaunched) {
      get().launchMission();
      return;
    }
    const nextRun = !snapshot.isRunning;
    liveSnapshot = { ...liveSnapshot, isRunning: nextRun };
    lastUiSyncMs = performance.now();
    set({ snapshot: liveSnapshot });
  },

  reset: () => {
    const { activeScenario, params } = get();
    const preset = SCENARIO_PRESETS[activeScenario];
    const autoLaunch = preset.startPhase !== 'PAD_IGNITION';
    const snap = engine.reset(params, preset.startPhase, autoLaunch);
    liveSnapshot = { ...snap, isRunning: autoLaunch };
    lastUiSyncMs = performance.now();
    set({ snapshot: liveSnapshot });
  },

  stepOnce: () => {
    const { params } = get();
    const snap = engine.step(SIM_CONSTANTS.DT, params);
    liveSnapshot = { ...snap, isRunning: false };
    lastUiSyncMs = performance.now();
    set({ snapshot: liveSnapshot });
  },

  tick: (deltaSec) => {
    if (!liveSnapshot.isRunning) return;
    const { params, visuals } = get();

    const clampedDelta = Math.min(Math.max(deltaSec, 0.001), 0.05);
    const scaledDelta = clampedDelta * Math.max(0.1, visuals.timeScale);
    const substeps = Math.max(
      1,
      Math.min(8, Math.ceil(scaledDelta / SIM_CONSTANTS.DT)),
    );
    const subDt = scaledDelta / substeps;

    const prevPhase = liveSnapshot.phase;
    let latestSnap = liveSnapshot;
    for (let i = 0; i < substeps; i++) {
      latestSnap = engine.step(subDt, params);
    }
    liveSnapshot = { ...latestSnap, isRunning: true };

    // Throttle React HUD updates to ~13 Hz (75ms) unless phase changed -> eliminates 80% React overhead!
    const now = performance.now();
    if (liveSnapshot.phase !== prevPhase || now - lastUiSyncMs >= 75) {
      lastUiSyncMs = now;
      set({ snapshot: liveSnapshot });
    }
  },

  triggerGust: (strengthMs = 14) => {
    engine.injectGust(strengthMs);
    const { snapshot } = get();
    set({
      snapshot: engine.getSnapshot(snapshot.isRunning),
    });
  },

  triggerAbort: (reason = 'Người vận hành kích hoạt hủy bắt thủ công né tháp Stage 0.') => {
    engine.forceAbort(reason);
    const { snapshot } = get();
    set({
      snapshot: engine.getSnapshot(snapshot.isRunning),
    });
  },
}));
