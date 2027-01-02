export type MissionPhase =
  | 'PAD_IGNITION'
  | 'LIFTOFF_ASCENT'
  | 'MAX_Q_SPACE'
  | 'HOT_STAGING'
  | 'BOOSTER_BOOSTBACK'
  | 'BOOSTER_CATCH'
  | 'ORBIT_STARLINK'
  | 'SHIP_REENTRY'
  | 'SHIP_BELLYFLOP_FLIP'
  | 'SHIP_CATCH'
  | 'STAGE0_RESTACK'
  | 'MISSION_COMPLETE'
  | 'ABORT_DIVERT';

export type RestackStage = 'NONE' | 'LOWER_BOOSTER' | 'LIFT_SHIP' | 'REFUEL';

export type AbortStage = 'NONE' | 'TUMBLE' | 'MIDAIR_FIRE' | 'IMPACT_EXPLOSION';

export interface FailureInjection {
  softwareGlitch: boolean;
  crosswind80: boolean;
  stuckGridFin: boolean;
  engineOut3: boolean;
}

export interface PredictedLandingArc {
  points: Vec3[];
  status: 'safe' | 'compensating' | 'abort';
  lateralErrorM: number;
  marginPct: number;
}

export interface MissionScorecardStats {
  maxAltitudeKm: number;
  peakGForce: number;
  boosterFuelAtCatchPct: number;
  shipFuelAtCatchPct: number;
  boosterCatchErrorCm: number;
  shipCatchErrorCm: number;
  outcomeLabel: string;
  recoveredCleanly: boolean;
}

export type ActiveFocusVehicle = 'STACK' | 'BOOSTER' | 'SHIP';

export type TimeOfDay = 'dawn' | 'golden' | 'night' | 'storm';

export type StormLaunchOutcome = 'auto' | 'ascent_explosion' | 'off_nominal_orbit';

export type CameraMode =
  | 'overview'
  | 'chopsticks'
  | 'booster_onboard'
  | 'flap_cam'
  | 'tower_top'
  | 'return_cam'
  | 'telephoto'
  | 'engine_bay'
  | 'free';

export type InspectablePartId =
  | 'raptor33'
  | 'holddown20'
  | 'hotstage'
  | 'gridfins'
  | 'fueltanks'
  | 'chopsticks'
  | 'pez_starlink'
  | 'heatshield'
  | 'flaps4'
  | 'raptor_vac'
  | 'header_tanks'
  | 'deluge_plate'
  | 'qd_arm'
  | 'drawworks'
  | 'flap_actuators'
  | 'avionics_starlink';

export type ScenarioId =
  | 'full_mission'
  | 'booster_catch_nominal'
  | 'booster_catch_crosswind'
  | 'ship_catch_final'
  | 'gust_abort';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface PIDGains {
  kp: number;
  ki: number;
  kd: number;
}

export interface SimParams {
  windSpeed: number; // m/s along +X
  windGusts: boolean;
  initialOffsetX: number; // meters for catch entry
  initialOffsetZ: number;
  dryMass: number; // kg (~250,000 kg booster)
  pidPos: PIDGains;
  pidAtt: PIDGains;
  pidVert: PIDGains;
  damperK: number; // N/m vertical spring stiffness
  damperC: number; // N*s/m vertical damping
  safetyAbortEnabled: boolean;
  manualMode: boolean;
  manualThrottle: number;
  manualGimbalX: number;
  manualGimbalZ: number;
  manualArmClamp: number;
  failures: FailureInjection;
  stormWeather: boolean;
  stormLaunchOutcome: StormLaunchOutcome;
}

export interface VisualOptions {
  showVectors: boolean;
  showTrajectory: boolean;
  showCatchEnvelope: boolean;
  showExhaustFX: boolean;
  showAirflow: boolean;
  showXRay: boolean;
  showAnnotations: boolean;
  thermalMode: boolean;
  timeScale: number;
  timeOfDay: TimeOfDay;
  autoDirector: boolean;
}

export interface SimEvent {
  time: number;
  phase: MissionPhase;
  level: 'info' | 'warn' | 'success' | 'danger';
  message: string;
}

export interface TelemetryPoint {
  t: number;
  x: number;
  y: number;
  z: number;
  vy: number;
  vx: number;
  pitchDeg: number;
  thrustMN: number;
  shockForceMN: number;
  posErrorM: number;
  gimbalDeg: number;
  windForceMN: number;
}

export interface StarlinkSatState {
  id: number;
  deployed: boolean;
  pos: Vec3;
  vel: Vec3;
  panelOpen: number; // 0..1 solar array deployment
  slideProgress: number; // 0 = inside Pez bay at x=-2.35, 1 = cleared Pez slot at x=-4.70
  ionThrust: number; // 0 = off, 1 = Hall-effect Argon ion thruster fully active
  deployAge: number; // seconds since this satellite began sliding out of the Pez bay
}

export interface VehicleKinematics {
  visible: boolean;
  pos: Vec3; // world position of vehicle BOTTOM center
  vel: Vec3;
  acc: Vec3;
  pitch: number; // rad around Z
  roll: number; // rad around X
  pitchRate: number;
  rollRate: number;
  throttle: number; // 0..1
  activeEngines: number; // Booster: 0, 1, 3, 5, 13, 33 | Ship: 0, 1, 3, 6
  thrustMN: number;
  gimbalPitch: number;
  gimbalRoll: number;
  fuelPct: number;
}

export interface SimSnapshot {
  time: number;
  phase: MissionPhase;
  phaseTime?: number;
  phaseProgress: number; // 0..1 within current phase
  focusVehicle: ActiveFocusVehicle;
  isRunning: boolean;
  hasLaunched: boolean; // false while in pre-launch standby on OLM

  // Real-scale mission display readouts
  displayAltitudeKm: number;
  displaySpeedKmh: number;
  machNumber: number;
  countdownSec: number; // -6..0 during PAD_IGNITION
  gForce: number; // felt acceleration in Gs
  atmosphereFactor: number; // 1 = sea level Boca Chica, 0 = deep space

  // Dual Vehicles
  booster: VehicleKinematics & {
    catchPinY: number;
    gridFinAngle: number;
    hotStageGlow: number; // 0..1 glow on hot-staging ring
  };
  ship: VehicleKinematics & {
    attachedToBooster: boolean;
    catchPinY: number;
    forwardFlapAngle: number;
    aftFlapAngle: number;
    plasmaIntensity: number; // 0..1 re-entry plasma
    reentryScorch: number; // 0..1 persistent reddish-brown TPS scorch after re-entry
    pezDoorOpen: number; // 0..1 payload bay door
    starlinks: StarlinkSatState[];
    deployedStarlinkCount: number;
  };

  // Stage 0 OLM & Mechazilla Chopsticks
  holdDownClampOpen: number; // 0 (clamped on pad) -> 1 (released at liftoff)
  qdArmOpen: number; // 0 = hugging Starship, 1 = retracted 75 deg
  restackStage: RestackStage;
  rcsVentIntensity: number; // 0..1 white cold-gas vent puffs after catch
  carriageY: number;
  chopsticksYawRad: number;
  spmt1Pos: Vec3;
  spmt1Visible: boolean;
  spmt2Pos: Vec3;
  spmt2Visible: boolean;
  armGapZ: number;
  clampProgress: number; // 0..1
  shockCompressionY: number;
  shockForceMN: number;
  leftArmForceMN: number;
  rightArmForceMN: number;
  hydraulicPressureBar: number;
  waterDelugeIntensity: number;

  // Active Control & Safety Telemetry
  posErrorX: number;
  posErrorZ: number;
  altError: number;
  pidOutX: number;
  pidOutY: number;
  pidOutZ: number;
  currentWindMs: number;
  windForceMN: number;
  safetyScore: number;
  abortReason: string | null;
  abortStage: AbortStage;
  abortVehicle: 'BOOSTER' | 'SHIP';
  midAirFireIntensity: number;
  failures: FailureInjection;
  offshoreExplosion: boolean;
  offshoreImpactTime: number;
  boosterCaught: boolean;
  shipCaught: boolean;
  stormOrbitHold: boolean;
  stormOutcomeActive: 'none' | 'ascent_explosion' | 'off_nominal_orbit';
  predictedArc: PredictedLandingArc | null;
  missionStats: MissionScorecardStats;

  // History
  trajectory: Vec3[];
  telemetry: TelemetryPoint[];
  events: SimEvent[];
}

export interface PhaseMeta {
  id: MissionPhase;
  order: number;
  shortLabel: string;
  title: string;
  subtitle: string;
  startTime: number;
}

export const MISSION_PHASES: PhaseMeta[] = [
  {
    id: 'PAD_IGNITION',
    order: 1,
    shortLabel: 'Đếm ngược T-6s',
    title: 'Phun nước Deluge, rút cần QD và đánh lửa 33 động cơ',
    subtitle: 'Bệ phóng Starbase Texas',
    startTime: 0,
  },
  {
    id: 'LIFTOFF_ASCENT',
    order: 2,
    shortLabel: 'Rời bệ phóng',
    title: 'Rời bệ phóng Starbase và nghiêng quỹ đạo',
    subtitle: 'Tổ hợp tên lửa cao 121 m',
    startTime: 15,
  },
  {
    id: 'MAX_Q_SPACE',
    order: 3,
    shortLabel: 'Vượt khí quyển',
    title: 'Chịu ma sát siêu thanh và tiến vào không gian',
    subtitle: 'Độ cao 24 đến 72 km',
    startTime: 41,
  },
  {
    id: 'HOT_STAGING',
    order: 4,
    shortLabel: 'Tách tầng nóng',
    title: 'Tách tầng nóng trên quỹ đạo',
    subtitle: '6 động cơ tàu Starship đốt trên vành thoát lửa',
    startTime: 66,
  },
  {
    id: 'BOOSTER_BOOSTBACK',
    order: 5,
    shortLabel: 'Tầng đẩy quay về',
    title: 'Super Heavy lật thân và bay về bãi phóng',
    subtitle: 'Đốt quay đầu và lái bằng cánh lưới',
    startTime: 74,
  },
  {
    id: 'BOOSTER_CATCH',
    order: 6,
    shortLabel: 'Bắt tầng đẩy',
    title: 'Cánh tay Mechazilla bắt tầng đẩy Super Heavy',
    subtitle: 'Giảm 13 -> 5 -> 3 động cơ và giảm chấn thủy lực',
    startTime: 98,
  },
  {
    id: 'ORBIT_STARLINK',
    order: 7,
    shortLabel: 'Thả Starlink',
    title: 'Mở khoang chứa và thả chuỗi vệ tinh Starlink',
    subtitle: 'Quỹ đạo Trái Đất tầm thấp và liên kết laser',
    startTime: 118,
  },
  {
    id: 'SHIP_REENTRY',
    order: 8,
    shortLabel: 'Tái nhập bốc cháy',
    title: 'Tái nhập khí quyển với lớp plasma chắn nhiệt',
    subtitle: '27.400 km/h giảm về cận âm',
    startTime: 136,
  },
  {
    id: 'SHIP_BELLYFLOP_FLIP',
    order: 9,
    shortLabel: 'Lượn bụng và lật',
    title: 'Lượn bụng bằng 4 cánh tà và lật đứng hạ cánh',
    subtitle: '4 cánh tà khí động và 3 động cơ Raptor',
    startTime: 164,
  },
  {
    id: 'SHIP_CATCH',
    order: 10,
    shortLabel: 'Bắt tàu Starship',
    title: 'Cánh tay Mechazilla bắt tầng trên Starship',
    subtitle: 'Thu hồi trọn vẹn cả 2 tầng tên lửa',
    startTime: 186,
  },
  {
    id: 'STAGE0_RESTACK',
    order: 11,
    shortLabel: 'Tái chồng tầng',
    title: 'Hạ tầng đẩy về OLM và chồng tầng Starship mới',
    subtitle: 'Tái sử dụng siêu tốc tại bệ phóng Stage 0',
    startTime: 205,
  },
];

export const SIM_CONSTANTS = {
  GRAVITY: 9.81,
  BOOSTER_HEIGHT: 71,
  BOOSTER_RADIUS: 4.5,
  SHIP_HEIGHT: 50,
  SHIP_RADIUS: 4.5,
  OLM_DECK_Y: 22,
  CATCH_PIN_LOCAL_Y: 61.5,
  SHIP_CATCH_PIN_LOCAL_Y: 32.0,
  GRID_FIN_LOCAL_Y: 66.5,
  TOWER_HEIGHT: 146,
  TOWER_X: -20,
  TOWER_Z: 0,
  CATCH_TARGET_Y: 96,
  ARM_LENGTH: 36,
  ARM_OPEN_GAP: 17.5,
  ARM_CLOSED_GAP: 9.3,
  MAX_RAPTOR_THRUST_N: 2_300_000,
  MAX_GIMBAL_RAD: (15 * Math.PI) / 180,
  DT: 1 / 60,
} as const;

export const DEFAULT_PARAMS: SimParams = {
  windSpeed: 5,
  windGusts: true,
  initialOffsetX: 20,
  initialOffsetZ: 5,
  dryMass: 250_000,
  pidPos: { kp: 0.24, ki: 0.012, kd: 0.95 },
  pidAtt: { kp: 5.2, ki: 0.05, kd: 4.8 },
  pidVert: { kp: 0.72, ki: 0.03, kd: 1.5 },
  damperK: 4_800_000,
  damperC: 3_200_000,
  safetyAbortEnabled: true,
  manualMode: false,
  manualThrottle: 0.45,
  manualGimbalX: 0,
  manualGimbalZ: 0,
  manualArmClamp: 0,
  failures: {
    softwareGlitch: false,
    crosswind80: false,
    stuckGridFin: false,
    engineOut3: false,
  },
  stormWeather: false,
  stormLaunchOutcome: 'auto',
};

export const SCENARIO_PRESETS: Record<
  ScenarioId,
  { name: string; badge: string; startPhase: MissionPhase; description: string; patch: Partial<SimParams> }
> = {
  full_mission: {
    name: 'Toàn trình phóng và thu hồi 2 tầng',
    badge: 'Toàn trình',
    startPhase: 'PAD_IGNITION',
    description:
      'Phóng 33 động cơ Raptor tại Starbase, tách tầng nóng, bắt tầng đẩy Super Heavy, thả Starlink trên quỹ đạo và bắt tầng trên Starship.',
    patch: {
      windSpeed: 5,
      windGusts: true,
      initialOffsetX: 20,
      initialOffsetZ: 5,
      safetyAbortEnabled: true,
      manualMode: false,
    },
  },
  booster_catch_nominal: {
    name: 'Bắt tầng đẩy Super Heavy',
    badge: 'Tầng 1',
    startPhase: 'BOOSTER_CATCH',
    description:
      'Vào thẳng pha hạ cánh và bắt tầng đẩy Super Heavy bằng cánh tay Mechazilla với bộ điều khiển PID ổn định.',
    patch: {
      windSpeed: 5,
      windGusts: true,
      initialOffsetX: 20,
      initialOffsetZ: 5,
      safetyAbortEnabled: true,
      manualMode: false,
    },
  },
  booster_catch_crosswind: {
    name: 'Bắt tầng đẩy trong gió ngang mạnh',
    badge: 'Gió mạnh',
    startPhase: 'BOOSTER_CATCH',
    description:
      'Kiểm thử khả năng chống gió ngang 16 m/s và bù sai số quỹ đạo của bộ điều khiển PID kết hợp hướng lực đẩy.',
    patch: {
      windSpeed: 16,
      windGusts: true,
      initialOffsetX: 24,
      initialOffsetZ: -6,
      safetyAbortEnabled: true,
      manualMode: false,
    },
  },
  ship_catch_final: {
    name: 'Tái nhập khí quyển và bắt tàu Starship',
    badge: 'Tầng 2',
    startPhase: 'SHIP_REENTRY',
    description:
      'Theo dõi tầng trên Starship tái nhập khí quyển phát sáng plasma, lượn bụng bằng 4 cánh tà và được cánh tay Mechazilla bắt gọn.',
    patch: {
      windSpeed: 4,
      windGusts: true,
      initialOffsetX: 16,
      initialOffsetZ: 3,
      safetyAbortEnabled: true,
      manualMode: false,
    },
  },
  gust_abort: {
    name: 'Bão gió vượt ngưỡng an toàn',
    badge: 'Hủy bắt',
    startPhase: 'BOOSTER_CATCH',
    description:
      'Gió giật 24 m/s kết hợp lệch tâm lớn buộc máy tính bay tự động hủy bắt và đánh lái né tháp để bảo vệ bệ phóng.',
    patch: {
      windSpeed: 24,
      windGusts: true,
      initialOffsetX: 34,
      initialOffsetZ: 12,
      safetyAbortEnabled: true,
      manualMode: false,
    },
  },
};
