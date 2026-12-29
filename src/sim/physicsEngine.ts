import {
  ActiveFocusVehicle,
  MissionPhase,
  MISSION_PHASES,
  SIM_CONSTANTS,
  SimEvent,
  SimParams,
  SimSnapshot,
  StarlinkSatState,
  TelemetryPoint,
  Vec3,
  VehicleKinematics,
} from './types';

const PHASE_DURATIONS: Partial<Record<MissionPhase, number>> = {
  PAD_IGNITION: 5.0,
  LIFTOFF_ASCENT: 18.0,
  MAX_Q_SPACE: 18.0,
  HOT_STAGING: 8.0,
  BOOSTER_BOOSTBACK: 18.0,
  ORBIT_STARLINK: 18.0,
  SHIP_REENTRY: 22.0,
  SHIP_BELLYFLOP_FLIP: 16.0,
};

const SHIP_DRY_MASS_KG = 120_000;
const STARLINK_COUNT = 8;
const PEZ_SLOT_POS: Vec3 = { x: -4.7, y: 30.0, z: 0 };
const PEZ_EJECT_VEL: Vec3 = { x: -7.5, y: 1.2, z: 0 };
const STARLINK_RELEASE_MIN_DIST = 14.0;
const STARLINK_UNFOLD_MIN_DIST = 10.0;
const STARLINK_UNFOLD_DURATION = 1.5;
const MAX_TRAJECTORY_POINTS = 400;
const MAX_TELEMETRY_POINTS = 360;
const MAX_EVENTS = 60;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function makeDefaultVehicle(pos: Vec3, visible: boolean): VehicleKinematics {
  return {
    visible,
    pos: { ...pos },
    vel: { x: 0, y: 0, z: 0 },
    acc: { x: 0, y: 0, z: 0 },
    pitch: 0,
    roll: 0,
    pitchRate: 0,
    rollRate: 0,
    throttle: 0,
    activeEngines: 0,
    thrustMN: 0,
    gimbalPitch: 0,
    gimbalRoll: 0,
    fuelPct: 100,
  };
}

function createInitialStarlinks(): StarlinkSatState[] {
  return Array.from({ length: STARLINK_COUNT }, (_, id) => ({
    id,
    deployed: false,
    pos: { ...PEZ_SLOT_POS },
    vel: { x: 0, y: 0, z: 0 },
    panelOpen: 0,
  }));
}

export class MechazillaEngine {
  private time = 0;
  private phase: MissionPhase = 'PAD_IGNITION';
  private phaseTime = 0;
  private phaseProgress = 0;
  private focusVehicle: ActiveFocusVehicle = 'STACK';
  private isFullMission = true;

  private displayAltitudeKm = 0;
  private displaySpeedKmh = 0;
  private gForce = 1.0;
  private atmosphereFactor = 1;
  private hasLaunched = false;
  private holdDownClampOpen = 0;
  private holdDownEventPushed = false;
  private rcsVentIntensity = 0;
  private rcsVentTimer = 0;

  private booster: SimSnapshot['booster'];
  private ship: SimSnapshot['ship'];

  // Chopsticks & pad state
  private carriageY: number = SIM_CONSTANTS.CATCH_TARGET_Y;
  private armGapZ: number = SIM_CONSTANTS.ARM_OPEN_GAP;
  private clampProgress = 0;
  private shockCompressionY = 0;
  private shockForceMN = 0;
  private leftArmForceMN = 0;
  private rightArmForceMN = 0;
  private hydraulicPressureBar = 180;
  private waterDelugeIntensity = 0;

  // Control & safety state
  private posErrorX = 0;
  private posErrorZ = 0;
  private altError = 0;
  private pidOutX = 0;
  private pidOutY = 0;
  private pidOutZ = 0;
  private intX = 0;
  private intY = 0;
  private intZ = 0;

  private currentWindMs = 0;
  private windForceMN = 0;
  private manualGustMs = 0;
  private manualGustDecay = 0;
  private safetyScore = 100;
  private abortReason: string | null = null;

  private boosterCaught = false;
  private shipCaught = false;
  private inContact = false;
  private securedTimer = 0;
  private postCatchHoldTimer = 0;
  private abortVehicle: 'BOOSTER' | 'SHIP' = 'BOOSTER';

  // Sampling timers
  private sampleAccum = 0;
  private trajAccum = 0;

  private trajectory: Vec3[] = [];
  private telemetry: TelemetryPoint[] = [];
  private events: SimEvent[] = [];

  constructor(
    params: SimParams,
    startPhase: MissionPhase = 'PAD_IGNITION',
    autoLaunch = false,
  ) {
    this.booster = {
      ...makeDefaultVehicle({ x: 0, y: SIM_CONSTANTS.OLM_DECK_Y, z: 0 }, true),
      catchPinY: SIM_CONSTANTS.OLM_DECK_Y + SIM_CONSTANTS.CATCH_PIN_LOCAL_Y,
      gridFinAngle: 0,
      hotStageGlow: 0,
    };
    this.ship = {
      ...makeDefaultVehicle(
        { x: 0, y: SIM_CONSTANTS.OLM_DECK_Y + SIM_CONSTANTS.BOOSTER_HEIGHT, z: 0 },
        true,
      ),
      attachedToBooster: true,
      catchPinY:
        SIM_CONSTANTS.OLM_DECK_Y +
        SIM_CONSTANTS.BOOSTER_HEIGHT +
        SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y,
      forwardFlapAngle: 0,
      aftFlapAngle: 0,
      plasmaIntensity: 0,
      pezDoorOpen: 0,
      starlinks: createInitialStarlinks(),
      deployedStarlinkCount: 0,
    };
    this.reset(params, startPhase, autoLaunch);
  }

  public reset(
    params: SimParams,
    startPhase: MissionPhase = 'PAD_IGNITION',
    autoLaunch = false,
  ): SimSnapshot {
    this.isFullMission = startPhase === 'PAD_IGNITION';
    this.hasLaunched = startPhase !== 'PAD_IGNITION' || autoLaunch;
    this.boosterCaught = false;
    this.shipCaught = false;
    this.abortReason = null;
    this.manualGustMs = 0;
    this.manualGustDecay = 0;
    this.rcsVentTimer = 0;
    this.rcsVentIntensity = 0;
    this.trajectory = [];
    this.telemetry = [];
    this.events = [];
    this.sampleAccum = 0;
    this.trajAccum = 0;

    return this.enterPhase(startPhase, params, true, this.hasLaunched);
  }

  public launch(): SimSnapshot {
    this.hasLaunched = true;
    this.pushEvent('info', 'Kích hoạt chuỗi đánh lửa 33 động cơ Raptor trên bệ phóng Starbase.');
    return this.getSnapshot(true);
  }

  public jumpToPhase(
    phase: MissionPhase,
    params: SimParams,
    autoLaunch = phase !== 'PAD_IGNITION',
  ): SimSnapshot {
    if (phase === 'PAD_IGNITION') {
      this.isFullMission = true;
    }
    this.hasLaunched = phase !== 'PAD_IGNITION' || autoLaunch;
    this.abortReason = null;
    this.manualGustMs = 0;
    this.manualGustDecay = 0;
    this.rcsVentTimer = 0;
    this.rcsVentIntensity = 0;
    this.trajectory = [];
    return this.enterPhase(phase, params, true, this.hasLaunched);
  }

  public injectGust(strengthMs: number): void {
    this.manualGustMs = strengthMs;
    this.manualGustDecay = 5.0;
    this.pushEvent(
      'warn',
      `Gió giật đột ngột +${strengthMs.toFixed(1)} m/s tác động vào hành lang bắt!`,
    );
  }

  public forceAbort(reason: string): void {
    if (this.phase === 'ABORT_DIVERT' || this.phase === 'MISSION_COMPLETE') {
      return;
    }
    this.abortVehicle = this.focusVehicle === 'SHIP' ? 'SHIP' : 'BOOSTER';
    this.abortReason = reason;
    this.phase = 'ABORT_DIVERT';
    this.phaseTime = 0;
    this.phaseProgress = 0;
    this.inContact = false;
    this.securedTimer = 0;
    this.pushEvent('danger', `ABORT KÍCH HOẠT: ${reason}`);
  }

  private pushEvent(level: SimEvent['level'], message: string): void {
    this.events = [
      ...this.events.slice(-(MAX_EVENTS - 1)),
      {
        time: this.time,
        phase: this.phase,
        level,
        message,
      },
    ];
  }

  private resetCatchControlState(): void {
    this.intX = 0;
    this.intY = 0;
    this.intZ = 0;
    this.pidOutX = 0;
    this.pidOutY = 0;
    this.pidOutZ = 0;
    this.inContact = false;
    this.securedTimer = 0;
    this.postCatchHoldTimer = 0;
    this.carriageY = SIM_CONSTANTS.CATCH_TARGET_Y;
    this.clampProgress = 0;
    this.armGapZ = SIM_CONSTANTS.ARM_OPEN_GAP;
    this.shockCompressionY = 0;
    this.shockForceMN = 0;
    this.leftArmForceMN = 0;
    this.rightArmForceMN = 0;
    this.hydraulicPressureBar = 180;
    this.safetyScore = 100;
  }

  private enterPhase(
    phase: MissionPhase,
    params: SimParams,
    isResetOrJump: boolean,
    isRunning = true,
  ): SimSnapshot {
    this.phase = phase;
    this.phaseTime = 0;
    this.phaseProgress = 0;

    if (isResetOrJump) {
      const meta = MISSION_PHASES.find((m) => m.id === phase);
      this.time = meta ? meta.startTime : 0;
    }

    if (phase !== 'MISSION_COMPLETE') {
      this.resetCatchControlState();
    }
    this.waterDelugeIntensity = 0;
    this.holdDownClampOpen = phase === 'PAD_IGNITION' ? 0 : 1;
    this.holdDownEventPushed = false;

    switch (phase) {
      case 'PAD_IGNITION': {
        this.focusVehicle = 'STACK';
        this.displayAltitudeKm = 0;
        this.displaySpeedKmh = 0;
        this.gForce = 1.0;
        this.atmosphereFactor = 1.0;
        this.holdDownClampOpen = 0;
        this.waterDelugeIntensity = 0.12;
        this.carriageY = 74;
        this.clampProgress = 0;
        this.armGapZ = SIM_CONSTANTS.ARM_OPEN_GAP;
        this.booster = {
          ...makeDefaultVehicle({ x: 0, y: SIM_CONSTANTS.OLM_DECK_Y, z: 0 }, true),
          catchPinY: SIM_CONSTANTS.OLM_DECK_Y + SIM_CONSTANTS.CATCH_PIN_LOCAL_Y,
          gridFinAngle: 0,
          hotStageGlow: 0,
          fuelPct: 100,
        };
        this.ship = {
          ...makeDefaultVehicle(
            { x: 0, y: SIM_CONSTANTS.OLM_DECK_Y + SIM_CONSTANTS.BOOSTER_HEIGHT, z: 0 },
            true,
          ),
          attachedToBooster: true,
          catchPinY:
            SIM_CONSTANTS.OLM_DECK_Y +
            SIM_CONSTANTS.BOOSTER_HEIGHT +
            SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y,
          forwardFlapAngle: 0,
          aftFlapAngle: 0,
          plasmaIntensity: 0,
          pezDoorOpen: 0,
          starlinks: createInitialStarlinks(),
          deployedStarlinkCount: 0,
          fuelPct: 100,
        };
        if (this.hasLaunched) {
          this.pushEvent('info', 'Kích hoạt chuỗi đánh lửa 33 động cơ Raptor trên bệ phóng Starbase.');
        } else {
          this.pushEvent('info', 'Tổ hợp Starship sẵn sàng trên bệ phóng Starbase, chờ lệnh phóng.');
        }
        break;
      }

      case 'LIFTOFF_ASCENT': {
        this.focusVehicle = 'STACK';
        this.displayAltitudeKm = 0;
        this.displaySpeedKmh = 0;
        this.gForce = 1.35;
        this.atmosphereFactor = 1.0;
        this.holdDownClampOpen = 1;
        this.carriageY = 74;
        this.clampProgress = 0;
        this.armGapZ = SIM_CONSTANTS.ARM_OPEN_GAP;
        this.booster.visible = true;
        this.booster.pos = { x: 0, y: SIM_CONSTANTS.OLM_DECK_Y, z: 0 };
        this.booster.pitch = 0;
        this.booster.roll = 0;
        this.booster.activeEngines = 33;
        this.booster.throttle = 1.0;
        this.booster.thrustMN = 33 * 2.3;
        this.ship.visible = true;
        this.ship.attachedToBooster = true;
        this.ship.pos = {
          x: 0,
          y: SIM_CONSTANTS.OLM_DECK_Y + SIM_CONSTANTS.BOOSTER_HEIGHT,
          z: 0,
        };
        this.ship.activeEngines = 0;
        this.ship.throttle = 0;
        this.ship.thrustMN = 0;
        this.waterDelugeIntensity = 1.0;
        this.pushEvent('success', 'LIFTOFF! Starship rời bệ phóng Stage 0 với lực đẩy 75.9 MN.');
        break;
      }

      case 'MAX_Q_SPACE': {
        this.focusVehicle = 'STACK';
        this.displayAltitudeKm = 24;
        this.displaySpeedKmh = 2600;
        this.gForce = 2.8;
        this.atmosphereFactor = 0.34;
        this.booster.visible = true;
        this.booster.pos = { x: 220, y: 1150, z: 0 };
        this.booster.pitch = -0.24;
        this.booster.activeEngines = 33;
        this.booster.throttle = 0.95;
        this.booster.thrustMN = 33 * 2.3 * 0.95;
        this.ship.visible = true;
        this.ship.attachedToBooster = true;
        this.syncAttachedShip();
        this.pushEvent('info', 'Vượt qua vùng áp suất động cực đại, rời khí quyển tiến vào không gian.');
        break;
      }

      case 'HOT_STAGING': {
        this.focusVehicle = 'STACK';
        this.displayAltitudeKm = 72;
        this.displaySpeedKmh = 7200;
        this.gForce = 1.8;
        this.atmosphereFactor = 0.01;
        this.booster.visible = true;
        this.booster.pos = { x: 520, y: 1850, z: 0 };
        this.booster.pitch = -0.45;
        this.booster.activeEngines = 3;
        this.booster.throttle = 0.45;
        this.booster.thrustMN = 3 * 2.3 * 0.45;
        this.booster.hotStageGlow = 0.2;
        this.ship.visible = true;
        this.ship.attachedToBooster = true;
        this.ship.activeEngines = 0;
        this.ship.throttle = 0;
        this.ship.thrustMN = 0;
        this.syncAttachedShip();
        this.pushEvent('info', 'Chuẩn bị tách tầng nóng ở độ cao 72 km.');
        break;
      }

      case 'BOOSTER_BOOSTBACK': {
        this.focusVehicle = 'BOOSTER';
        this.displayAltitudeKm = 70;
        this.displaySpeedKmh = 4600;
        this.gForce = 1.4;
        this.atmosphereFactor = 0.02;
        this.booster.visible = true;
        this.booster.pos = { x: 320, y: 980, z: params.initialOffsetZ * 3 };
        this.booster.pitch = -0.45;
        this.booster.roll = 0;
        this.booster.activeEngines = 13;
        this.booster.throttle = 0.85;
        this.booster.thrustMN = 13 * 2.3 * 0.85;
        this.booster.hotStageGlow = 0.1;
        this.booster.fuelPct = 22;
        this.ship.visible = false;
        this.ship.attachedToBooster = false;
        this.pushEvent('info', 'Super Heavy lật thân 180 độ, đốt quay đầu về Starbase.');
        break;
      }

      case 'BOOSTER_CATCH': {
        this.focusVehicle = 'BOOSTER';
        this.displayAltitudeKm = 0.205;
        this.displaySpeedKmh = 166;
        this.gForce = 1.8;
        this.atmosphereFactor = 1.0;
        this.boosterCaught = false;
        this.booster = {
          ...makeDefaultVehicle(
            { x: params.initialOffsetX, y: 205, z: params.initialOffsetZ },
            true,
          ),
          vel: { x: -2.5, y: -46, z: -0.5 },
          pitch: 0.04,
          roll: 0,
          activeEngines: 13,
          throttle: 0.25,
          thrustMN: 13 * 2.3 * 0.25,
          fuelPct: 8.5,
          catchPinY: 205 + SIM_CONSTANTS.CATCH_PIN_LOCAL_Y,
          gridFinAngle: 0,
          hotStageGlow: 0,
        };
        this.ship.visible = false;
        this.ship.attachedToBooster = false;
        this.trajectory = [{ ...this.booster.pos }];
        this.pushEvent('info', 'Super Heavy vào hành lang bắt số 1, kích hoạt điều khiển PID.');
        break;
      }

      case 'ORBIT_STARLINK': {
        this.focusVehicle = 'SHIP';
        this.displayAltitudeKm = 210;
        this.displaySpeedKmh = 27600;
        this.gForce = 0.0;
        this.atmosphereFactor = 0.0;
        this.booster.visible = false;
        this.ship = {
          ...makeDefaultVehicle({ x: 0, y: 120, z: 0 }, true),
          attachedToBooster: false,
          pitch: -0.15,
          roll: 0,
          activeEngines: 0,
          throttle: 0,
          thrustMN: 0,
          fuelPct: 18,
          catchPinY: 120 + SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y,
          forwardFlapAngle: 0,
          aftFlapAngle: 0,
          plasmaIntensity: 0,
          pezDoorOpen: 0,
          starlinks: createInitialStarlinks(),
          deployedStarlinkCount: 0,
        };
        this.pushEvent('info', 'Starship ổn định quỹ đạo 210 km, mở khe thả vệ tinh Starlink.');
        break;
      }

      case 'SHIP_REENTRY': {
        this.focusVehicle = 'SHIP';
        this.displayAltitudeKm = 110;
        this.displaySpeedKmh = 27400;
        this.gForce = 1.0;
        this.atmosphereFactor = 0.01;
        this.booster.visible = false;
        this.ship = {
          ...makeDefaultVehicle({ x: -160, y: 980, z: 0 }, true),
          attachedToBooster: false,
          pitch: -1.15,
          roll: 0,
          activeEngines: 0,
          throttle: 0,
          thrustMN: 0,
          fuelPct: 12,
          catchPinY: 980 + SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y,
          forwardFlapAngle: 0.55,
          aftFlapAngle: 0.45,
          plasmaIntensity: 0.08,
          pezDoorOpen: 0,
          starlinks: [],
          deployedStarlinkCount: 0,
        };
        this.pushEvent('warn', 'Tái nhập khí quyển! Lớp plasma ion hóa bao quanh tấm chắn nhiệt.');
        break;
      }

      case 'SHIP_BELLYFLOP_FLIP': {
        this.focusVehicle = 'SHIP';
        this.displayAltitudeKm = 0.56;
        this.displaySpeedKmh = 280;
        this.gForce = 1.1;
        this.atmosphereFactor = 0.42;
        this.booster.visible = false;
        this.ship = {
          ...makeDefaultVehicle(
            { x: params.initialOffsetX + 22, y: 560, z: params.initialOffsetZ + 4 },
            true,
          ),
          attachedToBooster: false,
          vel: { x: -1.5, y: -32, z: -0.3 },
          pitch: -1.42,
          roll: 0,
          activeEngines: 0,
          throttle: 0,
          thrustMN: 0,
          fuelPct: 9.5,
          catchPinY: 560 + SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y,
          forwardFlapAngle: 0.75,
          aftFlapAngle: 0.65,
          plasmaIntensity: 0.35,
          pezDoorOpen: 0,
          starlinks: [],
          deployedStarlinkCount: 0,
        };
        this.pushEvent('info', 'Starship xuyên qua tầng mây, lượn bụng bằng 4 cánh tà khí động.');
        break;
      }

      case 'SHIP_CATCH': {
        this.focusVehicle = 'SHIP';
        this.displayAltitudeKm = 0.18;
        this.displaySpeedKmh = 95;
        this.gForce = 1.5;
        this.atmosphereFactor = 1.0;
        this.shipCaught = false;
        this.booster.visible = false;
        this.ship = {
          ...makeDefaultVehicle(
            { x: params.initialOffsetX, y: 180, z: params.initialOffsetZ },
            true,
          ),
          attachedToBooster: false,
          vel: { x: -1.8, y: -26, z: -0.4 },
          pitch: 0.02,
          roll: 0,
          activeEngines: 3,
          throttle: 0.55,
          thrustMN: 3 * 2.3 * 0.55,
          fuelPct: 5.5,
          catchPinY: 180 + SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y,
          forwardFlapAngle: 0.22,
          aftFlapAngle: 0.1,
          plasmaIntensity: 0,
          pezDoorOpen: 0,
          starlinks: [],
          deployedStarlinkCount: 0,
        };
        this.trajectory = [{ ...this.ship.pos }];
        this.pushEvent('info', 'Starship vào hành lang bắt số 2, kích hoạt PID hạ cánh chính xác.');
        break;
      }

      case 'MISSION_COMPLETE': {
        this.phaseProgress = 1;
        this.gForce = 1.0;
        this.atmosphereFactor = 1.0;
        if (this.rcsVentTimer <= 0) {
          this.rcsVentTimer = 3.5;
        }
        this.lockCaughtVehicleInMissionComplete(params);
        this.pushEvent('success', 'NHIỆM VỤ HOÀN TẤT! Phương tiện đã được Mechazilla kẹp giữ an toàn.');
        break;
      }

      case 'ABORT_DIVERT': {
        this.abortReason = this.abortReason ?? 'Kích hoạt chế độ Abort né tháp.';
        break;
      }
    }

    this.updateWind(0, params);
    this.recordTelemetrySample();
    return this.getSnapshot(isRunning);
  }

  private syncAttachedShip(): void {
    const p = this.booster.pitch;
    const r = this.booster.roll;
    const h = SIM_CONSTANTS.BOOSTER_HEIGHT;
    this.ship.pos.x = this.booster.pos.x - Math.sin(p) * h;
    this.ship.pos.y = this.booster.pos.y + Math.cos(p) * Math.cos(r) * h;
    this.ship.pos.z = this.booster.pos.z + Math.sin(r) * h;
    this.ship.vel = { ...this.booster.vel };
    this.ship.pitch = p;
    this.ship.roll = r;
    this.ship.catchPinY = this.ship.pos.y + SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y;
  }

  private updateWind(dt: number, params: SimParams): void {
    if (this.manualGustDecay > 0) {
      this.manualGustDecay = Math.max(0, this.manualGustDecay - dt);
      if (this.manualGustDecay === 0) {
        this.manualGustMs = 0;
      }
    }
    const gustWave = params.windGusts
      ? 2.2 * Math.sin(this.time * 0.75) + 1.3 * Math.sin(this.time * 1.9 + 1.1)
      : 0;
    const manualBonus =
      this.manualGustDecay > 0 ? this.manualGustMs * Math.min(1, this.manualGustDecay / 1.5) : 0;
    this.currentWindMs = (params.windSpeed + gustWave + manualBonus) * this.atmosphereFactor;
  }

  public step(dtRaw: number, params: SimParams): SimSnapshot {
    const dt = clamp(dtRaw, 0.001, 0.05);
    this.time += dt;
    this.phaseTime += dt;
    this.updateWind(dt, params);

    switch (this.phase) {
      case 'PAD_IGNITION':
        this.stepPadIgnition(dt, params);
        break;
      case 'LIFTOFF_ASCENT':
        this.stepLiftoffAscent(dt, params);
        break;
      case 'MAX_Q_SPACE':
        this.stepMaxQSpace(dt, params);
        break;
      case 'HOT_STAGING':
        this.stepHotStaging(dt, params);
        break;
      case 'BOOSTER_BOOSTBACK':
        this.stepBoosterBoostback(dt, params);
        break;
      case 'BOOSTER_CATCH':
        this.stepControlledCatch(dt, params, 'BOOSTER');
        break;
      case 'ORBIT_STARLINK':
        this.stepOrbitStarlink(dt, params);
        break;
      case 'SHIP_REENTRY':
        this.stepShipReentry(dt, params);
        break;
      case 'SHIP_BELLYFLOP_FLIP':
        this.stepShipBellyflopFlip(dt, params);
        break;
      case 'SHIP_CATCH':
        this.stepControlledCatch(dt, params, 'SHIP');
        break;
      case 'ABORT_DIVERT':
        this.stepAbortDivert(dt, params);
        break;
      case 'MISSION_COMPLETE':
        this.stepMissionComplete(dt, params);
        break;
    }

    this.booster.catchPinY = this.booster.pos.y + SIM_CONSTANTS.CATCH_PIN_LOCAL_Y;
    this.ship.catchPinY = this.ship.pos.y + SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y;

    if (this.rcsVentTimer > 0) {
      this.rcsVentTimer = Math.max(0, this.rcsVentTimer - dt);
      this.rcsVentIntensity =
        this.rcsVentTimer > 0 ? Math.sin((this.rcsVentTimer / 3.5) * Math.PI) : 0;
    } else {
      this.rcsVentIntensity = 0;
    }

    this.sampleAccum += dt;
    if (this.sampleAccum >= 0.1) {
      this.sampleAccum = 0;
      this.recordTelemetrySample();
    }

    this.trajAccum += dt;
    if (
      this.trajAccum >= 0.15 &&
      (this.phase === 'BOOSTER_CATCH' ||
        this.phase === 'SHIP_CATCH' ||
        this.phase === 'SHIP_BELLYFLOP_FLIP' ||
        this.phase === 'ABORT_DIVERT')
    ) {
      this.trajAccum = 0;
      const activePos = this.focusVehicle === 'SHIP' ? this.ship.pos : this.booster.pos;
      this.trajectory = [
        ...this.trajectory.slice(-(MAX_TRAJECTORY_POINTS - 1)),
        { ...activePos },
      ];
    }

    return this.getSnapshot();
  }

  private stepPadIgnition(dt: number, params: SimParams): void {
    const dur = PHASE_DURATIONS.PAD_IGNITION!;
    const p = clamp(this.phaseTime / dur, 0, 1);
    this.phaseProgress = p;
    this.atmosphereFactor = 1.0;
    this.gForce = 1.0;
    this.carriageY = 74;
    this.clampProgress = 0;
    this.armGapZ = SIM_CONSTANTS.ARM_OPEN_GAP;

    if (this.phaseTime <= 4.0) {
      this.holdDownClampOpen = 0;
      this.waterDelugeIntensity = lerp(0.15, 1.0, clamp(this.phaseTime / 4.0, 0, 1));
    } else {
      if (!this.holdDownEventPushed) {
        this.holdDownEventPushed = true;
        this.pushEvent('info', '20 ngàm kẹp bệ phóng đồng loạt mở khóa, tên lửa chuẩn bị rời bệ.');
      }
      this.holdDownClampOpen = clamp((this.phaseTime - 4.0) / 1.0, 0, 1);
      this.waterDelugeIntensity = 1.0;
    }

    if (this.phaseTime < 1.0) {
      this.booster.activeEngines = 0;
      this.booster.throttle = 0;
    } else if (this.phaseTime < 2.2) {
      const sub = (this.phaseTime - 1.0) / 1.2;
      this.booster.activeEngines = 13;
      this.booster.throttle = lerp(0.25, 0.72, sub);
    } else if (this.phaseTime < 4.0) {
      const sub = (this.phaseTime - 2.2) / 1.8;
      this.booster.activeEngines = 33;
      this.booster.throttle = lerp(0.72, 1.0, sub);
    } else {
      this.booster.activeEngines = 33;
      this.booster.throttle = 1.0;
    }

    this.booster.thrustMN = this.booster.activeEngines * 2.3 * this.booster.throttle;
    this.booster.fuelPct = Math.max(96, this.booster.fuelPct - dt * 0.6 * this.booster.throttle);
    this.syncAttachedShip();

    if (this.phaseTime >= dur) {
      this.holdDownClampOpen = 1;
      this.enterPhase('LIFTOFF_ASCENT', params, false);
    }
  }

  private stepLiftoffAscent(dt: number, params: SimParams): void {
    const dur = PHASE_DURATIONS.LIFTOFF_ASCENT!;
    const p = clamp(this.phaseTime / dur, 0, 1);
    this.phaseProgress = p;
    this.carriageY = 74;
    this.clampProgress = 0;
    this.armGapZ = SIM_CONSTANTS.ARM_OPEN_GAP;

    const prevX = this.booster.pos.x;
    const prevY = this.booster.pos.y;

    this.booster.pos.y = SIM_CONSTANTS.OLM_DECK_Y + 1128 * Math.pow(p, 1.85);
    this.booster.pos.x = 220 * Math.pow(p, 2.3);
    this.booster.pos.z = 0;
    this.booster.vel.x = (this.booster.pos.x - prevX) / dt;
    this.booster.vel.y = (this.booster.pos.y - prevY) / dt;
    this.booster.pitch = -0.24 * smoothstep(0.16, 1.0, p);
    this.booster.activeEngines = 33;
    this.booster.throttle = 0.98;
    this.booster.thrustMN = 33 * 2.3 * 0.98;
    this.booster.fuelPct = lerp(96, 52, p);

    this.waterDelugeIntensity = clamp(1 - p * 3.5, 0, 1);
    this.displayAltitudeKm = 24 * Math.pow(p, 1.8);
    this.displaySpeedKmh = 2600 * Math.pow(p, 1.45);
    this.gForce = 1.35 + p * 1.45;
    this.atmosphereFactor = lerp(1.0, 0.38, p);

    this.syncAttachedShip();

    if (this.phaseTime >= dur) {
      this.enterPhase('MAX_Q_SPACE', params, false);
    }
  }

  private stepMaxQSpace(dt: number, params: SimParams): void {
    const dur = PHASE_DURATIONS.MAX_Q_SPACE!;
    const p = clamp(this.phaseTime / dur, 0, 1);
    this.phaseProgress = p;

    const prevX = this.booster.pos.x;
    const prevY = this.booster.pos.y;

    this.booster.pos.x = lerp(220, 520, p);
    this.booster.pos.y = lerp(1150, 1850, p);
    this.booster.vel.x = (this.booster.pos.x - prevX) / dt;
    this.booster.vel.y = (this.booster.pos.y - prevY) / dt;
    this.booster.pitch = lerp(-0.24, -0.45, p);
    this.booster.activeEngines = 33;
    this.booster.throttle =
      p < 0.32 ? lerp(0.98, 0.76, p / 0.32) : lerp(0.76, 0.96, (p - 0.32) / 0.68);
    this.booster.thrustMN = 33 * 2.3 * this.booster.throttle;
    this.booster.fuelPct = lerp(52, 24, p);

    this.displayAltitudeKm = lerp(24, 72, p);
    this.displaySpeedKmh = lerp(2600, 7200, p);
    this.gForce =
      p < 0.32
        ? lerp(2.8, 2.1, smoothstep(0, 0.32, p))
        : lerp(2.1, 3.6, smoothstep(0.32, 1.0, p));
    this.atmosphereFactor = lerp(0.34, 0.01, p);

    this.syncAttachedShip();

    if (this.phaseTime >= dur) {
      this.enterPhase('HOT_STAGING', params, false);
    }
  }

  private stepHotStaging(dt: number, params: SimParams): void {
    const dur = PHASE_DURATIONS.HOT_STAGING!;
    const p = clamp(this.phaseTime / dur, 0, 1);
    this.phaseProgress = p;

    this.booster.activeEngines = 3;
    this.booster.throttle = 0.45;
    this.booster.thrustMN = 3 * 2.3 * 0.45;
    this.booster.pos.x += 10 * dt;
    this.booster.pos.y += 12 * dt;
    this.booster.vel = { x: 10, y: 12, z: 0 };
    this.booster.pitch = -0.45;

    if (this.phaseTime < 1.5) {
      this.booster.hotStageGlow = lerp(0.2, 1.0, this.phaseTime / 1.5);
    } else if (this.phaseTime < 3.0) {
      this.booster.hotStageGlow = 1.0;
    } else {
      this.booster.hotStageGlow = lerp(1.0, 0.2, (this.phaseTime - 3.0) / (dur - 3.0));
    }

    if (this.phaseTime <= 1.2) {
      this.focusVehicle = 'STACK';
      this.ship.attachedToBooster = true;
      this.ship.activeEngines = 0;
      this.ship.throttle = 0;
      this.ship.thrustMN = 0;
      this.syncAttachedShip();
    } else {
      if (this.ship.attachedToBooster) {
        this.ship.attachedToBooster = false;
        this.pushEvent('success', 'TÁCH TẦNG NÓNG! 6 động cơ Raptor của Starship khai hỏa (14.5 MN).');
      }
      this.focusVehicle = this.phaseTime > 2.2 ? 'SHIP' : 'STACK';
      const sepT = this.phaseTime - 1.2;
      const sepDist = 0.5 * 14.0 * sepT * sepT;
      const axX = -Math.sin(this.booster.pitch);
      const axY = Math.cos(this.booster.pitch);
      const baseH = SIM_CONSTANTS.BOOSTER_HEIGHT + sepDist;

      this.ship.pos.x = this.booster.pos.x + axX * baseH;
      this.ship.pos.y = this.booster.pos.y + axY * baseH;
      this.ship.pos.z = this.booster.pos.z;
      this.ship.vel.x = this.booster.vel.x + axX * 14.0 * sepT;
      this.ship.vel.y = this.booster.vel.y + axY * 14.0 * sepT;
      this.ship.pitch = this.booster.pitch;
      this.ship.activeEngines = 6;
      this.ship.throttle = 1.0;
      this.ship.thrustMN = 14.5;
      this.ship.fuelPct = lerp(100, 88, sepT / (dur - 1.2));
    }

    this.displayAltitudeKm = lerp(72, 84, p);
    this.displaySpeedKmh = lerp(7200, 9400, p);
    this.gForce = lerp(1.8, 2.6, p);
    this.atmosphereFactor = 0.01;

    if (this.phaseTime >= dur) {
      this.enterPhase('BOOSTER_BOOSTBACK', params, false);
    }
  }

  private stepBoosterBoostback(dt: number, params: SimParams): void {
    const dur = PHASE_DURATIONS.BOOSTER_BOOSTBACK!;
    const p = clamp(this.phaseTime / dur, 0, 1);
    this.phaseProgress = p;
    this.focusVehicle = 'BOOSTER';
    this.ship.visible = false;

    const prevX = this.booster.pos.x;
    const prevY = this.booster.pos.y;
    const prevZ = this.booster.pos.z;

    const s = smoothstep(0, 1, p);
    this.booster.pos.x = lerp(320, params.initialOffsetX, s);
    this.booster.pos.y = lerp(980, 205, Math.pow(p, 1.08));
    this.booster.pos.z = lerp(params.initialOffsetZ * 3, params.initialOffsetZ, s);

    this.booster.vel.x = (this.booster.pos.x - prevX) / dt;
    this.booster.vel.y = (this.booster.pos.y - prevY) / dt;
    this.booster.vel.z = (this.booster.pos.z - prevZ) / dt;

    if (this.phaseTime < 5.0) {
      const fp = this.phaseTime / 5.0;
      this.booster.pitch = lerp(-0.45, 0.34, smoothstep(0, 1, fp));
      this.booster.activeEngines = 13;
      this.booster.throttle = 0.85;
      this.booster.gridFinAngle = 0.1;
      this.booster.hotStageGlow = lerp(0.12, 0.05, fp);
    } else if (this.phaseTime < 10.0) {
      const ep = (this.phaseTime - 5.0) / 5.0;
      this.booster.pitch = lerp(0.34, 0.18, smoothstep(0, 1, ep));
      this.booster.activeEngines = 3;
      this.booster.throttle = lerp(0.45, 0.25, ep);
      this.booster.gridFinAngle = 0.3 * Math.sin(this.phaseTime * 1.5);
      this.booster.hotStageGlow = lerp(0.08, 0.55, smoothstep(0.15, 0.95, ep));
    } else {
      const gp = (this.phaseTime - 10.0) / (dur - 10.0);
      this.booster.pitch = lerp(0.18, 0.04, smoothstep(0, 1, gp));
      this.booster.activeEngines = 3;
      this.booster.throttle = lerp(0.35, 0.65, gp);
      this.booster.gridFinAngle = lerp(0.22, 0.04, gp) + 0.08 * Math.sin(this.phaseTime * 2.2) * (1 - gp);
      this.booster.hotStageGlow = lerp(0.55, 0, smoothstep(0, 0.45, gp));
    }

    this.booster.thrustMN = this.booster.activeEngines * 2.3 * this.booster.throttle;
    this.booster.fuelPct = lerp(22, 8.5, p);

    if (this.phaseTime < 10.0) {
      this.atmosphereFactor = lerp(0.02, 0.34, this.phaseTime / 10.0);
    } else {
      this.atmosphereFactor = lerp(0.38, 1.0, (this.phaseTime - 10.0) / (dur - 10.0));
    }
    this.displayAltitudeKm = lerp(70, 0.205, Math.pow(p, 0.85));
    this.displaySpeedKmh = lerp(4600, 180, Math.pow(p, 0.9));
    this.gForce = lerp(1.4, 3.2, p);

    if (this.phaseTime >= dur) {
      this.enterPhase('BOOSTER_CATCH', params, false);
    }
  }

  private stepControlledCatch(
    dt: number,
    params: SimParams,
    kind: 'BOOSTER' | 'SHIP',
  ): void {
    const isBooster = kind === 'BOOSTER';
    const veh = isBooster ? this.booster : this.ship;
    const pinLocalY = isBooster
      ? SIM_CONSTANTS.CATCH_PIN_LOCAL_Y
      : SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y;
    const mass = isBooster ? Math.max(150_000, params.dryMass) : SHIP_DRY_MASS_KG;
    const targetBottomY = SIM_CONSTANTS.CATCH_TARGET_Y - pinLocalY;
    const alreadyCaught = isBooster ? this.boosterCaught : this.shipCaught;

    this.focusVehicle = kind;
    this.atmosphereFactor = 1.0;

    if (!isBooster) {
      this.ship.forwardFlapAngle = lerp(this.ship.forwardFlapAngle, 0.05, clamp(dt * 2.2, 0, 1));
      this.ship.aftFlapAngle = lerp(this.ship.aftFlapAngle, 0.05, clamp(dt * 2.2, 0, 1));
      this.ship.plasmaIntensity = 0;
    }

    const altAbove = veh.pos.y - targetBottomY;
    const catchPinY = veh.pos.y + pinLocalY;
    const radialErr = Math.hypot(veh.pos.x, veh.pos.z);

    this.posErrorX = veh.pos.x;
    this.posErrorZ = veh.pos.z;
    this.altError = altAbove;

    // 1. Auto-Abort Safety Gate
    if (
      params.safetyAbortEnabled &&
      !params.manualMode &&
      !this.inContact &&
      !alreadyCaught &&
      catchPinY < SIM_CONSTANTS.CATCH_TARGET_Y + 42
    ) {
      if (radialErr > 10.0) {
        this.forceAbort(`Sai lệch ngang ${radialErr.toFixed(1)} m vượt giới hạn an toàn (10.0 m).`);
        return;
      }
      if (Math.abs(veh.pitch) > 0.30) {
        this.forceAbort(
          `Góc nghiêng ${((Math.abs(veh.pitch) * 180) / Math.PI).toFixed(1)}° vượt ngưỡng cho phép.`,
        );
        return;
      }
      if (Math.abs(this.currentWindMs) > 21 && radialErr > 5.5) {
        this.forceAbort(
          `Gió ngang ${this.currentWindMs.toFixed(1)} m/s kết hợp lệch tâm ${radialErr.toFixed(1)} m, né tháp bảo vệ bệ phóng.`,
        );
        return;
      }
    }

    // 2. Chopsticks Clamp Control (snappy ~1.18s closure; never releases once clamped/caught)
    if (params.manualMode) {
      this.clampProgress = clamp(params.manualArmClamp, 0, 1);
    } else if (this.inContact || alreadyCaught) {
      this.clampProgress = Math.min(1, this.clampProgress + dt * 1.4);
    } else if (catchPinY < SIM_CONSTANTS.CATCH_TARGET_Y + 28 && radialErr < 6.5) {
      this.clampProgress = Math.min(1, this.clampProgress + dt * 0.85);
    } else {
      this.clampProgress = Math.max(0, this.clampProgress - dt * 0.5);
    }
    this.armGapZ =
      SIM_CONSTANTS.ARM_OPEN_GAP -
      this.clampProgress * (SIM_CONSTANTS.ARM_OPEN_GAP - SIM_CONSTANTS.ARM_CLOSED_GAP);

    // 3. Contact Engagement Check
    const canEngageContact =
      this.clampProgress >= 0.7 &&
      catchPinY <= this.carriageY &&
      Math.abs(veh.pos.x) < 3.0 &&
      Math.abs(veh.pos.z) < 2.2 &&
      Math.abs(veh.pitch) < 0.14;

    if (canEngageContact && !this.inContact) {
      this.inContact = true;
      this.pushEvent(
        'info',
        isBooster
          ? 'Chốt bắt Super Heavy đã tiếp xúc thanh giảm chấn Chopsticks!'
          : 'Chốt bắt Starship đã tiếp xúc thanh giảm chấn Chopsticks!',
      );
    }

    // 4. Aerodynamic Wind Force
    const aeroCoeff = isBooster ? 380 : 280;
    const relWindX = this.currentWindMs - veh.vel.x;
    const relWindZ = -veh.vel.z;
    const windFx = aeroCoeff * relWindX * Math.abs(relWindX);
    const windFz = aeroCoeff * relWindZ * Math.abs(relWindZ);
    this.windForceMN = Math.hypot(windFx, windFz) / 1e6;

    // 5. Forces & Attitude Dynamics
    let totalFx = windFx;
    let totalFy = -mass * SIM_CONSTANTS.GRAVITY;
    let totalFz = windFz;
    let pitchAcc = 0;
    let rollAcc = 0;

    if (this.inContact || alreadyCaught) {
      // Smooth engine cutoff on contact so weight settles cleanly onto shock rails
      veh.throttle = Math.max(0, veh.throttle - dt * 4.5);
      if (veh.throttle < 0.03) {
        veh.throttle = 0;
        veh.activeEngines = 0;
      }
      const thrustN = veh.activeEngines * SIM_CONSTANTS.MAX_RAPTOR_THRUST_N * veh.throttle;
      veh.thrustMN = thrustN / 1e6;
      veh.gimbalPitch = lerp(veh.gimbalPitch, 0, clamp(dt * 8, 0, 1));
      veh.gimbalRoll = lerp(veh.gimbalRoll, 0, clamp(dt * 8, 0, 1));

      // Spring-damper shock absorption (critically/overdamped)
      const dy = Math.max(0, this.carriageY - catchPinY);
      this.shockCompressionY = dy;
      const damperC = Math.max(params.damperC, 2.2 * Math.sqrt(params.damperK * mass));
      const shockForceN = Math.max(0, params.damperK * dy - damperC * veh.vel.y);
      this.shockForceMN = shockForceN / 1e6;
      this.leftArmForceMN = this.shockForceMN * 0.5;
      this.rightArmForceMN = this.shockForceMN * 0.5;
      this.hydraulicPressureBar = 180 + clamp(this.shockForceMN * 48, 0, 220);

      totalFy += shockForceN + thrustN;

      // Rail centering & attitude damping (zero oscillation)
      totalFx += mass * (-6.5 * veh.pos.x - 5.8 * veh.vel.x);
      totalFz += mass * (-6.5 * veh.pos.z - 5.8 * veh.vel.z);
      pitchAcc = -20.0 * veh.pitch - 10.5 * veh.pitchRate;
      rollAcc = -20.0 * veh.roll - 10.5 * veh.rollRate;

      this.pidOutX = 0;
      this.pidOutY = 0;
      this.pidOutZ = 0;

      // Strict Secured Gate
      if (!alreadyCaught) {
        const isSettled =
          dy > 0.05 &&
          Math.abs(veh.vel.y) < 0.08 &&
          Math.abs(veh.pos.x) < 1.0 &&
          Math.abs(veh.pos.z) < 1.0 &&
          Math.abs(veh.pitch) < 0.035;

        if (isSettled) {
          this.securedTimer += dt;
          if (this.securedTimer >= 0.4) {
            this.rcsVentTimer = 3.5;
            if (isBooster) {
              this.boosterCaught = true;
              this.pushEvent(
                'success',
                'SUPER HEAVY SECURED! Mechazilla đã bắt gọn tầng đẩy không rung lắc.',
              );
            } else {
              this.shipCaught = true;
              this.pushEvent(
                'success',
                'STARSHIP SECURED! Hoàn tất thu hồi toàn phần cả 2 tầng tên lửa.',
              );
            }
          }
        } else {
          this.securedTimer = Math.max(0, this.securedTimer - dt * 2.0);
        }
      } else {
        this.postCatchHoldTimer += dt;
        const holdTarget = isBooster ? 2.2 : 1.8;
        if (this.postCatchHoldTimer >= holdTarget) {
          if (isBooster && this.isFullMission) {
            this.enterPhase('ORBIT_STARLINK', params, false);
          } else {
            this.enterPhase('MISSION_COMPLETE', params, false);
          }
          return;
        }
      }
    } else {
      // Free-flight 6-DOF Critically-Damped PID Control
      this.shockCompressionY = 0;
      this.shockForceMN = 0;
      this.leftArmForceMN = 0;
      this.rightArmForceMN = 0;
      this.hydraulicPressureBar = 180 + this.clampProgress * 65;

      // Smooth glideslope vertical velocity target (brisk 6.5-9 m/s post-clamp lowering, damped flare to -3.2 m/s at contact)
      let vyTarget: number;
      if (altAbove > 45) {
        vyTarget = -clamp(10 + (altAbove - 45) * 0.22, 10, 38);
      } else if (altAbove > 6) {
        vyTarget = -(6.5 + ((altAbove - 6) / 39) * 3.5);
      } else {
        vyTarget = -(3.2 + (Math.max(0, altAbove) / 6) * 3.3);
      }

      // Engine count staging (Booster: realistic 13 -> 5 -> 3 step-down)
      let minThrottle = 0.08;
      let maxThrottle = 1.0;
      if (isBooster) {
        if (altAbove > 95) {
          veh.activeEngines = 13;
          minThrottle = 0.18;
          maxThrottle = 0.95;
        } else if (altAbove > 48) {
          veh.activeEngines = 5;
          minThrottle = 0.22;
          maxThrottle = 0.98;
        } else {
          veh.activeEngines = 3;
          minThrottle = 0.15;
          maxThrottle = 1.0;
        }
      } else {
        veh.activeEngines = altAbove > 25 ? 3 : 1;
      }

      if (params.manualMode) {
        veh.throttle = clamp(params.manualThrottle, 0, 1);
        const targetPitch = clamp(params.manualGimbalX, -0.25, 0.25);
        const targetRoll = clamp(params.manualGimbalZ, -0.2, 0.2);
        const kpAtt = Math.max(2.0, params.pidAtt.kp);
        const kdAtt = Math.max(params.pidAtt.kd * 1.2, 2.5 * Math.sqrt(kpAtt));
        pitchAcc = kpAtt * (targetPitch - veh.pitch) - kdAtt * veh.pitchRate;
        rollAcc = kpAtt * (targetRoll - veh.roll) - kdAtt * veh.rollRate;
        veh.gimbalPitch = clamp(-pitchAcc * 0.28, -SIM_CONSTANTS.MAX_GIMBAL_RAD, SIM_CONSTANTS.MAX_GIMBAL_RAD);
        veh.gimbalRoll = clamp(-rollAcc * 0.28, -SIM_CONSTANTS.MAX_GIMBAL_RAD, SIM_CONSTANTS.MAX_GIMBAL_RAD);
      } else {
        // Vertical PID
        const vyErr = vyTarget - veh.vel.y;
        this.intY = clamp(this.intY + vyErr * dt, -15, 15);
        const ayCmd = clamp(
          params.pidVert.kp * 3.0 * vyErr + params.pidVert.ki * this.intY,
          -12,
          18,
        );
        this.pidOutY = ayCmd;

        const cosTilt = Math.max(0.5, Math.cos(veh.pitch) * Math.cos(veh.roll));
        const desiredThrustN = mass * (SIM_CONSTANTS.GRAVITY + ayCmd) / cosTilt;
        const maxThrustN = veh.activeEngines * SIM_CONSTANTS.MAX_RAPTOR_THRUST_N;
        veh.throttle = clamp(desiredThrustN / maxThrustN, minThrottle, maxThrottle);

        // Decoupled Critically-Damped Lateral PID
        const errX = -veh.pos.x;
        const errZ = -veh.pos.z;
        this.intX = clamp(this.intX + errX * dt, -25, 25);
        this.intZ = clamp(this.intZ + errZ * dt, -25, 25);

        const desiredAccX = clamp(
          params.pidPos.kp * errX + params.pidPos.ki * this.intX - params.pidPos.kd * veh.vel.x,
          -5.5,
          5.5,
        );
        const desiredAccZ = clamp(
          params.pidPos.kp * errZ + params.pidPos.ki * this.intZ - params.pidPos.kd * veh.vel.z,
          -5.5,
          5.5,
        );
        this.pidOutX = desiredAccX;
        this.pidOutZ = desiredAccZ;

        // Smooth attitude taper in final 22m so vehicle enters chopsticks upright
        const taper = altAbove < 22 ? clamp(altAbove / 22, 0, 1) : 1;
        const maxTilt = 0.06 + (0.16 - 0.06) * taper;
        const maxRoll = 0.05 + (0.12 - 0.05) * taper;

        // Compensate steady lateral wind cleanly via feedforward + PID
        const targetPitch = clamp(-desiredAccX / SIM_CONSTANTS.GRAVITY, -maxTilt, maxTilt);
        const targetRoll = clamp(desiredAccZ / SIM_CONSTANTS.GRAVITY, -maxRoll, maxRoll);

        // Critically-damped / overdamped attitude loop (zeta >= 1.25)
        const kpAtt = Math.max(1.5, params.pidAtt.kp);
        const kdAtt = Math.max(params.pidAtt.kd * 1.25, 2.55 * Math.sqrt(kpAtt));

        pitchAcc = kpAtt * (targetPitch - veh.pitch) - kdAtt * veh.pitchRate;
        rollAcc = kpAtt * (targetRoll - veh.roll) - kdAtt * veh.rollRate;

        veh.gimbalPitch = clamp(
          -pitchAcc * 0.28,
          -SIM_CONSTANTS.MAX_GIMBAL_RAD,
          SIM_CONSTANTS.MAX_GIMBAL_RAD,
        );
        veh.gimbalRoll = clamp(
          -rollAcc * 0.28,
          -SIM_CONSTANTS.MAX_GIMBAL_RAD,
          SIM_CONSTANTS.MAX_GIMBAL_RAD,
        );

        if (isBooster) {
          this.booster.gridFinAngle = clamp(-desiredAccX * 0.08, -0.35, 0.35);
        }
      }

      // Apply thrust purely along vehicle body axis (pitch/roll) — zero non-minimum-phase tail wagging!
      const thrustN = veh.activeEngines * SIM_CONSTANTS.MAX_RAPTOR_THRUST_N * veh.throttle;
      veh.thrustMN = thrustN / 1e6;

      totalFx += -thrustN * Math.sin(veh.pitch);
      totalFy += thrustN * Math.cos(veh.pitch) * Math.cos(veh.roll);
      totalFz += thrustN * Math.sin(veh.roll);

      veh.fuelPct = Math.max(0.5, veh.fuelPct - dt * 0.22 * veh.throttle);
    }

    // 6. Semi-Implicit Euler Integration
    veh.acc.x = totalFx / mass;
    veh.acc.y = totalFy / mass;
    veh.acc.z = totalFz / mass;

    veh.vel.x += veh.acc.x * dt;
    veh.vel.y += veh.acc.y * dt;
    veh.vel.z += veh.acc.z * dt;

    veh.pos.x += veh.vel.x * dt;
    veh.pos.y += veh.vel.y * dt;
    veh.pos.z += veh.vel.z * dt;

    // Ground safety floor
    if (veh.pos.y < 0) {
      veh.pos.y = 0;
      veh.vel.y = Math.max(0, veh.vel.y);
      veh.vel.x *= 0.85;
      veh.vel.z *= 0.85;
    }

    veh.pitchRate += pitchAcc * dt;
    veh.rollRate += rollAcc * dt;
    veh.pitch = clamp(veh.pitch + veh.pitchRate * dt, -0.6, 0.6);
    veh.roll = clamp(veh.roll + veh.rollRate * dt, -0.5, 0.5);

    // Update display readouts & safety score
    const speedMs = Math.hypot(veh.vel.x, veh.vel.y, veh.vel.z);
    this.displayAltitudeKm = Math.max(0, veh.pos.y / 1000);
    this.displaySpeedKmh = speedMs * 3.6;
    this.gForce =
      Math.hypot(veh.acc.x, veh.acc.y + SIM_CONSTANTS.GRAVITY, veh.acc.z) /
      SIM_CONSTANTS.GRAVITY;

    const initialAlt = isBooster ? 170.5 : 116;
    this.phaseProgress = alreadyCaught
      ? 1
      : clamp(1 - Math.max(0, altAbove) / initialAlt, 0, 0.99);

    const errPenalty = Math.min(45, radialErr * 3.2);
    const tiltPenalty = Math.min(35, ((Math.abs(veh.pitch) * 180) / Math.PI) * 2.0);
    const windPenalty = Math.max(0, Math.abs(this.currentWindMs) - 12) * 1.5;
    this.safetyScore = clamp(Math.round(100 - errPenalty - tiltPenalty - windPenalty), 0, 100);
  }

  private stepOrbitStarlink(dt: number, params: SimParams): void {
    const dur = PHASE_DURATIONS.ORBIT_STARLINK!;
    const p = clamp(this.phaseTime / dur, 0, 1);
    this.phaseProgress = p;
    this.focusVehicle = 'SHIP';
    this.atmosphereFactor = 0.0;
    this.displayAltitudeKm = 210;
    this.displaySpeedKmh = 27600;
    this.gForce = 0.0;

    this.ship.pos = { x: 0, y: 120, z: 0 };
    this.ship.vel = { x: 0, y: 0, z: 0 };
    this.ship.pitch = -0.15 + 0.015 * Math.sin(this.phaseTime * 0.4);
    this.ship.roll = 0;
    this.ship.activeEngines = 0;
    this.ship.throttle = 0;
    this.ship.thrustMN = 0;

    this.ship.pezDoorOpen = clamp(this.phaseTime / 2.2, 0, 1);

    const nextStarlinks = this.ship.starlinks.map((sat) => {
      if (!sat.deployed) {
        return sat;
      }
      const nextPos: Vec3 = {
        x: sat.pos.x + sat.vel.x * dt,
        y: sat.pos.y + sat.vel.y * dt,
        z: sat.pos.z + sat.vel.z * dt,
      };
      const distFromSlot = Math.hypot(
        nextPos.x - PEZ_SLOT_POS.x,
        nextPos.y - PEZ_SLOT_POS.y,
        nextPos.z - PEZ_SLOT_POS.z,
      );
      const nextPanelOpen =
        distFromSlot < STARLINK_UNFOLD_MIN_DIST
          ? 0
          : clamp(sat.panelOpen + dt / STARLINK_UNFOLD_DURATION, 0, 1);
      return {
        ...sat,
        pos: nextPos,
        panelOpen: nextPanelOpen,
      };
    });

    if (this.ship.pezDoorOpen >= 0.85) {
      const nextIdx = nextStarlinks.findIndex((sat) => !sat.deployed);
      if (nextIdx !== -1) {
        let canRelease = nextIdx === 0;
        if (nextIdx > 0) {
          const prev = nextStarlinks[nextIdx - 1];
          const prevDist = Math.hypot(
            prev.pos.x - PEZ_SLOT_POS.x,
            prev.pos.y - PEZ_SLOT_POS.y,
            prev.pos.z - PEZ_SLOT_POS.z,
          );
          canRelease = prev.deployed && prevDist >= STARLINK_RELEASE_MIN_DIST;
        }
        if (canRelease) {
          nextStarlinks[nextIdx] = {
            ...nextStarlinks[nextIdx],
            deployed: true,
            pos: { ...PEZ_SLOT_POS },
            vel: { ...PEZ_EJECT_VEL },
            panelOpen: 0,
          };
          if (nextIdx === 0) {
            this.pushEvent('success', 'Bắt đầu thả chuỗi 8 vệ tinh Starlink V3 qua cửa Pez Dispenser!');
          } else if (nextIdx === STARLINK_COUNT - 1) {
            this.pushEvent('success', 'Đã thả thành công toàn bộ 8/8 vệ tinh Starlink V3!');
          }
        }
      }
    }

    const deployedCount = nextStarlinks.reduce((acc, sat) => acc + (sat.deployed ? 1 : 0), 0);
    this.ship.starlinks = nextStarlinks;
    this.ship.deployedStarlinkCount = deployedCount;

    if (this.phaseTime >= dur) {
      this.enterPhase('SHIP_REENTRY', params, false);
    }
  }

  private stepShipReentry(dt: number, params: SimParams): void {
    const dur = PHASE_DURATIONS.SHIP_REENTRY!;
    const p = clamp(this.phaseTime / dur, 0, 1);
    this.phaseProgress = p;
    this.focusVehicle = 'SHIP';

    const prevX = this.ship.pos.x;
    const prevY = this.ship.pos.y;

    this.ship.pos.x = lerp(-160, 80, p);
    this.ship.pos.y = lerp(980, 560, p);
    this.ship.pos.z = 0;
    this.ship.vel.x = (this.ship.pos.x - prevX) / dt;
    this.ship.vel.y = (this.ship.pos.y - prevY) / dt;

    this.ship.pitch = -1.15;
    this.ship.roll = 0.04 * Math.sin(this.phaseTime * 1.4);
    this.ship.forwardFlapAngle = 0.55;
    this.ship.aftFlapAngle = 0.45;
    this.ship.activeEngines = 0;
    this.ship.throttle = 0;
    this.ship.thrustMN = 0;

    // Long plasma envelope: 0.08 -> 1.0 across t = 2..16s, holding strong fire into cloud deck
    if (this.phaseTime < 2.0) {
      this.ship.plasmaIntensity = 0.08;
    } else if (this.phaseTime <= 16.0) {
      this.ship.plasmaIntensity = lerp(0.08, 1.0, smoothstep(2.0, 16.0, this.phaseTime));
    } else {
      this.ship.plasmaIntensity = lerp(1.0, 0.82, smoothstep(16.0, dur, this.phaseTime));
    }

    this.displayAltitudeKm = lerp(110, 18, p);
    this.displaySpeedKmh = lerp(27400, 2800, Math.pow(p, 0.85));
    this.gForce = 1.0 + Math.sin(p * Math.PI) * 3.4;
    this.atmosphereFactor = lerp(0.01, 0.34, p);

    if (this.phaseTime >= dur) {
      this.enterPhase('SHIP_BELLYFLOP_FLIP', params, false);
    }
  }

  private stepShipBellyflopFlip(dt: number, params: SimParams): void {
    const dur = PHASE_DURATIONS.SHIP_BELLYFLOP_FLIP!;
    const p = clamp(this.phaseTime / dur, 0, 1);
    this.phaseProgress = p;
    this.focusVehicle = 'SHIP';
    this.atmosphereFactor = lerp(0.42, 1.0, p);

    const prevX = this.ship.pos.x;
    const prevY = this.ship.pos.y;
    const prevZ = this.ship.pos.z;

    const s = smoothstep(0, 1, p);
    this.ship.pos.x = lerp(params.initialOffsetX + 22, params.initialOffsetX, s);
    this.ship.pos.z = lerp(params.initialOffsetZ + 4, params.initialOffsetZ, s);
    this.ship.plasmaIntensity = clamp(0.35 * (1 - this.phaseTime / 2.8), 0, 1);

    if (this.phaseTime <= 10.0) {
      const gp = clamp(this.phaseTime / 10.0, 0, 1);
      this.ship.pos.y = lerp(560, 240, gp);
      const trim = 0.11 * Math.sin(this.phaseTime * 1.8);
      this.ship.pitch = -1.42 + 0.03 * Math.sin(this.phaseTime * 1.2);
      this.ship.roll = 0.035 * Math.cos(this.phaseTime * 1.1);
      this.ship.forwardFlapAngle = 0.75 + trim;
      this.ship.aftFlapAngle = 0.65 - trim;
      this.ship.activeEngines = 0;
      this.ship.throttle = 0;
      this.ship.thrustMN = 0;
    } else {
      const fp = clamp((this.phaseTime - 10.0) / (dur - 10.0), 0, 1);
      this.ship.pos.y = lerp(240, 180, smoothstep(0, 1, fp));
      if (this.ship.activeEngines === 0) {
        this.pushEvent('info', 'Khai hỏa 3 động cơ Raptor lật thẳng đứng tàu Starship.');
      }
      this.ship.activeEngines = 3;
      this.ship.throttle = lerp(0.85, 0.55, fp);
      this.ship.thrustMN = 3 * 2.3 * this.ship.throttle;
      this.ship.pitch = lerp(-1.42, 0.02, smoothstep(0, 1, fp));
      this.ship.roll = lerp(this.ship.roll, 0, clamp(dt * 4, 0, 1));
      this.ship.aftFlapAngle = lerp(0.65, 0.1, smoothstep(0, 0.8, fp));
      this.ship.forwardFlapAngle = lerp(0.75, 0.22, smoothstep(0, 1, fp));
      this.ship.fuelPct = Math.max(5.5, this.ship.fuelPct - dt * 0.7);
    }

    this.ship.vel.x = (this.ship.pos.x - prevX) / dt;
    this.ship.vel.y = (this.ship.pos.y - prevY) / dt;
    this.ship.vel.z = (this.ship.pos.z - prevZ) / dt;

    this.displayAltitudeKm = this.ship.pos.y / 1000;
    this.displaySpeedKmh = Math.hypot(this.ship.vel.x, this.ship.vel.y, this.ship.vel.z) * 3.6;
    this.gForce = lerp(1.1, 2.2, p);

    if (this.phaseTime >= dur) {
      this.enterPhase('SHIP_CATCH', params, false);
    }
  }

  private stepAbortDivert(dt: number, params: SimParams): void {
    const isBooster = this.abortVehicle === 'BOOSTER';
    const veh = isBooster ? this.booster : this.ship;
    const mass = isBooster ? Math.max(150_000, params.dryMass) : SHIP_DRY_MASS_KG;

    // Snap chopsticks open to protect Stage 0 tower
    this.clampProgress = Math.max(0, this.clampProgress - dt * 2.2);
    this.armGapZ =
      SIM_CONSTANTS.ARM_OPEN_GAP -
      this.clampProgress * (SIM_CONSTANTS.ARM_OPEN_GAP - SIM_CONSTANTS.ARM_CLOSED_GAP);
    this.shockCompressionY = 0;
    this.shockForceMN = 0;
    this.leftArmForceMN = 0;
    this.rightArmForceMN = 0;

    // Divert cleanly toward +X (offshore, away from tower at x = -20)
    veh.activeEngines = 3;
    veh.throttle = 0.88;
    const thrustN = veh.activeEngines * SIM_CONSTANTS.MAX_RAPTOR_THRUST_N * veh.throttle;
    veh.thrustMN = thrustN / 1e6;

    const targetPitch = -0.22; // negative pitch accelerates toward +X
    const pitchAcc = 8.0 * (targetPitch - veh.pitch) - 6.5 * veh.pitchRate;
    const rollAcc = -8.0 * veh.roll - 6.5 * veh.rollRate;
    veh.pitchRate += pitchAcc * dt;
    veh.rollRate += rollAcc * dt;
    veh.pitch = clamp(veh.pitch + veh.pitchRate * dt, -0.45, 0.45);
    veh.roll = clamp(veh.roll + veh.rollRate * dt, -0.35, 0.35);
    veh.gimbalPitch = clamp(-pitchAcc * 0.25, -SIM_CONSTANTS.MAX_GIMBAL_RAD, SIM_CONSTANTS.MAX_GIMBAL_RAD);

    const fx = -thrustN * Math.sin(veh.pitch);
    const fy = thrustN * Math.cos(veh.pitch) - mass * SIM_CONSTANTS.GRAVITY;
    veh.acc = { x: fx / mass, y: fy / mass, z: 0 };
    veh.vel.x += veh.acc.x * dt;
    veh.vel.y += veh.acc.y * dt;
    veh.pos.x += veh.vel.x * dt;
    veh.pos.y = Math.max(20, veh.pos.y + veh.vel.y * dt);

    this.displayAltitudeKm = veh.pos.y / 1000;
    this.displaySpeedKmh = Math.hypot(veh.vel.x, veh.vel.y, veh.vel.z) * 3.6;
    this.gForce =
      Math.hypot(veh.acc.x, veh.acc.y + SIM_CONSTANTS.GRAVITY, veh.acc.z) /
      SIM_CONSTANTS.GRAVITY;
    this.safetyScore = 15;
    this.phaseProgress = clamp(this.phaseTime / 8.0, 0, 1);
  }

  private lockCaughtVehicleInMissionComplete(params: SimParams): void {
    this.atmosphereFactor = 1.0;
    if (!this.boosterCaught && !this.shipCaught) {
      return;
    }

    const isShip = this.shipCaught;
    const veh = isShip ? this.ship : this.booster;
    const pinLocalY = isShip
      ? SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y
      : SIM_CONSTANTS.CATCH_PIN_LOCAL_Y;
    const mass = isShip ? SHIP_DRY_MASS_KG : Math.max(150_000, params.dryMass);
    const weightN = mass * SIM_CONSTANTS.GRAVITY;
    const eqCompression = weightN / Math.max(1, params.damperK);

    // Strictly lock Chopsticks arms and carriage onto the caught vehicle
    this.clampProgress = 1.0;
    this.armGapZ = SIM_CONSTANTS.ARM_CLOSED_GAP;
    this.hydraulicPressureBar = 285;
    this.carriageY = SIM_CONSTANTS.CATCH_TARGET_Y;
    this.shockCompressionY = eqCompression;
    this.shockForceMN = weightN / 1e6;
    this.leftArmForceMN = this.shockForceMN * 0.5;
    this.rightArmForceMN = this.shockForceMN * 0.5;
    this.inContact = true;

    veh.pos.x = 0;
    veh.pos.z = 0;
    veh.pos.y = this.carriageY - pinLocalY - eqCompression;
    veh.vel = { x: 0, y: 0, z: 0 };
    veh.acc = { x: 0, y: 0, z: 0 };
    veh.pitch = 0;
    veh.roll = 0;
    veh.pitchRate = 0;
    veh.rollRate = 0;
    veh.activeEngines = 0;
    veh.throttle = 0;
    veh.thrustMN = 0;
    veh.gimbalPitch = 0;
    veh.gimbalRoll = 0;
    this.posErrorX = 0;
    this.posErrorZ = 0;
    this.altError = -eqCompression;
    this.displaySpeedKmh = 0;
    this.displayAltitudeKm = Math.max(0, veh.pos.y / 1000);
  }

  private stepMissionComplete(dt: number, params: SimParams): void {
    this.phaseProgress = 1;
    this.gForce = 1.0;
    this.atmosphereFactor = 1.0;
    if (this.boosterCaught || this.shipCaught) {
      this.lockCaughtVehicleInMissionComplete(params);
      return;
    }

    const veh = this.focusVehicle === 'SHIP' ? this.ship : this.booster;
    veh.vel.x *= Math.max(0, 1 - dt * 10);
    veh.vel.y *= Math.max(0, 1 - dt * 10);
    veh.vel.z *= Math.max(0, 1 - dt * 10);
    veh.pitch *= Math.max(0, 1 - dt * 10);
    veh.roll *= Math.max(0, 1 - dt * 10);
    veh.pitchRate = 0;
    veh.rollRate = 0;
    veh.activeEngines = 0;
    veh.throttle = 0;
    veh.thrustMN = 0;
    this.displaySpeedKmh = 0;
  }

  private recordTelemetrySample(): void {
    const veh = this.focusVehicle === 'SHIP' ? this.ship : this.booster;
    const point: TelemetryPoint = {
      t: Number(this.time.toFixed(2)),
      x: Number(veh.pos.x.toFixed(2)),
      y: Number(veh.pos.y.toFixed(2)),
      z: Number(veh.pos.z.toFixed(2)),
      vy: Number(veh.vel.y.toFixed(2)),
      vx: Number(veh.vel.x.toFixed(2)),
      pitchDeg: Number(((veh.pitch * 180) / Math.PI).toFixed(2)),
      thrustMN: Number(veh.thrustMN.toFixed(2)),
      shockForceMN: Number(this.shockForceMN.toFixed(2)),
      posErrorM: Number(Math.hypot(veh.pos.x, veh.pos.z).toFixed(2)),
      gimbalDeg: Number(((veh.gimbalPitch * 180) / Math.PI).toFixed(2)),
      windForceMN: Number(this.windForceMN.toFixed(3)),
    };
    this.telemetry = [...this.telemetry.slice(-(MAX_TELEMETRY_POINTS - 1)), point];
  }

  public getSnapshot(isRunning = true): SimSnapshot {
    return {
      time: this.time,
      phase: this.phase,
      phaseProgress: this.phaseProgress,
      focusVehicle: this.focusVehicle,
      isRunning,
      hasLaunched: this.hasLaunched,

      displayAltitudeKm: this.displayAltitudeKm,
      displaySpeedKmh: this.displaySpeedKmh,
      gForce: this.gForce,
      atmosphereFactor: this.atmosphereFactor,

      booster: {
        ...this.booster,
        pos: { ...this.booster.pos },
        vel: { ...this.booster.vel },
        acc: { ...this.booster.acc },
      },
      ship: {
        ...this.ship,
        pos: { ...this.ship.pos },
        vel: { ...this.ship.vel },
        acc: { ...this.ship.acc },
        starlinks: this.ship.starlinks.map((s) => ({
          ...s,
          pos: { ...s.pos },
          vel: { ...s.vel },
        })),
      },

      holdDownClampOpen: this.holdDownClampOpen,
      rcsVentIntensity: this.rcsVentIntensity,
      carriageY: this.carriageY,
      armGapZ: this.armGapZ,
      clampProgress: this.clampProgress,
      shockCompressionY: this.shockCompressionY,
      shockForceMN: this.shockForceMN,
      leftArmForceMN: this.leftArmForceMN,
      rightArmForceMN: this.rightArmForceMN,
      hydraulicPressureBar: this.hydraulicPressureBar,
      waterDelugeIntensity: this.waterDelugeIntensity,

      posErrorX: this.posErrorX,
      posErrorZ: this.posErrorZ,
      altError: this.altError,
      pidOutX: this.pidOutX,
      pidOutY: this.pidOutY,
      pidOutZ: this.pidOutZ,
      currentWindMs: this.currentWindMs,
      windForceMN: this.windForceMN,
      safetyScore: this.safetyScore,
      abortReason: this.abortReason,
      boosterCaught: this.boosterCaught,
      shipCaught: this.shipCaught,

      trajectory: this.trajectory,
      telemetry: this.telemetry,
      events: this.events,
    };
  }
}
