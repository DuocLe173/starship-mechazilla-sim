import React, { useEffect, useRef } from 'react';
import { X, Activity } from 'lucide-react';
import { SIM_CONSTANTS, type SimSnapshot, type TelemetryPoint } from '../sim/types';

export interface TelemetryChartsProps {
  isOpen: boolean;
  onClose: () => void;
  snapshot: SimSnapshot;
}

function setupCanvas(canvas: HTMLCanvasElement): {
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

function drawTrajectory2D(canvas: HTMLCanvasElement, snapshot: SimSnapshot) {
  const setup = setupCanvas(canvas);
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

  // Grid lines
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

  // Zero X axis
  const zeroX = mapX(0);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.setLineDash([2, 3]);
  ctx.beginPath();
  ctx.moveTo(zeroX, padT);
  ctx.lineTo(zeroX, padT + plotH);
  ctx.stroke();
  ctx.setLineDash([]);

  // Mechazilla Tower Silhouette
  const towerX = mapX(SIM_CONSTANTS.TOWER_X);
  const towerTopY = mapY(SIM_CONSTANTS.TOWER_HEIGHT);
  const groundY = mapY(0);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.fillRect(towerX - 4, towerTopY, 8, groundY - towerTopY);

  // Chopsticks Arms at carriageY
  const armY = mapY(snapshot.carriageY);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(towerX + 4, armY);
  ctx.lineTo(mapX(4), armY);
  ctx.stroke();

  // Catch Envelope Box
  const envLeft = mapX(-9);
  const envRight = mapX(9);
  const envTop = mapY(SIM_CONSTANTS.CATCH_TARGET_Y + 14);
  const envBottom = mapY(SIM_CONSTANTS.CATCH_TARGET_Y - 14);
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.5)';
  ctx.lineWidth = 1;
  ctx.strokeRect(envLeft, envTop, envRight - envLeft, envBottom - envTop);

  // Trajectory polyline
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

  // Active vehicle marker
  const activeVeh =
    snapshot.focusVehicle === 'SHIP' ? snapshot.ship : snapshot.booster;
  const vx = mapX(Math.max(minX, Math.min(maxX, activeVeh.pos.x)));
  const vy = mapY(Math.max(minY, Math.min(maxY, activeVeh.pos.y)));
  ctx.fillStyle = snapshot.phase === 'ABORT_DIVERT' ? '#fb7185' : '#ffffff';
  ctx.beginPath();
  ctx.arc(vx, vy, 3.5, 0, Math.PI * 2);
  ctx.fill();

  // Bottom X labels
  ctx.fillStyle = 'rgba(212, 212, 212, 0.55)';
  ctx.font = '9px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  for (const gx of [-20, 0, 20, 40]) {
    ctx.fillText(`${gx}m`, mapX(gx), h - 4);
  }
}

function drawDualSeries(
  canvas: HTMLCanvasElement,
  data: TelemetryPoint[],
  getA: (p: TelemetryPoint) => number,
  getB: (p: TelemetryPoint) => number,
  colorA: string,
  colorB: string,
  fixedRange?: [number, number]
) {
  const setup = setupCanvas(canvas);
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

  let minV = fixedRange ? fixedRange[0] : Infinity;
  let maxV = fixedRange ? fixedRange[1] : -Infinity;

  if (!fixedRange) {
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
  }

  const mapY = (v: number) =>
    padT + plotH - ((Math.max(minV, Math.min(maxV, v)) - minV) / (maxV - minV)) * plotH;

  // Horizontal grid + labels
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
    ctx.fillText(Math.abs(val) >= 10 ? val.toFixed(0) : val.toFixed(1), padL - 4, py + 3);
  }

  // Zero reference line if inside range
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

export const TelemetryCharts: React.FC<TelemetryChartsProps> = ({
  isOpen,
  onClose,
  snapshot,
}) => {
  const trajRef = useRef<HTMLCanvasElement | null>(null);
  const velRef = useRef<HTMLCanvasElement | null>(null);
  const forceRef = useRef<HTMLCanvasElement | null>(null);
  const pidRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    if (trajRef.current) {
      drawTrajectory2D(trajRef.current, snapshot);
    }
    if (velRef.current) {
      drawDualSeries(
        velRef.current,
        snapshot.telemetry,
        (p) => p.vy,
        (p) => p.vx,
        '#ffffff',
        '#fbbf24'
      );
    }
    if (forceRef.current) {
      drawDualSeries(
        forceRef.current,
        snapshot.telemetry,
        (p) => p.thrustMN,
        (p) => p.shockForceMN,
        '#60a5fa',
        '#34d399'
      );
    }
    if (pidRef.current) {
      drawDualSeries(
        pidRef.current,
        snapshot.telemetry,
        (p) => p.gimbalDeg,
        (p) => p.posErrorM,
        '#ffffff',
        '#fb7185'
      );
    }
  }, [isOpen, snapshot]);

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

  const latest = snapshot.telemetry[snapshot.telemetry.length - 1];

  return (
    <aside
      aria-label="Biểu đồ dữ liệu bay thời gian thực"
      aria-hidden={!isOpen}
      className={`fixed top-14 right-3 bottom-[96px] z-30 flex w-[360px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-xl border border-white/15 bg-neutral-950/80 backdrop-blur-md transition-[transform,opacity] duration-200 ease-out ${
        isOpen
          ? 'pointer-events-auto translate-x-0 opacity-100'
          : 'pointer-events-none translate-x-[calc(100%+24px)] opacity-0'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/15 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-white" />
          <h2 className="font-display text-xs font-semibold tracking-wide text-white">
            Biểu đồ dữ liệu bay
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng biểu đồ dữ liệu bay"
          className="flex h-6 w-6 items-center justify-center rounded-md text-neutral-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Top Summary Strip */}
      <div className="space-y-2.5 border-b border-white/15 bg-white/[0.03] px-3.5 py-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-neutral-400">Phương tiện theo dõi</span>
          <span className="font-display font-semibold text-white">{stageLabel}</span>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-neutral-400">Điểm an toàn bệ phóng</span>
            <span className="font-mono-tech font-semibold text-white tabular-nums">
              {Math.round(snapshot.safetyScore)}%
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
            <div
              className={`h-full transition-[width] duration-150 ${safetyColor}`}
              style={{ width: `${Math.max(0, Math.min(100, snapshot.safetyScore))}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-0.5 text-[11px]">
          <div className="flex items-center justify-between border-r border-white/15 pr-2">
            <span className="text-neutral-400">Khoảng mở cánh tay</span>
            <span className="font-mono-tech font-medium text-white tabular-nums">
              {snapshot.armGapZ.toFixed(1)} m
            </span>
          </div>
          <div className="flex items-center justify-between pl-1">
            <span className="text-neutral-400">Áp suất thủy lực</span>
            <span className="font-mono-tech font-medium text-white tabular-nums">
              {Math.round(snapshot.hydraulicPressureBar)} bar
            </span>
          </div>
        </div>
      </div>

      {/* 4 Real-Time DPR-Scaled Canvases */}
      <div className="min-h-0 flex-1 divide-y divide-white/10 overflow-y-auto px-3.5 py-2">
        {/* Chart 1: 2D Trajectory */}
        <section className="py-2">
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="font-medium text-neutral-100">
              1. Quỹ đạo ngang và độ cao
            </span>
            <span className="font-mono-tech text-[10px] text-neutral-400 tabular-nums">
              X: {latest ? latest.x.toFixed(1) : '0.0'} m
            </span>
          </div>
          <canvas ref={trajRef} className="h-[112px] w-full rounded bg-white/[0.03]" />
        </section>

        {/* Chart 2: Vertical & Horizontal Velocity */}
        <section className="py-2">
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="font-medium text-neutral-100">
              2. Vận tốc dọc và ngang
            </span>
            <div className="font-mono-tech flex items-center gap-2 text-[10px] tabular-nums">
              <span className="text-white">
                vy {latest ? latest.vy.toFixed(1) : '0.0'}
              </span>
              <span className="text-amber-300">
                vx {latest ? latest.vx.toFixed(1) : '0.0'}
              </span>
            </div>
          </div>
          <canvas ref={velRef} className="h-[92px] w-full rounded bg-white/[0.03]" />
        </section>

        {/* Chart 3: Raptor Thrust & Chopsticks Shock Load */}
        <section className="py-2">
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="font-medium text-neutral-100">
              3. Lực đẩy Raptor và giảm chấn
            </span>
            <div className="font-mono-tech flex items-center gap-2 text-[10px] tabular-nums">
              <span className="text-blue-300">
                {latest ? latest.thrustMN.toFixed(1) : '0.0'} MN
              </span>
              <span className="text-emerald-300">
                {latest ? latest.shockForceMN.toFixed(2) : '0.00'} MN
              </span>
            </div>
          </div>
          <canvas ref={forceRef} className="h-[92px] w-full rounded bg-white/[0.03]" />
        </section>

        {/* Chart 4: TVC Gimbal & PID Position Error */}
        <section className="py-2">
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="font-medium text-neutral-100">
              4. Góc lái động cơ và sai số vị trí
            </span>
            <div className="font-mono-tech flex items-center gap-2 text-[10px] tabular-nums">
              <span className="text-white">
                {latest ? latest.gimbalDeg.toFixed(1) : '0.0'}°
              </span>
              <span className="text-rose-300">
                {latest ? latest.posErrorM.toFixed(1) : '0.0'} m
              </span>
            </div>
          </div>
          <canvas ref={pidRef} className="h-[92px] w-full rounded bg-white/[0.03]" />
        </section>
      </div>
    </aside>
  );
};

export default TelemetryCharts;
