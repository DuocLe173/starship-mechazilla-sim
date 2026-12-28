import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { EffectComposer, Bloom } from '@react-three/postprocessing';
import * as THREE from 'three';
import {
  X,
  RotateCw,
  RotateCcw,
  Flame,
  Anchor,
  Layers,
  Grid,
  Cylinder,
  Crosshair,
  Satellite,
  Shield,
  Wind,
  Sparkles,
  Sliders,
} from 'lucide-react';
import type { InspectablePartId } from '../sim/types';

export interface ComponentInspectorModalProps {
  partId: InspectablePartId | null;
  onSelectPart: (id: InspectablePartId) => void;
  onClose: () => void;
}

interface PartSpec {
  id: InspectablePartId;
  name: string;
  shortTag: string;
  icon: React.FC<{ className?: string }>;
  mechLabel: string;
  formatMechReadout: (val: number) => string;
  role: string;
  specs: Array<{ label: string; value: string }>;
  principle: string;
}

const PART_SPECS: PartSpec[] = [
  {
    id: 'raptor33',
    name: 'Cụm 33 động cơ Raptor',
    shortTag: 'Tầng đẩy Super Heavy',
    icon: Flame,
    mechLabel: 'Góc lái vòi phun và công suất đốt',
    formatMechReadout: (v) => `Nghiêng ${(v * 15).toFixed(1)}° · Lực đẩy ${Math.round(v * 100)}%`,
    role: 'Tạo lực đẩy cất cánh lớn nhất lịch sử hàng không vũ trụ để đưa tổ hợp cao 121 m rời bệ phóng, đồng thời điều khiển hướng bay và hãm tốc chính xác khi quay về tháp.',
    specs: [
      { label: 'Lực đẩy mỗi động cơ', value: '250 tấn lực' },
      { label: 'Tổng lực đẩy cất cánh', value: '8.200 tấn' },
      { label: 'Bố trí cụm động cơ', value: '20 ngoài · 10 giữa · 3 tâm' },
      { label: 'Trình tự hạ cánh', value: '13 -> 5 -> 3 động cơ' },
    ],
    principle:
      '20 động cơ vòng ngoài gắn cố định để tối ưu tỷ lệ lực đẩy trên khối lượng khi cất cánh. 13 động cơ bên trong gắn khớp xoay thủy lực với biên độ 15 độ, nhận lệnh từ máy tính bay để triệt tiêu gió ngang và giữ thẳng đứng khi tiếp cận cánh tay Mechazilla.',
  },
  {
    id: 'holddown20',
    name: 'Bệ phóng và 20 ngàm kẹp',
    shortTag: 'Bệ phóng Starbase',
    icon: Anchor,
    mechLabel: 'Độ mở 20 ngàm giữ tên lửa',
    formatMechReadout: (v) => (v < 0.08 ? 'Đang khóa chặt' : `Mở ${Math.round(v * 100)}%`),
    role: 'Nâng đỡ toàn bộ khối lượng hơn 5.000 tấn của tên lửa khi nạp nhiên liệu lỏng, đồng thời neo chặt thân tầng đẩy trong những giây đầu kích hoạt 33 động cơ Raptor.',
    specs: [
      { label: 'Số lượng ngàm giữ', value: '20 ngàm thủy lực' },
      { label: 'Chiều cao mặt bệ', value: '22 m so với mặt đất' },
      { label: 'Hệ thống bảo vệ nền', value: 'Tấm thép phun nước áp suất cao' },
      { label: 'Thời điểm nhả ngàm', value: 'Khi 33 động cơ đạt lực đẩy ổn định' },
    ],
    principle:
      '20 ngàm thép bố trí đều quanh vành bệ phóng bám chặt vào các điểm chịu lực ở đuôi tầng đẩy. Chỉ khi cảm biến xác nhận áp suất buồng đốt của 33 động cơ đạt chuẩn, toàn bộ 20 ngàm mới đồng loạt rút lui trong chưa đầy 0,3 giây để tên lửa bứt khỏi bệ.',
  },
  {
    id: 'hotstage',
    name: 'Vành thoát lửa tách tầng nóng',
    shortTag: 'Khớp nối liên tầng',
    icon: Layers,
    mechLabel: 'Cường độ luồng khí tách tầng nóng',
    formatMechReadout: (v) => `Áp suất luồng khí ${Math.round(v * 100)}%`,
    role: 'Cho phép tàu Starship khai hỏa 6 động cơ Raptor ngay khi vẫn đang gắn trên đầu tầng đẩy Super Heavy, giúp duy trì gia tốc liên tục và tăng tải trọng lên quỹ đạo.',
    specs: [
      { label: 'Cấu trúc chịu lực', value: 'Khung giàn thép không gỉ hở' },
      { label: 'Động cơ khai hỏa', value: '6 động cơ Starship' },
      { label: 'Động cơ tầng đẩy giữ lại', value: '3 động cơ tâm' },
      { label: 'Tấm chắn bảo vệ', value: 'Vòm thép dẫn hướng luồng khí' },
    ],
    principle:
      'Thay vì tắt hết động cơ rồi tách tầng như tên lửa truyền thống, tầng đẩy giảm xuống còn 3 động cơ tâm trong khi tàu Starship lập tức khai hỏa. Luồng khí siêu nóng từ 6 động cơ trượt qua vòm chắn và thoát ngang qua các ô tam giác hở, bảo vệ bình nhiên liệu tầng đẩy.',
  },
  {
    id: 'gridfins',
    name: '4 cánh lưới titan Grid Fins',
    shortTag: 'Khí động tầng đẩy',
    icon: Grid,
    mechLabel: 'Góc xoay điều hướng cánh lưới',
    formatMechReadout: (v) => `Góc xoay ${Math.round((v - 0.5) * 60)}° · Lực lái ${Math.round(Math.abs(v - 0.5) * 200)}%`,
    role: 'Điều khiển hướng rơi siêu thanh và cận âm của tầng đẩy Super Heavy suốt hành trình quay về bãi phóng, đưa thân tên lửa vào đúng hành lang tiếp cận tháp Mechazilla.',
    specs: [
      { label: 'Số lượng cánh lưới', value: '4 cánh titan đúc nguyên khối' },
      { label: 'Khối lượng mỗi cánh', value: 'Khoảng 3 tấn' },
      { label: 'Truyền động xoay', value: 'Động cơ điện công suất lớn' },
      { label: 'Trạng thái lắp đặt', value: 'Mở cố định suốt chuyến bay' },
    ],
    principle:
      'Cấu trúc ô lưới dạng tổ ong cắt qua dòng khí siêu thanh mà vẫn giữ mô men bản lề nhỏ, giúp bộ truyền động xoay nhanh và chính xác. Khi tầng đẩy rơi ngược, máy tính bay phối hợp góc nghiêng từng cánh để triệt tiêu độ lệch ngang trước khi bật động cơ hãm tốc.',
  },
  {
    id: 'fueltanks',
    name: 'Bồn nhiên liệu LOX và Methane',
    shortTag: 'Kết cấu thân thép',
    icon: Cylinder,
    mechLabel: 'Mức nhiên liệu cryogenic trong bồn',
    formatMechReadout: (v) => `Methane ${Math.round(v * 100)}% · LOX ${Math.round(v * 100)}%`,
    role: 'Chứa hơn 3.400 tấn oxy lỏng và khí methane lỏng siêu lạnh cho tầng đẩy, đồng thời đóng vai trò là khung chịu lực chính của toàn bộ thân tên lửa bằng thép không gỉ 304L.',
    specs: [
      { label: 'Vật liệu vỏ bồn', value: 'Thép không gỉ 304L dày 4 mm' },
      { label: 'Nhiệt độ lưu trữ', value: 'Âm 183 °C đến âm 162 °C' },
      { label: 'Cấu trúc ngăn bồn', value: 'Vòm chung chịu áp suất chênh lệch' },
      { label: 'Hệ thống cấp nhiên liệu', value: 'Ống dẫn tâm xuyên qua bồn LOX' },
    ],
    principle:
      'Bồn methane lỏng đặt phía trên và bồn oxy lỏng đặt phía dưới, ngăn cách bởi một vòm thép chung để tiết kiệm chiều dài và khối lượng. Một đường ống dẫn tâm chạy xuyên bồn dưới cấp methane trực tiếp xuống cụm 33 động cơ, kết hợp áp suất tự điều áp từ khí nóng trích hồi.',
  },
  {
    id: 'chopsticks',
    name: 'Cánh tay gắp và chốt đỡ',
    shortTag: 'Tháp Mechazilla 146 m',
    icon: Crosshair,
    mechLabel: 'Khép cánh tay và nén giảm chấn',
    formatMechReadout: (v) => `Khép ${Math.round(v * 100)}% · Tải đỡ ${(v * 2.5).toFixed(1)} MN`,
    role: 'Thay thế hoàn toàn chân đáp nặng nề trên tên lửa bằng cặp cánh tay cơ khí gắn trên tháp, giúp bắt gọn tầng đẩy trên không và đặt lại ngay lên bệ phóng.',
    specs: [
      { label: 'Chiều cao tháp', value: '146 m' },
      { label: 'Chiều dài mỗi cánh tay', value: '36 m' },
      { label: 'Đệm hấp thụ xung lực', value: 'Ray trượt và xi lanh giảm chấn' },
      { label: 'Điểm tiếp xúc tên lửa', value: '2 chốt thép dưới cánh lưới' },
    ],
    principle:
      'Khi tầng đẩy hạ xuống tốc độ gần bằng 0 m/s giữa hai cánh tay, cụm xi lanh thủy lực khép cánh tay lại để chốt đỡ tên lửa tựa lên ray đệm. Hệ thống giảm chấn đàn hồi hấp thụ phần động năng dư, tránh truyền lực giật trực tiếp vào khung tháp.',
  },
  {
    id: 'pez_starlink',
    name: 'Khoang thả vệ tinh Starlink',
    shortTag: 'Khoang tải trọng Starship',
    icon: Satellite,
    mechLabel: 'Mở cửa khoang và đẩy vệ tinh',
    formatMechReadout: (v) =>
      v < 0.35
        ? `Mở cửa ${Math.round((v / 0.35) * 100)}%`
        : `Đẩy vệ tinh · Mở cánh pin ${Math.round(((v - 0.35) / 0.65) * 100)}%`,
    role: 'Lưu trữ hàng chục vệ tinh Starlink thế hệ mới xếp phẳng trong mũi tàu và lần lượt đẩy ra quỹ đạo Trái Đất tầm thấp mà không cần tách rời vỏ mũi tên lửa.',
    specs: [
      { label: 'Cơ chế cửa khoang', value: 'Khe trượt hẹp giữ độ cứng thân tàu' },
      { label: 'Cách xếp vệ tinh', value: 'Xếp chồng dạng tấm phẳng' },
      { label: 'Truyền dữ liệu quỹ đạo', value: 'Liên kết laser giữa các vệ tinh' },
      { label: 'Tái sử dụng thân vỏ', value: 'Đóng kín cửa trước khi tái nhập' },
    ],
    principle:
      'Cửa trượt mở một khe ngang vừa khít tiết diện từng vệ tinh để bảo toàn kết cấu chịu nhiệt của mũi tàu. Thanh đẩy cơ khí đưa từng vệ tinh ra ngoài theo chu kỳ đều đặn; khi rời xa thân tàu, hai cánh pin mặt trời tự động bung mở.',
  },
  {
    id: 'heatshield',
    name: '18.000 gạch chắn nhiệt lục giác',
    shortTag: 'Bảo vệ tái nhập khí quyển',
    icon: Shield,
    mechLabel: 'Nhiệt độ plasma bề mặt chắn nhiệt',
    formatMechReadout: (v) => `Nhiệt độ ${Math.round(25 + v * 1375).toLocaleString('vi-VN')} °C`,
    role: 'Bảo vệ lớp vỏ thép không gỉ ở mặt bụng tàu Starship trước dòng khí plasma siêu thanh khi tàu lao vào khí quyển từ vận tốc 27.000 km/h.',
    specs: [
      { label: 'Số lượng gạch gốm', value: '18.000 viên gạch lục giác' },
      { label: 'Nhiệt độ chịu đựng', value: '1.400 °C' },
      { label: 'Kiểu gắn kết', value: 'Chốt cơ khí tháo lắp nhanh' },
      { label: 'Lớp lót phụ', value: 'Chăn sợi chịu nhiệt dưới mặt gạch' },
    ],
    principle:
      'Hình dạng lục giác đồng nhất giúp phần lớn gạch có kích thước giống nhau và không tạo ra đường khe thẳng xuyên suốt chiều dài thân tàu. Giữa các viên gạch chừa khe giãn nở nhiệt nhỏ để gạch không nứt vỡ khi thân thép co giãn theo nhiệt độ.',
  },
  {
    id: 'flaps4',
    name: '4 cánh tà khí động Starship',
    shortTag: 'Lượn bụng và lật hạ cánh',
    icon: Wind,
    mechLabel: 'Góc gập 4 cánh tà khí động',
    formatMechReadout: (v) => `Góc mở ${Math.round(v * 75)}° · Hãm khí động ${Math.round(v * 100)}%`,
    role: 'Điều khiển tư thế rơi ngang như vận động viên nhảy dù qua tầng khí quyển dày, giúp tàu tiêu tán động năng mà không cần đốt nhiên liệu trước pha lật đứng.',
    specs: [
      { label: 'Bố trí cánh tà', value: '2 cánh mũi · 2 cánh đuôi' },
      { label: 'Biên độ gập mở', value: '0 đến 75 độ độc lập' },
      { label: 'Nguồn truyền động', value: 'Cụm mô tơ điện và hộp số gọn nhẹ' },
      { label: 'Bảo vệ bản lề', value: 'Tấm chắn nhiệt bọc khe khớp nối' },
    ],
    principle:
      'Khi tăng góc gập của cặp cánh trước và khép cặp cánh sau, tâm áp lực khí động dịch về phía đuôi khiến mũi tàu chúc xuống. Nhờ điều chỉnh độc lập cả 4 cánh, tàu giữ ổn định góc nghiêng, góc lăn và chủ động lật thẳng đứng đúng khoảnh khắc kích hoạt động cơ hạ cánh.',
  },
  {
    id: 'raptor_vac',
    name: 'Cụm 6 động cơ tàu Starship',
    shortTag: '3 chân không và 3 khí quyển',
    icon: Sparkles,
    mechLabel: 'Công suất đốt và góc lái 3 động cơ tâm',
    formatMechReadout: (v) => `Công suất ${Math.round(v * 100)}% · Lái tâm ${(v * 15).toFixed(1)}°`,
    role: 'Đẩy tầng trên Starship đạt vận tốc quỹ đạo sau tách tầng nóng bằng 3 động cơ chân không chuông lớn, đồng thời dùng 3 động cơ tâm để thực hiện cú lật đứng và hạ cánh chính xác.',
    specs: [
      { label: 'Động cơ chân không', value: '3 Raptor Vacuum chuông mở rộng' },
      { label: 'Động cơ khí quyển', value: '3 Raptor tâm xoay 15 độ' },
      { label: 'Xung lực riêng chân không', value: 'Khoảng 380 giây' },
      { label: 'Tỷ lệ giản nở vòi phun', value: 'Tối ưu cho môi trường không gian' },
    ],
    principle:
      'Ba động cơ chân không có miệng chuông rất rộng để khai thác tối đa độ giãn nở dòng khí trong không gian, gắn cố định nhằm giảm khối lượng. Khi hạ cánh trong khí quyển dày, chỉ 3 động cơ khí quyển ở tâm hoạt động và xoay linh hoạt để lật thân tàu về phương thẳng đứng.',
  },
];

/* -------------------------------------------------------------------------- */
/* Museum-Grade Turntable Floor & Camera Reset Controller                     */
/* -------------------------------------------------------------------------- */

const DEFAULT_CAM_POS = new THREE.Vector3(6.2, 3.8, 8.2);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0, 0, 0);

const StudioTurntable: React.FC = () => {
  const ticks = useMemo(() => Array.from({ length: 36 }, (_, i) => (i / 36) * Math.PI * 2), []);

  return (
    <group position={[0, -2.45, 0]}>
      {/* Brushed dark anodized base disc */}
      <mesh position={[0, -0.06, 0]} receiveShadow>
        <cylinderGeometry args={[3.9, 4.15, 0.12, 64]} />
        <meshStandardMaterial color="#111621" metalness={0.82} roughness={0.36} />
      </mesh>
      {/* Inner satin platter */}
      <mesh position={[0, 0.01, 0]} receiveShadow>
        <cylinderGeometry args={[3.45, 3.45, 0.04, 64]} />
        <meshStandardMaterial color="#0b0f17" metalness={0.74} roughness={0.48} />
      </mesh>
      {/* Subtle glowing perimeter accent ring */}
      <mesh position={[0, 0.035, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[3.52, 0.018, 12, 96]} />
        <meshStandardMaterial
          color="#94a3b8"
          emissive="#60a5fa"
          emissiveIntensity={0.45}
          metalness={0.9}
          roughness={0.2}
        />
      </mesh>
      {/* Inner calibration ring */}
      <mesh position={[0, 0.034, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.35, 0.008, 8, 72]} />
        <meshStandardMaterial color="#475569" metalness={0.85} roughness={0.3} />
      </mesh>
      {/* Radial degree ticks */}
      {ticks.map((angle, i) => {
        const major = i % 3 === 0;
        const r = major ? 3.22 : 3.3;
        return (
          <mesh
            key={i}
            position={[Math.cos(angle) * r, 0.036, Math.sin(angle) * r]}
            rotation={[0, -angle, 0]}
          >
            <boxGeometry args={[major ? 0.24 : 0.12, 0.006, major ? 0.028 : 0.014]} />
            <meshStandardMaterial
              color={major ? '#cbd5e1' : '#475569'}
              metalness={0.8}
              roughness={0.3}
            />
          </mesh>
        );
      })}
    </group>
  );
};

type OrbitControlsHandle = React.ComponentRef<typeof OrbitControls>;

const CameraResetRig: React.FC<{
  resetNonce: number;
  controlsRef: React.RefObject<OrbitControlsHandle | null>;
}> = ({ resetNonce, controlsRef }) => {
  const { camera } = useThree();

  useEffect(() => {
    if (resetNonce === 0) return;
    camera.position.copy(DEFAULT_CAM_POS);
    if (controlsRef.current) {
      controlsRef.current.target.copy(DEFAULT_CAM_TARGET);
      controlsRef.current.update();
    }
  }, [resetNonce, camera, controlsRef]);

  return null;
};

/* -------------------------------------------------------------------------- */
/* 10 Dedicated Interactive 3D Close-Up Sub-Models                            */
/* -------------------------------------------------------------------------- */

const Raptor33Model: React.FC<{ mechValue: number }> = ({ mechValue }) => {
  const nozzleRefs = useRef<Array<THREE.Group | null>>([]);

  const outerPositions = useMemo(() => {
    const arr: Array<[number, number]> = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      arr.push([Math.cos(a) * 2.35, Math.sin(a) * 2.35]);
    }
    return arr;
  }, []);

  const innerPositions = useMemo(() => {
    const arr: Array<[number, number]> = [];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      arr.push([Math.cos(a) * 0.56, Math.sin(a) * 0.56]);
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      arr.push([Math.cos(a) * 1.42, Math.sin(a) * 1.42]);
    }
    return arr;
  }, []);

  useFrame(({ clock }) => {
    const tiltMax = (mechValue * 15 * Math.PI) / 180;
    const t = clock.getElapsedTime();
    const rx = Math.sin(t * 1.4) * tiltMax;
    const rz = Math.cos(t * 1.4) * tiltMax;
    nozzleRefs.current.forEach((grp) => {
      if (grp) {
        grp.rotation.x = rx;
        grp.rotation.z = rz;
      }
    });
  });

  const emissiveIntensity = 0.25 + mechValue * 2.1;

  return (
    <group rotation={[Math.PI * 0.68, 0, 0]} position={[0, 0.3, 0]}>
      <mesh position={[0, 1.35, 0]}>
        <cylinderGeometry args={[2.85, 2.85, 2.1, 48, 1, true]} />
        <meshStandardMaterial
          color="#b4bcc8"
          metalness={0.88}
          roughness={0.26}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh position={[0, 0.35, 0]}>
        <cylinderGeometry args={[2.82, 2.82, 0.22, 48]} />
        <meshStandardMaterial color="#1e293b" metalness={0.78} roughness={0.5} />
      </mesh>

      {outerPositions.map(([x, z], idx) => (
        <group key={`outer-${idx}`} position={[x, 0.2, z]}>
          <mesh position={[0, -0.45, 0]}>
            <cylinderGeometry args={[0.14, 0.3, 0.9, 18, 1, true]} />
            <meshStandardMaterial
              color="#475569"
              metalness={0.86}
              roughness={0.32}
              side={THREE.DoubleSide}
            />
          </mesh>
          {mechValue > 0.15 && (
            <mesh position={[0, -0.82, 0]}>
              <coneGeometry args={[0.24, 0.9 * mechValue, 14]} />
              <meshBasicMaterial
                color="#c4b5fd"
                transparent
                opacity={0.38 * mechValue}
                toneMapped={false}
              />
            </mesh>
          )}
        </group>
      ))}

      <group>
        {innerPositions.map(([x, z], idx) => (
          <group
            key={`inner-${idx}`}
            position={[x, 0.2, z]}
            ref={(el) => {
              nozzleRefs.current[idx] = el;
            }}
          >
            <mesh>
              <sphereGeometry args={[0.16, 12, 12]} />
              <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.22} />
            </mesh>
            <mesh position={[0, -0.48, 0]}>
              <cylinderGeometry args={[0.15, 0.32, 0.96, 20, 1, true]} />
              <meshStandardMaterial
                color="#71717a"
                emissive="#a78bfa"
                emissiveIntensity={emissiveIntensity * 0.35}
                metalness={0.86}
                roughness={0.26}
                side={THREE.DoubleSide}
              />
            </mesh>
            <mesh position={[0, -0.85 - mechValue * 0.45, 0]} rotation={[Math.PI, 0, 0]}>
              <coneGeometry args={[0.26, 0.65 + mechValue * 1.4, 16]} />
              <meshBasicMaterial
                color="#ede9fe"
                transparent
                opacity={0.22 + mechValue * 0.65}
                toneMapped={false}
              />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
};

const HoldDown20Model: React.FC<{ mechValue: number }> = ({ mechValue }) => {
  const clampAngles = useMemo(
    () => Array.from({ length: 20 }, (_, i) => (i / 20) * Math.PI * 2),
    []
  );

  return (
    <group position={[0, -0.5, 0]}>
      <mesh>
        <cylinderGeometry args={[3.4, 3.65, 0.65, 48]} />
        <meshStandardMaterial color="#3f4754" metalness={0.82} roughness={0.38} />
      </mesh>
      <mesh position={[0, 0.02, 0]}>
        <cylinderGeometry args={[2.15, 2.15, 0.72, 40]} />
        <meshStandardMaterial color="#090c12" metalness={0.5} roughness={0.8} />
      </mesh>
      <mesh position={[0, -0.45, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.3, 0.14, 12, 48]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.86} roughness={0.26} />
      </mesh>
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const a = (i / 6) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.cos(a) * 3.1, -1.0, Math.sin(a) * 3.1]}>
            <cylinderGeometry args={[0.28, 0.34, 1.65, 16]} />
            <meshStandardMaterial color="#272e3a" metalness={0.75} roughness={0.45} />
          </mesh>
        );
      })}

      <mesh position={[0, 0.9 + mechValue * 1.1, 0]}>
        <cylinderGeometry args={[2.1, 2.1, 1.1, 40, 1, true]} />
        <meshStandardMaterial
          color="#e2e8f0"
          metalness={0.88}
          roughness={0.22}
          transparent
          opacity={0.44}
          side={THREE.DoubleSide}
        />
      </mesh>

      {clampAngles.map((angle, idx) => {
        const pivotOpen = mechValue * 0.92;
        return (
          <group key={idx} rotation={[0, angle, 0]}>
            <group position={[2.45, 0.36, 0]}>
              <mesh position={[0.22, 0.05, 0]}>
                <boxGeometry args={[0.52, 0.28, 0.24]} />
                <meshStandardMaterial color="#525b6a" metalness={0.82} roughness={0.35} />
              </mesh>
              <group position={[0.1, 0.14, 0]} rotation={[0, 0, -pivotOpen]}>
                <mesh position={[-0.24, 0.18, 0]}>
                  <boxGeometry args={[0.56, 0.18, 0.18]} />
                  <meshStandardMaterial
                    color={mechValue < 0.15 ? '#f8fafc' : '#94a3b8'}
                    metalness={0.86}
                    roughness={0.24}
                  />
                </mesh>
                <mesh position={[-0.48, 0.12, 0]}>
                  <boxGeometry args={[0.14, 0.24, 0.2]} />
                  <meshStandardMaterial color="#f1f5f9" metalness={0.92} roughness={0.18} />
                </mesh>
              </group>
            </group>
          </group>
        );
      })}
    </group>
  );
};

const HotStageModel: React.FC<{ mechValue: number }> = ({ mechValue }) => {
  const struts = useMemo(() => Array.from({ length: 16 }, (_, i) => (i / 16) * Math.PI * 2), []);

  return (
    <group position={[0, -0.2, 0]}>
      <mesh position={[0, -1.1, 0]}>
        <cylinderGeometry args={[2.2, 2.2, 1.3, 44]} />
        <meshStandardMaterial color="#b0b8c5" metalness={0.88} roughness={0.24} />
      </mesh>
      <mesh position={[0, -0.45, 0]}>
        <sphereGeometry args={[2.12, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.45]} />
        <meshStandardMaterial
          color="#475569"
          emissive="#f97316"
          emissiveIntensity={mechValue * 1.65}
          metalness={0.8}
          roughness={0.32}
          toneMapped={false}
        />
      </mesh>
      <mesh position={[0, 0.95, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.2, 0.11, 14, 48]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
      </mesh>
      <mesh position={[0, -0.42, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.2, 0.11, 14, 48]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
      </mesh>

      {struts.map((angle, i) => (
        <group key={i} rotation={[0, angle, 0]}>
          <mesh position={[2.18, 0.26, 0]} rotation={[0.42, 0, 0]}>
            <boxGeometry args={[0.12, 1.52, 0.12]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.86} roughness={0.26} />
          </mesh>
          <mesh position={[2.18, 0.26, 0]} rotation={[-0.42, 0, 0]}>
            <boxGeometry args={[0.12, 1.52, 0.12]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.86} roughness={0.26} />
          </mesh>
        </group>
      ))}

      <mesh position={[0, 1.8 + mechValue * 0.75, 0]}>
        <cylinderGeometry args={[2.2, 2.2, 1.3, 44, 1, true]} />
        <meshStandardMaterial
          color="#e5e7eb"
          metalness={0.88}
          roughness={0.22}
          transparent
          opacity={0.5}
          side={THREE.DoubleSide}
        />
      </mesh>

      {mechValue > 0.05 && (
        <group position={[0, 0.25, 0]}>
          <mesh>
            <cylinderGeometry args={[1.95, 2.05, 1.1, 32]} />
            <meshBasicMaterial
              color="#fb923c"
              transparent
              opacity={0.22 + mechValue * 0.48}
              toneMapped={false}
            />
          </mesh>
          {struts.map((angle, i) => (
            <group key={`vent-${i}`} rotation={[0, angle + Math.PI / 16, 0]}>
              <mesh position={[2.2 + mechValue * 1.15, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
                <coneGeometry args={[0.32, 0.9 + mechValue * 2.1, 12]} />
                <meshBasicMaterial
                  color={i % 2 === 0 ? '#fdba74' : '#c4b5fd'}
                  transparent
                  opacity={0.35 + mechValue * 0.5}
                  toneMapped={false}
                />
              </mesh>
            </group>
          ))}
        </group>
      )}
    </group>
  );
};

const GridFinsModel: React.FC<{ mechValue: number }> = ({ mechValue }) => {
  const finAngles = [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2];
  const deflect = (mechValue - 0.5) * ((60 * Math.PI) / 180);
  const latticeBars = [-0.62, -0.31, 0, 0.31, 0.62];

  return (
    <group position={[0, -0.1, 0]}>
      {/* Upper Super Heavy stainless ring */}
      <mesh>
        <cylinderGeometry args={[1.42, 1.42, 3.0, 44]} />
        <meshStandardMaterial color="#b4bcc8" metalness={0.88} roughness={0.24} />
      </mesh>
      {/* Top chamfer collar */}
      <mesh position={[0, 1.48, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.42, 0.06, 12, 48]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.2} />
      </mesh>

      {/* 4 Titanium Waffle-Lattice Grid Fins */}
      {finAngles.map((ang, idx) => {
        const sign = idx % 2 === 0 ? 1 : -1;
        return (
          <group key={idx} rotation={[0, ang, 0]}>
            {/* Actuator fairing pod */}
            <mesh position={[1.46, 0.35, 0]}>
              <boxGeometry args={[0.36, 0.95, 0.44]} />
              <meshStandardMaterial color="#334155" metalness={0.82} roughness={0.36} />
            </mesh>
            {/* Rotating shaft + Titanium waffle grid fin */}
            <group position={[1.66, 0.4, 0]} rotation={[deflect * sign, 0, 0]}>
              <mesh rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.11, 0.11, 0.52, 16]} />
                <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.18} />
              </mesh>
              <group position={[1.12, 0, 0]}>
                {/* Outer titanium frame */}
                <mesh position={[0, 0, 0.78]}>
                  <boxGeometry args={[1.85, 0.24, 0.08]} />
                  <meshStandardMaterial color="#78716c" metalness={0.86} roughness={0.34} />
                </mesh>
                <mesh position={[0, 0, -0.78]}>
                  <boxGeometry args={[1.85, 0.24, 0.08]} />
                  <meshStandardMaterial color="#78716c" metalness={0.86} roughness={0.34} />
                </mesh>
                <mesh position={[0.92, 0, 0]}>
                  <boxGeometry args={[0.08, 0.24, 1.64]} />
                  <meshStandardMaterial color="#78716c" metalness={0.86} roughness={0.34} />
                </mesh>
                <mesh position={[-0.92, 0, 0]}>
                  <boxGeometry args={[0.08, 0.24, 1.64]} />
                  <meshStandardMaterial color="#78716c" metalness={0.86} roughness={0.34} />
                </mesh>
                {/* Internal waffle ribs */}
                {latticeBars.map((pos, bIdx) => (
                  <React.Fragment key={bIdx}>
                    <mesh position={[pos * 1.18, 0, 0]}>
                      <boxGeometry args={[0.045, 0.22, 1.54]} />
                      <meshStandardMaterial color="#a8a29e" metalness={0.84} roughness={0.38} />
                    </mesh>
                    <mesh position={[0, 0, pos * 1.05]}>
                      <boxGeometry args={[1.8, 0.22, 0.045]} />
                      <meshStandardMaterial color="#a8a29e" metalness={0.84} roughness={0.38} />
                    </mesh>
                  </React.Fragment>
                ))}
              </group>
            </group>
          </group>
        );
      })}
    </group>
  );
};

const FuelTanksModel: React.FC<{ mechValue: number }> = ({ mechValue }) => {
  const level = Math.max(0.08, mechValue);
  const ch4Height = 1.65 * level;
  const loxHeight = 1.95 * level;

  return (
    <group position={[0, -0.1, 0]}>
      {/* Cutaway 304L stainless steel hull */}
      <mesh>
        <cylinderGeometry args={[1.65, 1.65, 4.4, 48, 1, true, Math.PI * 0.25, Math.PI * 1.5]} />
        <meshStandardMaterial
          color="#cbd5e1"
          metalness={0.9}
          roughness={0.22}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* Ring stiffeners */}
      {[-1.8, -0.9, 0.1, 1.1, 1.95].map((yPos, i) => (
        <mesh key={i} position={[0, yPos, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[1.66, 0.035, 10, 48]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.28} />
        </mesh>
      ))}

      {/* Upper Dome */}
      <mesh position={[0, 2.0, 0]}>
        <sphereGeometry args={[1.56, 36, 18, 0, Math.PI * 2, 0, Math.PI * 0.45]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.85} roughness={0.28} side={THREE.DoubleSide} />
      </mesh>

      {/* Common Bulkhead Dome separating CH4 & LOX */}
      <mesh position={[0, 0.05, 0]}>
        <sphereGeometry args={[1.56, 36, 18, 0, Math.PI * 2, 0, Math.PI * 0.45]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.88} roughness={0.24} side={THREE.DoubleSide} />
      </mesh>

      {/* Lower Dome */}
      <mesh position={[0, -2.05, 0]} rotation={[Math.PI, 0, 0]}>
        <sphereGeometry args={[1.56, 36, 18, 0, Math.PI * 2, 0, Math.PI * 0.42]} />
        <meshStandardMaterial color="#64748b" metalness={0.84} roughness={0.32} side={THREE.DoubleSide} />
      </mesh>

      {/* Upper Liquid Methane (CH4) Tank Volume */}
      <mesh position={[0, 0.35 + ch4Height / 2, 0]}>
        <cylinderGeometry args={[1.48, 1.48, ch4Height, 36]} />
        <meshStandardMaterial
          color="#a855f7"
          emissive="#7e22ce"
          emissiveIntensity={0.45}
          transparent
          opacity={0.55}
          roughness={0.18}
        />
      </mesh>

      {/* Lower Liquid Oxygen (LOX) Tank Volume */}
      <mesh position={[0, -1.95 + loxHeight / 2, 0]}>
        <cylinderGeometry args={[1.48, 1.48, loxHeight, 36]} />
        <meshStandardMaterial
          color="#38bdf8"
          emissive="#0284c7"
          emissiveIntensity={0.48}
          transparent
          opacity={0.58}
          roughness={0.16}
        />
      </mesh>

      {/* Central CH4 Transfer Downcomer Pipe */}
      <mesh position={[0, -0.75, 0]}>
        <cylinderGeometry args={[0.18, 0.18, 2.7, 20]} />
        <meshStandardMaterial color="#f1f5f9" metalness={0.92} roughness={0.18} />
      </mesh>

      {/* Autogenous pressurization side manifold */}
      <mesh position={[-1.22, 0.1, 0.88]}>
        <cylinderGeometry args={[0.06, 0.06, 3.7, 12]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
      </mesh>
    </group>
  );
};

const ChopsticksModel: React.FC<{ mechValue: number }> = ({ mechValue }) => {
  const clampFactor = Math.min(1, mechValue / 0.65);
  const loadFactor = Math.max(0, (mechValue - 0.65) / 0.35);
  const armAngle = (1 - clampFactor) * 0.28;
  const cushionDrop = loadFactor * 0.22;

  return (
    <group position={[-1.3, -0.3, 0]}>
      <mesh position={[-1.4, 0.2, 0]}>
        <boxGeometry args={[1.1, 4.1, 1.2]} />
        <meshStandardMaterial color="#272e3a" metalness={0.78} roughness={0.45} />
      </mesh>
      <mesh position={[-0.75, 0.2 - cushionDrop * 0.4, 0]}>
        <boxGeometry args={[0.7, 1.45, 1.85]} />
        <meshStandardMaterial color="#525b6a" metalness={0.82} roughness={0.34} />
      </mesh>

      {[-1, 1].map((side) => (
        <group
          key={side}
          position={[-0.45, 0.2 - cushionDrop * 0.4, side * 0.78]}
          rotation={[0, -side * armAngle, 0]}
        >
          <mesh position={[2.3, 0.22, 0]}>
            <boxGeometry args={[4.8, 0.14, 0.22]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.86} roughness={0.26} />
          </mesh>
          <mesh position={[2.3, -0.22, 0]}>
            <boxGeometry args={[4.8, 0.14, 0.22]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.86} roughness={0.28} />
          </mesh>
          {[0.5, 1.3, 2.1, 2.9, 3.7, 4.3].map((xPos, i) => (
            <mesh
              key={i}
              position={[xPos, 0, 0]}
              rotation={[0, 0, i % 2 === 0 ? 0.65 : -0.65]}
            >
              <boxGeometry args={[0.09, 0.56, 0.14]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.82} roughness={0.32} />
            </mesh>
          ))}
          <mesh position={[2.45, 0.34 - cushionDrop * 0.6, -side * 0.1]}>
            <boxGeometry args={[3.4, 0.14, 0.16]} />
            <meshStandardMaterial
              color={loadFactor > 0.1 ? '#34d399' : '#3f4754'}
              emissive={loadFactor > 0.1 ? '#10b981' : '#000000'}
              emissiveIntensity={loadFactor > 0.1 ? 0.65 : 0}
              metalness={0.4}
              roughness={0.65}
            />
          </mesh>
          <mesh position={[0.6, -0.5, -side * 0.18]} rotation={[0, 0, 0.45]}>
            <cylinderGeometry args={[0.07, 0.07, 1.2, 12]} />
            <meshStandardMaterial color="#f8fafc" metalness={0.92} roughness={0.18} />
          </mesh>
        </group>
      ))}

      <group position={[2.1, 0.72 - clampFactor * 0.18 - cushionDrop, 0]}>
        <mesh>
          <cylinderGeometry args={[0.72, 0.72, 1.8, 32]} />
          <meshStandardMaterial
            color="#e5e7eb"
            metalness={0.88}
            roughness={0.22}
            transparent
            opacity={0.78}
          />
        </mesh>
        {[-1, 1].map((side) => (
          <mesh key={side} position={[0, -0.15, side * 0.85]}>
            <boxGeometry args={[0.32, 0.24, 0.42]} />
            <meshStandardMaterial color="#ffffff" metalness={0.92} roughness={0.16} />
          </mesh>
        ))}
      </group>
    </group>
  );
};

const PezStarlinkModel: React.FC<{ mechValue: number }> = ({ mechValue }) => {
  const doorOpen = Math.min(1, mechValue / 0.35);
  const ejectT = Math.max(0, Math.min(1, (mechValue - 0.25) / 0.45));
  const wingOpen = Math.max(0, (mechValue - 0.55) / 0.45);

  return (
    <group position={[-0.6, 0, 0]}>
      <mesh>
        <cylinderGeometry args={[1.85, 1.85, 3.8, 40, 1, true, Math.PI * 0.35, Math.PI * 1.55]} />
        <meshStandardMaterial
          color="#cbd5e1"
          metalness={0.88}
          roughness={0.22}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh position={[0, 1.9, 0]}>
        <cylinderGeometry args={[1.85, 1.85, 0.12, 40]} />
        <meshStandardMaterial color="#475569" metalness={0.8} roughness={0.38} />
      </mesh>
      <mesh position={[0, -1.9, 0]}>
        <cylinderGeometry args={[1.85, 1.85, 0.12, 40]} />
        <meshStandardMaterial color="#475569" metalness={0.8} roughness={0.38} />
      </mesh>

      <mesh position={[1.82, 0.65 + doorOpen * 0.72, 0]}>
        <boxGeometry args={[0.1, 0.72, 1.85]} />
        <meshStandardMaterial color="#f8fafc" metalness={0.9} roughness={0.2} />
      </mesh>

      {[0, 1, 2, 3, 4].map((idx) => (
        <mesh key={idx} position={[0, -1.15 + idx * 0.34, 0]}>
          <boxGeometry args={[1.95, 0.12, 1.35]} />
          <meshStandardMaterial color="#334155" metalness={0.76} roughness={0.34} />
        </mesh>
      ))}

      <group position={[ejectT * 3.1, 0.65, 0]}>
        <mesh>
          <boxGeometry args={[1.3, 0.1, 0.88]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.86} roughness={0.24} />
        </mesh>
        {[-1, 1].map((side) => (
          <group
            key={side}
            position={[0, 0, side * 0.44]}
            rotation={[(1 - wingOpen) * side * (Math.PI * 0.48), 0, 0]}
          >
            <mesh position={[0, 0, side * (0.65 * (0.2 + 0.8 * wingOpen))]}>
              <boxGeometry args={[1.22, 0.04, 1.25 * (0.2 + 0.8 * wingOpen)]} />
              <meshStandardMaterial
                color="#2563eb"
                emissive="#3b82f6"
                emissiveIntensity={0.45}
                metalness={0.62}
                roughness={0.2}
              />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
};

const HeatShieldModel: React.FC<{ mechValue: number }> = ({ mechValue }) => {
  const tiles = useMemo(() => {
    const list: Array<{ x: number; y: number; z: number; rotY: number }> = [];
    const rows = 9;
    const cols = 8;
    const radius = 2.45;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const y = -1.6 + r * 0.4;
        const offset = (r % 2) * 0.095;
        const theta = -0.72 + c * 0.2 + offset;
        list.push({
          x: Math.sin(theta) * radius,
          y,
          z: Math.cos(theta) * radius - 2.0,
          rotY: theta,
        });
      }
    }
    return list;
  }, []);

  const heatColor = useMemo(() => {
    const c = new THREE.Color('#18181b');
    const hot = new THREE.Color('#f97316');
    const plasma = new THREE.Color('#e879f9');
    if (mechValue < 0.7) {
      c.lerp(hot, mechValue / 0.7);
    } else {
      c.copy(hot).lerp(plasma, (mechValue - 0.7) / 0.3);
    }
    return c;
  }, [mechValue]);

  return (
    <group position={[0, 0, 0]}>
      <mesh position={[0, 0, -2.0]}>
        <cylinderGeometry args={[2.38, 2.38, 3.8, 40, 1, true, -0.88, 1.76]} />
        <meshStandardMaterial
          color="#cbd5e1"
          metalness={0.9}
          roughness={0.22}
          side={THREE.DoubleSide}
        />
      </mesh>
      {tiles.map((tile, idx) => (
        <mesh
          key={idx}
          position={[tile.x, tile.y, tile.z]}
          rotation={[Math.PI / 2, 0, -tile.rotY]}
        >
          <cylinderGeometry args={[0.21, 0.21, 0.08, 6]} />
          <meshStandardMaterial
            color="#18181b"
            emissive={heatColor}
            emissiveIntensity={mechValue * 2.1}
            metalness={0.25}
            roughness={0.78}
            toneMapped={false}
          />
        </mesh>
      ))}
    </group>
  );
};

const Flaps4Model: React.FC<{ mechValue: number }> = ({ mechValue }) => {
  const flapRad = (mechValue * 75 * Math.PI) / 180;

  return (
    <group rotation={[0, 0, Math.PI * 0.15]} position={[0, -0.1, 0]}>
      {/* Starship cylindrical body */}
      <mesh position={[0, -0.35, 0]}>
        <cylinderGeometry args={[0.82, 0.82, 3.1, 40]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.22} />
      </mesh>
      {/* Ogive nosecone */}
      <mesh position={[0, 1.95, 0]}>
        <coneGeometry args={[0.82, 1.5, 40]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
      </mesh>
      {/* Black belly heatshield strip */}
      <mesh position={[0, -0.35, 0.02]}>
        <cylinderGeometry args={[0.835, 0.835, 3.08, 32, 1, true, -Math.PI * 0.45, Math.PI * 0.9]} />
        <meshStandardMaterial color="#18181b" metalness={0.3} roughness={0.75} />
      </mesh>

      {/* 2 Forward Flaps */}
      {[-1, 1].map((side) => (
        <group
          key={`fwd-${side}`}
          position={[side * 0.72, 1.55, 0]}
          rotation={[0, -side * flapRad, 0]}
        >
          <mesh position={[side * 0.45, 0, 0]}>
            <boxGeometry args={[0.92, 0.88, 0.08]} />
            <meshStandardMaterial color="#334155" metalness={0.72} roughness={0.34} />
          </mesh>
          <mesh>
            <cylinderGeometry args={[0.06, 0.06, 0.92, 12]} />
            <meshStandardMaterial color="#f1f5f9" metalness={0.92} roughness={0.18} />
          </mesh>
        </group>
      ))}

      {/* 2 Aft Flaps */}
      {[-1, 1].map((side) => (
        <group
          key={`aft-${side}`}
          position={[side * 0.82, -1.15, 0]}
          rotation={[0, -side * flapRad, 0]}
        >
          <mesh position={[side * 0.68, 0, 0]}>
            <boxGeometry args={[1.38, 1.48, 0.1]} />
            <meshStandardMaterial color="#272e3a" metalness={0.75} roughness={0.32} />
          </mesh>
          <mesh>
            <cylinderGeometry args={[0.08, 0.08, 1.52, 12]} />
            <meshStandardMaterial color="#f1f5f9" metalness={0.92} roughness={0.18} />
          </mesh>
        </group>
      ))}
    </group>
  );
};

const RaptorVacModel: React.FC<{ mechValue: number }> = ({ mechValue }) => {
  const centerRefs = useRef<Array<THREE.Group | null>>([]);

  const rvacPositions = useMemo(
    () =>
      [0, 1, 2].map((i) => {
        const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
        return [Math.cos(a) * 1.42, Math.sin(a) * 1.42] as [number, number];
      }),
    []
  );

  const slPositions = useMemo(
    () =>
      [0, 1, 2].map((i) => {
        const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
        return [Math.cos(a) * 0.54, Math.sin(a) * 0.54] as [number, number];
      }),
    []
  );

  useFrame(({ clock }) => {
    const tilt = (mechValue * 15 * Math.PI) / 180;
    const t = clock.getElapsedTime();
    const rx = Math.sin(t * 1.6) * tilt;
    const rz = Math.cos(t * 1.6) * tilt;
    centerRefs.current.forEach((grp) => {
      if (grp) {
        grp.rotation.x = rx;
        grp.rotation.z = rz;
      }
    });
  });

  return (
    <group rotation={[Math.PI * 0.68, 0, 0]} position={[0, 0.35, 0]}>
      {/* Starship Aft Skirt */}
      <mesh position={[0, 1.25, 0]}>
        <cylinderGeometry args={[2.55, 2.55, 2.0, 48, 1, true]} />
        <meshStandardMaterial
          color="#cbd5e1"
          metalness={0.9}
          roughness={0.22}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh position={[0, 0.3, 0]}>
        <cylinderGeometry args={[2.52, 2.52, 0.2, 48]} />
        <meshStandardMaterial color="#1e293b" metalness={0.78} roughness={0.48} />
      </mesh>

      {/* 3 Outer Huge Raptor Vacuum Bells */}
      {rvacPositions.map(([x, z], idx) => (
        <group key={`rvac-${idx}`} position={[x, 0.2, z]}>
          <mesh position={[0, -0.78, 0]}>
            <cylinderGeometry args={[0.24, 0.78, 1.56, 28, 1, true]} />
            <meshStandardMaterial
              color="#94a3b8"
              emissive="#818cf8"
              emissiveIntensity={mechValue * 0.45}
              metalness={0.9}
              roughness={0.22}
              side={THREE.DoubleSide}
            />
          </mesh>
          {mechValue > 0.08 && (
            <mesh position={[0, -1.65 - mechValue * 0.55, 0]} rotation={[Math.PI, 0, 0]}>
              <coneGeometry args={[0.68, 1.1 + mechValue * 1.8, 22]} />
              <meshBasicMaterial
                color="#a5b4fc"
                transparent
                opacity={0.2 + mechValue * 0.5}
                toneMapped={false}
              />
            </mesh>
          )}
        </group>
      ))}

      {/* 3 Inner Gimballed Sea-Level Raptors */}
      {slPositions.map(([x, z], idx) => (
        <group
          key={`sl-${idx}`}
          position={[x, 0.2, z]}
          ref={(el) => {
            centerRefs.current[idx] = el;
          }}
        >
          <mesh>
            <sphereGeometry args={[0.17, 14, 14]} />
            <meshStandardMaterial color="#f1f5f9" metalness={0.92} roughness={0.2} />
          </mesh>
          <mesh position={[0, -0.5, 0]}>
            <cylinderGeometry args={[0.15, 0.34, 1.0, 22, 1, true]} />
            <meshStandardMaterial
              color="#64748b"
              emissive="#c084fc"
              emissiveIntensity={mechValue * 0.75}
              metalness={0.86}
              roughness={0.26}
              side={THREE.DoubleSide}
            />
          </mesh>
          {mechValue > 0.05 && (
            <mesh position={[0, -1.05 - mechValue * 0.4, 0]} rotation={[Math.PI, 0, 0]}>
              <coneGeometry args={[0.28, 0.8 + mechValue * 1.5, 18]} />
              <meshBasicMaterial
                color="#f5d0fe"
                transparent
                opacity={0.25 + mechValue * 0.62}
                toneMapped={false}
              />
            </mesh>
          )}
        </group>
      ))}
    </group>
  );
};

/* -------------------------------------------------------------------------- */
/* Main 10-Part Museum-Grade 3D Aerospace Studio Modal                        */
/* -------------------------------------------------------------------------- */

export const ComponentInspectorModal: React.FC<ComponentInspectorModalProps> = ({
  partId,
  onSelectPart,
  onClose,
}) => {
  const [mechValue, setMechValue] = useState(0.5);
  const [autoRotate, setAutoRotate] = useState(true);
  const [resetNonce, setResetNonce] = useState(0);
  const controlsRef = useRef<OrbitControlsHandle | null>(null);

  useEffect(() => {
    if (!partId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [partId, onClose]);

  if (!partId) return null;

  const activeSpec = PART_SPECS.find((p) => p.id === partId) ?? PART_SPECS[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-3 backdrop-blur-md sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Khảo sát cấu tạo 3D tên lửa Starship"
      onClick={onClose}
    >
      <div
        className="flex h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-white/14 bg-[#080c14]/96 shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_28px_80px_rgba(0,0,0,0.75)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Studio Header */}
        <div className="flex h-13 shrink-0 items-center justify-between border-b border-white/12 px-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="font-display text-sm font-semibold tracking-[0.12em] text-white">
              CẤU TẠO 3D STARSHIP
            </span>
            <span className="h-3.5 w-px bg-white/16" aria-hidden="true" />
            <span className="truncate text-xs font-medium text-neutral-300">
              {activeSpec.name}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ cấu tạo 3D"
            className="pill-btn h-8 w-8 p-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3-Column Studio Layout */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Left Sidebar: 10 Selectable Subsystem Pills */}
          <aside className="flex shrink-0 flex-row gap-1.5 overflow-x-auto border-b border-white/10 p-3 md:w-64 md:flex-col md:overflow-y-auto md:border-r md:border-b-0">
            {PART_SPECS.map((part, index) => {
              const Icon = part.icon;
              const selected = part.id === activeSpec.id;
              return (
                <button
                  key={part.id}
                  type="button"
                  onClick={() => onSelectPart(part.id)}
                  className={`flex shrink-0 items-center gap-2.5 rounded-2xl border px-3 py-2 text-left transition-all duration-200 ease-out active:scale-[0.97] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60 md:w-full ${
                    selected
                      ? 'border-white/95 bg-white text-neutral-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_4px_18px_rgba(255,255,255,0.18)]'
                      : 'border-white/10 bg-white/[0.03] text-neutral-200 hover:-translate-y-[0.5px] hover:border-white/24 hover:bg-white/[0.08]'
                  }`}
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                      selected
                        ? 'bg-neutral-950 text-white'
                        : 'border border-white/12 bg-white/[0.06] text-neutral-300'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs leading-snug font-semibold">
                      {part.name}
                    </div>
                    <div
                      className={`mt-0.5 flex items-center gap-1.5 text-[10px] ${
                        selected ? 'text-neutral-600' : 'text-neutral-400'
                      }`}
                    >
                      <span className="font-mono-tech opacity-75">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="truncate">{part.shortTag}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Center Museum-Grade 3D Studio Viewport */}
          <div
            className="relative flex min-h-[300px] min-w-0 flex-1 flex-col"
            style={{
              background: 'radial-gradient(circle at 50% 45%, #161d29 0%, #070a10 72%)',
            }}
          >
            <div className="h-full w-full">
              <Canvas
                camera={{ fov: 38, position: [6.2, 3.8, 8.2] }}
                dpr={[1, 2]}
                gl={{ alpha: true, antialias: true }}
              >
                {/* 3-Point Aerospace Studio Lighting */}
                <ambientLight intensity={0.35} />
                <hemisphereLight args={['#e2e8f0', '#0f172a', 0.72]} />
                <directionalLight position={[8, 11, 7]} intensity={2.0} color="#fffaf0" />
                <directionalLight position={[-8, 5, -7]} intensity={0.95} color="#93c5fd" />
                <directionalLight position={[0, -5, 6]} intensity={0.45} color="#cbd5e1" />

                <OrbitControls
                  ref={controlsRef}
                  enableDamping
                  dampingFactor={0.07}
                  autoRotate={autoRotate}
                  autoRotateSpeed={1.35}
                  minDistance={3.4}
                  maxDistance={15}
                />

                <CameraResetRig resetNonce={resetNonce} controlsRef={controlsRef} />

                <StudioTurntable />

                {activeSpec.id === 'raptor33' && <Raptor33Model mechValue={mechValue} />}
                {activeSpec.id === 'holddown20' && <HoldDown20Model mechValue={mechValue} />}
                {activeSpec.id === 'hotstage' && <HotStageModel mechValue={mechValue} />}
                {activeSpec.id === 'gridfins' && <GridFinsModel mechValue={mechValue} />}
                {activeSpec.id === 'fueltanks' && <FuelTanksModel mechValue={mechValue} />}
                {activeSpec.id === 'chopsticks' && <ChopsticksModel mechValue={mechValue} />}
                {activeSpec.id === 'pez_starlink' && <PezStarlinkModel mechValue={mechValue} />}
                {activeSpec.id === 'heatshield' && <HeatShieldModel mechValue={mechValue} />}
                {activeSpec.id === 'flaps4' && <Flaps4Model mechValue={mechValue} />}
                {activeSpec.id === 'raptor_vac' && <RaptorVacModel mechValue={mechValue} />}

                <EffectComposer multisampling={4}>
                  <Bloom mipmapBlur luminanceThreshold={1.05} intensity={0.45} />
                </EffectComposer>
              </Canvas>
            </div>

            {/* Floating Bottom Glass Pill Dock */}
            <div className="pointer-events-none absolute right-4 bottom-4 left-4 flex justify-center">
              <div className="pointer-events-auto flex w-full max-w-lg flex-col gap-2.5 rounded-3xl border border-white/14 bg-neutral-950/76 px-4 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-xl">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-neutral-200">
                    <Sliders className="h-3.5 w-3.5 text-neutral-400" />
                    <span>Thử cơ chế</span>
                  </div>
                  <span className="font-mono-tech text-[11px] font-medium text-white tabular-nums">
                    {activeSpec.formatMechReadout(mechValue)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="range"
                    aria-label={activeSpec.mechLabel}
                    min={0}
                    max={1}
                    step={0.01}
                    value={mechValue}
                    onChange={(e) => setMechValue(parseFloat(e.target.value))}
                    className="h-1.5 min-w-[140px] flex-1 cursor-pointer"
                  />

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAutoRotate((v) => !v)}
                      aria-pressed={autoRotate}
                      className={`${autoRotate ? 'pill-btn-active' : 'pill-btn'} h-7 px-3 text-[11px] font-medium`}
                    >
                      <RotateCw className="h-3 w-3" />
                      <span>Tự xoay</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setResetNonce((n) => n + 1)}
                      title="Đặt lại góc nhìn mặc định"
                      className="pill-btn h-7 px-3 text-[11px] font-medium"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Đặt lại góc nhìn</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Technical Spec Sheet */}
          <aside className="flex shrink-0 flex-col gap-4 overflow-y-auto border-t border-white/10 bg-white/[0.015] p-5 md:w-76 md:border-t-0 md:border-l">
            <div>
              <h3 className="text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                Vai trò trong nhiệm vụ
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-neutral-200">
                {activeSpec.role}
              </p>
            </div>

            <div className="border-t border-white/10 pt-4">
              <h3 className="text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                Thông số kỹ thuật
              </h3>
              <dl className="mt-2.5 space-y-2">
                {activeSpec.specs.map((item) => (
                  <div
                    key={item.label}
                    className="flex flex-col rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2"
                  >
                    <dt className="text-[10px] text-neutral-400">{item.label}</dt>
                    <dd className="font-mono-tech mt-0.5 text-xs font-semibold text-white tabular-nums">
                      {item.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="border-t border-white/10 pt-4">
              <h3 className="text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                Nguyên lý vận hành
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-neutral-300">
                {activeSpec.principle}
              </p>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
};

export default ComponentInspectorModal;
