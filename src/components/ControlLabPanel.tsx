import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Wind,
  ShieldAlert,
  SlidersHorizontal,
  ScanEye,
  Tag,
  MoveUpRight,
  Route,
  StepForward,
  AlertTriangle,
  RotateCcw,
  Activity,
  BookOpen,
  CloudLightning,
} from 'lucide-react';
import {
  DEFAULT_PARAMS,
  SIM_CONSTANTS,
  type FailureInjection,
  type ScenarioId,
  type SimParams,
  type SimSnapshot,
  type TelemetryPoint,
  type VisualOptions,
} from '../sim/types';
import { rocketAudio } from '../audio/rocketAudio';

type StormLaunchOutcome = 'auto' | 'ascent_explosion' | 'off_nominal_orbit';

const STORM_OUTCOME_OPTIONS: Array<{
  id: StormLaunchOutcome;
  label: string;
}> = [
  { id: 'auto', label: 'Ngẫu nhiên' },
  { id: 'ascent_explosion', label: 'Gió giật rớt nổ' },
  { id: 'off_nominal_orbit', label: 'Lệch quỹ đạo chờ thu hồi' },
];

export interface ControlLabPanelProps {
  isOpen: boolean;
  onClose: () => void;
  params: SimParams;
  visuals: VisualOptions;
  snapshot: SimSnapshot;
  activeScenario?: ScenarioId;
  onUpdateParams: (patch: Partial<SimParams>) => void;
  onUpdateVisuals: (patch: Partial<VisualOptions>) => void;
  onApplyScenario?: (id: ScenarioId) => void;
  onTriggerGust: () => void;
  onTriggerAbort: () => void;
  onOpenPrinciples: () => void;
  onStepOnce?: () => void;
}

type DrawerMode = 'control' | 'telemetry';
type ControlTab = 'incidents' | 'pid';

function setupTelemetryCanvas(canvas: HTMLCanvasElement): {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
} | null {
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(rect.width * dpr);
  const targetH = Math.round(rect.height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: rect.width, h: rect.height };
}

function drawInlineTrajectory2D(canvas: HTMLCanvasElement, snapshot: SimSnapshot) {
  const setup = setupTelemetryCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;

  ctx.clearRect(0, 0, w, h);

  const padL = 28;
  const padR = 10;
  const padT = 10;
  const padB = 18;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const minX = -45;
  const maxX = 55;
  const minY = 0;
  const maxY = 260;

  const mapX = (x: number) => padL + ((x - minX) / (maxX - minX)) * plotW;
  const mapY = (y: number) => padT + plotH - ((y - minY) / (maxY - minY)) * plotH;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  for (const gy of [0, 80, 160, 240]) {
    const py = mapY(gy);
    ctx.beginPath();
    ctx.moveTo(padL, py);
    ctx.lineTo(w - padR, py);
    ctx.stroke();

    ctx.fillStyle = 'rgba(212, 212, 212, 0.55)';
    ctx.font = '9px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${gy}`, padL - 4, py + 3);
  }

  const zeroX = mapX(0);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.setLineDash([2, 3]);
  ctx.beginPath();
  ctx.moveTo(zeroX, padT);
  ctx.lineTo(zeroX, padT + plotH);
  ctx.stroke();
  ctx.setLineDash([]);

  const towerX = mapX(SIM_CONSTANTS.TOWER_X);
  const towerTopY = mapY(SIM_CONSTANTS.TOWER_HEIGHT);
  const groundY = mapY(0);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.fillRect(towerX - 4, towerTopY, 8, groundY - towerTopY);

  const armY = mapY(snapshot.carriageY);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(towerX + 4, armY);
  ctx.lineTo(mapX(4), armY);
  ctx.stroke();

  const envLeft = mapX(-9);
  const envRight = mapX(9);
  const envTop = mapY(SIM_CONSTANTS.CATCH_TARGET_Y + 14);
  const envBottom = mapY(SIM_CONSTANTS.CATCH_TARGET_Y - 14);
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.5)';
  ctx.lineWidth = 1;
  ctx.strokeRect(envLeft, envTop, envRight - envLeft, envBottom - envTop);

  const pts = snapshot.trajectory;
  if (pts.length > 1) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const px = mapX(Math.max(minX, Math.min(maxX, pts[i].x)));
      const py = mapY(Math.max(minY, Math.min(maxY, pts[i].y)));
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  const activeVeh =
    snapshot.focusVehicle === 'SHIP' ? snapshot.ship : snapshot.booster;
  const vx = mapX(Math.max(minX, Math.min(maxX, activeVeh.pos.x)));
  const vy = mapY(Math.max(minY, Math.min(maxY, activeVeh.pos.y)));
  ctx.fillStyle = snapshot.phase === 'ABORT_DIVERT' ? '#fb7185' : '#ffffff';
  ctx.beginPath();
  ctx.arc(vx, vy, 3.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(212, 212, 212, 0.55)';
  ctx.font = '9px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  for (const gx of [-20, 0, 20, 40]) {
    ctx.fillText(`${gx}m`, mapX(gx), h - 4);
  }
}

function drawInlineDualSeries(
  canvas: HTMLCanvasElement,
  data: TelemetryPoint[],
  getA: (p: TelemetryPoint) => number,
  getB: (p: TelemetryPoint) => number,
  colorA: string,
  colorB: string,
) {
  const setup = setupTelemetryCanvas(canvas);
  if (!setup) return;
  const { ctx, w, h } = setup;

  ctx.clearRect(0, 0, w, h);

  const padL = 30;
  const padR = 8;
  const padT = 8;
  const padB = 12;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const slice = data.slice(-140);

  let minV = Infinity;
  let maxV = -Infinity;

  for (const pt of slice) {
    const a = getA(pt);
    const b = getB(pt);
    if (a < minV) minV = a;
    if (a > maxV) maxV = a;
    if (b < minV) minV = b;
    if (b > maxV) maxV = b;
  }
  if (!Number.isFinite(minV) || !Number.isFinite(maxV)) {
    minV = -1;
    maxV = 1;
  } else if (Math.abs(maxV - minV) < 0.5) {
    minV -= 1;
    maxV += 1;
  } else {
    const margin = (maxV - minV) * 0.14;
    minV -= margin;
    maxV += margin;
  }

  const mapY = (v: number) =>
    padT +
    plotH -
    ((Math.max(minV, Math.min(maxV, v)) - minV) / (maxV - minV)) * plotH;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.fillStyle = 'rgba(212, 212, 212, 0.55)';
  ctx.font = '9px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';

  const ticks = [maxV, (maxV + minV) / 2, minV];
  for (const val of ticks) {
    const py = mapY(val);
    ctx.beginPath();
    ctx.moveTo(padL, py);
    ctx.lineTo(w - padR, py);
    ctx.stroke();
    ctx.fillText(
      Math.abs(val) >= 10 ? val.toFixed(0) : val.toFixed(1),
      padL - 4,
      py + 3,
    );
  }

  if (minV < 0 && maxV > 0) {
    const zy = mapY(0);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, zy);
    ctx.lineTo(w - padR, zy);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (slice.length < 2) return;

  const drawLine = (getter: (p: TelemetryPoint) => number, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < slice.length; i++) {
      const px = padL + (i / (slice.length - 1)) * plotW;
      const py = mapY(getter(slice[i]));
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  };

  drawLine(getA, colorA);
  drawLine(getB, colorB);
}

const VISUAL_TOGGLES: Array<{
  key: keyof Pick<
    VisualOptions,
    'showVectors' | 'showTrajectory' | 'showXRay' | 'showAnnotations'
  >;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { key: 'showVectors', label: 'Véc tơ lực 3D', icon: MoveUpRight },
  { key: 'showTrajectory', label: 'Đường quỹ đạo', icon: Route },
  { key: 'showXRay', label: 'X-Ray bồn chứa', icon: ScanEye },
  { key: 'showAnnotations', label: 'Chú thích 3D', icon: Tag },
];

interface SliderRowProps {
  label: string;
  valueDisplay: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  valueDisplay,
  min,
  max,
  step,
  value,
  onChange,
}) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between text-xs">
      <span className="text-slate-100/90">{label}</span>
      <span className="font-mono-tech text-[11px] font-medium text-white tabular-nums">
        {valueDisplay}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="h-1.5 w-full cursor-pointer"
    />
  </div>
);

export const ControlLabPanel: React.FC<ControlLabPanelProps> = ({
  isOpen,
  onClose,
  params,
  visuals,
  snapshot,
  onUpdateParams,
  onUpdateVisuals,
  onTriggerGust,
  onTriggerAbort,
  onOpenPrinciples,
  onStepOnce,
}) => {
  const [drawerMode, setDrawerMode] = useState<DrawerMode>('control');
  const [activeTab, setActiveTab] = useState<ControlTab>('incidents');

  const trajRef = useRef<HTMLCanvasElement | null>(null);
  const velRef = useRef<HTMLCanvasElement | null>(null);
  const forceRef = useRef<HTMLCanvasElement | null>(null);
  const pidRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!isOpen || drawerMode !== 'telemetry') return;

    if (trajRef.current) {
      drawInlineTrajectory2D(trajRef.current, snapshot);
    }
    if (velRef.current) {
      drawInlineDualSeries(
        velRef.current,
        snapshot.telemetry,
        (p) => p.vy,
        (p) => p.vx,
        '#ffffff',
        '#fbbf24',
      );
    }
    if (forceRef.current) {
      drawInlineDualSeries(
        forceRef.current,
        snapshot.telemetry,
        (p) => p.thrustMN,
        (p) => p.shockForceMN,
        '#60a5fa',
        '#34d399',
      );
    }
    if (pidRef.current) {
      drawInlineDualSeries(
        pidRef.current,
        snapshot.telemetry,
        (p) => p.gimbalDeg,
        (p) => p.posErrorM,
        '#ffffff',
        '#fb7185',
      );
    }
  }, [isOpen, drawerMode, snapshot]);

  const stageLabel =
    snapshot.focusVehicle === 'STACK'
      ? 'Tổ hợp 2 tầng'
      : snapshot.focusVehicle === 'SHIP'
        ? 'Tàu Starship'
        : 'Tầng đẩy Super Heavy';

  const safetyColor =
    snapshot.safetyScore >= 75
      ? 'bg-emerald-400'
      : snapshot.safetyScore >= 45
        ? 'bg-amber-400'
        : 'bg-rose-400';

  const latestTelemetry = snapshot.telemetry[snapshot.telemetry.length - 1];

  const hasAnyFailure =
    params.failures.softwareGlitch ||
    params.failures.crosswind80 ||
    params.failures.stuckGridFin ||
    params.failures.engineOut3;

  const stormLaunchOutcome: StormLaunchOutcome =
    (params as SimParams & { stormLaunchOutcome?: StormLaunchOutcome })
      .stormLaunchOutcome ?? 'auto';

  const setStormLaunchOutcome = (outcome: StormLaunchOutcome) => {
    rocketAudio.playUiClick();
    onUpdateParams({
      stormLaunchOutcome: outcome,
    } as Partial<SimParams>);
  };

  const toggleFailure = (key: keyof FailureInjection) => {
    rocketAudio.playUiConfirm();
    onUpdateParams({
      failures: {
        ...params.failures,
        [key]: !params.failures[key],
      },
    });
  };

  const clearFailures = () => {
    rocketAudio.playUiClick();
    onUpdateParams({
      failures: {
        softwareGlitch: false,
        crosswind80: false,
        stuckGridFin: false,
        engineOut3: false,
      },
    });
  };

  const resetPidDefaults = () => {
    rocketAudio.playUiClick();
    onUpdateParams({
      pidPos: { ...DEFAULT_PARAMS.pidPos },
      pidAtt: { ...DEFAULT_PARAMS.pidAtt },
      pidVert: { ...DEFAULT_PARAMS.pidVert },
      damperK: DEFAULT_PARAMS.damperK,
      damperC: DEFAULT_PARAMS.damperC,
      windSpeed: DEFAULT_PARAMS.windSpeed,
    });
  };

  return (
    <aside
      aria-label="Bảng điều khiển mô phỏng"
      aria-hidden={!isOpen}
      className={`liquid-glass-bar-dark fixed top-4 bottom-[102px] left-[80px] z-40 flex w-[348px] max-w-[calc(100vw-96px)] flex-col overflow-hidden rounded-3xl transition-[transform,opacity] duration-200 ease-out ${
        isOpen
          ? 'pointer-events-auto translate-x-0 opacity-100'
          : 'pointer-events-none -translate-x-[calc(100%+100px)] opacity-0'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/18 bg-white/[0.06] px-4 py-3">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-3.5 w-3.5 text-white" />
          <h2 className="font-display text-xs font-semibold tracking-wide text-white">
            Kỹ thuật &amp; Điều khiển bay
          </h2>
        </div>
        <button
          type="button"
          onClick={() => {
            rocketAudio.playUiWhoosh();
            onClose();
          }}
          aria-label="Đóng bảng kỹ thuật"
          className="liquid-glass-pill h-7 w-7 p-0"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Unified Top Mode Pill Bar: Điều khiển | Biểu đồ | Nguyên lý */}
      <div className="border-b border-white/14 bg-white/[0.03] px-3 py-2">
        <div
          className="grid grid-cols-3 gap-1 rounded-full border border-white/20 bg-white/[0.08] p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.24)]"
          role="tablist"
          aria-label="Chế độ ngăn kỹ thuật"
        >
          <button
            type="button"
            role="tab"
            aria-selected={drawerMode === 'control'}
            onClick={() => {
              rocketAudio.playUiClick();
              setDrawerMode('control');
            }}
            className={`flex items-center justify-center gap-1 rounded-full py-1.5 text-[11px] font-semibold transition-all duration-200 ease-out active:scale-[0.95] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/80 ${
              drawerMode === 'control'
                ? 'bg-white text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.98)] [text-shadow:none]'
                : 'text-slate-100/90 hover:bg-white/[0.16] hover:text-white'
            }`}
          >
            <SlidersHorizontal className="h-3 w-3 shrink-0" />
            <span className="truncate">Điều khiển</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={drawerMode === 'telemetry'}
            onClick={() => {
              rocketAudio.playUiClick();
              setDrawerMode('telemetry');
            }}
            className={`flex items-center justify-center gap-1 rounded-full py-1.5 text-[11px] font-semibold transition-all duration-200 ease-out active:scale-[0.95] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/80 ${
              drawerMode === 'telemetry'
                ? 'bg-white text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.98)] [text-shadow:none]'
                : 'text-slate-100/90 hover:bg-white/[0.16] hover:text-white'
            }`}
          >
            <Activity className="h-3 w-3 shrink-0" />
            <span className="truncate">Biểu đồ</span>
          </button>

          <button
            type="button"
            onClick={() => {
              rocketAudio.playUiWhoosh();
              onOpenPrinciples();
            }}
            className="flex items-center justify-center gap-1 rounded-full py-1.5 text-[11px] font-semibold text-slate-100/90 transition-all duration-200 ease-out hover:bg-white/[0.16] hover:text-white active:scale-[0.95] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/80"
          >
            <BookOpen className="h-3 w-3 shrink-0" />
            <span className="truncate">Nguyên lý</span>
          </button>
        </div>
      </div>

      {/* Sub-Tabs for Control Mode: 2 Crisp Unique Tabs */}
      {drawerMode === 'control' && (
        <div className="border-b border-white/16 px-3 py-2" role="tablist">
          <div className="grid grid-cols-2 gap-1 rounded-full border border-white/16 bg-white/[0.05] p-1">
            {(
              [
                { id: 'incidents', label: 'Sự cố & Hiển thị', icon: AlertTriangle },
                { id: 'pid', label: 'PID & Giảm chấn', icon: SlidersHorizontal },
              ] as const
            ).map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    rocketAudio.playUiClick();
                    setActiveTab(id);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-full py-1.5 text-[11px] font-medium transition-all duration-200 ease-out active:scale-[0.95] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/80 ${
                    active
                      ? 'bg-white text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.98)] [text-shadow:none]'
                      : 'text-slate-100/90 hover:bg-white/[0.16] hover:text-white'
                  }`}
                >
                  <Icon className="h-3 w-3 shrink-0" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Live Stage 0 Safety Margin Pill (Active during landing approach) */}
      {snapshot.predictedArc && (
        <div className="border-b border-white/14 bg-white/[0.04] px-3.5 py-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  snapshot.predictedArc.status === 'safe'
                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
                    : snapshot.predictedArc.status === 'compensating'
                      ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)]'
                      : 'animate-pulse bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.9)]'
                }`}
              />
              <span className="truncate font-semibold text-slate-100">
                Biên độ Stage 0
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                  snapshot.predictedArc.status === 'safe'
                    ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200'
                    : snapshot.predictedArc.status === 'compensating'
                      ? 'border-amber-400/45 bg-amber-500/20 text-amber-200'
                      : 'border-rose-400/50 bg-rose-500/25 text-rose-200'
                }`}
              >
                {snapshot.predictedArc.status === 'safe'
                  ? 'An toàn'
                  : snapshot.predictedArc.status === 'compensating'
                    ? 'Đang bù PID'
                    : 'Vượt ngưỡng hủy bắt'}
              </span>
            </div>
          </div>

          <div className="font-mono-tech mt-1 flex items-center justify-between text-[10.5px] text-slate-300 tabular-nums">
            <span>Dự phòng: {Math.round(snapshot.predictedArc.marginPct)}%</span>
            <span>Sai lệch ngang: {snapshot.predictedArc.lateralErrorM.toFixed(1)} m</span>
          </div>
        </div>
      )}

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
        {drawerMode === 'telemetry' && (
          <div className="space-y-3">
            {/* Live Telemetry Summary Strip */}
            <div className="space-y-2.5 rounded-2xl border border-white/16 bg-white/[0.05] p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-200/80">Phương tiện theo dõi</span>
                <span className="font-display font-semibold text-white">
                  {stageLabel}
                </span>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-200/80">Điểm an toàn bệ phóng</span>
                  <span className="font-mono-tech font-semibold text-white tabular-nums">
                    {Math.round(snapshot.safetyScore)}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className={`h-full transition-[width] duration-150 ${safetyColor}`}
                    style={{
                      width: `${Math.max(0, Math.min(100, snapshot.safetyScore))}%`,
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-0.5 text-[11px]">
                <div className="flex items-center justify-between border-r border-white/15 pr-2">
                  <span className="text-slate-200/80">Mở cánh tay</span>
                  <span className="font-mono-tech font-medium text-white tabular-nums">
                    {snapshot.armGapZ.toFixed(1)} m
                  </span>
                </div>
                <div className="flex items-center justify-between pl-1">
                  <span className="text-slate-200/80">Thủy lực</span>
                  <span className="font-mono-tech font-medium text-white tabular-nums">
                    {Math.round(snapshot.hydraulicPressureBar)} bar
                  </span>
                </div>
              </div>
            </div>

            {/* 4 Real-Time DPR-Scaled Canvases */}
            <div className="divide-y divide-white/12">
              <section className="py-2">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-100">
                    1. Quỹ đạo ngang và độ cao
                  </span>
                  <span className="font-mono-tech text-[10px] text-slate-300 tabular-nums">
                    X: {latestTelemetry ? latestTelemetry.x.toFixed(1) : '0.0'} m
                  </span>
                </div>
                <canvas
                  ref={trajRef}
                  className="h-[110px] w-full rounded-xl bg-white/[0.04]"
                />
              </section>

              <section className="py-2">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-100">
                    2. Vận tốc dọc và ngang
                  </span>
                  <div className="font-mono-tech flex items-center gap-2 text-[10px] tabular-nums">
                    <span className="text-white">
                      vy {latestTelemetry ? latestTelemetry.vy.toFixed(1) : '0.0'}
                    </span>
                    <span className="text-amber-300">
                      vx {latestTelemetry ? latestTelemetry.vx.toFixed(1) : '0.0'}
                    </span>
                  </div>
                </div>
                <canvas
                  ref={velRef}
                  className="h-[90px] w-full rounded-xl bg-white/[0.04]"
                />
              </section>

              <section className="py-2">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-100">
                    3. Lực đẩy Raptor và giảm chấn
                  </span>
                  <div className="font-mono-tech flex items-center gap-2 text-[10px] tabular-nums">
                    <span className="text-blue-300">
                      {latestTelemetry ? latestTelemetry.thrustMN.toFixed(1) : '0.0'} MN
                    </span>
                    <span className="text-emerald-300">
                      {latestTelemetry
                        ? latestTelemetry.shockForceMN.toFixed(2)
                        : '0.00'}{' '}
                      MN
                    </span>
                  </div>
                </div>
                <canvas
                  ref={forceRef}
                  className="h-[90px] w-full rounded-xl bg-white/[0.04]"
                />
              </section>

              <section className="py-2">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-100">
                    4. Góc lái động cơ và sai số vị trí
                  </span>
                  <div className="font-mono-tech flex items-center gap-2 text-[10px] tabular-nums">
                    <span className="text-white">
                      {latestTelemetry ? latestTelemetry.gimbalDeg.toFixed(1) : '0.0'}°
                    </span>
                    <span className="text-rose-300">
                      {latestTelemetry ? latestTelemetry.posErrorM.toFixed(1) : '0.0'} m
                    </span>
                  </div>
                </div>
                <canvas
                  ref={pidRef}
                  className="h-[90px] w-full rounded-xl bg-white/[0.04]"
                />
              </section>
            </div>
          </div>
        )}

        {drawerMode === 'control' && activeTab === 'incidents' && (
          <div className="space-y-4">
            {/* Go/No-Go Offshore Failure Injection Section */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-rose-200/95">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                  <span>Kiểm tra Go/No-Go (nổ ngoài khơi)</span>
                </span>
                {hasAnyFailure && (
                  <button
                    type="button"
                    onClick={clearFailures}
                    className="liquid-glass-pill-dark h-6 px-2 text-[10px] font-medium text-slate-200 hover:text-white"
                  >
                    Xóa lỗi
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                {(
                  [
                    {
                      key: 'softwareGlitch',
                      label: 'Lỗi máy tính bay (No-Go)',
                    },
                    {
                      key: 'crosswind80',
                      label: 'Gió cắt ngang 80 km/h',
                    },
                    {
                      key: 'stuckGridFin',
                      label: 'Kẹt cánh lưới 15°',
                    },
                    {
                      key: 'engineOut3',
                      label: 'Tắt đột ngột 3 động cơ Raptor lúc hạ cánh',
                      description:
                        'PID 6 bậc tự do nỗ lực bù lực đẩy vào cánh tay Mechazilla nếu còn biên độ an toàn, hoặc tự chuyển hướng ra ngoài khơi khi kết hợp gió mạnh hay lệch tham số.',
                    },
                  ] as Array<{
                    key: keyof FailureInjection;
                    label: string;
                    description?: string;
                  }>
                ).map(({ key, label, description }) => {
                  const active = params.failures[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => toggleFailure(key)}
                      aria-pressed={active}
                      className={`flex w-full flex-col gap-1 rounded-xl border px-3 py-2 text-left text-[11px] font-medium transition-all duration-200 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-rose-300 ${
                        active
                          ? 'border-rose-400/60 bg-rose-500/24 text-rose-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]'
                          : 'border-white/14 bg-white/[0.05] text-slate-100/90 hover:border-white/28 hover:bg-white/[0.11]'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="leading-snug">{label}</span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 font-mono-tech text-[10px] font-semibold ${
                            active
                              ? 'bg-rose-400/90 text-slate-950'
                              : 'bg-white/10 text-slate-300'
                          }`}
                        >
                          {active ? 'Bật' : 'Tắt'}
                        </span>
                      </div>
                      {description && (
                        <p className="text-[10px] leading-relaxed font-normal text-slate-300/85">
                          {description}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Compact Storm Launch Outcome Selector */}
            <div className="space-y-2 border-t border-white/16 pt-3.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-200/95">
                <CloudLightning className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                <span>Kịch bản phóng trong Mưa bão</span>
              </div>

              <div
                className="flex flex-col gap-1.5"
                role="radiogroup"
                aria-label="Kịch bản phóng trong Mưa bão"
              >
                {STORM_OUTCOME_OPTIONS.map(({ id, label }) => {
                  const active = stormLaunchOutcome === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setStormLaunchOutcome(id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-[11px] font-medium transition-all duration-200 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-300 ${
                        active
                          ? 'border-amber-300/65 bg-amber-400/20 text-amber-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.24)]'
                          : 'border-white/14 bg-white/[0.05] text-slate-100/90 hover:border-white/28 hover:bg-white/[0.11]'
                      }`}
                    >
                      <span className="truncate">{label}</span>
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          active ? 'bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.8)]' : 'bg-white/20'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3D Technical Display Overlays */}
            <div className="space-y-2 border-t border-white/16 pt-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-200/85">
                  Lớp hiển thị kỹ thuật 3D
                </span>
                {onStepOnce && (
                  <button
                    type="button"
                    onClick={() => {
                      rocketAudio.playUiClick();
                      onStepOnce();
                    }}
                    title="Tiến thêm 1 bước mô phỏng"
                    className="liquid-glass-pill h-6 px-2.5 text-[10px] font-medium"
                  >
                    <StepForward className="h-3 w-3" />
                    <span>Bước +1</span>
                  </button>
                )}
              </div>

              {/* GPU Airflow Streamlines Toggle Switch */}
              <button
                type="button"
                role="switch"
                aria-checked={visuals.showAirflow}
                onClick={() => {
                  rocketAudio.playUiConfirm();
                  onUpdateVisuals({ showAirflow: !visuals.showAirflow });
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-[11px] font-medium transition-all duration-200 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-300 ${
                  visuals.showAirflow
                    ? 'border-sky-300/60 bg-sky-400/20 text-sky-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.24)]'
                    : 'border-white/14 bg-white/[0.05] text-slate-100/90 hover:border-white/28 hover:bg-white/[0.11]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Wind className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                  <span className="truncate">Luồng khí động học GPU (Airflow)</span>
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors duration-200 ${
                    visuals.showAirflow ? 'bg-sky-300' : 'bg-white/20'
                  }`}
                >
                  <span
                    className={`inline-block h-3 w-3 transform rounded-full bg-slate-950 transition-transform duration-200 ${
                      visuals.showAirflow ? 'translate-x-3.5' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>

              <div className="grid grid-cols-2 gap-1.5">
                {VISUAL_TOGGLES.map(({ key, label, icon: Icon }) => {
                  const enabled = visuals[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        rocketAudio.playUiClick();
                        onUpdateVisuals({ [key]: !enabled });
                      }}
                      aria-pressed={enabled}
                      className={`${
                        enabled ? 'liquid-glass-active' : 'liquid-glass-pill'
                      } h-8 justify-start px-3 text-[11px] font-medium`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {drawerMode === 'control' && activeTab === 'pid' && (
          <div className="space-y-4">
            {/* Live PID Outputs */}
            <div className="grid grid-cols-3 gap-2 border-b border-white/16 pb-3">
              <div>
                <div className="text-[10px] text-slate-200/80">PID trục X</div>
                <div className="font-mono-tech text-xs font-semibold text-white tabular-nums">
                  {snapshot.pidOutX.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-200/80">PID trục Y</div>
                <div className="font-mono-tech text-xs font-semibold text-white tabular-nums">
                  {snapshot.pidOutY.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-200/80">PID trục Z</div>
                <div className="font-mono-tech text-xs font-semibold text-white tabular-nums">
                  {snapshot.pidOutZ.toFixed(2)}
                </div>
              </div>
            </div>

            {/* Position PID */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-medium text-slate-200/85">
                  Vòng ngoài: PID vị trí ngang
                </div>
                <button
                  type="button"
                  onClick={resetPidDefaults}
                  className="liquid-glass-pill-dark h-6 px-2 text-[10px] font-medium text-slate-200 hover:text-white"
                >
                  <RotateCcw className="h-3 w-3 shrink-0" />
                  <span>Đặt lại chuẩn</span>
                </button>
              </div>
              <SliderRow
                label="Kp vị trí"
                valueDisplay={params.pidPos.kp.toFixed(2)}
                min={0.02}
                max={1.4}
                step={0.02}
                value={params.pidPos.kp}
                onChange={(v) =>
                  onUpdateParams({ pidPos: { ...params.pidPos, kp: v } })
                }
              />
              <SliderRow
                label="Ki vị trí"
                valueDisplay={params.pidPos.ki.toFixed(3)}
                min={0}
                max={0.18}
                step={0.004}
                value={params.pidPos.ki}
                onChange={(v) =>
                  onUpdateParams({ pidPos: { ...params.pidPos, ki: v } })
                }
              />
              <SliderRow
                label="Kd vị trí"
                valueDisplay={params.pidPos.kd.toFixed(2)}
                min={0.05}
                max={2.2}
                step={0.05}
                value={params.pidPos.kd}
                onChange={(v) =>
                  onUpdateParams({ pidPos: { ...params.pidPos, kd: v } })
                }
              />
            </div>

            {/* Attitude PID */}
            <div className="space-y-2.5 border-t border-white/16 pt-3">
              <div className="text-[11px] font-medium text-slate-200/85">
                Vòng trong: PID thái độ và lái động cơ
              </div>
              <SliderRow
                label="Kp thái độ"
                valueDisplay={params.pidAtt.kp.toFixed(1)}
                min={1.0}
                max={10.0}
                step={0.2}
                value={params.pidAtt.kp}
                onChange={(v) =>
                  onUpdateParams({ pidAtt: { ...params.pidAtt, kp: v } })
                }
              />
              <SliderRow
                label="Kd thái độ"
                valueDisplay={params.pidAtt.kd.toFixed(1)}
                min={1.0}
                max={10.0}
                step={0.2}
                value={params.pidAtt.kd}
                onChange={(v) =>
                  onUpdateParams({ pidAtt: { ...params.pidAtt, kd: v } })
                }
              />
            </div>

            {/* Vertical PID */}
            <div className="space-y-2.5 border-t border-white/16 pt-3">
              <div className="text-[11px] font-medium text-slate-200/85">
                PID độ cao và tốc độ hạ cánh
              </div>
              <SliderRow
                label="Kp độ cao"
                valueDisplay={params.pidVert.kp.toFixed(2)}
                min={0.2}
                max={1.5}
                step={0.04}
                value={params.pidVert.kp}
                onChange={(v) =>
                  onUpdateParams({ pidVert: { ...params.pidVert, kp: v } })
                }
              />
              <SliderRow
                label="Kd độ cao"
                valueDisplay={params.pidVert.kd.toFixed(2)}
                min={0.4}
                max={3.0}
                step={0.05}
                value={params.pidVert.kd}
                onChange={(v) =>
                  onUpdateParams({ pidVert: { ...params.pidVert, kd: v } })
                }
              />
            </div>

            {/* Chopsticks Kelvin-Voigt Damper */}
            <div className="space-y-2.5 border-t border-white/16 pt-3">
              <div className="text-[11px] font-medium text-slate-200/85">
                Giảm chấn cánh tay Kelvin-Voigt
              </div>
              <SliderRow
                label="Độ cứng lò xo k"
                valueDisplay={`${(params.damperK / 1e6).toFixed(1)} MN/m`}
                min={1_500_000}
                max={9_000_000}
                step={200_000}
                value={params.damperK}
                onChange={(v) => onUpdateParams({ damperK: v })}
              />
              <SliderRow
                label="Hệ số cản nhớt c"
                valueDisplay={`${(params.damperC / 1e6).toFixed(1)} MN·s/m`}
                min={1_000_000}
                max={6_000_000}
                step={200_000}
                value={params.damperC}
                onChange={(v) => onUpdateParams({ damperC: v })}
              />
            </div>

            {/* Wind Disturbance & Safety Tuning */}
            <div className="space-y-2.5 border-t border-white/16 pt-3">
              <div className="text-[11px] font-medium text-slate-200/85">
                Nhiễu gió và an toàn
              </div>
              <SliderRow
                label="Tốc độ gió ngang"
                valueDisplay={`${params.windSpeed.toFixed(0)} m/s`}
                min={0}
                max={28}
                step={1}
                value={params.windSpeed}
                onChange={(v) => onUpdateParams({ windSpeed: v })}
              />
              <label className="flex cursor-pointer items-center justify-between text-xs text-slate-100">
                <span>Gió giật ngẫu nhiên</span>
                <input
                  type="checkbox"
                  checked={params.windGusts}
                  onChange={(e) => onUpdateParams({ windGusts: e.target.checked })}
                  className="h-3.5 w-3.5 accent-white"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between text-xs text-slate-100">
                <span>Tự động hủy bắt bảo vệ tháp</span>
                <input
                  type="checkbox"
                  checked={params.safetyAbortEnabled}
                  onChange={(e) =>
                    onUpdateParams({ safetyAbortEnabled: e.target.checked })
                  }
                  className="h-3.5 w-3.5 accent-white"
                />
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Persistent Bottom Stress-Test Tactile Pills */}
      <div className="grid grid-cols-2 gap-2 border-t border-white/16 bg-white/[0.04] p-3">
        <button
          type="button"
          onClick={() => {
            rocketAudio.playUiConfirm();
            onTriggerGust();
          }}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-400/18 px-3 text-[11px] font-medium text-amber-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] transition-all duration-200 ease-out hover:-translate-y-[0.5px] hover:bg-amber-400/28 active:translate-y-0 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-300"
        >
          <Wind className="h-3.5 w-3.5 shrink-0" />
          <span>Gió giật 22 m/s</span>
        </button>

        <button
          type="button"
          onClick={() => {
            rocketAudio.playUiConfirm();
            onTriggerAbort();
          }}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-rose-400/45 bg-rose-500/20 px-3 text-[11px] font-medium text-rose-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] transition-all duration-200 ease-out hover:-translate-y-[0.5px] hover:bg-rose-500/32 active:translate-y-0 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-rose-300"
        >
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>Hủy bắt né tháp</span>
        </button>
      </div>
    </aside>
  );
};

export default ControlLabPanel;
