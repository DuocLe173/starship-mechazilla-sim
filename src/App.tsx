import React, { useEffect } from 'react';
import { useSimStore } from './store/useSimStore';
import { StarbaseScene } from './scene/StarbaseScene';
import { TopMissionBar } from './components/TopMissionBar';
import { MissionTimelineBar } from './components/MissionTimelineBar';
import { TelemetryCharts } from './components/TelemetryCharts';
import { ControlLabPanel } from './components/ControlLabPanel';
import { PrinciplesModal } from './components/PrinciplesModal';
import { ComponentInspectorModal } from './components/ComponentInspectorModal';
import { LivePartGlassCard } from './components/LivePartGlassCard';
import { EventFeed } from './components/EventFeed';
import type { CameraMode } from './sim/types';

const CAMERA_SHORTCUTS: Record<string, CameraMode> = {
  '1': 'overview',
  '2': 'chopsticks',
  '3': 'booster_onboard',
  '4': 'flap_cam',
  '5': 'tower_top',
  '6': 'return_cam',
  '7': 'free',
};

export function App() {
  const params = useSimStore((s) => s.params);
  const visuals = useSimStore((s) => s.visuals);
  const cameraMode = useSimStore((s) => s.cameraMode);
  const activeScenario = useSimStore((s) => s.activeScenario);
  const snapshot = useSimStore((s) => s.snapshot);
  const isPrinciplesOpen = useSimStore((s) => s.isPrinciplesOpen);
  const isTelemetryOpen = useSimStore((s) => s.isTelemetryOpen);
  const isControlOpen = useSimStore((s) => s.isControlOpen);
  const inspectedPart = useSimStore((s) => s.inspectedPart);
  const focusedLivePart = useSimStore((s) => s.focusedLivePart);

  const setParams = useSimStore((s) => s.setParams);
  const applyScenario = useSimStore((s) => s.applyScenario);
  const jumpToPhase = useSimStore((s) => s.jumpToPhase);
  const setVisuals = useSimStore((s) => s.setVisuals);
  const setCameraMode = useSimStore((s) => s.setCameraMode);
  const setPrinciplesOpen = useSimStore((s) => s.setPrinciplesOpen);
  const setTelemetryOpen = useSimStore((s) => s.setTelemetryOpen);
  const setControlOpen = useSimStore((s) => s.setControlOpen);
  const setInspectedPart = useSimStore((s) => s.setInspectedPart);
  const setFocusedLivePart = useSimStore((s) => s.setFocusedLivePart);
  const launchMission = useSimStore((s) => s.launchMission);
  const toggleRun = useSimStore((s) => s.toggleRun);
  const reset = useSimStore((s) => s.reset);
  const stepOnce = useSimStore((s) => s.stepOnce);
  const tick = useSimStore((s) => s.tick);
  const triggerGust = useSimStore((s) => s.triggerGust);
  const triggerAbort = useSimStore((s) => s.triggerAbort);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA')
      ) {
        return;
      }

      if (e.key === 'Escape' && useSimStore.getState().focusedLivePart !== null) {
        setFocusedLivePart(null);
        return;
      }

      if (CAMERA_SHORTCUTS[e.key]) {
        setCameraMode(CAMERA_SHORTCUTS[e.key]);
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'r') {
        reset();
        return;
      }
      if (key === 'p') {
        if (!useSimStore.getState().snapshot.hasLaunched) {
          launchMission();
        } else {
          toggleRun();
        }
        return;
      }
      if (key === 'x') {
        const cur = useSimStore.getState().visuals.showXRay;
        setVisuals({ showXRay: !cur });
        return;
      }

      const currentParams = useSimStore.getState().params;
      if (!currentParams.manualMode) return;

      if (key === 'w') {
        setParams({
          manualThrottle: Math.min(1, +(currentParams.manualThrottle + 0.06).toFixed(2)),
        });
      } else if (key === 's') {
        setParams({
          manualThrottle: Math.max(0, +(currentParams.manualThrottle - 0.06).toFixed(2)),
        });
      } else if (key === 'a') {
        setParams({
          manualGimbalX: Math.max(-1, +(currentParams.manualGimbalX - 0.15).toFixed(2)),
        });
      } else if (key === 'd') {
        setParams({
          manualGimbalX: Math.min(1, +(currentParams.manualGimbalX + 0.15).toFixed(2)),
        });
      } else if (e.code === 'Space') {
        e.preventDefault();
        setParams({
          manualArmClamp: currentParams.manualArmClamp > 0.5 ? 0 : 1,
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [launchMission, reset, setCameraMode, setFocusedLivePart, setParams, setVisuals, toggleRun]);

  const machNumber = snapshot.machNumber ?? 0;
  const showSupersonicPill = machNumber >= 0.95 && snapshot.atmosphereFactor > 0.08;
  const showTopRightIndicators = visuals.thermalMode || showSupersonicPill;

  const thermalPeakC = snapshot.offshoreExplosion
    ? 2450
    : snapshot.ship.plasmaIntensity > 0.08
      ? Math.round(780 + snapshot.ship.plasmaIntensity * 860)
      : snapshot.booster.activeEngines > 0 || snapshot.ship.activeEngines > 0
        ? Math.round(
            620 +
              Math.min(1, (snapshot.booster.thrustMN + snapshot.ship.thrustMN) / 72) * 860,
          )
        : -183;

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-[#05070b] text-slate-100 select-none">
      {/* Hidden SVG Ironbow Scientific Thermal Filter (applied only to 3D viewport) */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute h-0 w-0 overflow-hidden"
      >
        <defs>
          <filter id="flir-ironbow-filter" colorInterpolationFilters="sRGB">
            <feColorMatrix type="saturate" values="0" result="gray" />
            <feComponentTransfer in="gray">
              <feFuncR
                type="table"
                tableValues="0.02 0.14 0.42 0.72 0.92 0.99 1.00 1.00"
              />
              <feFuncG
                type="table"
                tableValues="0.02 0.03 0.06 0.14 0.36 0.68 0.90 0.99"
              />
              <feFuncB
                type="table"
                tableValues="0.08 0.28 0.46 0.38 0.12 0.05 0.32 0.92"
              />
            </feComponentTransfer>
          </filter>
        </defs>
      </svg>

      {/* Unobstructed 3D Starbase & Starship Full-Mission Viewport */}
      <div
        className="absolute inset-0 z-0"
        style={
          visuals.thermalMode
            ? { filter: 'url(#flir-ironbow-filter) contrast(1.22) saturate(1.15)' }
            : undefined
        }
      >
        <StarbaseScene
          snapshot={snapshot}
          visuals={visuals}
          cameraMode={cameraMode}
          focusedLivePart={focusedLivePart}
          onTick={tick}
          onSelectPart={(partId) => setFocusedLivePart(partId)}
          onBackgroundClick={() => {
            setFocusedLivePart(null);
            setControlOpen(false);
            setTelemetryOpen(false);
          }}
        />
      </div>

      {/* Vertical Left Glassy SideBar V5 */}
      <TopMissionBar
        snapshot={snapshot}
        isControlOpen={isControlOpen}
        isTelemetryOpen={isTelemetryOpen}
        onOpenInspector={() => setInspectedPart('raptor33')}
        onToggleControl={() => setControlOpen(!isControlOpen)}
        onToggleTelemetry={() => setTelemetryOpen(!isTelemetryOpen)}
        onOpenPrinciples={() => setPrinciplesOpen(true)}
      />

      {/* Top-Right Minimalist Scientific Indicators (FLIR LWIR & Supersonic Mach) */}
      {showTopRightIndicators && (
        <div className="pointer-events-none fixed top-4 right-4 z-20 flex flex-col items-end gap-2">
          {visuals.thermalMode && (
            <div className="liquid-glass-bar-dark w-[212px] rounded-2xl px-3 py-2 text-[10px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-tech font-bold tracking-wider text-amber-200">
                  FLIR LWIR
                </span>
                <span className="font-mono-tech font-semibold text-white tabular-nums">
                  Đỉnh {thermalPeakC.toLocaleString('vi-VN')}°C
                </span>
              </div>
              <div
                className="mt-1.5 h-2 w-full rounded-full border border-white/20"
                style={{
                  background:
                    'linear-gradient(90deg, #050518 0%, #3b0a66 24%, #9c1a54 48%, #e45016 70%, #fcb012 86%, #fffce6 100%)',
                }}
              />
              <div className="font-mono-tech mt-1 flex items-center justify-between text-[9px] text-slate-200/85 tabular-nums">
                <span>-183°C</span>
                <span>400°C</span>
                <span>1.400°C</span>
              </div>
            </div>
          )}

          {showSupersonicPill && (
            <div className="liquid-glass-bar-dark inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold text-sky-100">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-300" />
              <span className="font-mono-tech tabular-nums">
                Mach {machNumber.toFixed(2)}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Outcome Banner (Mission Complete / Abort) */}
      {(snapshot.phase === 'MISSION_COMPLETE' || snapshot.phase === 'ABORT_DIVERT') && (
        <div className="pointer-events-none fixed inset-x-0 top-4 z-20 flex justify-center px-4">
          <div
            className={`pointer-events-auto flex max-w-[min(92vw,740px)] flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-2xl border px-4 py-2 text-xs backdrop-blur-md ${
              snapshot.phase === 'MISSION_COMPLETE'
                ? 'border-emerald-500/40 bg-[#071510]/85 text-emerald-100'
                : 'border-rose-500/50 bg-[#1a080c]/85 text-rose-100'
            }`}
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                snapshot.phase === 'MISSION_COMPLETE'
                  ? 'bg-emerald-400'
                  : 'animate-ping bg-rose-400'
              }`}
            />
            <span className="min-w-0 flex-1 text-center font-medium leading-snug tracking-wide sm:text-left">
              {snapshot.phase === 'MISSION_COMPLETE'
                ? snapshot.shipCaught && snapshot.boosterCaught
                  ? 'Hoàn tất toàn trình 11 pha: thu hồi 2 tầng và tái chồng tầng sẵn sàng trên Stage 0'
                  : snapshot.shipCaught
                    ? 'Thu hồi thành công tầng trên Starship trên cánh tay Mechazilla'
                    : 'Thu hồi thành công tầng đẩy Super Heavy trên cánh tay Mechazilla'
                : snapshot.offshoreExplosion
                  ? `Đã xử lý an toàn ngoài khơi Vịnh Mexico: ${snapshot.abortReason ?? 'Bảo vệ nguyên vẹn tháp phóng Starbase'}`
                  : `Hủy bắt an toàn (No-Go): ${snapshot.abortReason ?? 'Rơi xuống Khu vực an toàn ngoài biển bảo vệ tháp phóng'}`}
            </span>
            <button
              type="button"
              onClick={reset}
              className="shrink-0 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-white/20"
            >
              Chạy lại
            </button>
          </div>
        </div>
      )}

      {/* Subtle Floating Mission Callouts */}
      {!isControlOpen && <EventFeed events={snapshot.events} />}

      {/* Slide-over Control, Display 3D & PID Drawer */}
      <ControlLabPanel
        isOpen={isControlOpen}
        onClose={() => setControlOpen(false)}
        params={params}
        visuals={visuals}
        snapshot={snapshot}
        activeScenario={activeScenario}
        onUpdateParams={setParams}
        onUpdateVisuals={setVisuals}
        onApplyScenario={applyScenario}
        onStepOnce={stepOnce}
        onTriggerGust={triggerGust}
        onTriggerAbort={triggerAbort}
      />

      {/* Slide-over Telemetry & Charts Drawer */}
      <TelemetryCharts
        isOpen={isTelemetryOpen}
        onClose={() => setTelemetryOpen(false)}
        snapshot={snapshot}
      />

      {/* SpaceX Broadcast Bottom HUD, Launch CTA, 10-Phase Timeline & 7 Cameras */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30">
        <div className="pointer-events-auto">
          <MissionTimelineBar
            snapshot={snapshot}
            cameraMode={cameraMode}
            visuals={visuals}
            onLaunch={launchMission}
            onJumpPhase={jumpToPhase}
            onChangeCamera={setCameraMode}
            onToggleRun={toggleRun}
            onReset={reset}
            onChangeTimeScale={(scale) => setVisuals({ timeScale: scale })}
          />
        </div>
      </div>

      {/* Live 3D Component Liquid Glass Card (left side, non-blocking live scene) */}
      {focusedLivePart !== null && (
        <LivePartGlassCard
          partId={focusedLivePart}
          onSelectPart={setFocusedLivePart}
          onOpenStudio={(id) => setInspectedPart(id)}
          onClose={() => setFocusedLivePart(null)}
        />
      )}

      {/* Interactive 3D Component Inspector Studio (Full-Screen) */}
      <ComponentInspectorModal
        partId={inspectedPart}
        onSelectPart={(id) => setInspectedPart(id)}
        onClose={() => setInspectedPart(null)}
      />

      {/* Engineering Principles & Algorithm Lab Modal */}
      <PrinciplesModal
        isOpen={isPrinciplesOpen}
        onClose={() => setPrinciplesOpen(false)}
        snapshot={snapshot}
        params={params}
      />
    </div>
  );
}

export default App;
