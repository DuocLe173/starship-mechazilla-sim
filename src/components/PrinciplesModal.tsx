import React, { useEffect, useState } from 'react';
import {
  X,
  Layers,
  Cpu,
  Wrench,
  ShieldCheck,
  BookOpen,
} from 'lucide-react';
import {
  MISSION_PHASES,
  SIM_CONSTANTS,
  type SimParams,
  type SimSnapshot,
} from '../sim/types';

export interface PrinciplesModalProps {
  isOpen: boolean;
  onClose: () => void;
  snapshot: SimSnapshot;
  params: SimParams;
}

type ModalTab = 'mission' | 'pid' | 'chopsticks' | 'safety';

const PHASE_EXPLANATIONS: Record<string, string> = {
  PAD_IGNITION:
    '33 động cơ Raptor đốt đồng loạt tạo lực đẩy hơn 74 MN. Hệ thống xả nước áp suất cao dưới bệ phóng hấp thụ sóng âm và nhiệt lượng, bảo vệ kết cấu mặt đất.',
  LIFTOFF_ASCENT:
    'Tổ hợp cao 121 m rời bệ phóng Starbase và thực hiện cú nghiêng quỹ đạo để tối ưu gia tốc ngang hướng ra không gian.',
  MAX_Q_SPACE:
    'Tên lửa vượt qua vùng áp suất khí động cực đại rồi giảm mật độ không khí nhanh chóng khi tiến lên độ cao 20 đến 70 km.',
  HOT_STAGING:
    'Tầng trên Starship kích hoạt 6 động cơ Raptor ngay khi vẫn còn gắn trên vòng xả khí của Super Heavy, tránh mất gia tốc rơi tự do.',
  BOOSTER_BOOSTBACK:
    'Super Heavy lật thân, khởi động lại cụm động cơ trung tâm để bay ngược về Starbase, đồng thời dùng 4 lưới điều hướng khí động để căn chỉnh đường rơi.',
  BOOSTER_CATCH:
    'Cụm động cơ trung tâm hãm vận tốc về gần 0 m/s. Bộ điều khiển PID kết hợp lái hướng lực đẩy đưa hai chốt nâng vào đúng tâm cánh tay Mechazilla.',
  ORBIT_STARLINK:
    'Trên quỹ đạo Trái Đất tầm thấp, Starship mở cửa khoang hàng và đẩy từng vệ tinh Starlink ra không gian trước khi bung tấm pin mặt trời.',
  SHIP_REENTRY:
    'Starship tái nhập khí quyển ở vận tốc khoảng 27,000 km/h. Lớp gạch gốm chắn nhiệt tạo màng plasma ion hóa rực sáng bao quanh mặt bụng tàu.',
  SHIP_BELLYFLOP_FLIP:
    'Bốn cánh tà khí động giữ tư thế lượn bụng để hãm tốc bằng lực cản không khí, sau đó 3 động cơ Raptor đánh lửa thực hiện cú lật dựng thẳng đứng.',
  SHIP_CATCH:
    'Tầng trên Starship tiếp cận tháp Mechazilla và khóa chốt vào cánh tay kẹp, hoàn tất thu hồi toàn phần cả hai tầng để tái sử dụng nhanh.',
};

export const PrinciplesModal: React.FC<PrinciplesModalProps> = ({
  isOpen,
  onClose,
  snapshot,
  params,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('mission');

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activeVehicle =
    snapshot.focusVehicle === 'SHIP' ? snapshot.ship : snapshot.booster;
  const vehicleName =
    snapshot.focusVehicle === 'STACK'
      ? 'Tổ hợp cao 121 m'
      : snapshot.focusVehicle === 'SHIP'
        ? 'Tầng trên Starship'
        : 'Tầng đẩy Super Heavy';

  const pitchDeg = (activeVehicle.pitch * 180) / Math.PI;
  const gimbalDeg = (activeVehicle.gimbalPitch * 180) / Math.PI;
  const posErrTotal = Math.hypot(snapshot.posErrorX, snapshot.posErrorZ);

  const springForceMN = (params.damperK * snapshot.shockCompressionY) / 1e6;
  const dampingForceMN =
    (params.damperC * Math.abs(Math.min(0, activeVehicle.vel.y))) / 1e6;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Nguyên lý kỹ thuật hàng không vũ trụ"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-neutral-950/92 text-neutral-100 backdrop-blur-xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-white/15 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <BookOpen className="h-4 w-4 text-white" />
            <div>
              <h2 className="font-display text-sm font-semibold tracking-wide text-white">
                Nguyên lý kỹ thuật Starship và Mechazilla
              </h2>
              <p className="text-xs text-neutral-400">
                Phân tích khí động lực học, thuật toán điều khiển PID và cơ khí bắt tên lửa
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ nguyên lý"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 text-neutral-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 4 Tabs */}
        <div
          className="flex flex-wrap gap-1 border-b border-white/15 bg-white/[0.03] px-5 py-2"
          role="tablist"
        >
          {(
            [
              { id: 'mission', label: 'Toàn trình 10 pha', icon: Layers },
              { id: 'pid', label: 'Thuật toán PID và lái hướng', icon: Cpu },
              { id: 'chopsticks', label: 'Cánh tay kẹp và giảm chấn', icon: Wrench },
              { id: 'safety', label: 'An toàn và tự động hủy bắt', icon: ShieldCheck },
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
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60 ${
                  active
                    ? 'border-white bg-white text-neutral-950'
                    : 'border-transparent text-neutral-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Modal Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {activeTab === 'mission' && (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-neutral-300">
                Chu trình bay đầy đủ của Starship kết hợp phóng 33 động cơ Raptor, tách tầng nóng,
                bắt tầng đẩy Super Heavy bằng tháp Mechazilla, triển khai vệ tinh Starlink trên quỹ
                đạo tầm thấp và thu hồi cả tầng trên Starship sau pha tái nhập plasma.
              </p>

              <div className="divide-y divide-white/10 rounded-xl border border-white/15">
                {MISSION_PHASES.map((phase) => {
                  const isActive = snapshot.phase === phase.id;
                  return (
                    <div
                      key={phase.id}
                      className={`flex gap-3.5 px-4 py-3 ${
                        isActive ? 'bg-white/10' : 'bg-transparent'
                      }`}
                    >
                      <div className="flex shrink-0 flex-col items-center pt-0.5">
                        <span
                          className={`font-mono-tech flex h-6 w-6 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums ${
                            isActive
                              ? 'border-white bg-white text-neutral-950'
                              : 'border-white/15 bg-white/[0.04] text-neutral-400'
                          }`}
                        >
                          {String(phase.order).padStart(2, '0')}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="font-display text-xs font-semibold text-white">
                            {phase.title}
                          </h3>
                          <div className="flex items-center gap-2">
                            <span className="font-mono-tech text-[10px] text-neutral-400">
                              {phase.subtitle}
                            </span>
                            {isActive && (
                              <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-neutral-950">
                                Đang diễn ra
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-neutral-400">
                          {PHASE_EXPLANATIONS[phase.id]}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'pid' && (
            <div className="space-y-5">
              <div className="space-y-2">
                <h3 className="font-display text-xs font-semibold tracking-wide text-neutral-200">
                  Sơ đồ vòng điều khiển kín PID và lái hướng lực đẩy
                </h3>
                <div className="overflow-x-auto rounded-xl border border-white/15 bg-white/[0.03] p-4">
                  <svg
                    viewBox="0 0 760 170"
                    className="h-auto w-full min-w-[600px]"
                    role="img"
                    aria-label="Sơ đồ vòng điều khiển kín PID và lái hướng lực đẩy"
                  >
                    <defs>
                      <marker
                        id="arrow-light"
                        viewBox="0 0 10 10"
                        refX="8"
                        refY="5"
                        markerWidth="6"
                        markerHeight="6"
                        orient="auto-start-reverse"
                      >
                        <path d="M 0 1 L 10 5 L 0 9 z" fill="#ffffff" />
                      </marker>
                      <marker
                        id="arrow-muted"
                        viewBox="0 0 10 10"
                        refX="8"
                        refY="5"
                        markerWidth="6"
                        markerHeight="6"
                        orient="auto-start-reverse"
                      >
                        <path d="M 0 1 L 10 5 L 0 9 z" fill="#a3a3a3" />
                      </marker>
                    </defs>

                    {/* Boxes */}
                    {[
                      { x: 16, y: 24, w: 120, h: 52, title: 'Mục tiêu X, Z', sub: 'Tâm kẹp 0, 0' },
                      { x: 174, y: 24, w: 132, h: 52, title: 'PID vị trí', sub: 'Kp, Ki, Kd ngang' },
                      { x: 344, y: 24, w: 132, h: 52, title: 'PID thái độ', sub: 'Góc nghiêng mục tiêu' },
                      { x: 514, y: 24, w: 112, h: 52, title: 'Lái động cơ', sub: 'Gimbal ±15°' },
                      { x: 654, y: 24, w: 90, h: 52, title: 'Tên lửa', sub: '6 bậc tự do' },
                    ].map((b) => (
                      <g key={b.title}>
                        <rect
                          x={b.x}
                          y={b.y}
                          width={b.w}
                          height={b.h}
                          rx="8"
                          fill="#171717"
                          stroke="rgba(255, 255, 255, 0.35)"
                          strokeWidth="1.2"
                        />
                        <text
                          x={b.x + b.w / 2}
                          y={b.y + 22}
                          textAnchor="middle"
                          fill="#ffffff"
                          fontSize="12"
                          fontWeight="600"
                        >
                          {b.title}
                        </text>
                        <text
                          x={b.x + b.w / 2}
                          y={b.y + 40}
                          textAnchor="middle"
                          fill="#a3a3a3"
                          fontSize="10"
                        >
                          {b.sub}
                        </text>
                      </g>
                    ))}

                    {/* Forward Arrows */}
                    <line x1="136" y1="50" x2="170" y2="50" stroke="#ffffff" strokeWidth="1.5" markerEnd="url(#arrow-light)" />
                    <line x1="306" y1="50" x2="340" y2="50" stroke="#ffffff" strokeWidth="1.5" markerEnd="url(#arrow-light)" />
                    <line x1="476" y1="50" x2="510" y2="50" stroke="#ffffff" strokeWidth="1.5" markerEnd="url(#arrow-light)" />
                    <line x1="626" y1="50" x2="650" y2="50" stroke="#ffffff" strokeWidth="1.5" markerEnd="url(#arrow-light)" />

                    {/* Feedback Sensor Box */}
                    <rect
                      x="280"
                      y="112"
                      width="200"
                      height="40"
                      rx="8"
                      fill="#171717"
                      stroke="rgba(255, 255, 255, 0.25)"
                      strokeWidth="1.2"
                    />
                    <text x="380" y="130" textAnchor="middle" fill="#f5f5f5" fontSize="11" fontWeight="600">
                      Cảm biến IMU, GPS và radar tháp
                    </text>
                    <text x="380" y="144" textAnchor="middle" fill="#a3a3a3" fontSize="10">
                      Phản hồi vị trí, vận tốc và góc nghiêng ở 60 Hz
                    </text>

                    {/* Feedback Lines */}
                    <path
                      d="M 699 76 L 699 132 L 484 132"
                      fill="none"
                      stroke="#a3a3a3"
                      strokeWidth="1.3"
                      markerEnd="url(#arrow-muted)"
                    />
                    <path
                      d="M 280 132 L 76 132 L 76 80"
                      fill="none"
                      stroke="#a3a3a3"
                      strokeWidth="1.3"
                      markerEnd="url(#arrow-muted)"
                    />
                  </svg>
                </div>
              </div>

              {/* Live Formula Readout */}
              <div className="space-y-3 border-t border-white/15 pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-xs font-semibold tracking-wide text-neutral-200">
                    Thông số điều khiển trực tiếp
                  </h3>
                  <span className="font-mono-tech text-xs text-white">
                    {vehicleName}
                  </span>
                </div>

                <div className="rounded-lg border border-white/15 bg-white/[0.03] px-4 py-3 font-mono-tech text-xs text-neutral-100">
                  u(t) = Kp · e(t) + Ki · ∫e(t)dt + Kd · de/dt
                  <span className="mt-1 block text-[11px] text-neutral-400">
                    Kp={params.pidPos.kp.toFixed(2)}, Ki={params.pidPos.ki.toFixed(3)}, Kd=
                    {params.pidPos.kd.toFixed(2)} | Giới hạn lái động cơ: ±
                    {((SIM_CONSTANTS.MAX_GIMBAL_RAD * 180) / Math.PI).toFixed(0)}°
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                    <div className="text-[11px] text-neutral-400">Góc nghiêng thân</div>
                    <div className="font-mono-tech mt-1 text-sm font-semibold text-white tabular-nums">
                      {pitchDeg.toFixed(2)}°
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                    <div className="text-[11px] text-neutral-400">Góc lái động cơ</div>
                    <div className="font-mono-tech mt-1 text-sm font-semibold text-white tabular-nums">
                      {gimbalDeg.toFixed(2)}°
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                    <div className="text-[11px] text-neutral-400">Sai số vị trí ngang</div>
                    <div className="font-mono-tech mt-1 text-sm font-semibold text-white tabular-nums">
                      {posErrTotal.toFixed(2)} m
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                    <div className="text-[11px] text-neutral-400">Lực đẩy hiện tại</div>
                    <div className="font-mono-tech mt-1 text-sm font-semibold text-white tabular-nums">
                      {activeVehicle.thrustMN.toFixed(2)} MN
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'chopsticks' && (
            <div className="space-y-5">
              <div className="grid gap-4 md:grid-cols-3">
                <div className="rounded-xl border border-white/15 bg-white/[0.03] p-3.5">
                  <div className="font-mono-tech text-[10px] text-neutral-400">Trục 01</div>
                  <h4 className="font-display mt-1 text-xs font-semibold text-white">
                    Nâng hạ theo trục đứng
                  </h4>
                  <p className="mt-1.5 text-xs leading-relaxed text-neutral-400">
                    Cụm xe trượt trên tháp cao 146 m di chuyển lên xuống bằng tời cáp công suất lớn,
                    vừa bắt tên lửa vừa xếp tầng trên Starship lên lưng Super Heavy.
                  </p>
                </div>

                <div className="rounded-xl border border-white/15 bg-white/[0.03] p-3.5">
                  <div className="font-mono-tech text-[10px] text-neutral-400">Trục 02</div>
                  <h4 className="font-display mt-1 text-xs font-semibold text-white">
                    Đóng mở kẹp thủy lực
                  </h4>
                  <p className="mt-1.5 text-xs leading-relaxed text-neutral-400">
                    Hai cánh tay dài 36 m mở rộng 17.5 m đón thân tên lửa đường kính 9 m, rồi khép
                    chặt về 9.3 m để đỡ hai chốt nâng hai bên thân.
                  </p>
                </div>

                <div className="rounded-xl border border-white/15 bg-white/[0.03] p-3.5">
                  <div className="font-mono-tech text-[10px] text-neutral-400">Trục 03</div>
                  <h4 className="font-display mt-1 text-xs font-semibold text-white">
                    Hấp thụ xung lực và căn tâm
                  </h4>
                  <p className="mt-1.5 text-xs leading-relaxed text-neutral-400">
                    Ray trượt đệm giảm chấn trên hai cánh tay triệt tiêu động năng rơi còn lại, giữ
                    tải trọng phân bố đều giữa tay trái và tay phải.
                  </p>
                </div>
              </div>

              {/* Kelvin-Voigt Formula & Live Values */}
              <div className="space-y-3 border-t border-white/15 pt-4">
                <h3 className="font-display text-xs font-semibold tracking-wide text-neutral-200">
                  Mô hình giảm chấn lò xo và cản nhớt Kelvin-Voigt
                </h3>
                <div className="rounded-lg border border-white/15 bg-white/[0.03] px-4 py-3 font-mono-tech text-xs text-neutral-100">
                  F_damper = k · dy - c · vy
                  <span className="mt-1 block text-[11px] text-neutral-400">
                    k = {(params.damperK / 1e6).toFixed(2)} MN/m | c ={' '}
                    {(params.damperC / 1e6).toFixed(2)} MN·s/m | Độ nén dy ={' '}
                    {snapshot.shockCompressionY.toFixed(3)} m
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                    <div className="text-[11px] text-neutral-400">Tổng lực giảm chấn</div>
                    <div className="font-mono-tech mt-1 text-sm font-semibold text-emerald-300 tabular-nums">
                      {snapshot.shockForceMN.toFixed(2)} MN
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                    <div className="text-[11px] text-neutral-400">Lực tay trái và phải</div>
                    <div className="font-mono-tech mt-1 text-sm font-semibold text-white tabular-nums">
                      {snapshot.leftArmForceMN.toFixed(2)} / {snapshot.rightArmForceMN.toFixed(2)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                    <div className="text-[11px] text-neutral-400">Lò xo và cản nhớt</div>
                    <div className="font-mono-tech mt-1 text-sm font-semibold text-white tabular-nums">
                      {springForceMN.toFixed(2)} / {dampingForceMN.toFixed(2)} MN
                    </div>
                  </div>
                  <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                    <div className="text-[11px] text-neutral-400">Áp suất thủy lực</div>
                    <div className="font-mono-tech mt-1 text-sm font-semibold text-white tabular-nums">
                      {Math.round(snapshot.hydraulicPressureBar)} bar
                    </div>
                  </div>
                </div>
              </div>

              <div className="border-t border-white/15 pt-4">
                <h3 className="font-display text-xs font-semibold text-white">
                  Vì sao cả hai tầng đều bỏ chân đáp?
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-neutral-400">
                  Hệ thống chân đáp chịu tải cho tên lửa nặng hơn 250 tấn sẽ tiêu tốn hàng chục tấn
                  khối lượng khô, làm giảm trực tiếp tải trọng đưa lên quỹ đạo. Chuyển toàn bộ cơ cấu
                  hấp thụ va chạm lên tháp mặt đất giúp thân tên lửa nhẹ hơn và có thể nạp
                  nhiên liệu tái phóng ngay trên bệ phóng.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'safety' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                  <div className="text-[11px] text-neutral-400">Điểm an toàn hiện tại</div>
                  <div
                    className={`font-mono-tech mt-1 text-sm font-semibold tabular-nums ${
                      snapshot.safetyScore >= 75
                        ? 'text-emerald-300'
                        : snapshot.safetyScore >= 45
                          ? 'text-amber-300'
                          : 'text-rose-300'
                    }`}
                  >
                    {Math.round(snapshot.safetyScore)} / 100
                  </div>
                </div>
                <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                  <div className="text-[11px] text-neutral-400">Gió ngang đo được</div>
                  <div className="font-mono-tech mt-1 text-sm font-semibold text-white tabular-nums">
                    {snapshot.currentWindMs.toFixed(1)} m/s
                  </div>
                </div>
                <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                  <div className="text-[11px] text-neutral-400">Lực gió tác động</div>
                  <div className="font-mono-tech mt-1 text-sm font-semibold text-amber-300 tabular-nums">
                    {snapshot.windForceMN.toFixed(2)} MN
                  </div>
                </div>
                <div className="rounded-lg border border-white/15 bg-white/[0.03] p-3">
                  <div className="text-[11px] text-neutral-400">Trạng thái bảo vệ</div>
                  <div
                    className={`mt-1 text-xs font-semibold ${
                      snapshot.phase === 'ABORT_DIVERT'
                        ? 'text-rose-300'
                        : params.safetyAbortEnabled
                          ? 'text-emerald-300'
                          : 'text-amber-300'
                    }`}
                  >
                    {snapshot.phase === 'ABORT_DIVERT'
                      ? 'Đang hủy bắt né tháp'
                      : params.safetyAbortEnabled
                        ? 'Tự động kích hoạt'
                        : 'Đang tắt bảo vệ'}
                  </div>
                </div>
              </div>

              {snapshot.abortReason && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/12 px-4 py-2.5 text-xs text-rose-200">
                  Lý do hủy bắt gần nhất: {snapshot.abortReason}
                </div>
              )}

              <div className="space-y-3 border-t border-white/15 pt-4 text-xs leading-relaxed text-neutral-300">
                <h3 className="font-display text-xs font-semibold tracking-wide text-white">
                  Vùng bao bảo vệ bệ phóng và quỹ đạo né tháp
                </h3>
                <p className="text-neutral-400">
                  Bệ phóng và tháp Mechazilla mất nhiều tháng để xây dựng và kiểm định, đắt giá
                  hơn nhiều so với một thân tên lửa riêng lẻ. Do đó, máy tính bay mặc định hướng tên
                  lửa ra phía ngoài biển và chỉ bẻ lái vào tháp khi toàn bộ điều kiện hội tụ đạt chuẩn.
                </p>

                <div className="divide-y divide-white/10 rounded-xl border border-white/15">
                  <div className="flex items-start justify-between gap-4 px-4 py-2.5">
                    <span className="font-medium text-neutral-100">Ngưỡng lệch tâm ngang</span>
                    <span className="text-right text-neutral-400">
                      Sai số ngang vượt quá hành lang an toàn khi tiến gần độ cao bắt
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4 px-4 py-2.5">
                    <span className="font-medium text-neutral-100">Ngưỡng gió giật và góc nghiêng</span>
                    <span className="text-right text-neutral-400">
                      Gió ngang quá lớn làm bão hòa góc lái động cơ 15 độ hoặc nghiêng thân quá giới hạn
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4 px-4 py-2.5">
                    <span className="font-medium text-neutral-100">Quỹ đạo đánh lái né tháp</span>
                    <span className="text-right text-neutral-400">
                      Khi kích hoạt hủy bắt, động cơ tăng ga và bẻ lái rời xa tháp Mechazilla
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default PrinciplesModal;
