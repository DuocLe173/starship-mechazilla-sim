import React, { useState } from 'react';
import {
  X,
  Wind,
  ShieldAlert,
  SlidersHorizontal,
  Gamepad2,
  Compass,
  Keyboard,
  ScanEye,
  Tag,
  MoveUpRight,
  Route,
  Box,
  Flame,
  StepForward,
} from 'lucide-react';
import {
  SCENARIO_PRESETS,
  type ScenarioId,
  type SimParams,
  type SimSnapshot,
  type VisualOptions,
} from '../sim/types';

export interface ControlLabPanelProps {
  isOpen: boolean;
  onClose: () => void;
  params: SimParams;
  visuals: VisualOptions;
  snapshot: SimSnapshot;
  activeScenario: ScenarioId;
  onUpdateParams: (patch: Partial<SimParams>) => void;
  onUpdateVisuals: (patch: Partial<VisualOptions>) => void;
  onApplyScenario: (id: ScenarioId) => void;
  onTriggerGust: () => void;
  onTriggerAbort: () => void;
  onStepOnce?: () => void;
}

type ControlTab = 'scenarios' | 'pid' | 'manual';

const VISUAL_TOGGLES: Array<{
  key: keyof Pick<
    VisualOptions,
    | 'showXRay'
    | 'showAnnotations'
    | 'showVectors'
    | 'showTrajectory'
    | 'showCatchEnvelope'
    | 'showExhaustFX'
  >;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { key: 'showXRay', label: 'X-Ray', icon: ScanEye },
  { key: 'showAnnotations', label: 'Chú thích 3D', icon: Tag },
  { key: 'showVectors', label: 'Vector lực', icon: MoveUpRight },
  { key: 'showTrajectory', label: 'Quỹ đạo', icon: Route },
  { key: 'showCatchEnvelope', label: 'Vùng bắt', icon: Box },
  { key: 'showExhaustFX', label: 'Khói lửa', icon: Flame },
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
      <span className="text-neutral-300">{label}</span>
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
  activeScenario,
  onUpdateParams,
  onUpdateVisuals,
  onApplyScenario,
  onTriggerGust,
  onTriggerAbort,
  onStepOnce,
}) => {
  const [activeTab, setActiveTab] = useState<ControlTab>('scenarios');

  return (
    <aside
      aria-label="Bảng điều khiển mô phỏng"
      aria-hidden={!isOpen}
      className={`fixed top-13 bottom-[98px] left-3 z-30 flex w-[340px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-white/14 bg-neutral-950/84 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_16px_48px_rgba(0,0,0,0.6)] backdrop-blur-xl transition-[transform,opacity] duration-200 ease-out ${
        isOpen
          ? 'pointer-events-auto translate-x-0 opacity-100'
          : 'pointer-events-none -translate-x-[calc(100%+24px)] opacity-0'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/12 px-4 py-3">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-3.5 w-3.5 text-white" />
          <h2 className="font-display text-xs font-semibold tracking-wide text-white">
            Bảng điều khiển bay
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng bảng điều khiển"
          className="pill-btn h-7 w-7 p-0"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Tactile 3-Tab Pill Switcher */}
      <div className="border-b border-white/12 px-3 py-2" role="tablist">
        <div className="grid grid-cols-3 gap-1 rounded-full border border-white/12 bg-white/[0.04] p-1">
          {(
            [
              { id: 'scenarios', label: 'Kịch bản', icon: Compass },
              { id: 'pid', label: 'PID và giảm chấn', icon: SlidersHorizontal },
              { id: 'manual', label: 'Thủ công', icon: Gamepad2 },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(id)}
                className={`flex items-center justify-center gap-1 rounded-full py-1.5 text-[11px] font-medium transition-all duration-200 ease-out active:scale-[0.95] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60 ${
                  active
                    ? 'bg-white text-neutral-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]'
                    : 'text-neutral-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
        {activeTab === 'scenarios' && (
          <div className="space-y-4">
            {/* 3D Display Toggles Section */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-neutral-400">
                  Hiển thị 3D
                </span>
                {onStepOnce && (
                  <button
                    type="button"
                    onClick={onStepOnce}
                    title="Tiến thêm 1 bước mô phỏng"
                    className="pill-btn h-6 px-2.5 text-[10px] font-medium"
                  >
                    <StepForward className="h-3 w-3" />
                    <span>Bước +1</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {VISUAL_TOGGLES.map(({ key, label, icon: Icon }) => {
                  const enabled = visuals[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onUpdateVisuals({ [key]: !enabled })}
                      aria-pressed={enabled}
                      className={`${
                        enabled ? 'pill-btn-active' : 'pill-btn'
                      } h-8 justify-start px-3 text-[11px] font-medium`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Scenarios List */}
            <div className="space-y-1.5 border-t border-white/12 pt-3.5">
              <div className="text-[11px] font-medium text-neutral-400">
                Chọn kịch bản nhiệm vụ
              </div>
              <div className="divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/12 bg-white/[0.02]">
                {(Object.keys(SCENARIO_PRESETS) as ScenarioId[]).map((id) => {
                  const preset = SCENARIO_PRESETS[id];
                  const active = activeScenario === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onApplyScenario(id)}
                      className={`w-full px-3 py-2.5 text-left transition-all duration-200 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white/60 ${
                        active
                          ? 'bg-white/14 text-white'
                          : 'bg-transparent text-neutral-200 hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs leading-snug font-medium">
                          {preset.name}
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            active
                              ? 'bg-white text-neutral-950'
                              : 'bg-white/10 text-neutral-300'
                          }`}
                        >
                          {preset.badge}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-neutral-400">
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Environment Parameters */}
            <div className="space-y-3 border-t border-white/12 pt-3.5">
              <div className="text-[11px] font-medium text-neutral-400">
                Môi trường và điều kiện ban đầu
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

              <SliderRow
                label="Độ lệch X vào vùng bắt"
                valueDisplay={`${params.initialOffsetX.toFixed(0)} m`}
                min={-35}
                max={35}
                step={1}
                value={params.initialOffsetX}
                onChange={(v) => onUpdateParams({ initialOffsetX: v })}
              />

              <SliderRow
                label="Độ lệch Z vào vùng bắt"
                valueDisplay={`${params.initialOffsetZ.toFixed(0)} m`}
                min={-20}
                max={20}
                step={1}
                value={params.initialOffsetZ}
                onChange={(v) => onUpdateParams({ initialOffsetZ: v })}
              />

              <SliderRow
                label="Khối lượng khô tầng đẩy"
                valueDisplay={`${(params.dryMass / 1000).toFixed(0)} tấn`}
                min={180_000}
                max={320_000}
                step={5_000}
                value={params.dryMass}
                onChange={(v) => onUpdateParams({ dryMass: v })}
              />

              <div className="space-y-2 pt-1">
                <label className="flex cursor-pointer items-center justify-between text-xs text-neutral-200">
                  <span>Gió giật ngẫu nhiên</span>
                  <input
                    type="checkbox"
                    checked={params.windGusts}
                    onChange={(e) => onUpdateParams({ windGusts: e.target.checked })}
                    className="h-3.5 w-3.5 accent-white"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between text-xs text-neutral-200">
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
          </div>
        )}

        {activeTab === 'pid' && (
          <div className="space-y-4">
            {/* Live PID Outputs */}
            <div className="grid grid-cols-3 gap-2 border-b border-white/12 pb-3">
              <div>
                <div className="text-[10px] text-neutral-400">PID trục X</div>
                <div className="font-mono-tech text-xs font-semibold text-white tabular-nums">
                  {snapshot.pidOutX.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-neutral-400">PID trục Y</div>
                <div className="font-mono-tech text-xs font-semibold text-white tabular-nums">
                  {snapshot.pidOutY.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-neutral-400">PID trục Z</div>
                <div className="font-mono-tech text-xs font-semibold text-white tabular-nums">
                  {snapshot.pidOutZ.toFixed(2)}
                </div>
              </div>
            </div>

            {/* Position PID */}
            <div className="space-y-2.5">
              <div className="text-[11px] font-medium text-neutral-400">
                Vòng ngoài: PID vị trí ngang
              </div>
              <SliderRow
                label="Kp vị trí"
                valueDisplay={params.pidPos.kp.toFixed(2)}
                min={0.05}
                max={0.6}
                step={0.01}
                value={params.pidPos.kp}
                onChange={(v) =>
                  onUpdateParams({ pidPos: { ...params.pidPos, kp: v } })
                }
              />
              <SliderRow
                label="Ki vị trí"
                valueDisplay={params.pidPos.ki.toFixed(3)}
                min={0}
                max={0.05}
                step={0.002}
                value={params.pidPos.ki}
                onChange={(v) =>
                  onUpdateParams({ pidPos: { ...params.pidPos, ki: v } })
                }
              />
              <SliderRow
                label="Kd vị trí"
                valueDisplay={params.pidPos.kd.toFixed(2)}
                min={0.2}
                max={2.0}
                step={0.05}
                value={params.pidPos.kd}
                onChange={(v) =>
                  onUpdateParams({ pidPos: { ...params.pidPos, kd: v } })
                }
              />
            </div>

            {/* Attitude PID */}
            <div className="space-y-2.5 border-t border-white/12 pt-3">
              <div className="text-[11px] font-medium text-neutral-400">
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
            <div className="space-y-2.5 border-t border-white/12 pt-3">
              <div className="text-[11px] font-medium text-neutral-400">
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
            <div className="space-y-2.5 border-t border-white/12 pt-3">
              <div className="text-[11px] font-medium text-neutral-400">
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
          </div>
        )}

        {activeTab === 'manual' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-2xl border border-white/14 bg-white/[0.04] px-3.5 py-2.5">
              <div>
                <div className="text-xs font-medium text-white">
                  Chế độ lái thủ công
                </div>
                <div className="text-[11px] text-neutral-400">
                  Tắt PID tự động để tự lái động cơ và cánh tay
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={params.manualMode}
                onClick={() => onUpdateParams({ manualMode: !params.manualMode })}
                className={`relative h-5 w-9 shrink-0 rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60 ${
                  params.manualMode ? 'bg-amber-400' : 'bg-white/20'
                }`}
              >
                <span
                  className={`block h-3.5 w-3.5 rounded-full bg-neutral-950 transition-transform duration-200 ${
                    params.manualMode ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="space-y-3">
              <SliderRow
                label="Mức ga động cơ"
                valueDisplay={`${Math.round(params.manualThrottle * 100)}%`}
                min={0}
                max={1}
                step={0.02}
                value={params.manualThrottle}
                onChange={(v) => onUpdateParams({ manualThrottle: v })}
              />

              <SliderRow
                label="Góc lái động cơ trục X"
                valueDisplay={`${Math.round(params.manualGimbalX * 15)}°`}
                min={-1}
                max={1}
                step={0.05}
                value={params.manualGimbalX}
                onChange={(v) => onUpdateParams({ manualGimbalX: v })}
              />

              <SliderRow
                label="Góc lái động cơ trục Z"
                valueDisplay={`${Math.round(params.manualGimbalZ * 15)}°`}
                min={-1}
                max={1}
                step={0.05}
                value={params.manualGimbalZ}
                onChange={(v) => onUpdateParams({ manualGimbalZ: v })}
              />

              <SliderRow
                label="Đóng kẹp cánh tay"
                valueDisplay={`${Math.round(params.manualArmClamp * 100)}%`}
                min={0}
                max={1}
                step={0.05}
                value={params.manualArmClamp}
                onChange={(v) => onUpdateParams({ manualArmClamp: v })}
              />
            </div>

            {/* Keyboard Shortcuts */}
            <div className="space-y-2 border-t border-white/12 pt-3">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-neutral-400">
                <Keyboard className="h-3.5 w-3.5" />
                <span>Phím tắt điều khiển</span>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                <div className="flex items-center justify-between text-neutral-300">
                  <span>Camera 1 đến 7</span>
                  <kbd className="font-mono-tech rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] text-neutral-100">
                    1-7
                  </kbd>
                </div>
                <div className="flex items-center justify-between text-neutral-300">
                  <span>Tạm dừng</span>
                  <kbd className="font-mono-tech rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] text-neutral-100">
                    P
                  </kbd>
                </div>
                <div className="flex items-center justify-between text-neutral-300">
                  <span>Chạy lại</span>
                  <kbd className="font-mono-tech rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] text-neutral-100">
                    R
                  </kbd>
                </div>
                <div className="flex items-center justify-between text-neutral-300">
                  <span>Tăng và giảm ga</span>
                  <kbd className="font-mono-tech rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] text-neutral-100">
                    W / S
                  </kbd>
                </div>
                <div className="flex items-center justify-between text-neutral-300">
                  <span>Lái ngang</span>
                  <kbd className="font-mono-tech rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] text-neutral-100">
                    A / D
                  </kbd>
                </div>
                <div className="flex items-center justify-between text-neutral-300">
                  <span>Đóng và mở kẹp</span>
                  <kbd className="font-mono-tech rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] text-neutral-100">
                    Space
                  </kbd>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Persistent Bottom Stress-Test Tactile Pills */}
      <div className="grid grid-cols-2 gap-2 border-t border-white/12 bg-white/[0.02] p-3">
        <button
          type="button"
          onClick={onTriggerGust}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-400/12 px-3 text-[11px] font-medium text-amber-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-all duration-200 ease-out hover:-translate-y-[0.5px] hover:bg-amber-400/22 active:translate-y-0 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400"
        >
          <Wind className="h-3.5 w-3.5 shrink-0" />
          <span>Gió giật 22 m/s</span>
        </button>

        <button
          type="button"
          onClick={onTriggerAbort}
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/12 px-3 text-[11px] font-medium text-rose-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-all duration-200 ease-out hover:-translate-y-[0.5px] hover:bg-rose-500/24 active:translate-y-0 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-rose-400"
        >
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>Hủy bắt né tháp</span>
        </button>
      </div>
    </aside>
  );
};

export default ControlLabPanel;
