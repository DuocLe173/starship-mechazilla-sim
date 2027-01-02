import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSimStore } from './store/useSimStore';
import { StarbaseScene } from './scene/StarbaseScene';
import { TopMissionBar } from './components/TopMissionBar';
import { MissionTimelineBar } from './components/MissionTimelineBar';
import { ControlLabPanel } from './components/ControlLabPanel';
import { PrinciplesModal } from './components/PrinciplesModal';
import { ComponentInspectorModal } from './components/ComponentInspectorModal';
import { LivePartGlassCard } from './components/LivePartGlassCard';
import { MissionScorecardModal } from './components/MissionScorecardModal';
import { EventFeed } from './components/EventFeed';
import type {
  CameraMode,
  InspectablePartId,
  MissionPhase,
  SimSnapshot,
} from './sim/types';

const PART_HOVER_LABELS: Record<InspectablePartId, string> = {
  raptor33: 'Cụm 33 động cơ Raptor',
  holddown20: 'Bệ phóng và 20 ngàm kẹp',
  hotstage: 'Vành thoát lửa tách tầng nóng',
  gridfins: '4 cánh lưới thép không gỉ',
  fueltanks: 'Bồn nhiên liệu LOX và Methane',
  chopsticks: 'Cánh tay gắp và chốt đỡ',
  pez_starlink: 'Khoang thả vệ tinh Starlink V3',
  heatshield: '18.000 gạch chắn nhiệt lục giác',
  flaps4: '4 cánh tà khí động Starship',
  raptor_vac: 'Cụm 6 động cơ tàu Starship',
  header_tanks: 'Bình nhiên liệu đỉnh mũi',
  deluge_plate: 'Tấm thép phun nước chống sốc âm',
  qd_arm: 'Cánh tay tiếp nhiên liệu nhanh',
  drawworks: 'Hệ thống tời cáp và ròng rọc',
  flap_actuators: 'Truyền động điện cánh lướt',
  avionics_starlink: 'Khoang điện tử bay và ăng-ten',
};

const CAMERA_SHORTCUTS: Record<string, CameraMode> = {
  '1': 'overview',
  '2': 'chopsticks',
  '3': 'booster_onboard',
  '4': 'flap_cam',
  '5': 'tower_top',
  '6': 'return_cam',
  '7': 'free',
};

const CINEMATIC_CUT_CAPTIONS: Partial<Record<MissionPhase, string>> = {
  ORBIT_STARLINK: '07 · QUỸ ĐẠO THẤP · THẢ STARLINK',
  SHIP_REENTRY: '08 · HỒI QUYỂN KHÍ QUYỂN',
  SHIP_BELLYFLOP_FLIP: '09 · LẬT BỤNG & BẮT TÀU STARSHIP',
  STAGE0_RESTACK: '10 · TÁI CHỒNG TẦNG STAGE 0',
  ABORT_DIVERT: 'CẢNH BÁO · HỦY BẮT KHẨN CẤP AN TOÀN',
};

function countDeployedStarlinks(snap: SimSnapshot): number {
  let count = 0;
  for (let i = 0; i < snap.ship.starlinks.length; i++) {
    if (snap.ship.starlinks[i].deployed) count++;
  }
  return count;
}

export function App() {
  const params = useSimStore((s) => s.params);
  const visuals = useSimStore((s) => s.visuals);
  const cameraMode = useSimStore((s) => s.cameraMode);
  const activeScenario = useSimStore((s) => s.activeScenario);
  const rawSnapshot = useSimStore((s) => s.snapshot);
  const isPrinciplesOpen = useSimStore((s) => s.isPrinciplesOpen);
  const isControlOpen = useSimStore((s) => s.isControlOpen);
  const inspectedPart = useSimStore((s) => s.inspectedPart);
  const focusedLivePart = useSimStore((s) => s.focusedLivePart);

  const setParams = useSimStore((s) => s.setParams);
  const applyScenario = useSimStore((s) => s.applyScenario);
  const jumpToPhase = useSimStore((s) => s.jumpToPhase);
  const setVisuals = useSimStore((s) => s.setVisuals);
  const setCameraMode = useSimStore((s) => s.setCameraMode);
  const setPrinciplesOpen = useSimStore((s) => s.setPrinciplesOpen);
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

  // 10 Hz HUD throttle (100ms steady-state, immediate flush on phase/Starlink/state cuts)
  const [snapshot, setHudSnapshot] = useState<SimSnapshot>(rawSnapshot);
  const [hoveredLivePart, setHoveredLivePart] = useState<InspectablePartId | null>(null);
  const [scorecardDismissed, setScorecardDismissed] = useState(false);
  const pointerPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const hoverBadgeRef = useRef<HTMLDivElement | null>(null);
  const lastHudFlushMsRef = useRef<number>(0);
  const lastHudMetaRef = useRef<{
    phase: MissionPhase;
    deployedStarlinks: number;
    isRunning: boolean;
    hasLaunched: boolean;
    offshoreExplosion: boolean;
    stormOrbitHold: boolean;
  }>({
    phase: rawSnapshot.phase,
    deployedStarlinks: countDeployedStarlinks(rawSnapshot),
    isRunning: rawSnapshot.isRunning,
    hasLaunched: rawSnapshot.hasLaunched,
    offshoreExplosion: rawSnapshot.offshoreExplosion,
    stormOrbitHold: Boolean(
      (rawSnapshot as SimSnapshot & { stormOrbitHold?: boolean }).stormOrbitHold,
    ),
  });
  const pendingFlushTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const now = performance.now();
    const deployedStarlinks = countDeployedStarlinks(rawSnapshot);
    const stormOrbitHold = Boolean(
      (rawSnapshot as SimSnapshot & { stormOrbitHold?: boolean }).stormOrbitHold,
    );
    const prev = lastHudMetaRef.current;
    const mustFlushNow =
      rawSnapshot.phase !== prev.phase ||
      deployedStarlinks !== prev.deployedStarlinks ||
      rawSnapshot.isRunning !== prev.isRunning ||
      rawSnapshot.hasLaunched !== prev.hasLaunched ||
      rawSnapshot.offshoreExplosion !== prev.offshoreExplosion ||
      stormOrbitHold !== prev.stormOrbitHold ||
      now - lastHudFlushMsRef.current >= 100;

    if (mustFlushNow) {
      if (pendingFlushTimerRef.current !== null) {
        window.clearTimeout(pendingFlushTimerRef.current);
        pendingFlushTimerRef.current = null;
      }
      lastHudFlushMsRef.current = now;
      lastHudMetaRef.current = {
        phase: rawSnapshot.phase,
        deployedStarlinks,
        isRunning: rawSnapshot.isRunning,
        hasLaunched: rawSnapshot.hasLaunched,
        offshoreExplosion: rawSnapshot.offshoreExplosion,
        stormOrbitHold,
      };
      setHudSnapshot(rawSnapshot);
      return;
    }

    if (pendingFlushTimerRef.current === null) {
      const waitMs = Math.max(8, 100 - (now - lastHudFlushMsRef.current));
      pendingFlushTimerRef.current = window.setTimeout(() => {
        pendingFlushTimerRef.current = null;
        const latest = useSimStore.getState().snapshot;
        lastHudFlushMsRef.current = performance.now();
        lastHudMetaRef.current = {
          phase: latest.phase,
          deployedStarlinks: countDeployedStarlinks(latest),
          isRunning: latest.isRunning,
          hasLaunched: latest.hasLaunched,
          offshoreExplosion: latest.offshoreExplosion,
          stormOrbitHold: Boolean(
            (latest as SimSnapshot & { stormOrbitHold?: boolean }).stormOrbitHold,
          ),
        };
        setHudSnapshot(latest);
      }, waitMs);
    }
  }, [rawSnapshot]);

  useEffect(() => {
    return () => {
      if (pendingFlushTimerRef.current !== null) {
        window.clearTimeout(pendingFlushTimerRef.current);
      }
    };
  }, []);

  // Reset Mission Scorecard dismissal cleanly whenever leaving MISSION_COMPLETE
  useEffect(() => {
    if (snapshot.phase !== 'MISSION_COMPLETE') {
      setScorecardDismissed(false);
    }
  }, [snapshot.phase]);

  // Position 3D hover cursor badge immediately when appearing without re-rendering Canvas
  const showHoverBadge =
    hoveredLivePart !== null &&
    focusedLivePart === null &&
    inspectedPart === null &&
    !isPrinciplesOpen;

  useLayoutEffect(() => {
    if (!showHoverBadge || !hoverBadgeRef.current) return;
    const { x, y } = pointerPosRef.current;
    const clampedX = Math.min(x + 16, Math.max(12, window.innerWidth - 260));
    const clampedY = Math.min(y + 16, Math.max(12, window.innerHeight - 64));
    hoverBadgeRef.current.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0)`;
  }, [showHoverBadge, hoveredLivePart]);

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    pointerPosRef.current.x = e.clientX;
    pointerPosRef.current.y = e.clientY;
    if (hoverBadgeRef.current) {
      const clampedX = Math.min(e.clientX + 16, Math.max(12, window.innerWidth - 260));
      const clampedY = Math.min(e.clientY + 16, Math.max(12, window.innerHeight - 64));
      hoverBadgeRef.current.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0)`;
    }
  };

  const handleReplayFromScorecard = () => {
    setScorecardDismissed(false);
    reset();
    launchMission();
  };

  // Auto-clear thunderstorm to post-storm daylight before Booster/Ship recovery catch
  useEffect(() => {
    if (
      visuals.timeOfDay === 'storm' &&
      (rawSnapshot.phase === 'BOOSTER_BOOSTBACK' ||
        rawSnapshot.phase === 'BOOSTER_CATCH' ||
        rawSnapshot.phase === 'SHIP_BELLYFLOP_FLIP' ||
        rawSnapshot.phase === 'SHIP_CATCH')
    ) {
      setVisuals({ timeOfDay: 'dawn' });
    }
  }, [visuals.timeOfDay, rawSnapshot.phase, setVisuals]);

  // 0.65s Cinematic Phase Transition Veil (only on major spatial/vehicle cuts)
  const prevPhaseRef = useRef<MissionPhase>(snapshot.phase);
  const veilSeqRef = useRef(0);
  const [transitionVeil, setTransitionVeil] = useState<{
    id: number;
    caption: string;
    isAbort: boolean;
  } | null>(null);

  useEffect(() => {
    const prevPhase = prevPhaseRef.current;
    const nextPhase = snapshot.phase;
    prevPhaseRef.current = nextPhase;

    if (prevPhase === nextPhase) return;
    const caption = CINEMATIC_CUT_CAPTIONS[nextPhase];
    if (!caption) return;

    veilSeqRef.current += 1;
    const currentId = veilSeqRef.current;
    setTransitionVeil({
      id: currentId,
      caption,
      isAbort: nextPhase === 'ABORT_DIVERT',
    });

    const timer = window.setTimeout(() => {
      setTransitionVeil((prev) => (prev && prev.id === currentId ? null : prev));
    }, 660);

    return () => window.clearTimeout(timer);
  }, [snapshot.phase]);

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

  const isStormWeather = (visuals.timeOfDay as string) === 'storm';
  const showStormPadWarning =
    isStormWeather && snapshot.phase === 'PAD_IGNITION' && !snapshot.hasLaunched;
  const stormOrbitHold = Boolean(
    (snapshot as SimSnapshot & { stormOrbitHold?: boolean }).stormOrbitHold,
  );
  const showStormOrbitHoldBanner =
    stormOrbitHold &&
    (snapshot.phase === 'ORBIT_STARLINK' || snapshot.phase === 'MISSION_COMPLETE');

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
    <div
      onPointerMove={handleViewportPointerMove}
      className="relative h-[100dvh] w-screen overflow-hidden bg-[#05070b] text-slate-100 select-none"
    >
      {/* 0.65s Cinematic Broadcast Phase Transition Veil Keyframes */}
      <style>{`
        @keyframes cinematicVeilDip {
          0% { opacity: 0; }
          32% { opacity: 0.48; }
          62% { opacity: 0.44; }
          100% { opacity: 0; }
        }
        @keyframes cinematicCaptionFade {
          0% { opacity: 0; transform: translateY(6px) scale(0.97); }
          22% { opacity: 1; transform: translateY(0) scale(1); }
          78% { opacity: 1; transform: translateY(0) scale(1); }
          100% { opacity: 0; transform: translateY(-4px) scale(0.99); }
        }
      `}</style>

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
          hoveredLivePart={hoveredLivePart}
          onTick={tick}
          onHoverPart={setHoveredLivePart}
          onSelectPart={(partId) => setFocusedLivePart(partId)}
          onBackgroundClick={() => {
            setFocusedLivePart(null);
            setControlOpen(false);
          }}
        />
      </div>

      {/* 0.65s Non-Blocking Cinematic Phase Transition Veil (Major Spatial/Vehicle Cuts Only) */}
      {transitionVeil && (
        <div
          key={transitionVeil.id}
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[25] flex items-center justify-center"
        >
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at center, rgba(2, 6, 16, 0.28) 0%, rgba(2, 6, 16, 0.88) 100%)',
              animation: 'cinematicVeilDip 650ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
            }}
          />
          <div
            className={`relative rounded-full border px-5 py-2 backdrop-blur-xl ${
              transitionVeil.isAbort
                ? 'border-rose-400/55 bg-rose-950/70 text-rose-100 shadow-[0_12px_36px_rgba(225,29,72,0.35)]'
                : 'border-white/30 bg-slate-950/70 text-white shadow-[0_12px_36px_rgba(0,0,0,0.5)]'
            }`}
            style={{
              animation: 'cinematicCaptionFade 650ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
            }}
          >
            <span className="font-mono-tech text-[11px] font-bold tracking-[0.18em]">
              {transitionVeil.caption}
            </span>
          </div>
        </div>
      )}

      {/* Vertical Left Glassy SideBar V5 (5 Clean Core Buttons) */}
      <TopMissionBar
        snapshot={snapshot}
        isControlOpen={isControlOpen}
        onOpenInspector={() => setInspectedPart('raptor33')}
        onToggleControl={() => setControlOpen(!isControlOpen)}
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

      {/* Red Storm Weather Launch Warning Banner (Pre-Launch Pad Standby) */}
      {showStormPadWarning && (
        <div
          role="alert"
          className="pointer-events-none fixed top-4 left-1/2 z-30 w-[min(92vw,620px)] -translate-x-1/2 rounded-2xl border border-rose-400/55 bg-gradient-to-b from-rose-950/84 via-red-950/80 to-slate-950/88 px-4 py-3 text-rose-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.24),0_16px_42px_rgba(127,29,29,0.5)] backdrop-blur-2xl"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="mt-1.5 h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-rose-400 shadow-[0_0_10px_rgba(251,113,133,0.95)]" />
            <div className="min-w-0">
              <div className="text-xs leading-snug font-bold tracking-wide text-rose-100">
                CẢNH BÁO ĐỎ: Thời tiết mưa bão không thuận lợi để phóng
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-rose-100/85">
                Gió giật mạnh có thể làm tàu lệch quỹ đạo rơi nổ hoặc mắc kẹt quỹ đạo chờ thu hồi.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Off-Nominal Storm Orbit Hold Banner */}
      {showStormOrbitHoldBanner && (
        <div
          role="status"
          className="fixed top-4 left-1/2 z-30 w-[min(92vw,680px)] -translate-x-1/2 rounded-2xl border border-amber-400/55 bg-gradient-to-b from-amber-950/84 via-rose-950/78 to-slate-950/88 px-4 py-3 text-amber-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_16px_42px_rgba(120,53,15,0.5)] backdrop-blur-2xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <span className="mt-1.5 h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.9)]" />
              <div className="min-w-0">
                <div className="text-xs leading-snug font-bold tracking-wide text-amber-100">
                  LỆCH QUỸ ĐẠO DO GIÓ BÃO · Độ cao thực 148 km (mục tiêu 210 km)
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-amber-100/85">
                  Tạm hoãn thả Starlink. Tàu đã thoát khỏi khí quyển nhưng sai lệch mặt phẳng quỹ đạo, đang giữ ổn định chờ phương án thu hồi sau.
                </p>
              </div>
            </div>

            {snapshot.phase === 'MISSION_COMPLETE' && (
              <button
                type="button"
                onClick={reset}
                className="shrink-0 rounded-lg border border-amber-300/35 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-white/20"
              >
                Chạy lại
              </button>
            )}
          </div>
        </div>
      )}

      {/* Outcome Banner (Mission Complete / Abort) */}
      {((snapshot.phase === 'MISSION_COMPLETE' && !showStormOrbitHoldBanner) ||
        snapshot.phase === 'ABORT_DIVERT') && (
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

      {/* Unified Slide-over Engineering, Telemetry & PID Drawer */}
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
        onOpenPrinciples={() => setPrinciplesOpen(true)}
        onStepOnce={stepOnce}
        onTriggerGust={triggerGust}
        onTriggerAbort={triggerAbort}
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

      {/* 3D Hover Cursor Badge (Zero-Re-render Pointer Tracking) */}
      {showHoverBadge && hoveredLivePart && (
        <div
          ref={hoverBadgeRef}
          aria-hidden="true"
          className="liquid-glass-bar-dark pointer-events-none fixed top-0 left-0 z-50 rounded-2xl border border-white/28 px-3 py-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.45)] will-change-transform"
        >
          <div className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-300 shadow-[0_0_6px_rgba(125,211,252,0.9)]" />
            <span className="font-display text-[11.5px] font-bold whitespace-nowrap text-white">
              {PART_HOVER_LABELS[hoveredLivePart]}
            </span>
          </div>
          <div className="mt-0.5 pl-3 text-[10px] font-medium whitespace-nowrap text-slate-300/90">
            Nhấn để xem 3D
          </div>
        </div>
      )}

      {/* End-of-Mission Telemetry Scorecard Modal */}
      <MissionScorecardModal
        isOpen={snapshot.phase === 'MISSION_COMPLETE' && !scorecardDismissed}
        stats={snapshot.missionStats}
        onReplay={handleReplayFromScorecard}
        onClose={() => setScorecardDismissed(true)}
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
