import {
  AbortStage,
  ActiveFocusVehicle,
  FailureInjection,
  MissionPhase,
  MISSION_PHASES,
  RestackStage,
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
  PAD_IGNITION: 15.0,
  LIFTOFF_ASCENT: 26.0,
  MAX_Q_SPACE: 25.0,
  HOT_STAGING: 8.0,
  BOOSTER_BOOSTBACK: 24.0,
  ORBIT_STARLINK: 18.0,
  SHIP_REENTRY: 34.0,
  SHIP_BELLYFLOP_FLIP: 22.0,
  STAGE0_RESTACK: 18.0,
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
  private machNumber = 0;
  private countdownSec = -15;
  private gForce = 1.0;
  private atmosphereFactor = 1;
  private hasLaunched = false;
  private holdDownClampOpen = 0;
  private qdArmOpen = 0;
  private restackStage: RestackStage = 'NONE';
  private restackStageLogged: RestackStage = 'NONE';
  private restackCompleted = false;
  private delugeEventPushed = false;
  private qdEventPushed = false;
  private holdDownEventPushed = false;
  private reentryIgnitionEventPushed = false;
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
  private abortStage: AbortStage = 'NONE';
  private midAirFireIntensity = 0;
  private midAirBreakupEventPushed = false;
  private abortAftermathEventPushed = false;
  private failures: FailureInjection = {
    softwareGlitch: false,
    crosswind80: false,
    stuckGridFin: false,
  };
  private offshoreExplosion = false;
  private offshoreImpactTime = 0;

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
    this.abortStage = 'NONE';
    this.midAirFireIntensity = 0;
    this.midAirBreakupEventPushed = false;
    this.abortAftermathEventPushed = false;
    this.offshoreExplosion = false;
    this.offshoreImpactTime = 0;
    this.restackStage = 'NONE';
    this.restackStageLogged = 'NONE';
    this.restackCompleted = false;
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
    this.abortStage = 'NONE';
    this.midAirFireIntensity = 0;
    this.midAirBreakupEventPushed = false;
    this.abortAftermathEventPushed = false;
    this.offshoreExplosion = false;
    this.offshoreImpactTime = 0;
    this.restackStage = 'NONE';
    this.restackStageLogged = 'NONE';
    this.restackCompleted = false;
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
    this.focusVehicle = this.abortVehicle;
    this.abortReason = reason;
    this.abortStage = 'TUMBLE';
    this.midAirFireIntensity = 0;
    this.midAirBreakupEventPushed = false;
    this.abortAftermathEventPushed = false;
    this.phase = 'ABORT_DIVERT';
    this.phaseTime = 0;
    this.phaseProgress = 0;
    this.atmosphereFactor = 1.0;
    this.offshoreExplosion = false;
    this.offshoreImpactTime = 0;
    this.inContact = false;
    this.securedTimer = 0;
    this.pushEvent('danger', `HỦY BẮT KHẨN CẤP: ${reason}`);
  }

  private hasActiveFailure(params: SimParams): boolean {
    return (
      params.failures.softwareGlitch ||
      params.failures.crosswind80 ||
      params.failures.stuckGridFin
    );
  }

  private getFailureAbortReason(params: SimParams): string {
    if (params.failures.softwareGlitch) {
      return 'Lỗi cảm biến và máy tính bay ngoài khơi, hủy bắt để bảo vệ tháp Stage 0.';
    }
    if (params.failures.crosswind80) {
      return 'Gió ngang vượt 80 km/h tại hành lang bắt, chuyển hướng hạ cánh xuống vịnh Mexico.';
    }
    if (params.failures.stuckGridFin) {
      return 'Cánh lưới điều hướng bị kẹt 15 độ, hủy tiếp cận tháp và hạ cánh khẩn ngoài khơi.';
    }
    return 'Điều kiện an toàn không đạt chuẩn, chuyển hướng hạ cánh khẩn ngoài khơi.';
  }

  private computeMachNumber(): number {
    if (this.atmosphereFactor <= 0.02) {
      return 0;
    }
    const speedOfSoundMs = lerp(295, 343, this.atmosphereFactor);
    return (this.displaySpeedKmh / 3.6) / speedOfSoundMs;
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
    this.failures = { ...params.failures };

    if (isResetOrJump) {
      const meta = MISSION_PHASES.find((m) => m.id === phase);
      this.time = meta ? meta.startTime : 0;
    }

    if (phase !== 'MISSION_COMPLETE') {
      this.resetCatchControlState();
      this.rcsVentTimer = 0;
      this.rcsVentIntensity = 0;
    }
    this.waterDelugeIntensity = 0;
    this.holdDownClampOpen = phase === 'PAD_IGNITION' ? 0 : 1;
    this.delugeEventPushed = false;
    this.qdEventPushed = false;
    this.holdDownEventPushed = false;
    this.reentryIgnitionEventPushed = false;
    if (phase !== 'STAGE0_RESTACK') {
      this.restackStage = 'NONE';
      this.restackStageLogged = 'NONE';
    }
    if (phase !== 'ABORT_DIVERT') {
      this.abortStage = 'NONE';
      this.midAirFireIntensity = 0;
      this.midAirBreakupEventPushed = false;
      this.abortAftermathEventPushed = false;
      this.offshoreExplosion = false;
      this.offshoreImpactTime = 0;
    }
    if (phase !== 'PAD_IGNITION' && phase !== 'STAGE0_RESTACK' && !(phase === 'MISSION_COMPLETE' && this.restackCompleted)) {
      this.countdownSec = 0;
      this.qdArmOpen = 1;
    }

    switch (phase) {
      case 'PAD_IGNITION': {
        this.focusVehicle = 'STACK';
        this.displayAltitudeKm = 0;
        this.displaySpeedKmh = 0;
        this.countdownSec = -15;
        this.gForce = 1.0;
        this.atmosphereFactor = 1.0;
        this.holdDownClampOpen = 0;
        this.qdArmOpen = 0;
        this.waterDelugeIntensity = 0.08;
        this.restackCompleted = false;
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
        this.pushEvent('success', 'Starship rời bệ phóng Stage 0 với lực đẩy 75,9 MN.');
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
        const offshoreAbortSpawn = params.safetyAbortEnabled && this.hasActiveFailure(params);
        const startPos = offshoreAbortSpawn
          ? { x: 245, y: 240, z: 15 }
          : { x: params.initialOffsetX, y: 205, z: params.initialOffsetZ };
        const startVel = offshoreAbortSpawn
          ? { x: 0, y: -24, z: 0 }
          : { x: -2.5, y: -46, z: -0.5 };
        this.booster = {
          ...makeDefaultVehicle(startPos, true),
          vel: startVel,
          pitch: offshoreAbortSpawn ? -0.15 : 0.04,
          roll: 0,
          activeEngines: offshoreAbortSpawn ? 3 : 13,
          throttle: offshoreAbortSpawn ? 0.78 : 0.25,
          thrustMN: (offshoreAbortSpawn ? 3 * 0.78 : 13 * 0.25) * 2.3,
          fuelPct: 8.5,
          catchPinY: startPos.y + SIM_CONSTANTS.CATCH_PIN_LOCAL_Y,
          gridFinAngle: params.failures.stuckGridFin ? (15 * Math.PI) / 180 : 0,
          hotStageGlow: 0,
        };
        this.ship.visible = false;
        this.ship.attachedToBooster = false;
        this.trajectory = [{ ...this.booster.pos }];
        if (offshoreAbortSpawn) {
          this.displayAltitudeKm = startPos.y / 1000;
          this.forceAbort(this.getFailureAbortReason(params));
        } else {
          this.pushEvent('info', 'Super Heavy vào hành lang bắt số 1, kích hoạt điều khiển PID.');
        }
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
        this.displayAltitudeKm = 135;
        this.displaySpeedKmh = 27600;
        this.gForce = 0.15;
        this.atmosphereFactor = 0.0;
        this.booster.visible = false;
        this.ship = {
          ...makeDefaultVehicle({ x: -240, y: 1120, z: 0 }, true),
          attachedToBooster: false,
          pitch: -1.15,
          roll: 0,
          activeEngines: 0,
          throttle: 0,
          thrustMN: 0,
          fuelPct: 12,
          catchPinY: 1120 + SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y,
          forwardFlapAngle: 0.55,
          aftFlapAngle: 0.45,
          plasmaIntensity: 0.0,
          pezDoorOpen: 0,
          starlinks: [],
          deployedStarlinkCount: 0,
        };
        this.pushEvent('info', 'Starship rời quỹ đạo, bắt đầu tiếp cận rìa khí quyển Trái Đất.');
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
        const offshoreAbortSpawn = params.safetyAbortEnabled && this.hasActiveFailure(params);
        const startPos = offshoreAbortSpawn
          ? { x: 245, y: 240, z: 15 }
          : { x: params.initialOffsetX, y: 180, z: params.initialOffsetZ };
        const startVel = offshoreAbortSpawn
          ? { x: 0, y: -24, z: 0 }
          : { x: -1.8, y: -26, z: -0.4 };
        this.ship = {
          ...makeDefaultVehicle(startPos, true),
          attachedToBooster: false,
          vel: startVel,
          pitch: offshoreAbortSpawn ? -0.2 : 0.02,
          roll: 0,
          activeEngines: 3,
          throttle: offshoreAbortSpawn ? 0.78 : 0.55,
          thrustMN: 3 * 2.3 * (offshoreAbortSpawn ? 0.78 : 0.55),
          fuelPct: 5.5,
          catchPinY: startPos.y + SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y,
          forwardFlapAngle: offshoreAbortSpawn ? 0.45 : 0.22,
          aftFlapAngle: offshoreAbortSpawn ? 0.35 : 0.1,
          plasmaIntensity: 0,
          pezDoorOpen: 0,
          starlinks: [],
          deployedStarlinkCount: 0,
        };
        this.trajectory = [{ ...this.ship.pos }];
        if (offshoreAbortSpawn) {
          this.displayAltitudeKm = startPos.y / 1000;
          this.forceAbort(this.getFailureAbortReason(params));
        } else {
          this.pushEvent('info', 'Starship vào hành lang bắt số 2, kích hoạt PID hạ cánh chính xác.');
        }
        break;
      }

      case 'STAGE0_RESTACK': {
        this.focusVehicle = 'BOOSTER';
        this.displayAltitudeKm = 0.035;
        this.displaySpeedKmh = 0;
        this.gForce = 1.0;
        this.atmosphereFactor = 1.0;
        this.countdownSec = 0;
        this.restackStage = 'LOWER_BOOSTER';
        this.restackStageLogged = 'LOWER_BOOSTER';
        this.restackCompleted = false;
        this.carriageY = SIM_CONSTANTS.CATCH_TARGET_Y;
        this.clampProgress = 1.0;
        this.armGapZ = SIM_CONSTANTS.ARM_CLOSED_GAP;
        this.holdDownClampOpen = 1.0;
        this.qdArmOpen = 1.0;
        this.booster = {
          ...makeDefaultVehicle(
            { x: 0, y: SIM_CONSTANTS.CATCH_TARGET_Y - SIM_CONSTANTS.CATCH_PIN_LOCAL_Y, z: 0 },
            true,
          ),
          catchPinY: SIM_CONSTANTS.CATCH_TARGET_Y,
          gridFinAngle: 0,
          hotStageGlow: 0,
          fuelPct: 5,
        };
        this.ship = {
          ...makeDefaultVehicle({ x: 18, y: SIM_CONSTANTS.OLM_DECK_Y + 2, z: 0 }, false),
          attachedToBooster: false,
          catchPinY: SIM_CONSTANTS.OLM_DECK_Y + 2 + SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y,
          forwardFlapAngle: 0,
          aftFlapAngle: 0,
          plasmaIntensity: 0,
          pezDoorOpen: 0,
          starlinks: createInitialStarlinks(),
          deployedStarlinkCount: 0,
          fuelPct: 10,
        };
        this.pushEvent('info', 'Bắt đầu tái chồng tầng Stage 0: hạ tầng đẩy Super Heavy về bệ phóng OLM.');
        break;
      }

      case 'MISSION_COMPLETE': {
        this.phaseProgress = 1;
        this.gForce = 1.0;
        this.atmosphereFactor = 1.0;
        this.restackStage = 'NONE';
        if (this.restackCompleted) {
          this.focusVehicle = 'STACK';
          this.lockRestackedOnPad();
          this.pushEvent('success', 'HOÀN TẤT TÁI CHỒNG TẦNG STAGE 0! Tổ hợp Starship mới sẵn sàng cho chuyến bay kế tiếp.');
        } else {
          if (this.rcsVentTimer <= 0) {
            this.rcsVentTimer = 5.2;
          }
          this.lockCaughtVehicleInMissionComplete(params);
          this.pushEvent('success', 'NHIỆM VỤ HOÀN TẤT! Phương tiện đã được Mechazilla kẹp giữ an toàn.');
        }
        break;
      }

      case 'ABORT_DIVERT': {
        this.atmosphereFactor = 1.0;
        this.abortReason = this.abortReason ?? 'Kích hoạt chế độ hủy bắt né tháp Stage 0.';
        break;
      }
    }

    this.updateWind(0, params);
    this.machNumber = this.computeMachNumber();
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
    const baseWindMs = Math.max(params.windSpeed, params.failures.crosswind80 ? 22.5 : 0);
    this.currentWindMs = (baseWindMs + gustWave + manualBonus) * this.atmosphereFactor;
  }

  public step(dtRaw: number, params: SimParams): SimSnapshot {
    const dt = clamp(dtRaw, 0.001, 0.05);
    this.time += dt;
    this.phaseTime += dt;
    this.failures = { ...params.failures };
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
      case 'STAGE0_RESTACK':
        this.stepStage0Restack(dt, params);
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
    this.machNumber = this.computeMachNumber();

    if (this.phase !== 'STAGE0_RESTACK') {
      if (this.rcsVentTimer > 0) {
        this.rcsVentTimer = Math.max(0, this.rcsVentTimer - dt);
        const ventElapsed = 5.2 - this.rcsVentTimer;
        this.rcsVentIntensity =
          this.rcsVentTimer > 0
            ? smoothstep(0, 0.8, ventElapsed) * (1 - smoothstep(4.0, 5.2, ventElapsed))
            : 0;
      } else {
        this.rcsVentIntensity = 0;
      }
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
    this.countdownSec = clamp(this.phaseTime - dur, -15, 0);
    this.atmosphereFactor = 1.0;
    this.gForce = 1.0;
    this.carriageY = 74;
    this.clampProgress = 0;
    this.armGapZ = SIM_CONSTANTS.ARM_OPEN_GAP;

    if (this.phaseTime < 5.0) {
      // T-15 -> T-10: Pre-ignition pad standby
      this.waterDelugeIntensity = 0.08;
      this.qdArmOpen = 0;
      this.holdDownClampOpen = 0;
      this.booster.activeEngines = 0;
      this.booster.throttle = 0;
    } else if (this.phaseTime < 11.0) {
      // T-10 -> T-4: Activate Water Deluge
      if (!this.delugeEventPushed) {
        this.delugeEventPushed = true;
        this.pushEvent('info', 'T-10s: Kích hoạt hệ thống phun nước Deluge bảo vệ bệ phóng Stage 0.');
      }
      this.waterDelugeIntensity = lerp(0.15, 1.0, clamp((this.phaseTime - 5.0) / 6.0, 0, 1));
      this.qdArmOpen = 0;
      this.holdDownClampOpen = 0;
      this.booster.activeEngines = 0;
      this.booster.throttle = 0;
    } else if (this.phaseTime < 14.0) {
      // T-4 -> T-1: Retract QD Arm & sequential Raptor ignition (13 -> 33)
      if (!this.qdEventPushed) {
        this.qdEventPushed = true;
        this.pushEvent('info', 'T-4s: Rút cần tiếp nhiên liệu QD và đánh lửa tuần tự 33 động cơ Raptor.');
      }
      this.waterDelugeIntensity = 1.0;
      this.qdArmOpen = smoothstep(11.0, 14.0, this.phaseTime);
      this.holdDownClampOpen = 0;
      if (this.phaseTime < 12.2) {
        const sub = (this.phaseTime - 11.0) / 1.2;
        this.booster.activeEngines = 13;
        this.booster.throttle = lerp(0.25, 0.72, sub);
      } else {
        const sub = (this.phaseTime - 12.2) / 1.8;
        this.booster.activeEngines = 33;
        this.booster.throttle = lerp(0.72, 1.0, sub);
      }
    } else {
      // T-1 -> T-0: Release 20 hold-down clamps, full 33 Raptors at 1.0
      if (!this.holdDownEventPushed) {
        this.holdDownEventPushed = true;
        this.pushEvent('info', 'T-1s: 20 ngàm kẹp bệ phóng đồng loạt mở khóa, chuẩn bị rời bệ.');
      }
      this.waterDelugeIntensity = 1.0;
      this.qdArmOpen = 1.0;
      this.holdDownClampOpen = clamp((this.phaseTime - 14.0) / 1.0, 0, 1);
      this.booster.activeEngines = 33;
      this.booster.throttle = 1.0;
    }

    this.booster.thrustMN = this.booster.activeEngines * 2.3 * this.booster.throttle;
    this.booster.fuelPct = Math.max(96, this.booster.fuelPct - dt * 0.6 * this.booster.throttle);
    this.syncAttachedShip();

    if (this.phaseTime >= dur) {
      this.countdownSec = 0;
      this.qdArmOpen = 1;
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
    // Stay offshore (x: 320 -> 240) until Go/No-Go gate at t = 11.5s, then sweep in to catch corridor
    if (this.phaseTime < 11.5) {
      const offP = smoothstep(0, 1, this.phaseTime / 11.5);
      this.booster.pos.x = lerp(320, 240, offP);
    } else {
      const inP = smoothstep(0, 1, (this.phaseTime - 11.5) / (dur - 11.5));
      this.booster.pos.x = lerp(240, params.initialOffsetX, inP);
    }
    this.booster.pos.y = lerp(980, 205, Math.pow(p, 1.08));
    this.booster.pos.z = lerp(params.initialOffsetZ * 3, params.initialOffsetZ, s);

    this.booster.vel.x = (this.booster.pos.x - prevX) / dt;
    this.booster.vel.y = (this.booster.pos.y - prevY) / dt;
    this.booster.vel.z = (this.booster.pos.z - prevZ) / dt;

    // SpaceX Flight 6 style offshore Go/No-Go gate while still high & offshore (X ~ 240 m)
    if (this.phaseTime >= 11.5 && params.safetyAbortEnabled && this.hasActiveFailure(params)) {
      this.forceAbort(this.getFailureAbortReason(params));
      return;
    }

    if (this.phaseTime < 6.5) {
      const fp = this.phaseTime / 6.5;
      this.booster.pitch = lerp(-0.45, 0.34, smoothstep(0, 1, fp));
      this.booster.activeEngines = 13;
      this.booster.throttle = 0.85;
      this.booster.gridFinAngle = 0.1;
      this.booster.hotStageGlow = lerp(0.12, 0.05, fp);
    } else if (this.phaseTime < 13.5) {
      const ep = (this.phaseTime - 6.5) / 7.0;
      this.booster.pitch = lerp(0.34, 0.18, smoothstep(0, 1, ep));
      this.booster.activeEngines = 3;
      this.booster.throttle = lerp(0.45, 0.25, ep);
      this.booster.gridFinAngle = 0.3 * Math.sin(this.phaseTime * 1.5);
      this.booster.hotStageGlow = lerp(0.08, 0.55, smoothstep(0.15, 0.95, ep));
    } else {
      const gp = (this.phaseTime - 13.5) / (dur - 13.5);
      this.booster.pitch = lerp(0.18, 0.04, smoothstep(0, 1, gp));
      this.booster.activeEngines = 3;
      this.booster.throttle = lerp(0.35, 0.65, gp);
      this.booster.gridFinAngle = lerp(0.22, 0.04, gp) + 0.08 * Math.sin(this.phaseTime * 2.2) * (1 - gp);
      this.booster.hotStageGlow = lerp(0.55, 0, smoothstep(0, 0.45, gp));
    }

    this.booster.thrustMN = this.booster.activeEngines * 2.3 * this.booster.throttle;
    this.booster.fuelPct = lerp(22, 8.5, p);

    if (this.phaseTime < 13.5) {
      this.atmosphereFactor = lerp(0.02, 0.34, this.phaseTime / 13.5);
    } else {
      this.atmosphereFactor = lerp(0.38, 1.0, (this.phaseTime - 13.5) / (dur - 13.5));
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

    // 1. Auto-Abort Safety Gate (never false-aborts on nominal entry)
    if (
      params.safetyAbortEnabled &&
      !params.manualMode &&
      !this.inContact &&
      !alreadyCaught &&
      altAbove > 40
    ) {
      if (params.failures.softwareGlitch) {
        this.forceAbort(
          'Lỗi máy tính bay và cảm biến dẫn đường, hủy bắt để bảo vệ tháp Stage 0.',
        );
        return;
      }
      if (Math.abs(veh.pitch) > 0.36) {
        this.forceAbort(
          `Góc nghiêng ${((Math.abs(veh.pitch) * 180) / Math.PI).toFixed(1)}° vượt ngưỡng cho phép, chuyển hướng hạ cánh ngoài khơi.`,
        );
        return;
      }
      if (Math.abs(this.currentWindMs) > 21 && radialErr > 6.5) {
        this.forceAbort(
          `Gió ngang ${this.currentWindMs.toFixed(1)} m/s kết hợp lệch tâm ${radialErr.toFixed(1)} m, né tháp bảo vệ bệ phóng.`,
        );
        return;
      }
    }

    // 2. Chopsticks Clamp Clearance Control (never clamps early onto grid fins or flaps)
    const pinHeightAboveCarriage = catchPinY - this.carriageY;
    if (params.manualMode) {
      this.clampProgress = clamp(params.manualArmClamp, 0, 1);
    } else if (this.inContact || alreadyCaught) {
      this.clampProgress = Math.min(1, this.clampProgress + dt * 1.4);
    } else if (pinHeightAboveCarriage > 9.5) {
      // Pre-stage arms open so fuselage & grid fins/flaps clear cleanly
      const preStageTarget = pinHeightAboveCarriage <= 36 && radialErr < 8.5 ? 0.24 : 0;
      this.clampProgress = lerp(this.clampProgress, preStageTarget, clamp(dt * 3.0, 0, 1));
    } else if (pinHeightAboveCarriage > -3.5 && radialErr < 4.6) {
      // Smoothly close arms from 0.24 -> 1.0 onto fuselage right below lift pins
      const closeTarget = lerp(0.24, 1.0, smoothstep(9.5, 0.35, pinHeightAboveCarriage));
      this.clampProgress = clamp(Math.max(this.clampProgress, closeTarget), 0, 1);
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
            this.rcsVentTimer = 5.2;
            if (isBooster) {
              this.boosterCaught = true;
              this.pushEvent(
                'success',
                'ĐÃ BẮT GỌN TẦNG ĐẨY SUPER HEAVY! Mechazilla kẹp giữ ổn định không rung lắc.',
              );
            } else {
              this.shipCaught = true;
              this.pushEvent(
                'success',
                'ĐÃ BẮT GỌN TÀU STARSHIP! Hoàn tất thu hồi trọn vẹn cả 2 tầng tên lửa.',
              );
            }
          }
        } else {
          this.securedTimer = Math.max(0, this.securedTimer - dt * 2.0);
        }
      } else {
        this.postCatchHoldTimer += dt;
        const holdTarget = isBooster ? 5.8 : 5.4;
        if (this.postCatchHoldTimer >= holdTarget) {
          if (isBooster && this.isFullMission) {
            this.enterPhase('ORBIT_STARLINK', params, false);
          } else if (!isBooster && this.isFullMission) {
            this.enterPhase('STAGE0_RESTACK', params, false);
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
          -8.5,
          8.5,
        );
        const desiredAccZ = clamp(
          params.pidPos.kp * errZ + params.pidPos.ki * this.intZ - params.pidPos.kd * veh.vel.z,
          -8.5,
          8.5,
        );
        this.pidOutX = desiredAccX;
        this.pidOutZ = desiredAccZ;

        // Smooth attitude taper in final 22m so vehicle enters chopsticks upright
        const taper = altAbove < 22 ? clamp(altAbove / 22, 0, 1) : 1;
        const maxTilt = 0.06 + (0.18 - 0.06) * taper;
        const maxRoll = 0.05 + (0.14 - 0.05) * taper;

        // Compensate steady lateral wind cleanly via feedforward + PID
        const targetPitch = clamp(-desiredAccX / SIM_CONSTANTS.GRAVITY, -maxTilt, maxTilt);
        const targetRoll = clamp(desiredAccZ / SIM_CONSTANTS.GRAVITY, -maxRoll, maxRoll);

        // Respect PID Lab attitude gains directly so detuning visibly affects oscillation/damping
        const kpAtt = Math.max(0.2, params.pidAtt.kp);
        const kdAtt = Math.max(0.15, params.pidAtt.kd);

        pitchAcc = kpAtt * (targetPitch - veh.pitch) - kdAtt * veh.pitchRate;
        rollAcc = kpAtt * (targetRoll - veh.roll) - kdAtt * veh.rollRate;

        // Stuck 15-deg grid fin aerodynamic disturbance torque
        if (isBooster && params.failures.stuckGridFin) {
          const aeroScale = Math.max(0.35, Math.abs(veh.vel.y) / 24);
          pitchAcc += 0.85 * aeroScale;
          rollAcc += 0.45 * aeroScale;
          this.booster.gridFinAngle = (15 * Math.PI) / 180;
        } else if (isBooster) {
          this.booster.gridFinAngle = clamp(-desiredAccX * 0.08, -0.35, 0.35);
        }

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
            this.pushEvent('success', 'Bắt đầu thả chuỗi 8 vệ tinh Starlink V3 qua cửa khoang tải Pez!');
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

    if (this.phaseTime < 6.5) {
      // 0.0s .. 6.5s: Approach from deep space — ZERO plasma yet
      const segP = this.phaseTime / 6.5;
      this.ship.pos.x = lerp(-240, -150, segP);
      this.ship.pos.y = lerp(1120, 960, segP);
      this.displayAltitudeKm = lerp(135, 105, segP);
      this.displaySpeedKmh = lerp(27600, 27400, segP);
      this.atmosphereFactor = lerp(0.0, 0.03, segP);
      this.ship.plasmaIntensity = 0.0;
      this.gForce = lerp(0.15, 0.45, segP);
    } else if (this.phaseTime < 11.5) {
      // 6.5s .. 11.5s: Atmospheric Entry Ignition — first sparks & plasma glow
      if (!this.reentryIgnitionEventPushed) {
        this.reentryIgnitionEventPushed = true;
        this.pushEvent(
          'warn',
          'Chạm rìa khí quyển ở độ cao 105 km: bắt đầu tóe tia lửa và hình thành lớp plasma.',
        );
      }
      const midP = (this.phaseTime - 6.5) / (27.0 - 6.5);
      const segP = (this.phaseTime - 6.5) / (11.5 - 6.5);
      this.ship.pos.x = lerp(-150, 40, midP);
      this.ship.pos.y = lerp(960, 640, midP);
      this.displayAltitudeKm = lerp(105, 84, segP);
      this.displaySpeedKmh = lerp(27400, 23200, segP);
      this.atmosphereFactor = lerp(0.03, 0.14, segP);
      this.ship.plasmaIntensity = lerp(0.0, 0.45, smoothstep(6.5, 11.5, this.phaseTime));
      this.gForce = lerp(0.45, 2.2, segP);
    } else if (this.phaseTime < 27.0) {
      // 11.5s .. 27.0s: Peak Hypersonic Plasma Envelope
      const midP = (this.phaseTime - 6.5) / (27.0 - 6.5);
      const segP = (this.phaseTime - 11.5) / (27.0 - 11.5);
      this.ship.pos.x = lerp(-150, 40, midP);
      this.ship.pos.y = lerp(960, 640, midP);
      this.displayAltitudeKm = lerp(84, 30, segP);
      this.displaySpeedKmh = lerp(23200, 6200, Math.pow(segP, 0.9));
      this.atmosphereFactor = lerp(0.14, 0.28, segP);
      this.ship.plasmaIntensity = lerp(0.45, 1.0, smoothstep(11.5, 18.0, this.phaseTime));
      this.gForce = 2.2 + Math.sin(segP * Math.PI) * 2.1;
    } else {
      // 27.0s .. 34.0s: Deceleration into cloud deck
      const segP = clamp((this.phaseTime - 27.0) / (dur - 27.0), 0, 1);
      this.ship.pos.x = lerp(40, 80, segP);
      this.ship.pos.y = lerp(640, 560, segP);
      this.displayAltitudeKm = lerp(30, 18, segP);
      this.displaySpeedKmh = lerp(6200, 2800, segP);
      this.atmosphereFactor = lerp(0.28, 0.34, segP);
      this.ship.plasmaIntensity = lerp(1.0, 0.55, smoothstep(27.0, dur, this.phaseTime));
      this.gForce = lerp(2.2, 1.25, segP);
    }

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
    const willAbortOffshore = params.safetyAbortEnabled && this.hasActiveFailure(params);
    if (willAbortOffshore && this.phaseTime < 10.5) {
      const offP = smoothstep(0, 1, this.phaseTime / 10.5);
      this.ship.pos.x = lerp(params.initialOffsetX + 22, 240, offP);
      this.ship.pos.z = lerp(params.initialOffsetZ + 4, 15, offP);
    } else {
      this.ship.pos.x = lerp(params.initialOffsetX + 22, params.initialOffsetX, s);
      this.ship.pos.z = lerp(params.initialOffsetZ + 4, params.initialOffsetZ, s);
    }
    this.ship.plasmaIntensity = clamp(0.35 * (1 - this.phaseTime / 1.6), 0, 1);

    // High-altitude Offshore Go/No-Go Check for Starship before flip burn
    if (this.phaseTime >= 10.5 && willAbortOffshore) {
      this.ship.pos.x = 240;
      this.ship.pos.z = 15;
      this.ship.vel = { x: 0, y: -24, z: 0 };
      this.forceAbort(this.getFailureAbortReason(params));
      return;
    }

    if (this.phaseTime <= 13.5) {
      const gp = clamp(this.phaseTime / 13.5, 0, 1);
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
      const fp = clamp((this.phaseTime - 13.5) / (dur - 13.5), 0, 1);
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
      this.ship.fuelPct = Math.max(5.5, this.ship.fuelPct - dt * 0.55);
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

  private stepStage0Restack(dt: number, params: SimParams): void {
    const dur = PHASE_DURATIONS.STAGE0_RESTACK!;
    const p = clamp(this.phaseTime / dur, 0, 1);
    this.phaseProgress = p;
    this.atmosphereFactor = 1.0;
    this.gForce = 1.0;
    this.countdownSec = 0;

    const boosterPadPinY = SIM_CONSTANTS.OLM_DECK_Y + SIM_CONSTANTS.CATCH_PIN_LOCAL_Y;
    const shipStackedY = SIM_CONSTANTS.OLM_DECK_Y + SIM_CONSTANTS.BOOSTER_HEIGHT;

    if (this.phaseTime < 6.5) {
      // 0..6.5s (LOWER_BOOSTER): Lower Booster onto OLM, lock 20 clamps, open chopsticks
      this.restackStage = 'LOWER_BOOSTER';
      this.focusVehicle = 'BOOSTER';
      this.ship.visible = false;
      this.ship.attachedToBooster = false;
      this.qdArmOpen = 1.0;
      this.rcsVentIntensity = 0;

      if (this.phaseTime < 4.8) {
        const lp = smoothstep(0, 4.8, this.phaseTime);
        this.carriageY = lerp(SIM_CONSTANTS.CATCH_TARGET_Y, boosterPadPinY, lp);
        this.booster.pos = {
          x: 0,
          y: this.carriageY - SIM_CONSTANTS.CATCH_PIN_LOCAL_Y,
          z: 0,
        };
        this.holdDownClampOpen = 1.0;
        this.clampProgress = 1.0;
      } else {
        const cp = smoothstep(4.8, 6.5, this.phaseTime);
        this.carriageY = boosterPadPinY;
        this.booster.pos = { x: 0, y: SIM_CONSTANTS.OLM_DECK_Y, z: 0 };
        this.holdDownClampOpen = lerp(1.0, 0.0, cp);
        this.clampProgress = lerp(1.0, 0.0, cp);
      }
      this.booster.vel = { x: 0, y: 0, z: 0 };
      this.booster.pitch = 0;
      this.booster.roll = 0;
      this.booster.activeEngines = 0;
      this.booster.throttle = 0;
      this.booster.thrustMN = 0;
      this.displayAltitudeKm = this.booster.pos.y / 1000;
      this.displaySpeedKmh = 0;
    } else if (this.phaseTime < 14.5) {
      // 6.5..14.5s (LIFT_SHIP): Lift fresh Starship and stack cleanly onto Booster
      this.restackStage = 'LIFT_SHIP';
      this.focusVehicle = 'STACK';
      if (this.restackStageLogged !== 'LIFT_SHIP') {
        this.restackStageLogged = 'LIFT_SHIP';
        this.pushEvent('info', 'Đã khóa 20 ngàm bệ phóng OLM. Mechazilla nâng tàu Starship mới lên chồng tầng.');
      }
      this.booster.visible = true;
      this.booster.pos = { x: 0, y: SIM_CONSTANTS.OLM_DECK_Y, z: 0 };
      this.booster.vel = { x: 0, y: 0, z: 0 };
      this.booster.pitch = 0;
      this.booster.roll = 0;
      this.holdDownClampOpen = 0;
      this.qdArmOpen = 1.0;
      this.rcsVentIntensity = 0;

      this.ship.visible = true;
      this.ship.pitch = 0;
      this.ship.roll = 0;
      this.ship.activeEngines = 0;
      this.ship.throttle = 0;
      this.ship.thrustMN = 0;
      this.ship.forwardFlapAngle = 0;
      this.ship.aftFlapAngle = 0;
      this.ship.plasmaIntensity = 0;

      const pickupY = SIM_CONSTANTS.OLM_DECK_Y + 2;
      const hoverStackY = shipStackedY + 4;

      if (this.phaseTime < 8.0) {
        // Move carriage to pickup level & close chopsticks onto fresh Ship
        const mp = smoothstep(6.5, 8.0, this.phaseTime);
        this.ship.attachedToBooster = false;
        this.ship.pos = { x: 18, y: pickupY, z: 0 };
        this.carriageY = lerp(boosterPadPinY, pickupY + SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y, mp);
        this.clampProgress = lerp(0, 1, mp);
      } else if (this.phaseTime < 12.8) {
        // Lift ship up and translate over Booster
        const up = smoothstep(8.0, 12.8, this.phaseTime);
        const shipY = lerp(pickupY, hoverStackY, smoothstep(8.0, 11.2, this.phaseTime));
        const shipX = lerp(18, 0, smoothstep(9.2, 12.8, this.phaseTime));
        this.ship.attachedToBooster = false;
        this.ship.pos = { x: shipX, y: shipY, z: 0 };
        this.carriageY = shipY + SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y;
        this.clampProgress = 1.0;
        this.displaySpeedKmh = (1 - Math.abs(up - 0.5) * 2) * 18;
      } else {
        // Settle ship cleanly onto Booster and open chopsticks
        const shipY = lerp(hoverStackY, shipStackedY, smoothstep(12.8, 13.8, this.phaseTime));
        this.ship.pos = { x: 0, y: shipY, z: 0 };
        this.carriageY = shipY + SIM_CONSTANTS.SHIP_CATCH_PIN_LOCAL_Y;
        this.clampProgress = lerp(1.0, 0.0, smoothstep(13.6, 14.5, this.phaseTime));
        this.ship.attachedToBooster = this.phaseTime >= 13.8;
        this.displaySpeedKmh = 0;
      }
      this.ship.vel = { x: 0, y: 0, z: 0 };
      this.displayAltitudeKm = this.ship.pos.y / 1000;
    } else {
      // 14.5..18.0s (REFUEL): Close QD arm, refill fuelPct -> 100, emit cryo vent
      this.restackStage = 'REFUEL';
      this.focusVehicle = 'STACK';
      if (this.restackStageLogged !== 'REFUEL') {
        this.restackStageLogged = 'REFUEL';
        this.pushEvent('success', 'Chồng tầng hoàn tất. Đóng cần QD và nạp lại nhiên liệu siêu lạnh.');
      }
      this.booster.visible = true;
      this.booster.pos = { x: 0, y: SIM_CONSTANTS.OLM_DECK_Y, z: 0 };
      this.booster.pitch = 0;
      this.booster.roll = 0;
      this.ship.visible = true;
      this.ship.attachedToBooster = true;
      this.syncAttachedShip();

      this.holdDownClampOpen = 0;
      this.clampProgress = 0;
      this.carriageY = lerp(this.carriageY, 74, clamp(dt * 2.5, 0, 1));

      const rp = smoothstep(14.5, dur, this.phaseTime);
      this.qdArmOpen = lerp(1.0, 0.0, smoothstep(14.5, 16.0, this.phaseTime));
      this.booster.fuelPct = lerp(5, 100, rp);
      this.ship.fuelPct = lerp(10, 100, rp);
      this.rcsVentIntensity = Math.sin(rp * Math.PI) * 0.85;
      this.displayAltitudeKm = SIM_CONSTANTS.OLM_DECK_Y / 1000;
      this.displaySpeedKmh = 0;
    }

    this.armGapZ =
      SIM_CONSTANTS.ARM_OPEN_GAP -
      this.clampProgress * (SIM_CONSTANTS.ARM_OPEN_GAP - SIM_CONSTANTS.ARM_CLOSED_GAP);
    this.hydraulicPressureBar = 180 + this.clampProgress * 95;

    if (this.phaseTime >= dur) {
      this.restackCompleted = true;
      this.restackStage = 'NONE';
      this.qdArmOpen = 0;
      this.holdDownClampOpen = 0;
      this.rcsVentIntensity = 0;
      this.enterPhase('MISSION_COMPLETE', params, false);
    }
  }

  private stepAbortDivert(dt: number, params: SimParams): void {
    const isBooster = this.abortVehicle === 'BOOSTER';
    const veh = isBooster ? this.booster : this.ship;
    this.focusVehicle = this.abortVehicle;

    // Always keep Earth & Ocean 100% visible during offshore abort
    this.atmosphereFactor = 1.0;

    // Snap chopsticks open to protect Stage 0 tower
    this.clampProgress = Math.max(0, this.clampProgress - dt * 2.2);
    this.armGapZ =
      SIM_CONSTANTS.ARM_OPEN_GAP -
      this.clampProgress * (SIM_CONSTANTS.ARM_OPEN_GAP - SIM_CONSTANTS.ARM_CLOSED_GAP);
    this.shockCompressionY = 0;
    this.shockForceMN = 0;
    this.leftArmForceMN = 0;
    this.rightArmForceMN = 0;
    this.safetyScore = 15;

    if (!this.offshoreExplosion) {
      // Transition from Act 1 (TUMBLE) -> Act 2 (MIDAIR_FIRE)
      if (this.abortStage === 'NONE' || this.abortStage === 'TUMBLE') {
        if (veh.pos.y <= 115 || this.phaseTime >= 4.0) {
          this.abortStage = 'MIDAIR_FIRE';
          this.midAirFireIntensity = Math.max(this.midAirFireIntensity, 0.25);
          if (!this.midAirBreakupEventPushed) {
            this.midAirBreakupEventPushed = true;
            this.pushEvent(
              'danger',
              'Áp lực khí động làm vỡ khoang nhiên liệu, thân tàu bốc cháy dữ dội trên không trước khi lao xuống biển!',
            );
          }
        } else {
          this.abortStage = 'TUMBLE';
        }
      }

      const prevVx = veh.vel.x;
      const prevVy = veh.vel.y;
      const prevVz = veh.vel.z;

      if (this.abortStage === 'TUMBLE') {
        // Act 1: Loss of attitude control offshore (Proton-M style tumble & skewed fire trail)
        this.midAirFireIntensity = 0;
        const vxTarget = veh.pos.x < 230 ? clamp((248 - veh.pos.x) * 0.55, 8, 36) : clamp((248 - veh.pos.x) * 0.35, -3, 6);
        const vyTarget = -clamp(24 + Math.max(0, veh.pos.y - 115) * 0.28, 24, 145);

        veh.vel.x = lerp(veh.vel.x, vxTarget, clamp(dt * 2.8, 0, 1));
        veh.vel.y = Math.min(-12, lerp(veh.vel.y, vyTarget, clamp(dt * 3.0, 0, 1)));
        veh.vel.z = lerp(veh.vel.z, clamp((15 - veh.pos.z) * 0.3, -4, 4), clamp(dt * 2.5, 0, 1));

        const tNorm = clamp(this.phaseTime / 4.0, 0, 1);
        const targetPitch =
          lerp(-0.4, -1.85, smoothstep(0, 1, tNorm)) + 0.22 * Math.sin(this.phaseTime * 3.4);
        const targetRoll = 0.36 * Math.sin(this.phaseTime * 2.7 + 0.5);
        const pitchAcc = 5.5 * (targetPitch - veh.pitch) - 2.8 * veh.pitchRate;
        const rollAcc = 5.0 * (targetRoll - veh.roll) - 2.6 * veh.rollRate;
        veh.pitchRate += pitchAcc * dt;
        veh.rollRate += rollAcc * dt;
        veh.pitch = clamp(veh.pitch + veh.pitchRate * dt, -2.35, 0.6);
        veh.roll = clamp(veh.roll + veh.rollRate * dt, -0.95, 0.95);
        veh.gimbalPitch = clamp(
          0.2 * Math.sin(this.phaseTime * 6.0),
          -SIM_CONSTANTS.MAX_GIMBAL_RAD,
          SIM_CONSTANTS.MAX_GIMBAL_RAD,
        );

        veh.activeEngines = 3;
        veh.throttle = 0.78;
        veh.thrustMN = veh.activeEngines * 2.3 * veh.throttle;

        if (!isBooster) {
          this.ship.forwardFlapAngle = 0.62 + 0.22 * Math.sin(this.phaseTime * 5.0);
          this.ship.aftFlapAngle = 0.52 - 0.22 * Math.cos(this.phaseTime * 4.6);
        }
      } else {
        // Act 2 (MIDAIR_FIRE): Aerodynamic breakup, tank rupture & steep nose-down plunge
        this.midAirFireIntensity = clamp(this.midAirFireIntensity + dt * 0.52, 0.25, 1.0);
        const plungeFrac = 1 - clamp(veh.pos.y / 115, 0, 1);
        const vyTarget = -clamp(42 + plungeFrac * 13, 42, 55);
        const vxTarget = veh.pos.x < 235 ? clamp((248 - veh.pos.x) * 0.5, 5, 24) : 4.5;

        veh.vel.x = lerp(veh.vel.x, vxTarget, clamp(dt * 2.6, 0, 1));
        veh.vel.y = Math.min(-35, lerp(veh.vel.y, vyTarget, clamp(dt * 3.8, 0, 1)));
        veh.vel.z = lerp(veh.vel.z, 0, clamp(dt * 2.5, 0, 1));

        const targetPitch = -2.35 + 0.14 * Math.sin(this.phaseTime * 5.2);
        const targetRoll = 0.45 * Math.cos(this.phaseTime * 4.2);
        const pitchAcc = 6.5 * (targetPitch - veh.pitch) - 2.5 * veh.pitchRate;
        const rollAcc = 5.5 * (targetRoll - veh.roll) - 2.2 * veh.rollRate;
        veh.pitchRate += pitchAcc * dt;
        veh.rollRate += rollAcc * dt;
        veh.pitch = clamp(veh.pitch + veh.pitchRate * dt, -2.7, 0.4);
        veh.roll = clamp(veh.roll + veh.rollRate * dt, -1.2, 1.2);
        veh.gimbalPitch = 0;

        // Engines sputter out right before ocean impact
        if (veh.pos.y > 22) {
          const sputter = 0.5 + 0.5 * Math.sin(this.phaseTime * 28);
          veh.activeEngines = sputter > 0.35 ? 2 : 1;
          veh.throttle = clamp(0.45 * (veh.pos.y / 115) * (0.4 + 0.6 * sputter), 0.08, 0.5);
          veh.thrustMN = veh.activeEngines * 2.3 * veh.throttle;
        } else {
          veh.activeEngines = 0;
          veh.throttle = 0;
          veh.thrustMN = 0;
        }
      }

      veh.acc.x = (veh.vel.x - prevVx) / dt;
      veh.acc.y = (veh.vel.y - prevVy) / dt;
      veh.acc.z = (veh.vel.z - prevVz) / dt;

      veh.pos.x += veh.vel.x * dt;
      veh.pos.y += veh.vel.y * dt;
      veh.pos.z += veh.vel.z * dt;

      if (veh.pos.y <= 2.0) {
        veh.pos.y = 0;
        veh.vel = { x: 0, y: 0, z: 0 };
        veh.acc = { x: 0, y: 0, z: 0 };
        veh.activeEngines = 0;
        veh.throttle = 0;
        veh.thrustMN = 0;
        this.offshoreExplosion = true;
        this.abortStage = 'IMPACT_EXPLOSION';
        this.midAirFireIntensity = 0;
        this.offshoreImpactTime = 0.01;
        this.pushEvent(
          'danger',
          isBooster
            ? 'Tầng đẩy Super Heavy lao xuống vịnh Mexico, kích hoạt quả cầu lửa khổng lồ ngoài khơi!'
            : 'Tàu Starship lao xuống vịnh Mexico, kích hoạt quả cầu lửa khổng lồ ngoài khơi!',
        );
      }

      this.displayAltitudeKm = Math.max(0, veh.pos.y / 1000);
      this.displaySpeedKmh = Math.hypot(veh.vel.x, veh.vel.y, veh.vel.z) * 3.6;
      this.gForce =
        Math.hypot(veh.acc.x, veh.acc.y + SIM_CONSTANTS.GRAVITY, veh.acc.z) /
        SIM_CONSTANTS.GRAVITY;
      this.phaseProgress = clamp(this.phaseTime / 12.5, 0, 0.5);
    } else {
      // Act 3 & 4 (IMPACT_EXPLOSION): Fireball, debris & mushroom aftermath for 6.2s
      this.abortStage = 'IMPACT_EXPLOSION';
      this.midAirFireIntensity = 0;
      this.offshoreImpactTime += dt;
      veh.visible = this.offshoreImpactTime < 0.35;
      veh.pos.y = 0;
      veh.vel = { x: 0, y: 0, z: 0 };
      veh.acc = { x: 0, y: 0, z: 0 };
      veh.activeEngines = 0;
      veh.throttle = 0;
      veh.thrustMN = 0;
      this.displayAltitudeKm = 0;
      this.displaySpeedKmh = 0;
      this.gForce = 1.0;
      this.phaseProgress = clamp(0.5 + (this.offshoreImpactTime / 6.2) * 0.5, 0, 1);

      if (this.offshoreImpactTime >= 6.2) {
        if (isBooster && this.isFullMission) {
          this.abortReason = null;
          this.abortStage = 'NONE';
          this.midAirFireIntensity = 0;
          this.offshoreExplosion = false;
          this.offshoreImpactTime = 0;
          this.pushEvent(
            'info',
            'Tầng đẩy đã kết thúc an toàn ngoài khơi. Chuyển sang tàu Starship tiếp tục thả 8 vệ tinh Starlink.',
          );
          this.enterPhase('ORBIT_STARLINK', params, false);
          return;
        }
        if (!isBooster) {
          this.phaseProgress = 1;
          if (!this.abortAftermathEventPushed) {
            this.abortAftermathEventPushed = true;
            this.pushEvent(
              'warn',
              'Tàu Starship đã kết thúc an toàn ngoài khơi vịnh Mexico. Tháp Stage 0 nguyên vẹn.',
            );
          }
        }
      }
    }
  }

  private lockRestackedOnPad(): void {
    this.atmosphereFactor = 1.0;
    this.focusVehicle = 'STACK';
    this.restackStage = 'NONE';
    this.holdDownClampOpen = 0;
    this.qdArmOpen = 0;
    this.clampProgress = 0;
    this.armGapZ = SIM_CONSTANTS.ARM_OPEN_GAP;
    this.carriageY = 74;
    this.shockCompressionY = 0;
    this.shockForceMN = 0;
    this.leftArmForceMN = 0;
    this.rightArmForceMN = 0;
    this.hydraulicPressureBar = 180;
    this.booster.visible = true;
    this.booster.pos = { x: 0, y: SIM_CONSTANTS.OLM_DECK_Y, z: 0 };
    this.booster.vel = { x: 0, y: 0, z: 0 };
    this.booster.acc = { x: 0, y: 0, z: 0 };
    this.booster.pitch = 0;
    this.booster.roll = 0;
    this.booster.activeEngines = 0;
    this.booster.throttle = 0;
    this.booster.thrustMN = 0;
    this.booster.fuelPct = 100;
    this.ship.visible = true;
    this.ship.attachedToBooster = true;
    this.ship.activeEngines = 0;
    this.ship.throttle = 0;
    this.ship.thrustMN = 0;
    this.ship.fuelPct = 100;
    this.syncAttachedShip();
    this.displayAltitudeKm = SIM_CONSTANTS.OLM_DECK_Y / 1000;
    this.displaySpeedKmh = 0;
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
    if (this.restackCompleted) {
      this.lockRestackedOnPad();
      return;
    }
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
      machNumber: this.machNumber,
      countdownSec: this.countdownSec,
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
      qdArmOpen: this.qdArmOpen,
      restackStage: this.restackStage,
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
      abortStage: this.abortStage,
      abortVehicle: this.abortVehicle,
      midAirFireIntensity: this.midAirFireIntensity,
      failures: { ...this.failures },
      offshoreExplosion: this.offshoreExplosion,
      offshoreImpactTime: this.offshoreImpactTime,
      boosterCaught: this.boosterCaught,
      shipCaught: this.shipCaught,

      trajectory: this.trajectory,
      telemetry: this.telemetry,
      events: this.events,
    };
  }
}
