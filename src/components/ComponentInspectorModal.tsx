import React, {
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  ContactShadows,
  Environment,
  Html,
  OrbitControls,
} from '@react-three/drei';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  getRealPBRTextures,
  getSolarArrayTextures,
} from '../scene/pbrTextures';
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
  Box,
  ScanEye,
  Grid3x3,
  Expand,
  MapPin,
  Upload,
  ArrowLeft,
  Loader2,
  Columns2,
  Maximize2,
  Gauge,
  Droplets,
  Cable,
  Cog,
  Cpu,
  Radio,
} from 'lucide-react';
import type { InspectablePartId } from '../sim/types';

export interface ComponentInspectorModalProps {
  partId: InspectablePartId | null;
  isSplitMode?: boolean;
  onToggleSplitMode?: () => void;
  onSelectPart: (id: InspectablePartId) => void;
  onClose: () => void;
}

type RenderMode = 'solid' | 'xray' | 'wireframe';
type PartCategory = 'booster' | 'ship' | 'stage0';

const PART_CATEGORIES: Array<{
  id: 'all' | PartCategory;
  label: string;
}> = [
  { id: 'all', label: 'Tất cả (16)' },
  { id: 'booster', label: 'Tầng đẩy' },
  { id: 'ship', label: 'Tàu Starship' },
  { id: 'stage0', label: 'Tháp Stage 0' },
];

interface HotspotItem {
  id: string;
  num: number;
  position: [number, number, number];
  title: string;
  detail: string;
}

interface PartSpec {
  id: InspectablePartId;
  category: PartCategory;
  name: string;
  shortTag: string;
  icon: React.FC<{ className?: string }>;
  mechLabel: string;
  formatMechReadout: (val: number) => string;
  role: string;
  specs: Array<{ label: string; value: string }>;
  principle: string;
  hotspots: HotspotItem[];
}

const PART_SPECS: PartSpec[] = [
  {
    id: 'raptor33',
    category: 'booster',
    name: 'Cụm 33 động cơ Raptor',
    shortTag: 'Tầng đẩy Super Heavy',
    icon: Flame,
    mechLabel: 'Góc lái vòi phun và công suất đốt',
    formatMechReadout: (v) =>
      `Nghiêng ${(v * 15).toFixed(1)}° · Lực đẩy ${Math.round(v * 100)}%`,
    role: 'Tạo tổng lực đẩy 8.200 tấn lực khi cất cánh, điều khiển véc tơ lực đẩy và hãm tốc tầng đẩy trong pha hồi quyển về tháp.',
    specs: [
      { label: 'Lực đẩy mỗi động cơ', value: '250 tấn lực' },
      { label: 'Tổng lực đẩy cất cánh', value: '8.200 tấn' },
      { label: 'Bố trí cụm động cơ', value: '20 ngoài · 10 giữa · 3 tâm' },
      { label: 'Trình tự hạ cánh', value: '13 -> 5 -> 3 động cơ' },
    ],
    principle:
      '20 động cơ vòng ngoài lắp cố định để giảm khối lượng cơ cấu xoay và tăng lực đẩy cất cánh. 13 động cơ bên trong điều khiển véc tơ qua bộ truyền động điện biên độ 15 độ để bù nhiễu gió ngang và cân bằng trục đứng khi tiếp cận tháp.',
    hotspots: [
      {
        id: 'r33-1',
        num: 1,
        position: [2.35, 0.25, 0.6],
        title: 'Vòng 20 động cơ cố định',
        detail:
          'Gắn trực tiếp vào khung chịu lực vòng ngoài, cung cấp lực đẩy chủ lực lúc rời bệ phóng.',
      },
      {
        id: 'r33-2',
        num: 2,
        position: [0.2, 0.45, 0.95],
        title: '13 động cơ xoay bằng bộ truyền động điện',
        detail:
          'Gồm 10 động cơ vòng giữa và 3 động cơ tâm xoay 15 độ để điều khiển tư thế và hãm tốc.',
      },
      {
        id: 'r33-3',
        num: 3,
        position: [-2.1, 1.35, -0.8],
        title: 'Váy chắn nhiệt đuôi tầng đẩy',
        detail:
          'Vỏ thép không gỉ bao quanh cụm động cơ, che chắn đường ống và cáp điều khiển khỏi bức xạ nhiệt.',
      },
    ],
  },
  {
    id: 'holddown20',
    category: 'stage0',
    name: 'Bệ phóng và 20 ngàm kẹp',
    shortTag: 'Bệ phóng Starbase',
    icon: Anchor,
    mechLabel: 'Độ mở 20 ngàm giữ tên lửa',
    formatMechReadout: (v) =>
      v < 0.08 ? 'Đang khóa chặt' : `Mở ${Math.round(v * 100)}%`,
    role: 'Chịu tải trọng tổ hợp trên 5.000 tấn trong giai đoạn nạp nhiên liệu và neo giữ tầng đẩy khi kích hoạt cụm 33 động cơ Raptor.',
    specs: [
      { label: 'Số lượng ngàm giữ', value: '20 ngàm thủy lực' },
      { label: 'Chiều cao mặt bệ', value: '22 m so với mặt đất' },
      { label: 'Hệ thống bảo vệ nền', value: 'Tấm thép phun nước áp suất cao' },
      { label: 'Thời điểm nhả ngàm', value: 'Áp suất 33 động cơ đạt ngưỡng' },
    ],
    principle:
      '20 ngàm thủy lực phân bố đều quanh vành bệ khóa chặt vào các điểm chịu lực ở đuôi tầng đẩy. Khi cảm biến xác nhận áp suất buồng đốt 33 động cơ đạt ngưỡng danh định, toàn bộ ngàm đồng loạt rút mở dưới 0,3 giây.',
    hotspots: [
      {
        id: 'hd-1',
        num: 1,
        position: [2.4, 0.15, 0.2],
        title: '20 ngàm giữ thủy lực',
        detail:
          'Khóa chặt vành đuôi tầng đẩy khi đánh lửa và đồng loạt mở ra dưới 0,3 giây khi cất cánh.',
      },
      {
        id: 'hd-2',
        num: 2,
        position: [0, -0.85, 2.25],
        title: 'Vành dẫn nước làm mát',
        detail:
          'Phun màng nước áp suất cao triệt tiêu sóng xung kích âm thanh và bảo vệ nền bê tông.',
      },
      {
        id: 'hd-3',
        num: 3,
        position: [-2.6, -1.3, 1.4],
        title: '6 trụ chống thép chịu lực',
        detail:
          'Nâng mặt bệ lên cao 22 m, tạo khoảng thoáng dẫn dòng khí xả từ cụm 33 động cơ.',
      },
    ],
  },
  {
    id: 'hotstage',
    category: 'booster',
    name: 'Vành thoát lửa tách tầng nóng',
    shortTag: 'Khớp nối liên tầng',
    icon: Layers,
    mechLabel: 'Cường độ luồng khí tách tầng nóng',
    formatMechReadout: (v) => `Áp suất luồng khí ${Math.round(v * 100)}%`,
    role: 'Cho phép tầng trên Starship khai hỏa 6 động cơ Raptor trước khi tách rời tầng đẩy, duy trì gia tốc dương liên tục và tăng tải trọng quỹ đạo.',
    specs: [
      { label: 'Cấu trúc chịu lực', value: 'Khung giàn thép không gỉ hở' },
      { label: 'Động cơ khai hỏa', value: '6 động cơ Starship' },
      { label: 'Động cơ tầng đẩy giữ lại', value: '3 động cơ tâm' },
      { label: 'Tấm chắn bảo vệ', value: 'Vòm thép dẫn hướng luồng khí' },
    ],
    principle:
      'Tầng đẩy giảm lực đẩy về 3 động cơ tâm ngay trước khi 6 động cơ tầng trên đánh lửa. Vòm chắn thép chuyển hướng dòng khí xả siêu nóng thoát ngang qua các ô giàn hở, bảo vệ đỉnh bồn nhiên liệu tầng đẩy.',
    hotspots: [
      {
        id: 'hs-1',
        num: 1,
        position: [2.25, 0.15, 0.4],
        title: 'Khung giàn thoát khí hở',
        detail:
          'Các ô giàn tam giác chịu tải nén dọc trục đồng thời giải phóng tức thì dòng khí xả ngang.',
      },
      {
        id: 'hs-2',
        num: 2,
        position: [0.1, -0.15, 1.45],
        title: 'Vòm thép hướng dòng nhiệt',
        detail:
          'Che phủ đỉnh bồn nhiên liệu tầng đẩy, chuyển hướng luồng khí nóng từ 6 động cơ Starship ra ngoài.',
      },
      {
        id: 'hs-3',
        num: 3,
        position: [-1.8, 1.7, 0.8],
        title: 'Mặt bích nối tầng trên Starship',
        detail:
          'Định tâm hai tầng tên lửa trong pha tăng tốc và tách rời cơ khí khi hoàn tất tách tầng nóng.',
      },
    ],
  },
  {
    id: 'gridfins',
    category: 'booster',
    name: '4 cánh lưới thép không gỉ',
    shortTag: 'Khí động tầng đẩy',
    icon: Grid,
    mechLabel: 'Góc xoay điều hướng cánh lưới',
    formatMechReadout: (v) =>
      `Góc xoay ${Math.round((v - 0.5) * 60)}° · Lực lái ${Math.round(Math.abs(v - 0.5) * 200)}%`,
    role: 'Điều khiển quỹ đạo hồi quyển siêu thanh và cận âm của tầng đẩy Super Heavy, dẫn hướng thân tên lửa vào hành lang tiếp cận tháp.',
    specs: [
      { label: 'Số lượng cánh lưới', value: '4 cánh thép không gỉ hàn' },
      { label: 'Khối lượng mỗi cánh', value: 'Khoảng 3 tấn' },
      { label: 'Truyền động xoay', value: 'Động cơ điện công suất lớn' },
      { label: 'Trạng thái lắp đặt', value: 'Mở cố định suốt chuyến bay' },
    ],
    principle:
      'Kết cấu ô lưới cắt dòng khí siêu thanh với mô men bản lề nhỏ, cho phép cơ cấu điện xoay cánh nhanh và chính xác. Bộ điều khiển bay phối hợp góc lái từng cánh để triệt tiêu sai lệch ngang trước pha đốt hãm.',
    hotspots: [
      {
        id: 'gf-1',
        num: 1,
        position: [2.75, 0.45, 0.3],
        title: 'Bề mặt lưới thép không gỉ hàn',
        detail:
          'Chịu nhiệt ma sát siêu thanh trực tiếp mà không cần gạch cách nhiệt, tạo lực nâng khí động ổn định.',
      },
      {
        id: 'gf-2',
        num: 2,
        position: [1.55, 0.4, 0.45],
        title: 'Hộp truyền động điện công suất cao',
        detail:
          'Xoay trục cánh lưới với độ phân giải góc cao để kiểm soát tư thế tầng đẩy.',
      },
      {
        id: 'gf-3',
        num: 3,
        position: [-0.9, 1.35, 1.15],
        title: 'Vành thân thép tăng cứng',
        detail:
          'Phân bổ tải khí động từ 4 cánh lưới xuống kết cấu vỏ trụ tầng đẩy.',
      },
    ],
  },
  {
    id: 'fueltanks',
    category: 'booster',
    name: 'Bồn nhiên liệu LOX và Methane',
    shortTag: 'Kết cấu thân thép',
    icon: Cylinder,
    mechLabel: 'Mức nhiên liệu siêu lạnh trong bồn',
    formatMechReadout: (v) =>
      `LOX ${Math.round(v * 100)}% · Methane ${Math.round(v * 100)}%`,
    role: 'Chứa hơn 3.400 tấn oxy lỏng và methane lỏng siêu lạnh, cấu thành trực tiếp thân vỏ chịu lực chính bằng thép không gỉ 304L.',
    specs: [
      { label: 'Vật liệu vỏ bồn', value: 'Thép không gỉ 304L dày 4 mm' },
      { label: 'Nhiệt độ lưu trữ', value: 'Âm 183 °C đến âm 162 °C' },
      { label: 'Thứ tự ngăn bồn', value: 'LOX ở trên · Methane ở dưới' },
      { label: 'Hệ thống cấp nhiên liệu', value: 'Ống dẫn tâm LOX xuyên bồn CH4' },
    ],
    principle:
      'Trên tầng đẩy Super Heavy, khoang oxy lỏng đặt phía trên khoang methane lỏng, ngăn cách bằng vòm chung chịu chênh áp để giảm khối lượng kết cấu. Ống dẫn tâm xuyên qua bồn methane đưa oxy lỏng xuống cụm động cơ nhờ khí nóng tự điều áp; tầng trên Starship bố trí ngược lại.',
    hotspots: [
      {
        id: 'ft-1',
        num: 1,
        position: [0.3, 1.25, 1.45],
        title: 'Khoang chứa oxy lỏng LOX',
        detail:
          'Nằm ở nửa trên tầng đẩy Super Heavy, duy trì ở âm 183 °C với áp suất tự điều áp.',
      },
      {
        id: 'ft-2',
        num: 2,
        position: [1.1, 0.15, 1.1],
        title: 'Vòm ngăn chung chịu áp suất',
        detail:
          'Ngăn cách hai khoang siêu lạnh mà không cần vách kép, tối ưu khối lượng khô.',
      },
      {
        id: 'ft-3',
        num: 3,
        position: [0.15, -1.05, 0.55],
        title: 'Ống dẫn tâm LOX xuyên bồn Methane',
        detail:
          'Dẫn dòng oxy lỏng lưu lượng lớn xuyên qua khoang methane ở nửa dưới xuống cụm 33 động cơ.',
      },
    ],
  },
  {
    id: 'chopsticks',
    category: 'stage0',
    name: 'Cánh tay gắp và chốt đỡ',
    shortTag: 'Tháp Mechazilla 146 m',
    icon: Crosshair,
    mechLabel: 'Khép cánh tay và nén giảm chấn',
    formatMechReadout: (v) =>
      `Khép ${Math.round(v * 100)}% · Tải đỡ ${(v * 2.5).toFixed(1)} MN`,
    role: 'Thu hồi tầng đẩy trực tiếp trên không và tái định vị lên bệ phóng, loại bỏ khối lượng chân đáp khỏi thân tên lửa.',
    specs: [
      { label: 'Chiều cao tháp', value: '146 m' },
      { label: 'Chiều dài mỗi cánh tay', value: '36 m' },
      { label: 'Đệm hấp thụ xung lực', value: 'Ray trượt và xi lanh giảm chấn' },
      { label: 'Điểm tiếp xúc tên lửa', value: '2 chốt thép dưới cánh lưới' },
    ],
    principle:
      'Khi vận tốc thẳng đứng của tầng đẩy tiến về 0 m/s giữa hai cánh tay, xi lanh thủy lực khép kẹp để hai chốt đỡ tỳ lên ray đệm. Cơ cấu giảm chấn hấp thụ động năng dư, giảm tải xung kích lên kết cấu tháp.',
    hotspots: [
      {
        id: 'ch-1',
        num: 1,
        position: [1.1, 0.45, 0.9],
        title: 'Ray đệm giảm chấn thủy lực',
        detail:
          'Tiếp nhận hai chốt đỡ và nén theo đặc tính lò xo cản nhớt để triệt tiêu tải va đập.',
      },
      {
        id: 'ch-2',
        num: 2,
        position: [0.85, 0.65, -0.75],
        title: 'Cặp chốt đỡ chịu tải trên thân',
        detail:
          'Hai chốt thép đặt dưới cánh lưới, chịu toàn bộ khối lượng khô 250 tấn của tầng đẩy khi treo.',
      },
      {
        id: 'ch-3',
        num: 3,
        position: [-2.0, 0.25, 0.85],
        title: 'Cụm trượt nâng hạ trên tháp',
        detail:
          'Dẫn hướng cặp cánh tay dài 36 m tịnh tiến dọc thân tháp để đặt tầng đẩy lên bệ phóng.',
      },
    ],
  },
  {
    id: 'pez_starlink',
    category: 'ship',
    name: 'Khoang thả vệ tinh Starlink V3',
    shortTag: 'Khoang tải trọng Starship',
    icon: Satellite,
    mechLabel: 'Mở cửa khoang, đẩy vệ tinh và bung cánh pin 3 đoạn',
    formatMechReadout: (v) =>
      v < 0.3
        ? `Mở cửa ${Math.round((v / 0.3) * 100)}%`
        : v < 0.55
          ? `Trượt đẩy vệ tinh ${Math.round(((v - 0.3) / 0.25) * 100)}%`
          : `Bung 2 cánh pin 3 đoạn ${Math.round(((v - 0.48) / 0.52) * 100)}%`,
    role: 'Chứa và triển khai chuỗi vệ tinh Starlink V3 xếp phẳng lên quỹ đạo Trái Đất tầm thấp qua khe trượt cơ khí mà không cần tách bỏ vỏ mũi khí động.',
    specs: [
      { label: 'Cơ chế cửa khoang', value: 'Khe trượt Pez giữ độ cứng vỏ' },
      { label: 'Cấu hình cánh pin', value: '2 cánh gấp 3 đoạn tế bào silicon' },
      { label: 'Truyền dữ liệu quang', value: '2 đầu liên kết laser vỏ vàng' },
      { label: 'Đẩy quỹ đạo', value: 'Động cơ ion Argon hiệu ứng Hall' },
    ],
    principle:
      'Cửa trượt mở khe ngang vừa khít tiết diện vệ tinh để giữ nguyên độ cứng kết cấu mũi tàu khi tái nhập. Cụm trượt dẫn hướng đẩy tuần tự từng vệ tinh Starlink V3 ra ngoài trước khi 2 cánh pin mặt trời 3 đoạn tự bung mở.',
    hotspots: [
      {
        id: 'pz-1',
        num: 1,
        position: [1.35, 1.05, 0.45],
        title: 'Cửa trượt khe hẹp và ray dẫn hướng',
        detail:
          'Mở khe ngang vừa tiết diện vệ tinh kết hợp cặp ray thép dẫn hướng con trượt đẩy ra ngoài.',
      },
      {
        id: 'pz-2',
        num: 2,
        position: [-0.55, -0.35, 0.95],
        title: 'Khung chứa và chồng vệ tinh V3',
        detail:
          'Tối ưu mật độ thể tích khoang tải trọng cho các lô vệ tinh Starlink V3 dạng tấm phẳng.',
      },
      {
        id: 'pz-3',
        num: 3,
        position: [1.55, 0.62, 1.25],
        title: 'Cánh pin 3 đoạn và cụm laser quang',
        detail:
          'Hai cánh pin silicon đơn tinh thể bung đối xứng cấp nguồn cho mảng pha và liên kết laser.',
      },
    ],
  },
  {
    id: 'heatshield',
    category: 'ship',
    name: '18.000 gạch chắn nhiệt lục giác',
    shortTag: 'Bảo vệ tái nhập khí quyển',
    icon: Shield,
    mechLabel: 'Nhiệt độ plasma bề mặt chắn nhiệt',
    formatMechReadout: (v) =>
      `Nhiệt độ ${Math.round(25 + v * 1375).toLocaleString('vi-VN')} °C`,
    role: 'Cách nhiệt cho vỏ thép 304L ở mặt bụng tàu Starship trước dòng plasma siêu thanh ở vận tốc tái nhập 27.000 km/h.',
    specs: [
      { label: 'Số lượng gạch gốm', value: '18.000 viên gạch lục giác' },
      { label: 'Nhiệt độ chịu đựng', value: '1.400 °C' },
      { label: 'Kiểu gắn kết', value: 'Chốt cơ khí tháo lắp nhanh' },
      { label: 'Lớp lót phụ', value: 'Chăn sợi chịu nhiệt dưới mặt gạch' },
    ],
    principle:
      'Hình học lục giác đồng nhất triệt tiêu khe hở thẳng dọc thân và duy trì khe giãn nở nhiệt nhỏ, ngăn nứt vỡ gạch gốm khi lớp vỏ thép co giãn theo biên độ nhiệt lớn.',
    hotspots: [
      {
        id: 'ht-1',
        num: 1,
        position: [0.35, 0.75, 0.65],
        title: 'Gạch gốm silica lục giác',
        detail:
          'Bức xạ nhiệt năng plasma ra ngoài không gian, giữ nhiệt độ vỏ thép bên dưới ở ngưỡng an toàn.',
      },
      {
        id: 'ht-2',
        num: 2,
        position: [-0.95, -0.45, 0.5],
        title: 'Khe giãn nở nhiệt so le',
        detail:
          'Ngăn dòng khí nóng xuyên dọc thân và bù trừ giãn nở nhiệt giữa các viên gạch.',
      },
      {
        id: 'ht-3',
        num: 3,
        position: [1.4, -0.8, -0.45],
        title: 'Vỏ thép 304L và lớp lót cách nhiệt',
        detail:
          'Lớp chăn sợi chịu nhiệt kẹp giữa gạch gốm và vỏ thép làm lớp cách nhiệt dự phòng.',
      },
    ],
  },
  {
    id: 'flaps4',
    category: 'ship',
    name: '4 cánh tà khí động Starship',
    shortTag: 'Lượn bụng và lật hạ cánh',
    icon: Wind,
    mechLabel: 'Góc gập 4 cánh tà khí động',
    formatMechReadout: (v) =>
      `Góc mở ${Math.round(v * 75)}° · Hãm khí động ${Math.round(v * 100)}%`,
    role: 'Ổn định tư thế rơi ngang ở góc tấn lớn qua tầng khí quyển dày, tiêu tán động năng khí động trước pha lật đứng hạ cánh.',
    specs: [
      { label: 'Bố trí cánh tà', value: '2 cánh mũi · 2 cánh đuôi' },
      { label: 'Biên độ gập mở', value: '0 đến 75 độ độc lập' },
      { label: 'Nguồn truyền động', value: 'Cụm mô tơ điện và hộp số' },
      { label: 'Bảo vệ bản lề', value: 'Tấm chắn nhiệt bọc khe khớp nối' },
    ],
    principle:
      'Điều khiển độc lập góc gập cặp cánh mũi và cánh đuôi làm dịch chuyển tâm áp lực khí động, duy trì cân bằng góc chúc, góc lăn và khởi tạo mô men lật thẳng đứng khi kích hoạt động cơ.',
    hotspots: [
      {
        id: 'fl-1',
        num: 1,
        position: [1.15, 1.55, 0.25],
        title: 'Cặp cánh tà mũi điều hướng',
        detail:
          'Điều chỉnh mô men chúc mũi trong pha rơi ngang và tạo lực nâng mũi khi khởi tạo cú lật đứng.',
      },
      {
        id: 'fl-2',
        num: 2,
        position: [-1.45, -1.0, 0.25],
        title: 'Cặp cánh tà đuôi diện tích lớn',
        detail:
          'Cân bằng tâm áp lực khí động ở đuôi tàu nơi tập trung khối lượng cụm 6 động cơ Raptor.',
      },
      {
        id: 'fl-3',
        num: 3,
        position: [0.1, 0.2, 0.92],
        title: 'Mặt bụng phủ gạch chắn nhiệt',
        detail:
          'Đón dòng khí nén ở góc tấn lớn để hãm tốc xuống chế độ cận âm trước khi đánh lửa.',
      },
    ],
  },
  {
    id: 'raptor_vac',
    category: 'ship',
    name: 'Cụm 6 động cơ tàu Starship',
    shortTag: '3 chân không và 3 khí quyển',
    icon: Sparkles,
    mechLabel: 'Công suất đốt và góc lái 3 động cơ tâm',
    formatMechReadout: (v) =>
      `Công suất ${Math.round(v * 100)}% · Lái tâm ${(v * 15).toFixed(1)}°`,
    role: 'Tăng tốc tàu Starship lên vận tốc quỹ đạo bằng 3 động cơ chân không và thực hiện cơ động lật đứng, hạ cánh bằng 3 động cơ khí quyển tâm.',
    specs: [
      { label: 'Động cơ chân không', value: '3 Raptor Vacuum chuông mở rộng' },
      { label: 'Động cơ khí quyển', value: '3 Raptor tâm xoay 15 độ' },
      { label: 'Xung lực riêng chân không', value: 'Khoảng 380 giây' },
      { label: 'Tỷ lệ giãn nở vòi phun', value: 'Tối ưu cho môi trường chân không' },
    ],
    principle:
      '3 động cơ chân không dùng chuông giãn nở lớn gắn cố định để nâng xung lực riêng ngoài khí quyển. Trong pha hạ cánh, 3 động cơ tâm xoay khớp 15 độ tạo mô men lật đứng và hãm tốc tiếp đất.',
    hotspots: [
      {
        id: 'rv-1',
        num: 1,
        position: [1.55, 0.35, 0.85],
        title: '3 động cơ Raptor Vacuum chuông lớn',
        detail:
          'Vòi phun tỷ số giãn nở cao tối ưu hiệu suất đẩy trong chân không quỹ đạo.',
      },
      {
        id: 'rv-2',
        num: 2,
        position: [-0.25, 0.5, 0.65],
        title: '3 động cơ khí quyển xoay khớp',
        detail:
          'Xoay biên độ 15 độ tạo mô men lật thân tàu thẳng đứng và điều khiển tiếp đất.',
      },
      {
        id: 'rv-3',
        num: 3,
        position: [-1.85, 1.35, -0.65],
        title: 'Khoang váy đuôi chịu nhiệt',
        detail:
          'Bảo vệ 6 buồng đốt và cụm ống nhiên liệu khỏi dòng khí xoáy nhiệt độ cao lúc tái nhập.',
      },
    ],
  },
  {
    id: 'header_tanks',
    category: 'ship',
    name: 'Bình nhiên liệu đỉnh mũi',
    shortTag: 'Khoang mũi Starship',
    icon: Gauge,
    mechLabel: 'Áp suất và lưu lượng cấp nhiên liệu hạ cánh',
    formatMechReadout: (v) =>
      `Áp suất ${(4 + v * 2.5).toFixed(1)} bar · Cấp hạ cánh ${Math.round(v * 100)}%`,
    role: 'Chứa lượng oxy lỏng và methane lỏng riêng biệt tại khoang mũi để nuôi 3 động cơ khí quyển trong pha lật đứng và hạ cánh, đồng thời dịch chuyển trọng tâm về phía trước.',
    specs: [
      { label: 'Bố trí bình', value: '2 bình cầu LOX và CH4' },
      { label: 'Vị trí lắp đặt', value: 'Đỉnh khoang mũi tàu' },
      { label: 'Khối lượng chứa', value: 'Khoảng 20 tấn nhiên liệu' },
      { label: 'Nhiệm vụ chính', value: 'Đốt lật đứng và hãm tốc' },
    ],
    principle:
      'Hai bình cầu chịu áp suất cao giữ nhiên liệu siêu lạnh ổn định, hạn chế sóng sánh và bay hơi mạnh trong pha lượn bụng ngang. Van điều áp mở hệ ống dẫn chạy dọc thân cấp thẳng nhiên liệu cho 3 động cơ tâm trước cú lật hạ cánh.',
    hotspots: [
      {
        id: 'htk-1',
        num: 1,
        position: [0.75, 1.35, 0.7],
        title: 'Bình cầu Methane phía trên',
        detail:
          'Đặt sát đỉnh nón mũi, hỗ trợ cân bằng trọng tâm khí động cho tàu Starship khi tái nhập.',
      },
      {
        id: 'htk-2',
        num: 2,
        position: [0.85, -0.2, 0.75],
        title: 'Bình cầu LOX phía dưới',
        detail:
          'Lưu trữ oxy lỏng cô đặc ở áp suất cao, cấp lưu lượng ổn định cho pha đốt hạ cánh.',
      },
      {
        id: 'htk-3',
        num: 3,
        position: [-1.2, 0.5, 0.55],
        title: 'Vỏ nón mũi và cụm ống dẫn',
        detail:
          'Vỏ thép không gỉ 304L bọc bảo vệ hai bình cầu cùng hệ thống ống cấp chạy xuống khoang động cơ.',
      },
    ],
  },
  {
    id: 'deluge_plate',
    category: 'stage0',
    name: 'Tấm thép phun nước chống sốc âm',
    shortTag: 'Bệ phóng Starbase',
    icon: Droplets,
    mechLabel: 'Áp suất phun màng nước làm mát',
    formatMechReadout: (v) =>
      `Áp suất ${Math.round(v * 35)} bar · Lưu lượng ${Math.round(v * 100)}%`,
    role: 'Hấp thụ sóng xung kích âm thanh và bức xạ nhiệt cực lớn từ 33 động cơ Raptor ngay dưới bệ phóng, bảo vệ móng bê tông Starbase.',
    specs: [
      { label: 'Cấu tạo tấm', value: 'Thép tấm dày đa lớp đục lỗ' },
      { label: 'Đường kính hiệu dụng', value: 'Khoảng 14 m dưới tâm bệ' },
      { label: 'Môi chất làm mát', value: 'Nước áp suất cao phun ngược' },
      { label: 'Thời điểm kích hoạt', value: 'Trước đánh lửa 3 giây' },
    ],
    principle:
      'Nước từ cụm bồn áp suất cao đi vào vành góp phía dưới, chia đều qua khoang vách ngăn nội bộ rồi phun mạnh lên qua hàng trăm lỗ vòi trên mặt tấm thép. Màng nước dày tạo đệm hấp thụ áp suất động và làm nguội luồng lửa tức thì.',
    hotspots: [
      {
        id: 'dp-1',
        num: 1,
        position: [1.45, 0.65, 0.8],
        title: 'Mặt tấm thép đục lỗ phun',
        detail:
          'Bề mặt thép dày chịu lực trực tiếp từ luồng khí xả và phân bố đều các tia nước áp suất cao.',
      },
      {
        id: 'dp-2',
        num: 2,
        position: [-0.2, 0.05, 1.55],
        title: 'Khoang vách ngăn chia dòng',
        detail:
          'Cân bằng áp suất nước đồng đều giữa vùng tâm và vùng vành ngoài dưới tải nhiệt cực lớn.',
      },
      {
        id: 'dp-3',
        num: 3,
        position: [-1.65, -0.75, 0.8],
        title: 'Vành ống góp cấp nước chính',
        detail:
          'Dẫn nước áp suất cao từ trạm bơm vào toàn bộ chu vi tấm thép chống sốc âm.',
      },
    ],
  },
  {
    id: 'qd_arm',
    category: 'stage0',
    name: 'Cánh tay tiếp nhiên liệu nhanh',
    shortTag: 'Tháp Mechazilla 146 m',
    icon: Cable,
    mechLabel: 'Góc xoay và trạng thái ngắt kết nối nhanh',
    formatMechReadout: (v) =>
      `Xoay ${Math.round(v * 65)}° · ${v > 0.2 ? 'Đã tách khỏi tàu' : 'Đang nạp nhiên liệu'}`,
    role: 'Cung cấp oxy lỏng, methane lỏng, khí trơ và điện nguồn cho tầng trên Starship tại độ cao 90 m, đồng thời giữ ổn định thân tàu khi gió lớn.',
    specs: [
      { label: 'Cao độ lắp đặt', value: '90 m trên thân tháp' },
      { label: 'Chức năng chính', value: 'Nạp nhiên liệu và giữ ổn định' },
      { label: 'Cơ cấu khớp nối', value: 'Đầu ngắt nhanh chịu lạnh' },
      { label: 'Chuyển động tách', value: 'Xoay lùi sát tháp khi phóng' },
    ],
    principle:
      'Đầu nối ngắt nhanh áp sát cổng nạp trên thân Starship trong suốt quá trình nạp siêu lạnh. Đúng thời điểm cất cánh, cơ cấu nhả khớp tức thì và cánh tay giàn xoay lùi về phía tháp để mở hành lang phóng an toàn.',
    hotspots: [
      {
        id: 'qd-1',
        num: 1,
        position: [-2.1, 0.45, 0.45],
        title: 'Bản lề xoay gắn thân tháp',
        detail:
          'Chịu mô men uốn của toàn bộ giàn cánh tay và thực hiện thao tác xoay rút nhanh khi tên lửa rời bệ.',
      },
      {
        id: 'qd-2',
        num: 2,
        position: [0.1, 0.5, 0.55],
        title: 'Khung giàn thép không gian',
        detail:
          'Kết cấu thanh giàn nhẹ nhưng cứng vững, đỡ cụm ống dẫn siêu lạnh chạy dọc theo tay đòn.',
      },
      {
        id: 'qd-3',
        num: 3,
        position: [2.15, 0.3, 0.5],
        title: 'Đầu nối ngắt nhanh và ngàm giữ',
        detail:
          'Tích hợp hai má kẹp ổn định thân tàu cùng cụm khớp nối nạp nhiên liệu áp suất cao.',
      },
    ],
  },
  {
    id: 'drawworks',
    category: 'stage0',
    name: 'Hệ thống tời cáp và ròng rọc',
    shortTag: 'Tháp Mechazilla 146 m',
    icon: Cog,
    mechLabel: 'Lực kéo tời và tốc độ nâng hạ',
    formatMechReadout: (v) =>
      `Lực kéo ${Math.round(v * 320)} tấn · Tốc độ ${(v * 2.4).toFixed(1)} m/s`,
    role: 'Nâng hạ cụm trượt và đôi cánh tay Chopsticks dọc thân tháp 146 m để xếp chồng Starship và hạ tầng đẩy Super Heavy về bệ phóng.',
    specs: [
      { label: 'Kiểu máy tời', value: 'Tời trống công nghiệp hạng nặng' },
      { label: 'Nguồn dẫn động', value: 'Cụm động cơ điện công suất lớn' },
      { label: 'Cụm ròng rọc đỉnh', value: 'Bánh xe cáp trên đỉnh 144 m' },
      { label: 'Tải trọng nâng', value: 'Trên 300 tấn thiết bị và tên lửa' },
    ],
    principle:
      'Trống tời đặt tại chân tháp dẫn động bởi cụm động cơ điện mô men xoắn cao, quấn nhả hệ cáp thép nhiều nhánh qua khối ròng rọc đỉnh tháp. Cơ chế bội lực ròng rọc kiểm soát cao độ cụm trượt chính xác đến từng centimet.',
    hotspots: [
      {
        id: 'dw-1',
        num: 1,
        position: [0.35, 1.95, 0.55],
        title: 'Khối ròng rọc đỉnh tháp',
        detail:
          'Các bánh xe cáp đường kính lớn đổi hướng lực kéo và chia tải đều xuống nhiều nhánh cáp song song.',
      },
      {
        id: 'dw-2',
        num: 2,
        position: [0.25, -0.35, 0.85],
        title: 'Trống quấn cáp thép chịu tải',
        detail:
          'Quấn nhả đồng bộ hệ cáp thép cường độ cao theo tín hiệu cảm biến vị trí cụm trượt.',
      },
      {
        id: 'dw-3',
        num: 3,
        position: [1.85, -0.35, 0.45],
        title: 'Cụm động cơ điện và phanh đĩa',
        detail:
          'Cung cấp mô men kéo lớn kèm hệ phanh an toàn giữ cố định tải ở mọi độ cao.',
      },
    ],
  },
  {
    id: 'flap_actuators',
    category: 'ship',
    name: 'Truyền động điện cánh lướt',
    shortTag: 'Khí động tàu Starship',
    icon: Cpu,
    mechLabel: 'Mô men hộp số và góc bản lề cánh',
    formatMechReadout: (v) =>
      `Góc bản lề ${Math.round(v * 75)}° · Công suất ${Math.round(v * 100)}%`,
    role: 'Cung cấp lực xoay nhanh và chính xác cho 4 cánh tà khí động dưới áp suất động rất lớn trong pha rơi bụng và cú lật hạ cánh.',
    specs: [
      { label: 'Động cơ dẫn động', value: 'Mô tơ điện đồng bộ hiệu suất cao' },
      { label: 'Nguồn điện độc lập', value: 'Khối pin điện áp cao tích hợp' },
      { label: 'Cơ cấu tăng lực', value: 'Hộp số hành tinh nhiều cấp' },
      { label: 'Ưu điểm thiết kế', value: 'Loại bỏ hoàn toàn dầu thủy lực' },
    ],
    principle:
      'Khối pin điện áp cao cấp dòng tức thời cho cặp mô tơ điện xoay trục đầu vào của hộp số hành tinh. Hộp số nhân mô men xoắn lên nhiều lần truyền tới trục bản lề cánh tà, bảo đảm đáp ứng nhanh trước tải khí động siêu thanh.',
    hotspots: [
      {
        id: 'fa-1',
        num: 1,
        position: [-1.75, 0.15, 0.55],
        title: 'Khối pin điện áp cao',
        detail:
          'Cấp công suất đỉnh tức thời cho các pha điều chỉnh cánh tà gắt khi tái nhập khí quyển.',
      },
      {
        id: 'fa-2',
        num: 2,
        position: [0, 0.85, 0.55],
        title: 'Cặp mô tơ điện công suất lớn',
        detail:
          'Phát triển từ công nghệ động cơ xe điện, đạt mật độ công suất cao và điều khiển tốc độ chính xác.',
      },
      {
        id: 'fa-3',
        num: 3,
        position: [1.55, 0.05, 0.65],
        title: 'Hộp số hành tinh và trục bản lề',
        detail:
          'Giảm tốc và khuếch đại mô men xoắn để giữ vững cánh tà trước áp suất khí động siêu thanh.',
      },
    ],
  },
  {
    id: 'avionics_starlink',
    category: 'ship',
    name: 'Khoang điện tử bay và ăng-ten',
    shortTag: 'Hệ thống điều khiển bay',
    icon: Radio,
    mechLabel: 'Đồng bộ máy tính bay và chùm sóng truyền dẫn',
    formatMechReadout: (v) =>
      `Đồng bộ 3 kênh 100% · Tín hiệu ${Math.round(60 + v * 40)}%`,
    role: 'Xử lý dẫn đường tự động với kiến trúc dự phòng ba lớp và truyền dữ liệu đo xa kèm hình ảnh trực tiếp qua mạng vệ tinh Starlink.',
    specs: [
      { label: 'Máy tính bay', value: '3 kênh xử lý dự phòng độc lập' },
      { label: 'Cảm biến tư thế', value: 'Cụm quán tính IMU và cảm biến sao' },
      { label: 'Ăng-ten truyền dẫn', value: 'Mảng pha phẳng Starlink trên lưng tàu' },
      { label: 'Khả năng liên lạc', value: 'Truyền hình ảnh xuyên pha tái nhập' },
    ],
    principle:
      'Ba máy tính bay tính toán song song quỹ đạo và so sánh biểu quyết liên tục để loại bỏ lỗi đơn điểm. Cụm ăng-ten mảng pha phẳng ở mặt lưng ít bị plasma che khuất giúp duy trì đường truyền dữ liệu và video trực tiếp về trung tâm điều khiển.',
    hotspots: [
      {
        id: 'av-1',
        num: 1,
        position: [-1.65, 0.2, 0.55],
        title: 'Khung khoang điện tử chống nhiễu',
        detail:
          'Vỏ hợp kim kín chống rung động cơ học, nhiễu điện từ và bức xạ nhiệt trong khoang mũi.',
      },
      {
        id: 'av-2',
        num: 2,
        position: [0.1, 0.55, 0.75],
        title: '3 bảng máy tính bay dự phòng',
        detail:
          'Chạy đồng thời ba luồng điều khiển độc lập kèm cụm cảm biến quán tính độ chính xác cao.',
      },
      {
        id: 'av-3',
        num: 3,
        position: [1.85, 0.35, 0.55],
        title: 'Ăng-ten mảng pha phẳng Starlink',
        detail:
          'Tự động bám vệ tinh quỹ đạo tầm thấp để truyền dữ liệu đo xa và video trực tiếp.',
      },
    ],
  },
];

const RENDER_MODES: Array<{
  id: RenderMode;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'solid', label: 'Khối đặc', icon: Box },
  { id: 'xray', label: 'X-Ray', icon: ScanEye },
  { id: 'wireframe', label: 'Khung lưới', icon: Grid3x3 },
];

interface CustomModelInfo {
  name: string;
  url: string;
}

/* -------------------------------------------------------------------------- */
/* Aerospace Studio Cyclorama Stage & Reflective Turntable                    */
/* -------------------------------------------------------------------------- */

const DEFAULT_CAM_POS = new THREE.Vector3(6.8, 4.1, 9.0);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0, 0, 0);

const StudioTurntable: React.FC = () => {
  const ticks = useMemo(
    () => Array.from({ length: 36 }, (_, i) => (i / 36) * Math.PI * 2),
    [],
  );

  return (
    <group position={[0, -2.55, 0]}>
      {/* Wide aerospace graphite-navy cyclorama studio floor (satin finish, zero glare hotspot) */}
      <mesh position={[0, -0.15, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[20, 72]} />
        <meshPhysicalMaterial
          color="#0b1220"
          metalness={0.42}
          roughness={0.48}
          clearcoat={0.25}
          clearcoatRoughness={0.48}
        />
      </mesh>

      {/* Brushed anodized aluminum turntable base plinth */}
      <mesh position={[0, -0.06, 0]} receiveShadow>
        <cylinderGeometry args={[4.15, 4.48, 0.16, 72]} />
        <meshPhysicalMaterial
          color="#1e293b"
          metalness={0.78}
          roughness={0.42}
          clearcoat={0.28}
          clearcoatRoughness={0.4}
        />
      </mesh>

      {/* Machined outer bevel collar */}
      <mesh position={[0, 0.025, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[4.12, 0.045, 16, 96]} />
        <meshPhysicalMaterial
          color="#64748b"
          metalness={0.86}
          roughness={0.34}
          clearcoat={0.35}
          clearcoatRoughness={0.32}
        />
      </mesh>

      {/* Inner satin dark-slate platter */}
      <mesh position={[0, 0.018, 0]} receiveShadow>
        <cylinderGeometry args={[3.68, 3.68, 0.045, 72]} />
        <meshPhysicalMaterial
          color="#0d1424"
          metalness={0.58}
          roughness={0.48}
          clearcoat={0.25}
          clearcoatRoughness={0.45}
        />
      </mesh>

      {/* Faint glowing ice-cyan perimeter accent ring */}
      <mesh position={[0, 0.044, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[3.72, 0.018, 12, 96]} />
        <meshStandardMaterial
          color="#e2e8f0"
          emissive="#7dd3fc"
          emissiveIntensity={0.68}
          metalness={0.92}
          roughness={0.16}
          toneMapped={false}
        />
      </mesh>

      {/* Inner calibration rings */}
      <mesh position={[0, 0.042, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.48, 0.009, 8, 72]} />
        <meshStandardMaterial color="#64748b" metalness={0.88} roughness={0.24} />
      </mesh>
      <mesh position={[0, 0.042, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.25, 0.006, 8, 64]} />
        <meshStandardMaterial color="#475569" metalness={0.86} roughness={0.28} />
      </mesh>

      {/* Radial degree ticks */}
      {ticks.map((angle, i) => {
        const major = i % 3 === 0;
        const r = major ? 3.38 : 3.46;
        return (
          <mesh
            key={i}
            position={[Math.cos(angle) * r, 0.044, Math.sin(angle) * r]}
            rotation={[0, -angle, 0]}
          >
            <boxGeometry
              args={[major ? 0.26 : 0.13, 0.007, major ? 0.03 : 0.015]}
            />
            <meshStandardMaterial
              color={major ? '#e2e8f0' : '#64748b'}
              emissive={major ? '#7dd3fc' : '#000000'}
              emissiveIntensity={major ? 0.2 : 0}
              metalness={0.86}
              roughness={0.24}
            />
          </mesh>
        );
      })}
    </group>
  );
};

/* -------------------------------------------------------------------------- */
/* CAD Exploded-View Alignment Axis / Guide Lines                             */
/* -------------------------------------------------------------------------- */

const CadGuideLine: React.FC<{
  start: [number, number, number];
  end: [number, number, number];
  explode: number;
  color?: string;
}> = ({ start, end, explode, color = '#7dd3fc' }) => {
  const { mid, quat, len } = useMemo(() => {
    const a = new THREE.Vector3(...start);
    const b = new THREE.Vector3(...end);
    const dir = b.clone().sub(a);
    const length = dir.length();
    const midpoint = a.clone().add(b).multiplyScalar(0.5);
    const q = new THREE.Quaternion();
    if (length > 1e-4) {
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    }
    return { mid: midpoint, quat: q, len: length };
  }, [start, end]);

  if (explode <= 0.05 || len < 0.08) return null;

  const fade = Math.min(1, (explode - 0.05) / 0.35);
  const dashCount = Math.max(3, Math.min(11, Math.round(len * 2.4)));
  const dashLen = (len / dashCount) * 0.56;

  return (
    <group>
      <group position={mid} quaternion={quat}>
        {Array.from({ length: dashCount }, (_, i) => {
          const offset = -len / 2 + ((i + 0.5) / dashCount) * len;
          return (
            <mesh key={i} position={[0, offset, 0]}>
              <cylinderGeometry args={[0.0085, 0.0085, dashLen, 6]} />
              <meshBasicMaterial
                color={color}
                transparent
                opacity={0.44 * fade}
                depthWrite={false}
                toneMapped={false}
                userData={{ __isCadGuide: true }}
              />
            </mesh>
          );
        })}
      </group>
      <mesh position={start}>
        <sphereGeometry args={[0.026, 8, 8]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={0.68 * fade}
          depthWrite={false}
          toneMapped={false}
          userData={{ __isCadGuide: true }}
        />
      </mesh>
      <mesh position={end}>
        <sphereGeometry args={[0.026, 8, 8]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={0.68 * fade}
          depthWrite={false}
          toneMapped={false}
          userData={{ __isCadGuide: true }}
        />
      </mesh>
    </group>
  );
};

type OrbitControlsHandle = React.ComponentRef<typeof OrbitControls>;

const InspectorCameraRig: React.FC<{
  resetNonce: number;
  explode: number;
  focusTarget: [number, number, number] | null;
  controlsRef: React.RefObject<OrbitControlsHandle | null>;
}> = ({ resetNonce, explode, focusTarget, controlsRef }) => {
  const { camera } = useThree();
  const prevExplodeRef = useRef(explode);
  const hadFocusRef = useRef(false);

  const glideRef = useRef<{
    active: boolean;
    elapsed: number;
    duration: number;
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
  }>({
    active: false,
    elapsed: 0,
    duration: 0.65,
    startPos: new THREE.Vector3(),
    endPos: new THREE.Vector3(),
    startTarget: new THREE.Vector3(),
    endTarget: new THREE.Vector3(),
  });

  // Cancel any active camera glide immediately when the user drags or zooms manually
  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const cancelGlide = () => {
      glideRef.current.active = false;
    };
    controls.addEventListener('start', cancelGlide);
    return () => {
      controls.removeEventListener('start', cancelGlide);
    };
  }, [controlsRef]);

  const startGlide = (endPos: THREE.Vector3, endTarget: THREE.Vector3) => {
    const currentTarget = controlsRef.current?.target ?? DEFAULT_CAM_TARGET;
    const g = glideRef.current;
    g.startPos.copy(camera.position);
    g.endPos.copy(endPos);
    g.startTarget.copy(currentTarget);
    g.endTarget.copy(endTarget);
    g.elapsed = 0;
    g.duration = 0.65;
    g.active = true;
  };

  // Smoothly glide camera to focus tightly on clicked hotspot, or glide back out when deselected
  useEffect(() => {
    if (focusTarget) {
      hadFocusRef.current = true;
      const targetVec = new THREE.Vector3(...focusTarget);
      const viewDir = camera.position.clone().sub(targetVec);
      if (viewDir.lengthSq() < 0.04) {
        viewDir.copy(DEFAULT_CAM_POS);
      }
      viewDir.normalize();
      if (viewDir.y < 0.18) {
        viewDir.y = 0.24;
        viewDir.normalize();
      }
      const focusDist = 4.15 + explode * 1.4;
      const nextPos = targetVec.clone().add(viewDir.multiplyScalar(focusDist));
      startGlide(nextPos, targetVec);
    } else if (hadFocusRef.current) {
      hadFocusRef.current = false;
      const baseDir = DEFAULT_CAM_POS.clone().normalize();
      const baseDist = DEFAULT_CAM_POS.length() * (1 + explode * 0.72);
      startGlide(baseDir.multiplyScalar(baseDist), DEFAULT_CAM_TARGET.clone());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget]);

  // Smoothly reset to default studio framing on reset button click
  useEffect(() => {
    if (resetNonce === 0) return;
    hadFocusRef.current = false;
    const baseDir = DEFAULT_CAM_POS.clone().normalize();
    const baseDist = DEFAULT_CAM_POS.length() * (1 + explode * 0.72);
    startGlide(baseDir.multiplyScalar(baseDist), DEFAULT_CAM_TARGET.clone());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetNonce]);

  // Smoothly zoom out camera as explode increases so wide assemblies always fit cleanly
  useEffect(() => {
    const prevExplode = prevExplodeRef.current;
    prevExplodeRef.current = explode;
    if (Math.abs(explode - prevExplode) < 1e-4) return;
    glideRef.current.active = false;
    const target = controlsRef.current?.target ?? DEFAULT_CAM_TARGET;
    const offset = camera.position.clone().sub(target);
    const currentDist = offset.length();
    if (currentDist > 0.1) {
      const ratio = (1 + explode * 0.72) / (1 + prevExplode * 0.72);
      const nextDist = THREE.MathUtils.clamp(currentDist * ratio, 3.6, 26.5);
      offset.normalize().multiplyScalar(nextDist);
      camera.position.copy(target).add(offset);
      controlsRef.current?.update();
    }
  }, [explode, camera, controlsRef]);

  useFrame((_, delta) => {
    const g = glideRef.current;
    if (!g.active) return;
    g.elapsed += Math.min(delta, 0.05);
    const t = Math.min(1, g.elapsed / g.duration);
    const ease = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(g.startPos, g.endPos, ease);
    if (controlsRef.current) {
      controlsRef.current.target.lerpVectors(g.startTarget, g.endTarget, ease);
      controlsRef.current.update();
    }
    if (t >= 1) {
      g.active = false;
    }
  });

  return null;
};

/* -------------------------------------------------------------------------- */
/* Solid / X-Ray / Wireframe Material Override Wrapper                        */
/* -------------------------------------------------------------------------- */

interface MaterialOrigCache {
  wireframe: boolean;
  transparent: boolean;
  opacity: number;
  depthWrite: boolean;
  emissiveHex?: number;
  emissiveIntensity?: number;
}

const RenderModeWrapper: React.FC<{
  mode: RenderMode;
  syncKey: string;
  children: React.ReactNode;
}> = ({ mode, syncKey, children }) => {
  const groupRef = useRef<THREE.Group>(null);

  useLayoutEffect(() => {
    const root = groupRef.current;
    if (!root) return;

    const touched: THREE.Material[] = [];

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];

      mats.forEach((mat) => {
        if (!mat || mat.userData.__isCadGuide) return;
        const m = mat as THREE.Material & {
          wireframe?: boolean;
          emissive?: THREE.Color;
          emissiveIntensity?: number;
        };

        if (!m.userData.__studioOrig) {
          const orig: MaterialOrigCache = {
            wireframe: Boolean(m.wireframe),
            transparent: Boolean(m.transparent),
            opacity: typeof m.opacity === 'number' ? m.opacity : 1,
            depthWrite: typeof m.depthWrite === 'boolean' ? m.depthWrite : true,
            emissiveHex: m.emissive ? m.emissive.getHex() : undefined,
            emissiveIntensity:
              typeof m.emissiveIntensity === 'number'
                ? m.emissiveIntensity
                : undefined,
          };
          m.userData.__studioOrig = orig;
        }

        const orig = m.userData.__studioOrig as MaterialOrigCache;
        touched.push(m);

        if (mode === 'solid') {
          if ('wireframe' in m) m.wireframe = orig.wireframe;
          m.transparent = orig.transparent;
          m.opacity = orig.opacity;
          m.depthWrite = orig.depthWrite;
          if (m.emissive && orig.emissiveHex !== undefined) {
            m.emissive.setHex(orig.emissiveHex);
          }
          if (orig.emissiveIntensity !== undefined) {
            m.emissiveIntensity = orig.emissiveIntensity;
          }
        } else if (mode === 'wireframe') {
          if ('wireframe' in m) m.wireframe = true;
          m.transparent = false;
          m.opacity = 1;
          m.depthWrite = true;
          if (m.emissive) {
            m.emissive.set('#60a5fa');
            m.emissiveIntensity = 0.25;
          }
        } else if (mode === 'xray') {
          if ('wireframe' in m) m.wireframe = false;
          m.transparent = true;
          m.opacity = Math.min(orig.opacity, 0.26);
          m.depthWrite = false;
          if (m.emissive) {
            m.emissive.set('#7dd3fc');
            m.emissiveIntensity = Math.max(orig.emissiveIntensity ?? 0, 0.32);
          }
        }
        m.needsUpdate = true;
      });
    });

    return () => {
      touched.forEach((mat) => {
        const m = mat as THREE.Material & {
          wireframe?: boolean;
          emissive?: THREE.Color;
          emissiveIntensity?: number;
        };
        const orig = m.userData.__studioOrig as MaterialOrigCache | undefined;
        if (!orig) return;
        if ('wireframe' in m) m.wireframe = orig.wireframe;
        m.transparent = orig.transparent;
        m.opacity = orig.opacity;
        m.depthWrite = orig.depthWrite;
        if (m.emissive && orig.emissiveHex !== undefined) {
          m.emissive.setHex(orig.emissiveHex);
        }
        if (orig.emissiveIntensity !== undefined) {
          m.emissiveIntensity = orig.emissiveIntensity;
        }
        m.needsUpdate = true;
      });
    };
  }, [mode, syncKey]);

  return <group ref={groupRef}>{children}</group>;
};

/* -------------------------------------------------------------------------- */
/* Interactive 3D Hotspot Pins Layer                                          */
/* -------------------------------------------------------------------------- */

const MAX_HOTSPOT_SLOTS = 4;

const HotspotPinsLayer: React.FC<{
  hotspots: HotspotItem[];
  activeHotspotId: string | null;
  onToggleHotspot: (id: string) => void;
}> = ({ hotspots, activeHotspotId, onToggleHotspot }) => (
  <group>
    {Array.from({ length: MAX_HOTSPOT_SLOTS }, (_, idx) => {
      const pin = hotspots[idx] ?? null;
      const open = pin !== null && activeHotspotId === pin.id;
      return (
        <Html
          key={`hotspot-slot-${idx}`}
          position={pin ? pin.position : [0, -100, 0]}
          center
          zIndexRange={[20, 0]}
        >
          {pin ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleHotspot(pin.id);
              }}
              aria-expanded={open}
              aria-label={`Điểm ghim ${pin.num}: ${pin.title}`}
              className={`font-mono-tech flex h-[26px] w-[26px] items-center justify-center rounded-full border text-[11px] font-semibold backdrop-blur-2xl select-none transition-all duration-200 ease-out active:scale-[0.95] ${
                open
                  ? 'scale-110 border-white bg-white text-neutral-950 shadow-[0_0_20px_rgba(255,255,255,0.55)]'
                  : 'border-white/50 bg-slate-950/65 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_4px_14px_rgba(0,0,0,0.5)] hover:scale-110 hover:border-white hover:bg-white/25'
              }`}
            >
              {pin.num}
            </button>
          ) : null}
        </Html>
      );
    })}
  </group>
);

/* -------------------------------------------------------------------------- */
/* Custom User .glb / .gltf Model Viewer with Auto-Normalization & Explode    */
/* -------------------------------------------------------------------------- */

const CustomGlbModel: React.FC<{
  url: string;
  explode: number;
  onLoaded: () => void;
  onError: (msg: string) => void;
}> = ({ url, explode, onLoaded, onError }) => {
  const [sceneGroup, setSceneGroup] = useState<THREE.Group | null>(null);
  const explodeTargetsRef = useRef<
    Array<{ mesh: THREE.Object3D; base: THREE.Vector3; dir: THREE.Vector3 }>
  >([]);

  useEffect(() => {
    let cancelled = false;
    const loader = new GLTFLoader();

    loader.load(
      url,
      (gltf) => {
        if (cancelled) return;
        const root = gltf.scene;

        // Compute bounding box and normalize to studio turntable
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const targetSize = 4.4;
        const scale = targetSize / maxDim;

        const wrapper = new THREE.Group();
        root.scale.setScalar(scale);
        root.position.set(
          -center.x * scale,
          -box.min.y * scale - 2.42,
          -center.z * scale,
        );
        wrapper.add(root);
        wrapper.updateMatrixWorld(true);

        const normBox = new THREE.Box3().setFromObject(wrapper);
        const normCenter = new THREE.Vector3();
        const normSize = new THREE.Vector3();
        normBox.getCenter(normCenter);
        normBox.getSize(normSize);
        const boundRadius = Math.max(normSize.length() * 0.5, 1.0);

        const targets: Array<{
          mesh: THREE.Object3D;
          base: THREE.Vector3;
          dir: THREE.Vector3;
        }> = [];
        const localBox = new THREE.Box3();
        const meshCenter = new THREE.Vector3();
        const invParentMat = new THREE.Matrix4();
        let meshIdx = 0;

        root.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.castShadow = true;
            child.receiveShadow = true;
            localBox.setFromObject(child);
            localBox.getCenter(meshCenter);
            const worldDir = meshCenter.clone().sub(normCenter);
            if (worldDir.lengthSq() < 1e-4) {
              const angle = meshIdx * 2.399963;
              worldDir.set(Math.cos(angle), 0.7, Math.sin(angle)).normalize();
            } else {
              worldDir.normalize();
            }
            meshIdx += 1;

            // Convert world displacement vector into the mesh's parent local space
            const worldOffset = worldDir.multiplyScalar(boundRadius * 0.52);
            const localDir = worldOffset.clone();
            if (child.parent) {
              invParentMat.copy(child.parent.matrixWorld).invert();
              localDir.transformDirection(invParentMat);
              const parentScale = new THREE.Vector3();
              child.parent.getWorldScale(parentScale);
              const avgScale = Math.max(
                (Math.abs(parentScale.x) +
                  Math.abs(parentScale.y) +
                  Math.abs(parentScale.z)) /
                  3,
                1e-4,
              );
              localDir.multiplyScalar(worldOffset.length() / avgScale);
            }

            targets.push({
              mesh: child,
              base: child.position.clone(),
              dir: localDir,
            });
          }
        });

        explodeTargetsRef.current = targets;
        setSceneGroup(wrapper);
        onLoaded();
      },
      undefined,
      () => {
        if (cancelled) return;
        setSceneGroup(null);
        onError('Không thể đọc tệp 3D này. Hãy chọn tệp .glb hoặc .gltf hợp lệ.');
      },
    );

    return () => {
      cancelled = true;
    };
  }, [url, onLoaded, onError]);

  useEffect(() => {
    explodeTargetsRef.current.forEach(({ mesh, base, dir }) => {
      mesh.position.copy(base).addScaledVector(dir, explode);
    });
  }, [explode, sceneGroup]);

  if (!sceneGroup) return null;
  return <primitive object={sceneGroup} />;
};

/* -------------------------------------------------------------------------- */
/* 10 Dedicated Interactive 3D Close-Up Sub-Models (with Exploded View)       */
/* -------------------------------------------------------------------------- */

interface SubModelProps {
  mechValue: number;
  explode: number;
}

const Raptor33Model: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const nozzleRefs = useRef<Array<THREE.Group | null>>([]);

  const outerPositions = useMemo(() => {
    const arr: Array<[number, number]> = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      arr.push([Math.cos(a) * 2.35, Math.sin(a) * 2.35]);
    }
    return arr;
  }, []);

  const middlePositions = useMemo(() => {
    const arr: Array<[number, number]> = [];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      arr.push([Math.cos(a) * 1.42, Math.sin(a) * 1.42]);
    }
    return arr;
  }, []);

  const corePositions = useMemo(() => {
    const arr: Array<[number, number]> = [];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      arr.push([Math.cos(a) * 0.56, Math.sin(a) * 0.56]);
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
  const outerRadialScale = 1 + explode * 0.85;
  const middleRadialScale = 1 + explode * 0.55;
  const coreRadialScale = 1 + explode * 0.48;

  return (
    <group rotation={[Math.PI * 0.68, 0, 0]} position={[0, 0.3, 0]}>
      {/* CAD vertical & radial alignment guides */}
      <CadGuideLine
        start={[0, 1.35 + explode * 3.1, 0]}
        end={[0, -explode * 3.9 - 0.5, 0]}
        explode={explode}
      />
      {[0, 5, 10, 15].map((idx) => {
        const [ox, oz] = outerPositions[idx];
        return (
          <CadGuideLine
            key={`r33-g-${idx}`}
            start={[ox, 0.2 - explode * 0.9, oz]}
            end={[ox * outerRadialScale, 0.2 - explode * 0.9, oz * outerRadialScale]}
            explode={explode}
          />
        );
      })}

      {/* Aft heatshield skirt */}
      <mesh position={[0, 1.35 + explode * 3.1, 0]}>
        <cylinderGeometry args={[2.85, 2.85, 2.1, 48, 1, true]} />
        <meshStandardMaterial
          color="#b4bcc8"
          metalness={0.88}
          roughness={0.26}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* Thrust puck bulkhead */}
      <mesh position={[0, 0.35 + explode * 1.25, 0]}>
        <cylinderGeometry args={[2.82, 2.82, 0.22, 48]} />
        <meshStandardMaterial color="#1e293b" metalness={0.78} roughness={0.5} />
      </mesh>

      {/* Outer ring: 20 fixed Raptor engines */}
      {outerPositions.map(([x, z], idx) => (
        <group
          key={`outer-${idx}`}
          position={[x * outerRadialScale, 0.2 - explode * 0.9, z * outerRadialScale]}
        >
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

      {/* Middle ring: 10 gimbal Raptor engines */}
      <group position={[0, -explode * 2.4, 0]}>
        {middlePositions.map(([x, z], idx) => (
          <group
            key={`mid-${idx}`}
            position={[x * middleRadialScale, 0.2, z * middleRadialScale]}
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

      {/* Core ring: 3 center gimbal Raptor engines */}
      <group position={[0, -explode * 3.9, 0]}>
        {corePositions.map(([x, z], idx) => (
          <group
            key={`core-${idx}`}
            position={[x * coreRadialScale, 0.2, z * coreRadialScale]}
            ref={(el) => {
              nozzleRefs.current[10 + idx] = el;
            }}
          >
            <mesh>
              <sphereGeometry args={[0.16, 12, 12]} />
              <meshStandardMaterial color="#f1f5f9" metalness={0.92} roughness={0.2} />
            </mesh>
            <mesh position={[0, -0.48, 0]}>
              <cylinderGeometry args={[0.15, 0.32, 0.96, 20, 1, true]} />
              <meshStandardMaterial
                color="#94a3b8"
                emissive="#c084fc"
                emissiveIntensity={emissiveIntensity * 0.45}
                metalness={0.88}
                roughness={0.24}
                side={THREE.DoubleSide}
              />
            </mesh>
            <mesh position={[0, -0.85 - mechValue * 0.45, 0]} rotation={[Math.PI, 0, 0]}>
              <coneGeometry args={[0.26, 0.65 + mechValue * 1.4, 16]} />
              <meshBasicMaterial
                color="#f5d0fe"
                transparent
                opacity={0.25 + mechValue * 0.68}
                toneMapped={false}
              />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
};

const HoldDown20Model: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const clampAngles = useMemo(
    () => Array.from({ length: 20 }, (_, i) => (i / 20) * Math.PI * 2),
    [],
  );

  return (
    <group position={[0, -0.45, 0]}>
      {/* CAD vertical & radial alignment guides */}
      <CadGuideLine
        start={[0, 0.9 + mechValue * 1.1 + explode * 3.2, 0]}
        end={[0, -0.45 - explode * 1.85, 0]}
        explode={explode}
      />
      {[0, 5, 10, 15].map((idx) => {
        const a = clampAngles[idx];
        return (
          <CadGuideLine
            key={`hd-g-${idx}`}
            start={[Math.cos(a) * 2.45, 0.36, Math.sin(a) * 2.45]}
            end={[
              Math.cos(a) * (2.45 + explode * 2.35),
              0.36 + explode * 1.35,
              Math.sin(a) * (2.45 + explode * 2.35),
            ]}
            explode={explode}
          />
        );
      })}

      {/* OLM main launch ring */}
      <mesh>
        <cylinderGeometry args={[3.4, 3.65, 0.65, 48]} />
        <meshStandardMaterial color="#3f4754" metalness={0.82} roughness={0.38} />
      </mesh>
      <mesh position={[0, 0.02, 0]}>
        <cylinderGeometry args={[2.15, 2.15, 0.72, 40]} />
        <meshStandardMaterial color="#090c12" metalness={0.5} roughness={0.8} />
      </mesh>

      {/* Water deluge cooling ring */}
      <mesh position={[0, -0.45 - explode * 1.85, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.3, 0.14, 12, 48]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.86} roughness={0.26} />
      </mesh>

      {/* 6 steel support legs */}
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const a = (i / 6) * Math.PI * 2;
        const r = 3.1 + explode * 1.65;
        return (
          <React.Fragment key={i}>
            <mesh
              position={[Math.cos(a) * r, -1.0 - explode * 1.35, Math.sin(a) * r]}
            >
              <cylinderGeometry args={[0.28, 0.34, 1.65, 16]} />
              <meshStandardMaterial color="#272e3a" metalness={0.75} roughness={0.45} />
            </mesh>
            {i % 2 === 0 && (
              <CadGuideLine
                start={[Math.cos(a) * 3.1, -0.35, Math.sin(a) * 3.1]}
                end={[Math.cos(a) * r, -1.0 - explode * 1.35, Math.sin(a) * r]}
                explode={explode}
              />
            )}
          </React.Fragment>
        );
      })}

      {/* Booster aft skirt reference */}
      <mesh position={[0, 0.9 + mechValue * 1.1 + explode * 3.2, 0]}>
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

      {/* 20 hydraulic hold-down clamps */}
      {clampAngles.map((angle, idx) => {
        const pivotOpen = mechValue * 0.92;
        return (
          <group key={idx} rotation={[0, angle, 0]}>
            <group position={[2.45 + explode * 2.35, 0.36 + explode * 1.35, 0]}>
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

const HotStageModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const struts = useMemo(
    () => Array.from({ length: 16 }, (_, i) => (i / 16) * Math.PI * 2),
    [],
  );

  return (
    <group position={[0, -0.15, 0]}>
      {/* CAD vertical & radial alignment guides */}
      <CadGuideLine
        start={[0, 1.8 + mechValue * 0.75 + explode * 3.2, 0]}
        end={[0, -1.25 - explode * 3.2, 0]}
        explode={explode}
      />
      {[0, 4, 8, 12].map((i) => {
        const a = struts[i];
        return (
          <CadGuideLine
            key={`hs-g-${i}`}
            start={[Math.cos(a) * 2.18, 0.26 + explode * 0.45, Math.sin(a) * 2.18]}
            end={[
              Math.cos(a) * (2.18 + explode * 2.15),
              0.26 + explode * 0.45,
              Math.sin(a) * (2.18 + explode * 2.15),
            ]}
            explode={explode}
          />
        );
      })}

      {/* Booster upper cylinder */}
      <mesh position={[0, -1.25 - explode * 3.2, 0]}>
        <cylinderGeometry args={[2.2, 2.2, 1.3, 44]} />
        <meshStandardMaterial color="#b0b8c5" metalness={0.88} roughness={0.24} />
      </mesh>

      {/* Thermal deflector dome (flattened realistically to prevent any overlap) */}
      <mesh
        position={[0, -0.65 - explode * 1.9, 0]}
        scale={[1, 0.48, 1]}
      >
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

      {/* Upper & lower mounting flanges */}
      <mesh position={[0, 0.95 + explode * 1.65, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.2, 0.11, 14, 48]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
      </mesh>
      <mesh position={[0, -0.42 - explode * 0.75, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.2, 0.11, 14, 48]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
      </mesh>

      {/* 16 open hot-stage vent truss struts */}
      {struts.map((angle, i) => (
        <group key={i} rotation={[0, angle, 0]}>
          <mesh position={[2.18 + explode * 2.15, 0.26 + explode * 0.45, 0]} rotation={[0.42, 0, 0]}>
            <boxGeometry args={[0.12, 1.52, 0.12]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.86} roughness={0.26} />
          </mesh>
          <mesh position={[2.18 + explode * 2.15, 0.26 + explode * 0.45, 0]} rotation={[-0.42, 0, 0]}>
            <boxGeometry args={[0.12, 1.52, 0.12]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.86} roughness={0.26} />
          </mesh>
        </group>
      ))}

      {/* Starship aft skirt */}
      <mesh position={[0, 1.8 + mechValue * 0.75 + explode * 3.2, 0]}>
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
        <group position={[0, 0.25 + explode * 0.45, 0]}>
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
              <mesh
                position={[2.2 + mechValue * 1.15 + explode * 1.85, 0, 0]}
                rotation={[0, 0, -Math.PI / 2]}
              >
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

const GridFinsModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const finAngles = [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2];
  const deflect = (mechValue - 0.5) * ((60 * Math.PI) / 180);
  const latticeBars = [-0.62, -0.31, 0, 0.31, 0.62];

  return (
    <group position={[0, -0.1, 0]}>
      {/* CAD vertical guide for top structural ring */}
      <CadGuideLine
        start={[0, 1.5, 0]}
        end={[0, 1.48 + explode * 2.05, 0]}
        explode={explode}
      />

      <mesh>
        <cylinderGeometry args={[1.42, 1.42, 3.0, 44]} />
        <meshStandardMaterial color="#b4bcc8" metalness={0.88} roughness={0.24} />
      </mesh>
      <mesh position={[0, 1.48 + explode * 2.05, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.42, 0.06, 12, 48]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.2} />
      </mesh>

      {finAngles.map((ang, idx) => {
        const sign = idx % 2 === 0 ? 1 : -1;
        return (
          <group key={idx} rotation={[0, ang, 0]}>
            {/* Radial CAD alignment axis per fin */}
            <CadGuideLine
              start={[1.42, 0.4, 0]}
              end={[1.66 + explode * 3.05, 0.4, 0]}
              explode={explode}
            />
            <mesh position={[1.46 + explode * 1.35, 0.35, 0]}>
              <boxGeometry args={[0.36, 0.95, 0.44]} />
              <meshStandardMaterial color="#334155" metalness={0.82} roughness={0.36} />
            </mesh>
            <group
              position={[1.66 + explode * 3.05, 0.4, 0]}
              rotation={[deflect * sign, 0, 0]}
            >
              <mesh rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.11, 0.11, 0.52, 16]} />
                <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.18} />
              </mesh>
              <group position={[1.12, 0, 0]}>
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

const FuelTanksModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const level = Math.max(0.08, mechValue);
  const ch4Height = 1.65 * level;
  const loxHeight = 1.95 * level;

  return (
    <group position={[0, -0.05, 0]}>
      {/* CAD multi-axis alignment guides connecting every sub-assembly back to center */}
      <CadGuideLine
        start={[0, 2.0 + explode * 3.2, 0]}
        end={[0, -2.05 - explode * 3.2, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[-explode * 2.8, 0, 0]}
        end={[explode * 3.6, 0.05 * (1 - explode), 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, 0.45 + ch4Height / 2, 0]}
        end={[explode * 2.4, 0.45 + ch4Height / 2 + explode * 1.35, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, -1.95 + loxHeight / 2, 0]}
        end={[explode * 2.4, -1.95 + loxHeight / 2 - explode * 1.45, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, -0.75, 0]}
        end={[0, -0.75, explode * 2.4]}
        explode={explode}
      />
      <CadGuideLine
        start={[-1.22, 0.1, 0.88]}
        end={[-1.22 - explode * 3.9, 0.1, 0.88]}
        explode={explode}
      />

      {/* Outer stainless 304L cutaway hull + stringer rings pushed FAR LEFT */}
      <group position={[-explode * 2.8, 0, 0]}>
        <mesh>
          <cylinderGeometry
            args={[1.65, 1.65, 4.4, 48, 1, true, Math.PI * 0.25, Math.PI * 1.5]}
          />
          <meshStandardMaterial
            color="#cbd5e1"
            metalness={0.9}
            roughness={0.22}
            side={THREE.DoubleSide}
          />
        </mesh>
        {[-1.8, -0.9, 0.1, 1.1, 1.95].map((yPos, i) => (
          <mesh key={i} position={[0, yPos, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[1.66, 0.035, 10, 48]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.28} />
          </mesh>
        ))}
      </group>

      {/* Top pressure dome pushed HIGH UP */}
      <mesh position={[0, 2.0 + explode * 3.2, 0]} scale={[1, 0.52, 1]}>
        <sphereGeometry args={[1.56, 36, 18, 0, Math.PI * 2, 0, Math.PI * 0.45]} />
        <meshStandardMaterial
          color="#94a3b8"
          metalness={0.85}
          roughness={0.28}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Middle common pressure bulkhead dome pushed FAR RIGHT */}
      <mesh position={[explode * 3.6, 0.05 * (1 - explode), 0]} scale={[1, 0.48, 1]}>
        <sphereGeometry args={[1.56, 36, 18, 0, Math.PI * 2, 0, Math.PI * 0.45]} />
        <meshStandardMaterial
          color="#e2e8f0"
          metalness={0.88}
          roughness={0.24}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Bottom aft dome pushed LOW DOWN */}
      <mesh
        position={[0, -2.05 - explode * 3.2, 0]}
        rotation={[Math.PI, 0, 0]}
        scale={[1, 0.52, 1]}
      >
        <sphereGeometry args={[1.56, 36, 18, 0, Math.PI * 2, 0, Math.PI * 0.42]} />
        <meshStandardMaterial
          color="#64748b"
          metalness={0.84}
          roughness={0.32}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Liquid Oxygen (LOX) upper volume pushed RIGHT & UP */}
      <mesh position={[explode * 2.4, 0.45 + ch4Height / 2 + explode * 1.35, 0]}>
        <cylinderGeometry args={[1.48, 1.48, ch4Height, 36]} />
        <meshStandardMaterial
          color="#38bdf8"
          emissive="#0284c7"
          emissiveIntensity={0.48}
          transparent
          opacity={0.58}
          roughness={0.16}
        />
      </mesh>

      {/* Liquid Methane (CH4) lower volume pushed RIGHT & DOWN */}
      <mesh position={[explode * 2.4, -1.95 + loxHeight / 2 - explode * 1.45, 0]}>
        <cylinderGeometry args={[1.48, 1.48, loxHeight, 36]} />
        <meshStandardMaterial
          color="#a855f7"
          emissive="#7e22ce"
          emissiveIntensity={0.45}
          transparent
          opacity={0.55}
          roughness={0.18}
        />
      </mesh>

      {/* Central LOX downcomer transfer pipe through lower CH4 tank pushed FORWARD */}
      <mesh position={[0, -0.75, explode * 2.4]}>
        <cylinderGeometry args={[0.18, 0.18, 2.7, 20]} />
        <meshStandardMaterial color="#f1f5f9" metalness={0.92} roughness={0.18} />
      </mesh>

      {/* External autogenous pressurization line pushed FAR LEFT */}
      <mesh position={[-1.22 - explode * 3.9, 0.1, 0.88]}>
        <cylinderGeometry args={[0.06, 0.06, 3.7, 12]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
      </mesh>
    </group>
  );
};

const ChopsticksModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const clampFactor = Math.min(1, mechValue / 0.65);
  const loadFactor = Math.max(0, (mechValue - 0.65) / 0.35);
  const armAngle = (1 - clampFactor) * 0.28;
  const cushionDrop = loadFactor * 0.22;

  return (
    <group position={[-1.15, -0.25, 0]}>
      {/* CAD X/Y/Z alignment guides */}
      <CadGuideLine
        start={[-1.4 - explode * 2.35, 0.2, 0]}
        end={[2.1 + explode * 1.65, 0.2, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0.8, 0.2, -(0.78 + explode * 2.55)]}
        end={[0.8, 0.2, 0.78 + explode * 2.55]}
        explode={explode}
      />
      <CadGuideLine
        start={[2.1 + explode * 1.65, 0.2, 0]}
        end={[2.1 + explode * 1.65, 0.72 - clampFactor * 0.18 - cushionDrop + explode * 2.35, 0]}
        explode={explode}
      />

      {/* Tower steel column */}
      <mesh position={[-1.4 - explode * 2.35, 0.2, 0]}>
        <boxGeometry args={[1.1, 4.1, 1.2]} />
        <meshStandardMaterial color="#272e3a" metalness={0.78} roughness={0.45} />
      </mesh>
      {/* Lift carriage assembly */}
      <mesh position={[-0.75 - explode * 0.9, 0.2 - cushionDrop * 0.4, 0]}>
        <boxGeometry args={[0.7, 1.45, 1.85]} />
        <meshStandardMaterial color="#525b6a" metalness={0.82} roughness={0.34} />
      </mesh>

      {/* Left & Right Mechazilla Chopstick Arms */}
      {[-1, 1].map((side) => (
        <group
          key={side}
          position={[
            -0.45 + explode * 0.55,
            0.2 - cushionDrop * 0.4,
            side * (0.78 + explode * 2.55),
          ]}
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
          {/* Hydraulic cushion damper rail */}
          <mesh position={[2.45, 0.34 - cushionDrop * 0.6 + explode * 1.05, -side * 0.1]}>
            <boxGeometry args={[3.4, 0.14, 0.16]} />
            <meshStandardMaterial
              color={loadFactor > 0.1 ? '#34d399' : '#3f4754'}
              emissive={loadFactor > 0.1 ? '#10b981' : '#000000'}
              emissiveIntensity={loadFactor > 0.1 ? 0.65 : 0}
              metalness={0.4}
              roughness={0.65}
            />
          </mesh>
          {/* Actuating piston strut */}
          <mesh position={[0.6, -0.5 - explode * 0.95, -side * 0.18]} rotation={[0, 0, 0.45]}>
            <cylinderGeometry args={[0.07, 0.07, 1.2, 12]} />
            <meshStandardMaterial color="#f8fafc" metalness={0.92} roughness={0.18} />
          </mesh>
        </group>
      ))}

      {/* Booster upper ring & catch pins */}
      <group
        position={[
          2.1 + explode * 1.65,
          0.72 - clampFactor * 0.18 - cushionDrop + explode * 2.35,
          0,
        ]}
      >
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
          <mesh key={side} position={[0, -0.15, side * (0.85 + explode * 1.15)]}>
            <boxGeometry args={[0.32, 0.24, 0.42]} />
            <meshStandardMaterial color="#ffffff" metalness={0.92} roughness={0.16} />
          </mesh>
        ))}
      </group>
    </group>
  );
};

const PezStarlinkModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const solarTex = useMemo(() => getSolarArrayTextures(), []);
  const metalPbr = useMemo(() => getRealPBRTextures('metal_plate_02', 2, 2), []);

  const doorOpen = Math.min(1, mechValue / 0.3);
  const ejectT = Math.max(0, Math.min(1, (mechValue - 0.18) / 0.44));
  const wingOpen = Math.max(0, Math.min(1, (mechValue - 0.48) / 0.52));

  const satX = ejectT * 2.55 + explode * 4.2;
  const satY = 0.68 * (1 - explode) - 0.15 * explode;
  const sledX = -0.92 + ejectT * 1.68;
  const segLen = 0.54;
  const segGap = explode * 0.18;
  const fold1 = (1 - wingOpen) * (Math.PI * 0.48);
  const fold2 = -(1 - wingOpen) * (Math.PI * 0.92);
  const fold3 = (1 - wingOpen) * (Math.PI * 0.92);

  return (
    <group position={[-0.65, 0, 0]}>
      {/* CAD vertical, hull, door, bay frame & Starlink V3 ejection axis guides */}
      <CadGuideLine
        start={[0, 1.9 + explode * 2.8, 0]}
        end={[0, -1.9 - explode * 2.6, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[-explode * 2.8, 0, 0]}
        end={[explode * 0.45, 0, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[1.82, 0.68 + doorOpen * 0.78, 0]}
        end={[1.82 + explode * 1.4, 0.68 + doorOpen * 0.78 + explode * 1.5, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, 0.68, 0]}
        end={[satX, satY, 0]}
        explode={explode}
      />

      {/* Curved payload bay stainless hull pushed FAR LEFT */}
      <mesh position={[-explode * 2.8, 0, 0]}>
        <cylinderGeometry
          args={[1.85, 1.85, 3.8, 40, 1, true, Math.PI * 0.35, Math.PI * 1.55]}
        />
        <meshStandardMaterial
          color="#cbd5e1"
          metalness={0.88}
          roughness={0.24}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Top & bottom structural bulkheads pushed HIGH UP & LOW DOWN */}
      <mesh position={[0, 1.9 + explode * 2.8, 0]}>
        <cylinderGeometry args={[1.85, 1.85, 0.12, 40]} />
        <meshStandardMaterial color="#475569" metalness={0.82} roughness={0.36} />
      </mesh>
      <mesh position={[0, -1.9 - explode * 2.6, 0]}>
        <cylinderGeometry args={[1.85, 1.85, 0.12, 40]} />
        <meshStandardMaterial color="#475569" metalness={0.82} roughness={0.36} />
      </mesh>

      {/* Mechanical Pez Bay Frame: brushed steel cage + twin guide rails + neutral white LED strip + pusher sled */}
      <group position={[-explode * 0.95, 0, 0]}>
        {/* 4 vertical brushed steel corner columns */}
        {[
          [-1.08, -0.78],
          [-1.08, 0.78],
          [1.08, -0.78],
          [1.08, 0.78],
        ].map(([cx, cz], idx) => (
          <mesh key={`col-${idx}`} position={[cx, -0.15, cz]}>
            <boxGeometry args={[0.09, 2.95, 0.09]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.86} roughness={0.3} />
          </mesh>
        ))}

        {/* Upper & lower perimeter crossbars */}
        {[-1.58, 1.32].map((cy, idx) => (
          <group key={`brace-${idx}`} position={[0, cy, 0]}>
            {[-0.78, 0.78].map((cz) => (
              <mesh key={`bx-${cz}`} position={[0, 0, cz]}>
                <boxGeometry args={[2.24, 0.08, 0.08]} />
                <meshStandardMaterial color="#64748b" metalness={0.84} roughness={0.32} />
              </mesh>
            ))}
            {[-1.08, 1.08].map((cx) => (
              <mesh key={`bz-${cx}`} position={[cx, 0, 0]}>
                <boxGeometry args={[0.08, 0.08, 1.64]} />
                <meshStandardMaterial color="#64748b" metalness={0.84} roughness={0.32} />
              </mesh>
            ))}
          </group>
        ))}

        {/* Twin machined steel guide rails along the +X ejection deck */}
        {[-0.72, 0.72].map((rz) => (
          <group key={`rail-${rz}`} position={[0.22, 0.64, rz]}>
            <mesh>
              <boxGeometry args={[2.75, 0.09, 0.09]} />
              <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.18} />
            </mesh>
            <mesh position={[0, 0.065, 0]}>
              <boxGeometry args={[2.72, 0.03, 0.04]} />
              <meshStandardMaterial color="#334155" metalness={0.82} roughness={0.36} />
            </mesh>
          </group>
        ))}

        {/* Neutral white interior LED inspection strip along upper Pez bay roof */}
        <group position={[0.1, 1.24, 0]}>
          <mesh>
            <boxGeometry args={[2.0, 0.045, 0.14]} />
            <meshStandardMaterial color="#334155" metalness={0.8} roughness={0.38} />
          </mesh>
          <mesh position={[0, -0.028, 0]}>
            <boxGeometry args={[1.92, 0.022, 0.085]} />
            <meshStandardMaterial
              color="#f8fafc"
              emissive="#eef2f6"
              emissiveIntensity={0.85}
              roughness={0.2}
            />
          </mesh>
        </group>

        {/* Mechanical pusher sled & twin actuator drive rods */}
        <group position={[sledX, 0.68, 0]}>
          <mesh>
            <boxGeometry args={[0.12, 0.16, 1.38]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.24} />
          </mesh>
          {[-0.58, 0.58].map((sz) => (
            <mesh key={`pad-${sz}`} position={[0.08, 0, sz]}>
              <boxGeometry args={[0.06, 0.12, 0.16]} />
              <meshStandardMaterial color="#d4a024" metalness={0.86} roughness={0.28} />
            </mesh>
          ))}
        </group>
        {[-0.48, 0.48].map((rz) => (
          <mesh
            key={`rod-${rz}`}
            position={[-1.02 + (sledX + 1.02) * 0.5, 0.68, rz]}
            rotation={[0, 0, Math.PI / 2]}
          >
            <cylinderGeometry
              args={[0.026, 0.026, Math.max(0.14, sledX + 1.05), 10]}
            />
            <meshStandardMaterial color="#e2e8f0" metalness={0.94} roughness={0.16} />
          </mesh>
        ))}
      </group>

      {/* Narrow sliding Pez dispenser door pushed RIGHT-UP */}
      <mesh position={[1.82 + explode * 1.4, 0.68 + doorOpen * 0.78 + explode * 1.5, 0]}>
        <boxGeometry args={[0.1, 0.72, 1.85]} />
        <meshStandardMaterial color="#f8fafc" metalness={0.9} roughness={0.2} />
      </mesh>

      {/* 6 stacked slim Starlink V3 wafers fanned out cleanly vertically */}
      {[0, 1, 2, 3, 4, 5].map((idx) => (
        <group
          key={`wafer-${idx}`}
          position={[
            explode * 0.45 + (idx - 2.5) * explode * 0.06,
            -1.32 + idx * (0.24 + explode * 0.42) - explode * 0.55,
            0,
          ]}
        >
          <mesh>
            <boxGeometry args={[1.68, 0.075, 1.18]} />
            <meshStandardMaterial
              color="#94a3b8"
              map={metalPbr?.map}
              normalMap={metalPbr?.normalMap}
              roughnessMap={metalPbr?.roughnessMap}
              metalness={0.82}
              roughness={0.34}
            />
          </mesh>
          {/* Stowed dark silicon top laminate on each wafer */}
          <mesh position={[0, 0.044, 0]}>
            <boxGeometry args={[1.56, 0.016, 1.06]} />
            <meshStandardMaterial color="#0f1f3a" metalness={0.35} roughness={0.26} />
          </mesh>
        </group>
      ))}

      {/* Sculpted Starlink V3 Satellite pushed FAR RIGHT */}
      <group position={[satX, satY, 0]}>
        {/* Internal satellite CAD explosion guides */}
        <CadGuideLine
          start={[0, -0.05, 0]}
          end={[0, -0.1 - explode * 1.12, 0]}
          explode={explode}
        />
        <CadGuideLine
          start={[0, 0, -(0.48 + explode * 0.85)]}
          end={[0, 0, 0.48 + explode * 0.85]}
          explode={explode}
        />

        {/* Machined alloy bus chassis (metal_plate_02 PBR) */}
        <mesh>
          <boxGeometry args={[1.44, 0.11, 0.96]} />
          <meshStandardMaterial
            color="#cbd5e1"
            map={metalPbr?.map}
            normalMap={metalPbr?.normalMap}
            roughnessMap={metalPbr?.roughnessMap}
            aoMap={metalPbr?.aoMap}
            metalness={0.84}
            roughness={0.34}
          />
        </mesh>
        {/* Dorsal avionics spine & structural side rails */}
        <mesh position={[0.04, 0.072, 0]}>
          <boxGeometry args={[1.18, 0.038, 0.56]} />
          <meshStandardMaterial color="#64748b" metalness={0.86} roughness={0.28} />
        </mesh>
        {[-0.46, 0.46].map((rz) => (
          <mesh key={`bus-rail-${rz}`} position={[0, 0.01, rz]}>
            <boxGeometry args={[1.46, 0.125, 0.05]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.22} />
          </mesh>
        ))}

        {/* 2 Gold-ringed optical laser terminal pods */}
        {[-0.28, 0.28].map((lz, idx) => (
          <group key={`laser-${idx}`} position={[0.52, 0.095, lz]}>
            {/* Anodized turret housing */}
            <mesh>
              <cylinderGeometry args={[0.085, 0.1, 0.09, 20]} />
              <meshStandardMaterial color="#334155" metalness={0.86} roughness={0.28} />
            </mesh>
            {/* Gold anodized precision collar ring */}
            <mesh position={[0, 0.036, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.086, 0.018, 10, 24]} />
              <meshStandardMaterial color="#d4af37" metalness={0.92} roughness={0.22} />
            </mesh>
            {/* Deep sapphire optical transceiver lens */}
            <mesh position={[0, 0.05, 0]}>
              <cylinderGeometry args={[0.062, 0.062, 0.02, 18]} />
              <meshPhysicalMaterial
                color="#0f172a"
                metalness={0.2}
                roughness={0.08}
                clearcoat={1}
                clearcoatRoughness={0.06}
              />
            </mesh>
          </group>
        ))}

        {/* Gold Kapton MLI hinge collars at both wing roots */}
        {[-1, 1].map((side) => (
          <group key={`kapton-${side}`} position={[0, 0, side * 0.49]}>
            {[-0.36, 0.36].map((hx, idx) => (
              <mesh key={`kh-${idx}`} position={[hx, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.048, 0.048, 0.24, 14]} />
                <meshStandardMaterial color="#d4a024" metalness={0.88} roughness={0.28} />
              </mesh>
            ))}
          </group>
        ))}

        {/* Aft Argon Hall-effect ion thruster nozzle with subtle blue-violet plasma glow */}
        <group position={[-0.78, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <mesh>
            <cylinderGeometry args={[0.11, 0.145, 0.16, 22]} />
            <meshStandardMaterial color="#334155" metalness={0.88} roughness={0.26} />
          </mesh>
          {/* Ceramic discharge channel ring */}
          <mesh position={[0, 0.075, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.082, 0.018, 10, 24]} />
            <meshStandardMaterial
              color="#c4b5fd"
              emissive="#6366f1"
              emissiveIntensity={0.5 + ejectT * 0.75}
              roughness={0.25}
            />
          </mesh>
          {/* Subtle blue-violet Argon ion exhaust plume */}
          {ejectT > 0.12 && (
            <mesh position={[0, 0.26 + ejectT * 0.12, 0]}>
              <coneGeometry args={[0.085, 0.36 + ejectT * 0.22, 18, 1, true]} />
              <meshBasicMaterial
                color="#818cf8"
                transparent
                opacity={0.18 + ejectT * 0.28}
                side={THREE.DoubleSide}
                depthWrite={false}
              />
            </mesh>
          )}
        </group>

        {/* Nadir phased-array antenna deck (4 ceramic-grey tiles, separates DOWN in Exploded View) */}
        <group position={[0, -0.072 - explode * 1.12, 0]}>
          <mesh>
            <boxGeometry args={[1.34, 0.032, 0.86]} />
            <meshStandardMaterial color="#1e293b" metalness={0.78} roughness={0.42} />
          </mesh>
          {[
            [-0.32, -0.2],
            [0.32, -0.2],
            [-0.32, 0.2],
            [0.32, 0.2],
          ].map(([tx, tz], idx) => (
            <mesh key={`tile-${idx}`} position={[tx, -0.022, tz]}>
              <boxGeometry args={[0.58, 0.026, 0.36]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.22} roughness={0.52} />
            </mesh>
          ))}
        </group>

        {/* 2 Symmetric 3-Segment Accordion Solar Array Wings (1024px Photovoltaic PBR) */}
        {[-1, 1].map((side) => (
          <group
            key={`wing-${side}`}
            position={[0, 0, side * (0.5 + explode * 0.85)]}
            rotation={[side * fold1, 0, 0]}
          >
            {/* Segment 1 (Root panel) */}
            <group position={[0, 0, side * (segLen * 0.5)]}>
              <mesh>
                <boxGeometry args={[1.36, 0.026, segLen]} />
                <meshStandardMaterial color="#1e293b" metalness={0.74} roughness={0.38} />
              </mesh>
              <mesh position={[0, 0.016, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[1.3, segLen - 0.04]} />
                <meshStandardMaterial
                  color="#ffffff"
                  map={solarTex?.map}
                  normalMap={solarTex?.normalMap}
                  roughnessMap={solarTex?.roughnessMap}
                  bumpMap={solarTex?.bumpMap}
                  bumpScale={0.012}
                  metalness={0.26}
                  roughness={0.22}
                />
              </mesh>
            </group>

            {/* Segment 2 (Mid accordion panel) */}
            <group
              position={[0, 0, side * (segLen + segGap)]}
              rotation={[side * fold2, 0, 0]}
            >
              {/* Gold Kapton inter-panel hinge pin */}
              <mesh rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.022, 0.022, 1.24, 10]} />
                <meshStandardMaterial color="#d4a024" metalness={0.88} roughness={0.26} />
              </mesh>
              <group position={[0, 0, side * (segLen * 0.5)]}>
                <mesh>
                  <boxGeometry args={[1.36, 0.026, segLen]} />
                  <meshStandardMaterial color="#1e293b" metalness={0.74} roughness={0.38} />
                </mesh>
                <mesh position={[0, 0.016, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                  <planeGeometry args={[1.3, segLen - 0.04]} />
                  <meshStandardMaterial
                    color="#ffffff"
                    map={solarTex?.map}
                    normalMap={solarTex?.normalMap}
                    roughnessMap={solarTex?.roughnessMap}
                    bumpMap={solarTex?.bumpMap}
                    bumpScale={0.012}
                    metalness={0.26}
                    roughness={0.22}
                  />
                </mesh>
              </group>

              {/* Segment 3 (Tip accordion panel) */}
              <group
                position={[0, 0, side * (segLen + segGap)]}
                rotation={[side * fold3, 0, 0]}
              >
                <mesh rotation={[0, 0, Math.PI / 2]}>
                  <cylinderGeometry args={[0.022, 0.022, 1.24, 10]} />
                  <meshStandardMaterial color="#d4a024" metalness={0.88} roughness={0.26} />
                </mesh>
                <group position={[0, 0, side * (segLen * 0.5)]}>
                  <mesh>
                    <boxGeometry args={[1.36, 0.026, segLen]} />
                    <meshStandardMaterial color="#1e293b" metalness={0.74} roughness={0.38} />
                  </mesh>
                  <mesh position={[0, 0.016, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                    <planeGeometry args={[1.3, segLen - 0.04]} />
                    <meshStandardMaterial
                      color="#ffffff"
                      map={solarTex?.map}
                      normalMap={solarTex?.normalMap}
                      roughnessMap={solarTex?.roughnessMap}
                      bumpMap={solarTex?.bumpMap}
                      bumpScale={0.012}
                      metalness={0.26}
                      roughness={0.22}
                    />
                  </mesh>
                </group>
              </group>
            </group>
          </group>
        ))}
      </group>
    </group>
  );
};

const HeatShieldModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const tiles = useMemo(() => {
    const list: Array<{ x: number; y: number; z: number; rotY: number; nx: number; nz: number }> = [];
    const rows = 9;
    const cols = 8;
    const radius = 2.45;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const y = -1.6 + r * 0.4;
        const offset = (r % 2) * 0.095;
        const theta = -0.72 + c * 0.2 + offset;
        const nx = Math.sin(theta);
        const nz = Math.cos(theta);
        list.push({
          x: nx * radius,
          y,
          z: nz * radius - 2.0,
          rotY: theta,
          nx,
          nz,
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
      {/* Radial CAD guides across 3 thermal protection layers */}
      {[
        [-1.1, 1.1],
        [1.1, 1.1],
        [-1.1, -1.1],
        [1.1, -1.1],
      ].map(([gx, gy], idx) => (
        <CadGuideLine
          key={`ht-g-${idx}`}
          start={[gx, gy, -0.05 - explode * 2.05]}
          end={[gx * 1.22, gy * 1.22, 0.4 + explode * 2.25]}
          explode={explode}
        />
      ))}

      {/* Layer 1: Stainless steel 304L hull */}
      <mesh position={[0, 0, -2.0 - explode * 2.05]}>
        <cylinderGeometry args={[2.38, 2.38, 3.8, 40, 1, true, -0.88, 1.76]} />
        <meshStandardMaterial
          color="#cbd5e1"
          metalness={0.9}
          roughness={0.22}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Layer 2: Ceramic fiber thermal blanket liner */}
      <mesh position={[0, 0, -2.0 - explode * 0.15]}>
        <cylinderGeometry args={[2.415, 2.415, 3.74, 40, 1, true, -0.85, 1.7]} />
        <meshStandardMaterial
          color="#e7e5e4"
          metalness={0.12}
          roughness={0.88}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Layer 3: Hexagonal silica thermal tiles */}
      {tiles.map((tile, idx) => (
        <mesh
          key={idx}
          position={[
            tile.x + tile.nx * explode * 2.25,
            tile.y * (1 + explode * 0.34),
            tile.z + tile.nz * explode * 2.25,
          ]}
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

const Flaps4Model: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const flapRad = (mechValue * 75 * Math.PI) / 180;

  return (
    <group rotation={[0, 0, Math.PI * 0.15]} position={[0, -0.1, 0]}>
      {/* CAD vertical, Z-belly & lateral flap alignment guides */}
      <CadGuideLine
        start={[0, 1.2, 0]}
        end={[0, 1.95 + explode * 2.45, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, -0.35, 0.82]}
        end={[0, -0.35, 0.85 + explode * 2.35]}
        explode={explode}
      />
      {[-1, 1].map((side) => (
        <React.Fragment key={`fl-g-${side}`}>
          <CadGuideLine
            start={[side * 0.72, 1.55, 0]}
            end={[side * (0.72 + explode * 2.4), 1.55 + explode * 1.25, 0]}
            explode={explode}
          />
          <CadGuideLine
            start={[side * 0.82, -1.15, 0]}
            end={[side * (0.82 + explode * 2.55), -1.15 - explode * 0.9, 0]}
            explode={explode}
          />
        </React.Fragment>
      ))}

      {/* Main Starship stainless body */}
      <mesh position={[0, -0.35, 0]}>
        <cylinderGeometry args={[0.82, 0.82, 3.1, 40]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.22} />
      </mesh>
      {/* Nosecone fairing */}
      <mesh position={[0, 1.95 + explode * 2.45, 0]}>
        <coneGeometry args={[0.82, 1.5, 40]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
      </mesh>
      {/* Belly heatshield layer */}
      <mesh position={[0, -0.35, 0.02 + explode * 2.35]}>
        <cylinderGeometry
          args={[0.835, 0.835, 3.08, 32, 1, true, -Math.PI * 0.45, Math.PI * 0.9]}
        />
        <meshStandardMaterial color="#18181b" metalness={0.3} roughness={0.75} />
      </mesh>

      {/* Forward 2 aerodynamic flaps */}
      {[-1, 1].map((side) => (
        <group
          key={`fwd-${side}`}
          position={[side * (0.72 + explode * 2.4), 1.55 + explode * 1.25, 0]}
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

      {/* Aft 2 aerodynamic flaps */}
      {[-1, 1].map((side) => (
        <group
          key={`aft-${side}`}
          position={[side * (0.82 + explode * 2.55), -1.15 - explode * 0.9, 0]}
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

const RaptorVacModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const centerRefs = useRef<Array<THREE.Group | null>>([]);

  const rvacPositions = useMemo(
    () =>
      [0, 1, 2].map((i) => {
        const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
        return [Math.cos(a) * 1.42, Math.sin(a) * 1.42] as [number, number];
      }),
    [],
  );

  const slPositions = useMemo(
    () =>
      [0, 1, 2].map((i) => {
        const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
        return [Math.cos(a) * 0.54, Math.sin(a) * 0.54] as [number, number];
      }),
    [],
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

  const rvacSpread = 1 + explode * 1.15;

  return (
    <group rotation={[Math.PI * 0.68, 0, 0]} position={[0, 0.35, 0]}>
      {/* CAD vertical & radial alignment guides */}
      <CadGuideLine
        start={[0, 1.25 + explode * 3.0, 0]}
        end={[0, -explode * 3.2 - 0.55, 0]}
        explode={explode}
      />
      {rvacPositions.map(([x, z], idx) => (
        <CadGuideLine
          key={`rv-g-${idx}`}
          start={[x, 0.2 - explode * 0.9, z]}
          end={[x * rvacSpread, 0.2 - explode * 0.9, z * rvacSpread]}
          explode={explode}
        />
      ))}

      {/* Aft skirt */}
      <mesh position={[0, 1.25 + explode * 3.0, 0]}>
        <cylinderGeometry args={[2.55, 2.55, 2.0, 48, 1, true]} />
        <meshStandardMaterial
          color="#cbd5e1"
          metalness={0.9}
          roughness={0.22}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* Thrust bulkhead */}
      <mesh position={[0, 0.3 + explode * 1.15, 0]}>
        <cylinderGeometry args={[2.52, 2.52, 0.2, 48]} />
        <meshStandardMaterial color="#1e293b" metalness={0.78} roughness={0.48} />
      </mesh>

      {/* 3 Raptor Vacuum giant bells */}
      {rvacPositions.map(([x, z], idx) => (
        <group
          key={`rvac-${idx}`}
          position={[x * rvacSpread, 0.2 - explode * 0.9, z * rvacSpread]}
        >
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

      {/* 3 center Sea-Level gimbal engines */}
      <group position={[0, -explode * 3.2, 0]}>
        {slPositions.map(([x, z], idx) => (
          <group
            key={`sl-${idx}`}
            position={[x * (1 + explode * 0.78), 0.2, z * (1 + explode * 0.78)]}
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
    </group>
  );
};

const HeaderTanksModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const flowGlow = 0.25 + mechValue * 1.1;

  return (
    <group position={[0, -0.25, 0]}>
      {/* CAD alignment guides */}
      <CadGuideLine
        start={[-explode * 2.6, 0.45, 0]}
        end={[0, 0.45, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, 1.15, 0]}
        end={[explode * 2.1, 1.15 + explode * 1.45, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, -0.25, 0]}
        end={[explode * 2.1, -0.25 - explode * 1.35, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, -0.85, 0.35]}
        end={[0, -0.85, 0.65 + explode * 2.25]}
        explode={explode}
      />

      {/* Outer stainless ogive nosecone cutaway fairing pushed LEFT */}
      <group position={[-explode * 2.6, 0, 0]}>
        <mesh position={[0, 0.6, 0]}>
          <coneGeometry args={[1.68, 3.9, 44, 1, true, Math.PI * 0.28, Math.PI * 1.44]} />
          <meshStandardMaterial
            color="#cbd5e1"
            metalness={0.9}
            roughness={0.22}
            side={THREE.DoubleSide}
          />
        </mesh>
        <mesh position={[0, -1.32, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[1.68, 0.055, 12, 48]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.24} />
        </mesh>
      </group>

      {/* Upper CH4 spherical header tank pushed UP-RIGHT */}
      <group position={[explode * 2.1, 1.15 + explode * 1.45, 0]}>
        <mesh>
          <sphereGeometry args={[0.66, 32, 24]} />
          <meshStandardMaterial
            color="#a855f7"
            emissive="#7e22ce"
            emissiveIntensity={0.35 + mechValue * 0.35}
            metalness={0.78}
            roughness={0.24}
          />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.67, 0.035, 10, 36]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.18} />
        </mesh>
      </group>

      {/* Lower LOX spherical header tank pushed DOWN-RIGHT */}
      <group position={[explode * 2.1, -0.25 - explode * 1.35, 0]}>
        <mesh>
          <sphereGeometry args={[0.84, 36, 28]} />
          <meshStandardMaterial
            color="#38bdf8"
            emissive="#0284c7"
            emissiveIntensity={0.38 + mechValue * 0.38}
            metalness={0.8}
            roughness={0.22}
          />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.85, 0.04, 12, 40]} />
          <meshStandardMaterial color="#f1f5f9" metalness={0.92} roughness={0.18} />
        </mesh>
      </group>

      {/* Pressurized feed manifolds & transfer lines pushed FRONT */}
      <group position={[0, -0.85, 0.65 + explode * 2.25]}>
        <mesh position={[-0.24, 0.55, 0]}>
          <cylinderGeometry args={[0.075, 0.075, 2.55, 16]} />
          <meshStandardMaterial
            color="#e2e8f0"
            emissive="#7dd3fc"
            emissiveIntensity={flowGlow * 0.35}
            metalness={0.92}
            roughness={0.18}
          />
        </mesh>
        <mesh position={[0.24, 0.85, 0]}>
          <cylinderGeometry args={[0.065, 0.065, 3.05, 16]} />
          <meshStandardMaterial
            color="#e2e8f0"
            emissive="#c084fc"
            emissiveIntensity={flowGlow * 0.35}
            metalness={0.92}
            roughness={0.18}
          />
        </mesh>
        <mesh position={[0, -0.45, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.11, 0.11, 0.92, 16]} />
          <meshStandardMaterial color="#64748b" metalness={0.86} roughness={0.28} />
        </mesh>
      </group>
    </group>
  );
};

const DelugePlateModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const nozzleCoords = useMemo(() => {
    const pts: Array<[number, number]> = [[0, 0]];
    for (let ring = 1; ring <= 2; ring++) {
      const count = ring === 1 ? 8 : 16;
      const r = ring === 1 ? 0.95 : 1.85;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2;
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
    }
    return pts;
  }, []);

  const baffleAngles = useMemo(
    () => Array.from({ length: 8 }, (_, i) => (i / 8) * Math.PI * 2),
    [],
  );

  return (
    <group position={[0, -0.15, 0]}>
      {/* CAD vertical alignment guides */}
      <CadGuideLine
        start={[0, 0.55 + explode * 2.2, 0]}
        end={[0, -0.65 - explode * 2.1, 0]}
        explode={explode}
      />
      {[0, 2, 4, 6].map((idx) => {
        const a = baffleAngles[idx];
        return (
          <CadGuideLine
            key={`dp-g-${idx}`}
            start={[Math.cos(a) * 1.9, 0.55 + explode * 2.2, Math.sin(a) * 1.9]}
            end={[Math.cos(a) * 1.9, -0.65 - explode * 2.1, Math.sin(a) * 1.9]}
            explode={explode}
          />
        );
      })}

      {/* Top thick perforated water-cooled steel deflector plate pushed UP */}
      <group position={[0, 0.55 + explode * 2.2, 0]}>
        <mesh>
          <cylinderGeometry args={[2.38, 2.46, 0.24, 48]} />
          <meshStandardMaterial color="#475569" metalness={0.86} roughness={0.34} />
        </mesh>
        {nozzleCoords.map(([x, z], idx) => (
          <group key={idx} position={[x, 0.14, z]}>
            <mesh>
              <cylinderGeometry args={[0.07, 0.09, 0.08, 12]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.22} />
            </mesh>
            {mechValue > 0.06 && (
              <mesh position={[0, 0.25 + mechValue * 0.62, 0]}>
                <coneGeometry args={[0.06 + mechValue * 0.12, 0.45 + mechValue * 1.25, 10]} />
                <meshBasicMaterial
                  color="#bae6fd"
                  transparent
                  opacity={0.24 + mechValue * 0.45}
                  toneMapped={false}
                />
              </mesh>
            )}
          </group>
        ))}
      </group>

      {/* Internal baffle distribution channels at CENTER */}
      <group position={[0, 0, 0]}>
        <mesh>
          <cylinderGeometry args={[2.22, 2.22, 0.34, 40, 1, true]} />
          <meshStandardMaterial
            color="#334155"
            metalness={0.82}
            roughness={0.38}
            side={THREE.DoubleSide}
          />
        </mesh>
        {baffleAngles.map((a, idx) => (
          <mesh key={idx} rotation={[0, a, 0]}>
            <boxGeometry args={[4.3, 0.28, 0.08]} />
            <meshStandardMaterial color="#64748b" metalness={0.84} roughness={0.34} />
          </mesh>
        ))}
        <mesh>
          <cylinderGeometry args={[0.68, 0.68, 0.36, 24]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.26} />
        </mesh>
      </group>

      {/* Bottom supply manifold ring & feeder pipes pushed DOWN */}
      <group position={[0, -0.65 - explode * 2.1, 0]}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[2.18, 0.22, 16, 48]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.26} />
        </mesh>
        {[0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2].map((a, idx) => (
          <mesh
            key={idx}
            position={[Math.cos(a) * 1.1, 0, Math.sin(a) * 1.1]}
            rotation={[0, -a, Math.PI / 2]}
          >
            <cylinderGeometry args={[0.14, 0.14, 2.1, 16]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.22} />
          </mesh>
        ))}
      </group>
    </group>
  );
};

const QdArmModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const swingRad = mechValue * ((55 * Math.PI) / 180) * (1 - explode * 0.65);

  return (
    <group position={[0, -0.1, 0]}>
      {/* CAD horizontal & vertical alignment guides */}
      <CadGuideLine
        start={[-2.0 - explode * 2.1, 0.1, 0]}
        end={[2.1 + explode * 2.2, 0.1, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, -0.1, 0]}
        end={[0, -0.85 - explode * 1.9, 0]}
        explode={explode}
      />

      {/* Tower hinge pivot assembly pushed LEFT */}
      <group position={[-2.0 - explode * 2.1, 0.1, 0]}>
        <mesh>
          <boxGeometry args={[0.72, 2.4, 0.92]} />
          <meshStandardMaterial color="#272e3a" metalness={0.8} roughness={0.42} />
        </mesh>
        <mesh position={[0.45, 0, 0]}>
          <cylinderGeometry args={[0.24, 0.24, 1.5, 20]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.2} />
        </mesh>
      </group>

      {/* Articulated lattice truss boom at CENTER */}
      <group rotation={[0, swingRad, 0]}>
        <mesh position={[0, 0.42, 0.28]}>
          <boxGeometry args={[3.3, 0.12, 0.12]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.26} />
        </mesh>
        <mesh position={[0, 0.42, -0.28]}>
          <boxGeometry args={[3.3, 0.12, 0.12]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.26} />
        </mesh>
        <mesh position={[0, -0.22, 0.28]}>
          <boxGeometry args={[3.3, 0.12, 0.12]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.86} roughness={0.28} />
        </mesh>
        <mesh position={[0, -0.22, -0.28]}>
          <boxGeometry args={[3.3, 0.12, 0.12]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.86} roughness={0.28} />
        </mesh>
        {[-1.2, -0.4, 0.4, 1.2].map((xPos, idx) => (
          <React.Fragment key={idx}>
            <mesh position={[xPos, 0.1, 0.28]} rotation={[0, 0, idx % 2 === 0 ? 0.65 : -0.65]}>
              <boxGeometry args={[0.08, 0.78, 0.08]} />
              <meshStandardMaterial color="#e2e8f0" metalness={0.86} roughness={0.26} />
            </mesh>
            <mesh position={[xPos, 0.1, -0.28]} rotation={[0, 0, idx % 2 === 0 ? -0.65 : 0.65]}>
              <boxGeometry args={[0.08, 0.78, 0.08]} />
              <meshStandardMaterial color="#e2e8f0" metalness={0.86} roughness={0.26} />
            </mesh>
          </React.Fragment>
        ))}

        {/* Quick-disconnect coupler head & twin stabilizer jaws pushed RIGHT */}
        <group position={[2.0 + explode * 2.2, 0.1, 0]}>
          <mesh>
            <boxGeometry args={[0.68, 0.84, 0.88]} />
            <meshStandardMaterial color="#475569" metalness={0.84} roughness={0.32} />
          </mesh>
          {[-1, 1].map((side) => (
            <mesh
              key={side}
              position={[0.58, 0, side * 0.48]}
              rotation={[0, -side * 0.35, 0]}
            >
              <boxGeometry args={[0.82, 0.22, 0.16]} />
              <meshStandardMaterial color="#f8fafc" metalness={0.92} roughness={0.18} />
            </mesh>
          ))}
          <mesh position={[0.42, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.16, 0.18, 0.32, 18]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#0284c7"
              emissiveIntensity={mechValue < 0.2 ? 0.65 : 0.1}
              metalness={0.86}
              roughness={0.24}
            />
          </mesh>
        </group>

        {/* Cryogenic flex hoses & purge lines pushed DOWN */}
        <group position={[0, -0.85 - explode * 1.9, 0]}>
          <mesh position={[0, 0, 0.18]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.09, 0.09, 3.1, 16]} />
            <meshStandardMaterial color="#38bdf8" metalness={0.78} roughness={0.28} />
          </mesh>
          <mesh position={[0, 0, -0.18]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.085, 0.085, 3.1, 16]} />
            <meshStandardMaterial color="#a855f7" metalness={0.78} roughness={0.28} />
          </mesh>
        </group>
      </group>
    </group>
  );
};

const DrawworksModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const drumRef = useRef<THREE.Group | null>(null);
  const sheaveRef = useRef<THREE.Group | null>(null);

  useFrame((_, delta) => {
    const spin = delta * (0.4 + mechValue * 2.4);
    if (drumRef.current) drumRef.current.rotation.x += spin;
    if (sheaveRef.current) sheaveRef.current.rotation.x += spin * 1.4;
  });

  return (
    <group position={[0, -0.25, 0]}>
      {/* CAD vertical, lateral & depth alignment guides */}
      <CadGuideLine
        start={[0, 1.65 + explode * 1.9, 0]}
        end={[0, -0.45, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[-1.55 - explode * 1.95, -0.45, 0]}
        end={[1.55 + explode * 1.95, -0.45, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, 0.6, -(0.52 + explode * 1.65)]}
        end={[0, 0.6, 0.52 + explode * 1.65]}
        explode={explode}
      />

      {/* Crown pulley sheave block pushed UP */}
      <group position={[0, 1.65 + explode * 1.9, 0]}>
        <mesh>
          <boxGeometry args={[1.65, 0.34, 1.15]} />
          <meshStandardMaterial color="#334155" metalness={0.82} roughness={0.36} />
        </mesh>
        <group ref={sheaveRef} position={[0, -0.1, 0]}>
          {[-0.42, 0, 0.42].map((xPos, idx) => (
            <mesh key={idx} position={[xPos, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.42, 0.42, 0.14, 28]} />
              <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.22} />
            </mesh>
          ))}
        </group>
      </group>

      {/* Front & back tension cable bundles pushed FRONT / BACK */}
      {[-1, 1].map((side) => (
        <group key={side} position={[0, 0.6, side * (0.52 + explode * 1.65)]}>
          {[-0.42, 0, 0.42].map((xPos, idx) => (
            <mesh key={idx} position={[xPos, 0, 0]}>
              <cylinderGeometry args={[0.032, 0.032, 2.25, 10]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.92} roughness={0.2} />
            </mesh>
          ))}
        </group>
      ))}

      {/* Central heavy winch drum at CENTER */}
      <group position={[0, -0.45, 0]}>
        <group ref={drumRef}>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.62, 0.62, 1.75, 32]} />
            <meshStandardMaterial color="#64748b" metalness={0.86} roughness={0.32} />
          </mesh>
          {[-0.86, 0.86].map((xPos, idx) => (
            <mesh key={idx} position={[xPos, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.88, 0.88, 0.1, 32]} />
              <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.22} />
            </mesh>
          ))}
          {[-0.6, -0.3, 0, 0.3, 0.6].map((xPos, idx) => (
            <mesh key={`g-${idx}`} position={[xPos, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
              <torusGeometry args={[0.64, 0.028, 8, 32]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.92} roughness={0.24} />
            </mesh>
          ))}
        </group>
        {/* Base skid frame */}
        <mesh position={[0, -0.95, 0]}>
          <boxGeometry args={[2.25, 0.18, 1.35]} />
          <meshStandardMaterial color="#1e293b" metalness={0.78} roughness={0.46} />
        </mesh>
      </group>

      {/* Left & Right electric drive motors + disc brakes pushed LEFT / RIGHT */}
      {[-1, 1].map((side) => (
        <group key={side} position={[side * (1.55 + explode * 1.95), -0.45, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.42, 0.42, 0.96, 24]} />
            <meshStandardMaterial color="#475569" metalness={0.84} roughness={0.32} />
          </mesh>
          <mesh position={[-side * 0.52, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.56, 0.56, 0.09, 28]} />
            <meshStandardMaterial
              color="#f59e0b"
              emissive="#d97706"
              emissiveIntensity={mechValue * 0.45}
              metalness={0.82}
              roughness={0.28}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
};

const FlapActuatorsModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  const hingeRad = (mechValue * 75 * Math.PI) / 180;

  return (
    <group position={[0, -0.05, 0]}>
      {/* CAD multi-axis alignment guides */}
      <CadGuideLine
        start={[-1.65 - explode * 2.1, 0, 0]}
        end={[1.45 + explode * 2.1, 0, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, 0, 0]}
        end={[0, 0.55 + explode * 1.75, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0.65, 0, 0]}
        end={[0.65, -0.95 - explode * 1.75, 0]}
        explode={explode}
      />

      {/* High-voltage battery pack pushed LEFT */}
      <group position={[-1.65 - explode * 2.1, 0, 0]}>
        <mesh>
          <boxGeometry args={[1.25, 1.05, 0.92]} />
          <meshStandardMaterial color="#1e293b" metalness={0.78} roughness={0.38} />
        </mesh>
        <mesh position={[0.65, 0.22, 0.22]}>
          <boxGeometry args={[0.14, 0.14, 0.48]} />
          <meshStandardMaterial
            color="#f97316"
            emissive="#ea580c"
            emissiveIntensity={0.35 + mechValue * 0.5}
            metalness={0.45}
            roughness={0.35}
          />
        </mesh>
      </group>

      {/* Dual electric drive motors pushed CENTER-UP */}
      <group position={[0, 0.45 + explode * 1.75, 0]}>
        {[-0.36, 0.36].map((zPos, idx) => (
          <mesh key={idx} position={[0, 0, zPos]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.3, 0.3, 1.25, 24]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.24} />
          </mesh>
        ))}
        <mesh position={[0, -0.34, 0]}>
          <boxGeometry args={[1.1, 0.16, 1.08]} />
          <meshStandardMaterial color="#475569" metalness={0.82} roughness={0.36} />
        </mesh>
      </group>

      {/* Planetary gearbox pushed RIGHT */}
      <group position={[1.45 + explode * 2.1, 0, 0]}>
        <mesh rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.62, 0.62, 0.78, 32]} />
          <meshStandardMaterial color="#64748b" metalness={0.86} roughness={0.28} />
        </mesh>
        <mesh position={[0.42, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.24, 0.24, 0.22, 20]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.18} />
        </mesh>
        {[0, 1, 2].map((i) => {
          const a = (i / 3) * Math.PI * 2 + hingeRad;
          return (
            <mesh
              key={i}
              position={[0.4, Math.cos(a) * 0.36, Math.sin(a) * 0.36]}
              rotation={[0, 0, Math.PI / 2]}
            >
              <cylinderGeometry args={[0.14, 0.14, 0.16, 16]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.22} />
            </mesh>
          );
        })}
      </group>

      {/* Output drive shaft & rotating flap hinge knuckle pushed DOWN */}
      <group position={[0.65, -0.95 - explode * 1.75, 0]} rotation={[hingeRad, 0, 0]}>
        <mesh rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.16, 0.16, 1.85, 20]} />
          <meshStandardMaterial color="#f1f5f9" metalness={0.92} roughness={0.18} />
        </mesh>
        <mesh position={[0, 0.45, 0]}>
          <boxGeometry args={[1.35, 0.85, 0.12]} />
          <meshStandardMaterial color="#334155" metalness={0.78} roughness={0.34} />
        </mesh>
      </group>
    </group>
  );
};

const AvionicsStarlinkModel: React.FC<SubModelProps> = ({ mechValue, explode }) => {
  return (
    <group position={[0, -0.1, 0]}>
      {/* CAD alignment guides */}
      <CadGuideLine
        start={[-1.75 - explode * 2.1, 0, 0]}
        end={[1.75 + explode * 2.2, 0.15, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, 0, 0]}
        end={[0, 1.25 + explode * 1.85, 0]}
        explode={explode}
      />

      {/* Shielded avionics bay chassis pushed LEFT */}
      <group position={[-1.75 - explode * 2.1, 0, 0]}>
        <mesh>
          <boxGeometry args={[1.22, 1.68, 1.15]} />
          <meshStandardMaterial color="#334155" metalness={0.84} roughness={0.32} />
        </mesh>
        <mesh position={[0.62, 0, 0]}>
          <boxGeometry args={[0.06, 1.48, 0.96]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.22} />
        </mesh>
      </group>

      {/* 3 redundant flight computer blades fanned cleanly at CENTER */}
      {[-1, 0, 1].map((idx) => (
        <group
          key={idx}
          position={[0, idx * (0.28 + explode * 0.55), idx * explode * 0.55]}
        >
          <mesh>
            <boxGeometry args={[1.28, 0.12, 0.96]} />
            <meshStandardMaterial color="#0f766e" metalness={0.55} roughness={0.38} />
          </mesh>
          <mesh position={[-0.2, 0.08, 0]}>
            <boxGeometry args={[0.34, 0.06, 0.34]} />
            <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.26} />
          </mesh>
          <mesh position={[0.45, 0.08, 0.25]}>
            <boxGeometry args={[0.14, 0.06, 0.14]} />
            <meshStandardMaterial
              color="#38bdf8"
              emissive="#38bdf8"
              emissiveIntensity={0.6 + mechValue * 0.9}
              toneMapped={false}
            />
          </mesh>
        </group>
      ))}

      {/* IMU & Star-Tracker optical sensor module pushed UP */}
      <group position={[0, 1.25 + explode * 1.85, 0]}>
        <mesh>
          <boxGeometry args={[0.88, 0.44, 0.72]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.24} />
        </mesh>
        <mesh position={[0.25, 0.28, 0]} rotation={[0, 0, -0.35]}>
          <cylinderGeometry args={[0.14, 0.18, 0.32, 20]} />
          <meshStandardMaterial color="#1e293b" metalness={0.82} roughness={0.25} />
        </mesh>
      </group>

      {/* Flat-panel Starlink phased-array antenna dish pushed RIGHT */}
      <group position={[1.75 + explode * 2.2, 0.15, 0]} rotation={[0, 0, -0.25]}>
        <mesh>
          <boxGeometry args={[0.12, 1.65, 1.18]} />
          <meshStandardMaterial color="#f8fafc" metalness={0.72} roughness={0.24} />
        </mesh>
        <mesh position={[-0.08, 0, 0]}>
          <boxGeometry args={[0.06, 1.52, 1.04]} />
          <meshStandardMaterial color="#475569" metalness={0.84} roughness={0.34} />
        </mesh>
        {mechValue > 0.08 && (
          <mesh position={[0.78, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <coneGeometry args={[0.58, 1.35, 24, 1, true]} />
            <meshBasicMaterial
              color="#7dd3fc"
              transparent
              opacity={0.12 + mechValue * 0.28}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        )}
      </group>
    </group>
  );
};

/* -------------------------------------------------------------------------- */
/* Main 10-Part Aerospace Inspection Studio Modal (Liquid Glass V5)           */
/* -------------------------------------------------------------------------- */

export const ComponentInspectorModal: React.FC<ComponentInspectorModalProps> = ({
  partId,
  isSplitMode = false,
  onToggleSplitMode,
  onSelectPart,
  onClose,
}) => {
  const [mechValue, setMechValue] = useState(0.5);
  const [explode, setExplode] = useState(0);
  const [renderMode, setRenderMode] = useState<RenderMode>('solid');
  const [partCategory, setPartCategory] = useState<'all' | PartCategory>('all');
  const [showHotspots, setShowHotspots] = useState(true);
  const [activeHotspotId, setActiveHotspotId] = useState<string | null>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [resetNonce, setResetNonce] = useState(0);

  // Custom .glb / .gltf file loader state
  const [customModel, setCustomModel] = useState<CustomModelInfo | null>(null);
  const [customLoading, setCustomLoading] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeUrlRef = useRef<string | null>(null);
  const controlsRef = useRef<OrbitControlsHandle | null>(null);

  // Revoke object URL on unmount
  useEffect(() => {
    return () => {
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
    };
  }, []);

  // Reset active hotspot when switching part
  useEffect(() => {
    setActiveHotspotId(null);
  }, [partId]);

  useEffect(() => {
    if (!partId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [partId, onClose]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
    }
    const nextUrl = URL.createObjectURL(file);
    activeUrlRef.current = nextUrl;

    setCustomError(null);
    setCustomLoading(true);
    setCustomModel({ name: file.name, url: nextUrl });
    setExplode(0);
    setActiveHotspotId(null);
    setResetNonce((n) => n + 1);
  };

  const handleReturnToStarship = () => {
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
      activeUrlRef.current = null;
    }
    setCustomModel(null);
    setCustomLoading(false);
    setCustomError(null);
    setExplode(0);
    setResetNonce((n) => n + 1);
  };

  const handleCustomLoaded = useMemo(
    () => () => {
      setCustomLoading(false);
      setCustomError(null);
    },
    [],
  );

  const handleCustomError = useMemo(
    () => (msg: string) => {
      setCustomLoading(false);
      setCustomError(msg);
    },
    [],
  );

  if (!partId) return null;

  const activeSpec = PART_SPECS.find((p) => p.id === partId) ?? PART_SPECS[0];
  const filteredParts =
    partCategory === 'all'
      ? PART_SPECS
      : PART_SPECS.filter((p) => p.category === partCategory);
  const activeHotspot =
    !customModel && showHotspots && activeHotspotId
      ? (activeSpec.hotspots.find((h) => h.id === activeHotspotId) ?? null)
      : null;
  const activeHotspotPos = activeHotspot?.position ?? null;
  const syncKey = `${customModel ? customModel.url : activeSpec.id}-${mechValue.toFixed(2)}-${explode.toFixed(2)}`;

  const studioShell = (
    <div
      className={
        isSplitMode
          ? 'flex h-full w-full flex-col overflow-hidden border-r border-white/18 bg-gradient-to-br from-slate-900/58 via-white/[0.06] to-slate-950/64 shadow-[20px_0_60px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.28)] backdrop-blur-2xl'
          : 'flex h-[90vh] w-full max-w-[1280px] flex-col overflow-hidden rounded-3xl border border-white/18 bg-gradient-to-br from-slate-900/54 via-white/[0.06] to-slate-950/62 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_32px_96px_rgba(0,0,0,0.72)] backdrop-blur-2xl'
      }
      onClick={(e) => e.stopPropagation()}
    >
      {/* Liquid Glass V5 Top Studio Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/18 bg-white/[0.06] px-4 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] backdrop-blur-2xl sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-display shrink-0 text-xs font-semibold tracking-[0.14em] text-white sm:text-sm">
            CẤU TẠO 3D STARSHIP
          </span>
          {!isSplitMode && (
            <>
              <span className="h-3.5 w-px shrink-0 bg-white/18" aria-hidden="true" />
              <span className="truncate text-xs font-medium text-neutral-200">
                {customModel ? `Mô hình tùy chọn: ${customModel.name}` : activeSpec.name}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Split-Screen / Full-Screen 1-click Toggle */}
          {onToggleSplitMode && (
            <button
              type="button"
              onClick={onToggleSplitMode}
              title={isSplitMode ? 'Mở rộng toàn màn hình' : 'Chế độ chia đôi'}
              className={`${isSplitMode ? 'pill-btn-active' : 'pill-btn'} h-8 px-2.5 text-[11px] font-medium transition-all duration-200 active:scale-[0.95]`}
            >
              {isSplitMode ? (
                <>
                  <Maximize2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Toàn màn hình</span>
                </>
              ) : (
                <>
                  <Columns2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Chia đôi</span>
                </>
              )}
            </button>
          )}

          {/* Solid / X-Ray / Wireframe Switch */}
          <div
            className="pill-dock flex items-center gap-0.5 p-0.5"
            role="group"
            aria-label="Chế độ hiển thị vật liệu"
          >
            {RENDER_MODES.map(({ id, label, icon: Icon }) => {
              const active = renderMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setRenderMode(id)}
                  aria-pressed={active}
                  title={label}
                  className={`flex h-7 items-center gap-1 rounded-full px-2 text-[11px] font-medium transition-all duration-200 ease-out active:scale-[0.95] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60 ${
                    active
                      ? 'bg-white text-neutral-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_2px_10px_rgba(255,255,255,0.22)]'
                      : 'text-neutral-200 hover:bg-white/14 hover:text-white'
                  }`}
                >
                  <Icon className="h-3 w-3 shrink-0" />
                  {!isSplitMode && <span className="hidden sm:inline">{label}</span>}
                </button>
              );
            })}
          </div>

          {/* Hotspot Pins Toggle */}
          {!customModel && (
            <button
              type="button"
              onClick={() => {
                setShowHotspots((v) => !v);
                setActiveHotspotId(null);
              }}
              aria-pressed={showHotspots}
              title="Hiển thị điểm ghim"
              className={`${showHotspots ? 'pill-btn-active' : 'pill-btn'} h-8 px-2.5 text-[11px] font-medium transition-all duration-200 active:scale-[0.95]`}
            >
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              {!isSplitMode && <span className="hidden lg:inline">Điểm ghim</span>}
            </button>
          )}

          {/* Custom .glb / .gltf Loader Slot */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".glb,.gltf"
            onChange={handleFileChange}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Nạp tệp .glb hoặc .gltf"
            className="pill-btn h-8 px-2.5 text-[11px] font-medium transition-all duration-200 active:scale-[0.95]"
          >
            <Upload className="h-3.5 w-3.5 shrink-0" />
            <span>{isSplitMode ? '.glb' : 'Nạp file .glb'}</span>
          </button>

          {customModel && (
            <button
              type="button"
              onClick={handleReturnToStarship}
              className="pill-btn-active h-8 px-2.5 text-[11px] font-medium transition-all duration-200 active:scale-[0.95]"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              <span>{isSplitMode ? 'Mẫu gốc' : 'Quay lại mẫu Starship'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ cấu tạo 3D"
            className="pill-btn h-8 w-8 p-0 transition-all duration-200 active:scale-[0.95]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Split-Screen Category Filter + Horizontal Scrollable Part Strip */}
      {isSplitMode && (
        <div className="flex shrink-0 flex-col gap-1.5 border-b border-white/18 bg-white/[0.06] px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-2xl">
          <div className="flex items-center gap-1 overflow-x-auto">
            {PART_CATEGORIES.map((cat) => {
              const active = partCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setPartCategory(cat.id)}
                  className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition-all duration-150 ${
                    active
                      ? 'border-white/90 bg-white text-neutral-950'
                      : 'border-white/16 bg-white/[0.05] text-neutral-300 hover:border-white/30 hover:bg-white/[0.12] hover:text-white'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {filteredParts.map((part) => {
              const Icon = part.icon;
              const selected = !customModel && part.id === activeSpec.id;
              const globalIdx = PART_SPECS.findIndex((p) => p.id === part.id) + 1;
              return (
                <button
                  key={part.id}
                  type="button"
                  onClick={() => {
                    if (customModel) handleReturnToStarship();
                    onSelectPart(part.id);
                  }}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-left text-[11px] font-medium transition-all duration-200 ease-out active:scale-[0.95] ${
                    selected
                      ? 'border-white/90 bg-white/95 text-neutral-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_4px_16px_rgba(255,255,255,0.22)]'
                      : 'border-white/18 bg-white/[0.06] text-neutral-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] hover:border-white/35 hover:bg-white/[0.12]'
                  }`}
                >
                  <Icon className="h-3 w-3 shrink-0" />
                  <span className="font-mono-tech text-[10px] opacity-70">
                    {String(globalIdx).padStart(2, '0')}
                  </span>
                  <span className="whitespace-nowrap">{part.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Content Area: Vertical Stack in Split Mode, 3-Column Studio in Full Mode */}
      <div
        className={
          isSplitMode
            ? 'flex min-h-0 flex-1 flex-col'
            : 'flex min-h-0 flex-1 flex-col md:flex-row'
        }
      >
        {/* Full-Screen Left Liquid Glass V5 Sidebar with 3-Category Filter Pills */}
        {!isSplitMode && (
          <aside className="flex shrink-0 flex-col border-b border-white/18 bg-white/[0.055] shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-2xl md:w-64 md:border-r md:border-b-0">
            <div className="flex flex-wrap items-center gap-1 border-b border-white/14 px-3 py-2.5">
              {PART_CATEGORIES.map((cat) => {
                const active = partCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setPartCategory(cat.id)}
                    className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-all duration-150 active:scale-[0.96] ${
                      active
                        ? 'border-white/90 bg-white text-neutral-950 shadow-[0_2px_10px_rgba(255,255,255,0.2)]'
                        : 'border-white/16 bg-white/[0.05] text-neutral-300 hover:border-white/32 hover:bg-white/[0.12] hover:text-white'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-row gap-1.5 overflow-x-auto p-3 md:flex-1 md:flex-col md:overflow-y-auto">
              {filteredParts.map((part) => {
                const Icon = part.icon;
                const selected = !customModel && part.id === activeSpec.id;
                const globalIdx = PART_SPECS.findIndex((p) => p.id === part.id) + 1;
                return (
                  <button
                    key={part.id}
                    type="button"
                    onClick={() => {
                      if (customModel) {
                        handleReturnToStarship();
                      }
                      onSelectPart(part.id);
                    }}
                    className={`flex shrink-0 items-center gap-2.5 rounded-2xl border px-3 py-2 text-left transition-all duration-200 ease-out active:scale-[0.95] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60 md:w-full ${
                      selected
                        ? 'border-white/85 bg-white/95 text-neutral-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_6px_24px_rgba(255,255,255,0.2)]'
                        : 'border-white/18 bg-white/[0.06] text-neutral-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-xl hover:-translate-y-[0.5px] hover:border-white/32 hover:bg-white/[0.11]'
                    }`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                        selected
                          ? 'bg-neutral-950 text-white'
                          : 'border border-white/14 bg-white/[0.07] text-neutral-300'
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
                          {String(globalIdx).padStart(2, '0')}
                        </span>
                        <span className="truncate">{part.shortTag}</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>
        )}

        {/* Center Aerospace Graphite-Navy Studio Cyclorama Viewport */}
        <div
          className="relative flex min-h-[320px] min-w-0 flex-1 flex-col"
          style={{
            background:
              'radial-gradient(ellipse at 50% 34%, rgba(26, 37, 58, 0.78) 0%, rgba(14, 21, 36, 0.82) 52%, rgba(7, 11, 19, 0.88) 100%)',
          }}
        >
          {/* Subtle overhead studio softbox sheen */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-28 opacity-45"
            style={{
              background:
                'radial-gradient(ellipse at 50% 0%, rgba(147,197,253,0.16) 0%, transparent 72%)',
            }}
          />

          {/* Fixed Liquid Glass Hotspot Detail Card (never clips or scales with camera zoom) */}
          {activeHotspot && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute top-3 left-1/2 z-20 w-[min(420px,calc(100%-24px))] -translate-x-1/2 rounded-2xl border border-white/24 bg-gradient-to-b from-slate-900/82 via-slate-900/76 to-slate-950/88 px-4 py-3 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_16px_42px_rgba(0,0,0,0.58)] backdrop-blur-2xl"
            >
              <div className="flex items-start gap-2.5">
                <span className="font-mono-tech mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-bold text-neutral-950 shadow-[0_0_14px_rgba(255,255,255,0.35)]">
                  {activeHotspot.num}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs leading-snug font-semibold text-white">
                    {activeHotspot.title}
                  </div>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-neutral-200">
                    {activeHotspot.detail}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveHotspotId(null)}
                  aria-label="Đóng chú thích điểm ghim"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-neutral-300 transition hover:bg-white/18 hover:text-white active:scale-95"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Loading / Error Overlays for Custom .glb */}
          {customLoading && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/35 backdrop-blur-sm">
              <div className="flex items-center gap-2 rounded-full border border-white/18 bg-white/[0.08] px-4 py-2 text-xs text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_12px_32px_rgba(0,0,0,0.45)] backdrop-blur-2xl">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Đang nạp mô hình 3D...</span>
              </div>
            </div>
          )}

          {customError && (
            <div className="absolute top-4 right-4 left-4 z-20 flex justify-center">
              <div className="flex items-center gap-3 rounded-2xl border border-rose-400/40 bg-rose-950/75 px-4 py-2 text-xs text-rose-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_12px_32px_rgba(0,0,0,0.5)] backdrop-blur-2xl">
                <span>{customError}</span>
                <button
                  type="button"
                  onClick={handleReturnToStarship}
                  className="rounded-full border border-white/25 bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white transition-all duration-200 hover:bg-white/20 active:scale-[0.95]"
                >
                  Quay lại
                </button>
              </div>
            </div>
          )}

          <div className="h-full w-full">
            <Canvas
              shadows
              camera={{ fov: 38, position: [6.8, 4.1, 9.0] }}
              dpr={[1, 1.25]}
              gl={{
                alpha: true,
                antialias: true,
                powerPreference: 'high-performance',
                toneMapping: THREE.AgXToneMapping,
                toneMappingExposure: 1.06,
              }}
              onPointerMissed={() => setActiveHotspotId(null)}
            >
              {/* Balanced Studio HDRI Environment */}
              <Suspense fallback={null}>
                <Environment
                  files="/assets/texas_golden_hour.hdr"
                  resolution={128}
                  environmentIntensity={0.82}
                />
              </Suspense>

              {/* Clean 3-Point Aerospace Studio Lighting (Warm-White Key, Cool-Sky Fill, Crisp Rim) */}
              <hemisphereLight args={['#e2e8f0', '#0c1528', 0.52]} />
              <directionalLight
                position={[8, 12, 7]}
                intensity={1.6}
                color="#fff6eb"
                castShadow
              />
              <directionalLight
                position={[-9, 7, 5]}
                intensity={0.92}
                color="#bae6fd"
              />
              <directionalLight
                position={[2, 5, -10]}
                intensity={1.05}
                color="#e0e7ff"
              />

              <OrbitControls
                ref={controlsRef}
                enableDamping
                dampingFactor={0.07}
                autoRotate={autoRotate && !activeHotspotId}
                autoRotateSpeed={1.15}
                minDistance={3.0}
                maxDistance={28}
              />

              <InspectorCameraRig
                resetNonce={resetNonce}
                explode={explode}
                focusTarget={activeHotspotPos}
                controlsRef={controlsRef}
              />

              <StudioTurntable />

              <ContactShadows
                key={customModel ? customModel.url : activeSpec.id}
                frames={1}
                position={[0, -2.51, 0]}
                opacity={0.62}
                scale={13}
                blur={2.2}
                far={6.5}
                color="#020617"
              />

              <RenderModeWrapper mode={renderMode} syncKey={syncKey}>
                {customModel ? (
                  <CustomGlbModel
                    url={customModel.url}
                    explode={explode}
                    onLoaded={handleCustomLoaded}
                    onError={handleCustomError}
                  />
                ) : (
                  <>
                    {activeSpec.id === 'raptor33' && (
                      <Raptor33Model mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'holddown20' && (
                      <HoldDown20Model mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'hotstage' && (
                      <HotStageModel mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'gridfins' && (
                      <GridFinsModel mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'fueltanks' && (
                      <FuelTanksModel mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'chopsticks' && (
                      <ChopsticksModel mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'pez_starlink' && (
                      <PezStarlinkModel mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'heatshield' && (
                      <HeatShieldModel mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'flaps4' && (
                      <Flaps4Model mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'raptor_vac' && (
                      <RaptorVacModel mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'header_tanks' && (
                      <HeaderTanksModel mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'deluge_plate' && (
                      <DelugePlateModel mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'qd_arm' && (
                      <QdArmModel mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'drawworks' && (
                      <DrawworksModel mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'flap_actuators' && (
                      <FlapActuatorsModel mechValue={mechValue} explode={explode} />
                    )}
                    {activeSpec.id === 'avionics_starlink' && (
                      <AvionicsStarlinkModel mechValue={mechValue} explode={explode} />
                    )}
                  </>
                )}
              </RenderModeWrapper>

              {!customModel && showHotspots && (
                <HotspotPinsLayer
                  hotspots={activeSpec.hotspots}
                  activeHotspotId={activeHotspotId}
                  onToggleHotspot={(id) =>
                    setActiveHotspotId((cur) => (cur === id ? null : id))
                  }
                />
              )}
            </Canvas>
          </div>

          {/* Floating Bottom Liquid Glass V5 Control Dock */}
          <div className="pointer-events-none absolute right-3 bottom-3 left-3 flex justify-center sm:right-4 sm:bottom-4 sm:left-4">
            <div className="pointer-events-auto flex w-full max-w-xl flex-col gap-2.5 rounded-3xl border border-white/18 bg-gradient-to-b from-white/[0.10] via-white/[0.06] to-slate-950/55 px-4 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_16px_44px_rgba(0,0,0,0.52)] backdrop-blur-2xl">
              {/* Mechanism Slider (for built-in Starship parts) */}
              {!customModel && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-neutral-200">
                      <Sliders className="h-3.5 w-3.5 text-neutral-400" />
                      <span>Thử cơ chế</span>
                    </div>
                    <span className="font-mono-tech text-[11px] font-medium text-white tabular-nums">
                      {activeSpec.formatMechReadout(mechValue)}
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label={activeSpec.mechLabel}
                    min={0}
                    max={1}
                    step={0.01}
                    value={mechValue}
                    onChange={(e) => setMechValue(parseFloat(e.target.value))}
                    className="h-1.5 w-full cursor-pointer"
                  />
                </div>
              )}

              {/* Exploded View Slider + Studio Camera Actions */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex min-w-[160px] flex-1 flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="flex items-center gap-1.5 font-medium text-neutral-200">
                      <Expand className="h-3.5 w-3.5 text-neutral-400" />
                      <span>Bung linh kiện</span>
                    </span>
                    <span className="font-mono-tech font-medium text-white tabular-nums">
                      {Math.round(explode * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Bung linh kiện 3D"
                    min={0}
                    max={1}
                    step={0.01}
                    value={explode}
                    onChange={(e) => setExplode(parseFloat(e.target.value))}
                    className="h-1.5 w-full cursor-pointer"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAutoRotate((v) => !v)}
                    aria-pressed={autoRotate}
                    className={`${autoRotate ? 'pill-btn-active' : 'pill-btn'} h-7 px-3 text-[11px] font-medium transition-all duration-200 active:scale-[0.95]`}
                  >
                    <RotateCw className="h-3 w-3" />
                    <span>Tự xoay</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveHotspotId(null);
                      setResetNonce((n) => n + 1);
                    }}
                    title="Đặt lại góc nhìn mặc định"
                    className="pill-btn h-7 px-3 text-[11px] font-medium transition-all duration-200 active:scale-[0.95]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Đặt lại</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Technical Spec Sheet (Bottom Drawer in Split Mode, Right Column in Full Mode) */}
        <aside
          className={
            isSplitMode
              ? 'flex max-h-[29vh] shrink-0 flex-col gap-3 overflow-y-auto border-t border-white/18 bg-white/[0.06] px-4 py-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.24)] backdrop-blur-2xl'
              : 'flex shrink-0 flex-col gap-4 overflow-y-auto border-t border-white/18 bg-white/[0.055] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.24)] backdrop-blur-2xl md:w-76 md:border-t-0 md:border-l'
          }
        >
          {customModel ? (
            <div className="space-y-3">
              <div>
                <h3 className="text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                  Mô hình 3D tùy chọn
                </h3>
                <p className="mt-1 break-all text-xs leading-relaxed font-medium text-white">
                  {customModel.name}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-neutral-300">
                  Mô hình đã chuẩn hóa tỷ lệ và căn tâm trên trục xoay.
                </p>
              </div>

              <div className="border-t border-white/10 pt-3">
                <button
                  type="button"
                  onClick={handleReturnToStarship}
                  className="pill-btn-active h-8 w-full justify-center px-4 text-xs font-semibold"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Quay lại mẫu Starship</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                    Vai trò trong nhiệm vụ
                  </h3>
                  {isSplitMode && (
                    <span className="truncate text-[11px] font-semibold text-white">
                      {activeSpec.name}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-neutral-200">
                  {activeSpec.role}
                </p>
              </div>

              <div className="border-t border-white/10 pt-3">
                <h3 className="text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                  Thông số kỹ thuật
                </h3>
                <dl
                  className={
                    isSplitMode
                      ? 'mt-2 grid grid-cols-2 gap-2'
                      : 'mt-2.5 space-y-2'
                  }
                >
                  {activeSpec.specs.map((item) => (
                    <div
                      key={item.label}
                      className="flex flex-col rounded-xl border border-white/18 bg-white/[0.06] px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.24)] backdrop-blur-xl"
                    >
                      <dt className="text-[10px] text-neutral-300">{item.label}</dt>
                      <dd className="font-mono-tech mt-0.5 text-xs font-semibold text-white tabular-nums">
                        {item.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="border-t border-white/14 pt-3">
                <h3 className="text-[11px] font-semibold tracking-wider text-neutral-400 uppercase">
                  Nguyên lý vận hành
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-neutral-200">
                  {activeSpec.principle}
                </p>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );

  if (isSplitMode) {
    return (
      <div
        className="fixed inset-y-0 left-0 z-40 w-[46vw] min-w-[420px] max-w-[680px]"
        role="region"
        aria-label="Phòng khảo sát cấu tạo 3D chia đôi màn hình"
      >
        {studioShell}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-md sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Phòng khảo sát cấu tạo 3D tên lửa Starship"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {studioShell}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Lightweight Reusable 3D Mini-Preview Canvas for LivePartGlassCard          */
/* -------------------------------------------------------------------------- */

const MiniPreviewCameraRig: React.FC<{
  explode: number;
  controlsRef: React.RefObject<OrbitControlsHandle | null>;
}> = ({ explode, controlsRef }) => {
  const { camera } = useThree();
  const prevExplodeRef = useRef(explode);

  useEffect(() => {
    const prevExplode = prevExplodeRef.current;
    prevExplodeRef.current = explode;
    if (Math.abs(explode - prevExplode) < 1e-4) return;
    const target = controlsRef.current?.target ?? DEFAULT_CAM_TARGET;
    const offset = camera.position.clone().sub(target);
    const currentDist = offset.length();
    if (currentDist > 0.1) {
      const ratio = (1 + explode * 0.62) / (1 + prevExplode * 0.62);
      const nextDist = THREE.MathUtils.clamp(currentDist * ratio, 4.2, 22);
      offset.normalize().multiplyScalar(nextDist);
      camera.position.copy(target).add(offset);
      controlsRef.current?.update();
    }
  }, [explode, camera, controlsRef]);

  return null;
};

export const PartMiniPreviewCanvas: React.FC<{
  partId: InspectablePartId;
  explode: number;
}> = ({ partId, explode }) => {
  const controlsRef = useRef<OrbitControlsHandle | null>(null);
  const mechValue = 0.45;

  return (
    <div className="h-full w-full">
      <Canvas
        camera={{ fov: 40, position: [6.4, 3.6, 8.2] }}
        dpr={[1, 1.25]}
        gl={{
          alpha: true,
          antialias: true,
          powerPreference: 'high-performance',
          toneMapping: THREE.AgXToneMapping,
          toneMappingExposure: 1.06,
        }}
      >
        <Suspense fallback={null}>
          <Environment
            files="/assets/texas_golden_hour.hdr"
            resolution={64}
            environmentIntensity={0.78}
          />
        </Suspense>

        <ambientLight intensity={0.34} />
        <hemisphereLight args={['#f1f5f9', '#0f172a', 0.62]} />
        <directionalLight position={[7, 10, 7]} intensity={1.35} color="#fff8f0" />
        <directionalLight position={[-8, 6, -7]} intensity={1.05} color="#7dd3fc" />
        <directionalLight position={[4, 3, -9]} intensity={0.75} color="#c4b5fd" />

        <OrbitControls
          ref={controlsRef}
          enablePan={false}
          enableDamping
          dampingFactor={0.08}
          autoRotate
          autoRotateSpeed={1.2}
          minDistance={3.6}
          maxDistance={22}
        />

        <MiniPreviewCameraRig explode={explode} controlsRef={controlsRef} />

        <group scale={0.94}>
          {partId === 'raptor33' && (
            <Raptor33Model mechValue={mechValue} explode={explode} />
          )}
          {partId === 'holddown20' && (
            <HoldDown20Model mechValue={mechValue} explode={explode} />
          )}
          {partId === 'hotstage' && (
            <HotStageModel mechValue={mechValue} explode={explode} />
          )}
          {partId === 'gridfins' && (
            <GridFinsModel mechValue={mechValue} explode={explode} />
          )}
          {partId === 'fueltanks' && (
            <FuelTanksModel mechValue={mechValue} explode={explode} />
          )}
          {partId === 'chopsticks' && (
            <ChopsticksModel mechValue={mechValue} explode={explode} />
          )}
          {partId === 'pez_starlink' && (
            <PezStarlinkModel mechValue={mechValue} explode={explode} />
          )}
          {partId === 'heatshield' && (
            <HeatShieldModel mechValue={mechValue} explode={explode} />
          )}
          {partId === 'flaps4' && (
            <Flaps4Model mechValue={mechValue} explode={explode} />
          )}
          {partId === 'raptor_vac' && (
            <RaptorVacModel mechValue={mechValue} explode={explode} />
          )}
          {partId === 'header_tanks' && (
            <HeaderTanksModel mechValue={mechValue} explode={explode} />
          )}
          {partId === 'deluge_plate' && (
            <DelugePlateModel mechValue={mechValue} explode={explode} />
          )}
          {partId === 'qd_arm' && (
            <QdArmModel mechValue={mechValue} explode={explode} />
          )}
          {partId === 'drawworks' && (
            <DrawworksModel mechValue={mechValue} explode={explode} />
          )}
          {partId === 'flap_actuators' && (
            <FlapActuatorsModel mechValue={mechValue} explode={explode} />
          )}
          {partId === 'avionics_starlink' && (
            <AvionicsStarlinkModel mechValue={mechValue} explode={explode} />
          )}
        </group>
      </Canvas>
    </div>
  );
};

export default ComponentInspectorModal;
