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
import { EffectComposer, Bloom } from '@react-three/postprocessing';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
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

interface HotspotItem {
  id: string;
  num: number;
  position: [number, number, number];
  title: string;
  detail: string;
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
  hotspots: HotspotItem[];
}

const PART_SPECS: PartSpec[] = [
  {
    id: 'raptor33',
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
      '20 động cơ vòng ngoài lắp cố định nhằm tối ưu tỷ số lực đẩy trên khối lượng. 13 động cơ bên trong điều khiển véc tơ qua khớp thủy lực biên độ 15 độ để bù nhiễu gió ngang và cân bằng trục đứng khi tiếp cận tháp.',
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
        title: '13 động cơ xoay khớp thủy lực',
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
    name: '4 cánh lưới titan Grid Fins',
    shortTag: 'Khí động tầng đẩy',
    icon: Grid,
    mechLabel: 'Góc xoay điều hướng cánh lưới',
    formatMechReadout: (v) =>
      `Góc xoay ${Math.round((v - 0.5) * 60)}° · Lực lái ${Math.round(Math.abs(v - 0.5) * 200)}%`,
    role: 'Điều khiển quỹ đạo hồi quyển siêu thanh và cận âm của tầng đẩy Super Heavy, dẫn hướng thân tên lửa vào hành lang tiếp cận tháp.',
    specs: [
      { label: 'Số lượng cánh lưới', value: '4 cánh titan đúc nguyên khối' },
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
        title: 'Bề mặt lưới titan đúc',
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
    name: 'Bồn nhiên liệu LOX và Methane',
    shortTag: 'Kết cấu thân thép',
    icon: Cylinder,
    mechLabel: 'Mức nhiên liệu cryogenic trong bồn',
    formatMechReadout: (v) =>
      `Methane ${Math.round(v * 100)}% · LOX ${Math.round(v * 100)}%`,
    role: 'Lưu trữ hơn 3.400 tấn oxy lỏng và methane lỏng siêu lạnh, đồng thời đảm nhiệm kết cấu vỏ chịu lực chính bằng thép không gỉ 304L.',
    specs: [
      { label: 'Vật liệu vỏ bồn', value: 'Thép không gỉ 304L dày 4 mm' },
      { label: 'Nhiệt độ lưu trữ', value: 'Âm 183 °C đến âm 162 °C' },
      { label: 'Cấu trúc ngăn bồn', value: 'Vòm chung chịu áp suất chênh lệch' },
      { label: 'Hệ thống cấp nhiên liệu', value: 'Ống dẫn tâm xuyên qua bồn LOX' },
    ],
    principle:
      'Khoang methane đặt trên khoang oxy lỏng, ngăn cách bằng vòm chung chịu áp suất chênh lệch nhằm giảm khối lượng kết cấu. Ống dẫn tâm xuyên qua bồn oxy cấp methane xuống cụm động cơ nhờ khí nóng tự điều áp.',
    hotspots: [
      {
        id: 'ft-1',
        num: 1,
        position: [0.3, 1.25, 1.45],
        title: 'Khoang chứa Methane lỏng',
        detail:
          'Nằm ở nửa trên tầng đẩy, duy trì ở âm 162 °C với áp suất tự điều áp.',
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
        title: 'Ống dẫn tâm xuyên bồn LOX',
        detail:
          'Dẫn dòng methane lỏng lưu lượng lớn xuyên qua khoang oxy lỏng xuống cụm 33 động cơ.',
      },
    ],
  },
  {
    id: 'chopsticks',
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
    name: 'Khoang thả vệ tinh Starlink',
    shortTag: 'Khoang tải trọng Starship',
    icon: Satellite,
    mechLabel: 'Mở cửa khoang và đẩy vệ tinh',
    formatMechReadout: (v) =>
      v < 0.35
        ? `Mở cửa ${Math.round((v / 0.35) * 100)}%`
        : `Đẩy vệ tinh · Mở cánh pin ${Math.round(((v - 0.35) / 0.65) * 100)}%`,
    role: 'Chứa và triển khai chuỗi vệ tinh Starlink xếp phẳng lên quỹ đạo Trái Đất tầm thấp mà không cần tách bỏ vỏ mũi khí động.',
    specs: [
      { label: 'Cơ chế cửa khoang', value: 'Khe trượt hẹp giữ độ cứng thân tàu' },
      { label: 'Cách xếp vệ tinh', value: 'Xếp chồng dạng tấm phẳng' },
      { label: 'Truyền dữ liệu quỹ đạo', value: 'Liên kết laser giữa các vệ tinh' },
      { label: 'Tái sử dụng thân vỏ', value: 'Đóng kín cửa trước khi tái nhập' },
    ],
    principle:
      'Cửa trượt mở khe ngang vừa tiết diện vệ tinh nhằm bảo toàn độ cứng kết cấu mũi tàu khi tái nhập. Cơ cấu đẩy triển khai tuần tự từng vệ tinh trước khi cánh pin mặt trời tự bung mở.',
    hotspots: [
      {
        id: 'pz-1',
        num: 1,
        position: [1.35, 1.05, 0.45],
        title: 'Cửa trượt khe hẹp',
        detail:
          'Mở khe ngang vừa tiết diện vệ tinh để giữ nguyên độ cứng kết cấu mũi tàu khi tái nhập.',
      },
      {
        id: 'pz-2',
        num: 2,
        position: [-0.5, -0.45, 0.95],
        title: 'Chồng vệ tinh dạng phẳng',
        detail:
          'Tối ưu mật độ thể tích khoang tải trọng cho các lô vệ tinh Starlink thế hệ mới.',
      },
      {
        id: 'pz-3',
        num: 3,
        position: [1.5, 0.65, 1.2],
        title: 'Cánh pin mặt trời tự bung',
        detail:
          'Triển khai sau khi tách khỏi tàu để cấp nguồn cho hệ thống thu phát và liên kết laser.',
      },
    ],
  },
  {
    id: 'heatshield',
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
          'Lớp chăn sợi chịu nhiệt giữa gạch gốm và vỏ thép đóng vai trò dự phòng cách nhiệt.',
      },
    ],
  },
  {
    id: 'flaps4',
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
      '3 động cơ chân không có chuông giãn nở lớn gắn cố định nhằm tối ưu xung lực riêng ngoài khí quyển. Trong pha hạ cánh, 3 động cơ tâm xoay khớp 15 độ tạo mô men lật đứng và hãm tốc tiếp đất.',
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

const CameraResetRig: React.FC<{
  resetNonce: number;
  explode: number;
  controlsRef: React.RefObject<OrbitControlsHandle | null>;
}> = ({ resetNonce, explode, controlsRef }) => {
  const { camera } = useThree();
  const prevExplodeRef = useRef(explode);

  useEffect(() => {
    if (resetNonce === 0) return;
    const baseDir = DEFAULT_CAM_POS.clone().normalize();
    const baseDist = DEFAULT_CAM_POS.length() * (1 + explode * 0.72);
    camera.position.copy(baseDir.multiplyScalar(baseDist));
    if (controlsRef.current) {
      controlsRef.current.target.copy(DEFAULT_CAM_TARGET);
      controlsRef.current.update();
    }
  }, [resetNonce, camera, controlsRef, explode]);

  // Smoothly zoom out camera as explode increases so wide assemblies always fit cleanly
  useEffect(() => {
    const prevExplode = prevExplodeRef.current;
    prevExplodeRef.current = explode;
    if (Math.abs(explode - prevExplode) < 1e-4) return;
    const target = controlsRef.current?.target ?? DEFAULT_CAM_TARGET;
    const offset = camera.position.clone().sub(target);
    const currentDist = offset.length();
    if (currentDist > 0.1) {
      const ratio = (1 + explode * 0.72) / (1 + prevExplode * 0.72);
      const nextDist = THREE.MathUtils.clamp(currentDist * ratio, 4.2, 26.5);
      offset.normalize().multiplyScalar(nextDist);
      camera.position.copy(target).add(offset);
      controlsRef.current?.update();
    }
  }, [explode, camera, controlsRef]);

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

const HotspotPinsLayer: React.FC<{
  hotspots: HotspotItem[];
  activeHotspotId: string | null;
  onToggleHotspot: (id: string) => void;
}> = ({ hotspots, activeHotspotId, onToggleHotspot }) => (
  <group>
    {hotspots.map((pin) => {
      const open = activeHotspotId === pin.id;
      return (
        <Html
          key={pin.id}
          position={pin.position}
          center
          distanceFactor={10}
          zIndexRange={[20, 0]}
        >
          <div className="relative flex items-center select-none">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleHotspot(pin.id);
              }}
              aria-expanded={open}
              aria-label={`Điểm ghim ${pin.num}: ${pin.title}`}
              className={`font-mono-tech flex h-6 w-6 items-center justify-center rounded-full border text-[11px] font-semibold backdrop-blur-2xl transition-all duration-200 ease-out active:scale-[0.95] ${
                open
                  ? 'scale-110 border-white bg-white text-neutral-950 shadow-[0_0_20px_rgba(255,255,255,0.5)]'
                  : 'border-white/45 bg-slate-950/55 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_4px_14px_rgba(0,0,0,0.45)] hover:scale-110 hover:border-white hover:bg-white/25'
              }`}
            >
              {pin.num}
            </button>

            {open && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute top-1/2 left-8 z-30 w-56 -translate-y-1/2 rounded-2xl border border-white/18 bg-gradient-to-b from-white/[0.12] to-slate-950/75 p-3 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_14px_36px_rgba(0,0,0,0.55)] backdrop-blur-2xl"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[11px] leading-snug font-semibold text-white">
                    {pin.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleHotspot(pin.id)}
                    aria-label="Đóng chú thích"
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-neutral-400 hover:bg-white/12 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
                <p className="mt-1 text-[10.5px] leading-relaxed text-neutral-300">
                  {pin.detail}
                </p>
              </div>
            )}
          </div>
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

      {/* Liquid Methane (CH4) upper volume pushed RIGHT & UP */}
      <mesh position={[explode * 2.4, 0.45 + ch4Height / 2 + explode * 1.35, 0]}>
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

      {/* Liquid Oxygen (LOX) lower volume pushed RIGHT & DOWN */}
      <mesh position={[explode * 2.4, -1.95 + loxHeight / 2 - explode * 1.45, 0]}>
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

      {/* Central Methane downcomer transfer pipe pushed FORWARD */}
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
  const doorOpen = Math.min(1, mechValue / 0.35);
  const ejectT = Math.max(0, Math.min(1, (mechValue - 0.25) / 0.45));
  const wingOpen = Math.max(0, (mechValue - 0.55) / 0.45);

  return (
    <group position={[-0.6, 0, 0]}>
      {/* CAD vertical, hull, door & satellite ejection axis guides */}
      <CadGuideLine
        start={[0, 1.9 + explode * 2.8, 0]}
        end={[0, -1.9 - explode * 2.6, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[-explode * 2.8, 0, 0]}
        end={[explode * 0.5, 0, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[1.82, 0.65 + doorOpen * 0.72, 0]}
        end={[1.82 + explode * 1.4, 0.65 + doorOpen * 0.72 + explode * 1.5, 0]}
        explode={explode}
      />
      <CadGuideLine
        start={[0, 0.65, 0]}
        end={[ejectT * 2.6 + explode * 4.4, 0.65 * (1 - explode) - 0.3 * explode, 0]}
        explode={explode}
      />

      {/* Curved payload bay steel hull pushed FAR LEFT */}
      <mesh position={[-explode * 2.8, 0, 0]}>
        <cylinderGeometry
          args={[1.85, 1.85, 3.8, 40, 1, true, Math.PI * 0.35, Math.PI * 1.55]}
        />
        <meshStandardMaterial
          color="#cbd5e1"
          metalness={0.88}
          roughness={0.22}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* Top & bottom bulkheads pushed HIGH UP & LOW DOWN */}
      <mesh position={[0, 1.9 + explode * 2.8, 0]}>
        <cylinderGeometry args={[1.85, 1.85, 0.12, 40]} />
        <meshStandardMaterial color="#475569" metalness={0.8} roughness={0.38} />
      </mesh>
      <mesh position={[0, -1.9 - explode * 2.6, 0]}>
        <cylinderGeometry args={[1.85, 1.85, 0.12, 40]} />
        <meshStandardMaterial color="#475569" metalness={0.8} roughness={0.38} />
      </mesh>

      {/* Narrow sliding Pez dispenser door pushed FAR RIGHT-UP */}
      <mesh position={[1.82 + explode * 1.4, 0.65 + doorOpen * 0.72 + explode * 1.5, 0]}>
        <boxGeometry args={[0.1, 0.72, 1.85]} />
        <meshStandardMaterial color="#f8fafc" metalness={0.9} roughness={0.2} />
      </mesh>

      {/* 6 stacked flat Starlink V3 wafers fanned out cleanly in open air */}
      {[0, 1, 2, 3, 4, 5].map((idx) => (
        <mesh
          key={idx}
          position={[
            explode * 0.5 + (idx - 2.5) * explode * 0.08,
            -1.25 + idx * (0.28 + explode * 0.55) - explode * 0.65,
            0,
          ]}
        >
          <boxGeometry args={[1.95, 0.12, 1.35]} />
          <meshStandardMaterial color="#334155" metalness={0.76} roughness={0.34} />
        </mesh>
      ))}

      {/* Active ejecting deployed Starlink satellite pushed FAR RIGHT */}
      <group
        position={[
          ejectT * 2.6 + explode * 4.4,
          0.65 * (1 - explode) - 0.3 * explode,
          0,
        ]}
      >
        <mesh>
          <boxGeometry args={[1.3, 0.1, 0.88]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.86} roughness={0.24} />
        </mesh>
        {[-1, 1].map((side) => (
          <group
            key={side}
            position={[0, 0, side * (0.44 + explode * 0.75)]}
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

      {/* Split-Screen Horizontal Scrollable 10-Part Liquid Glass Pill Strip */}
      {isSplitMode && (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-white/18 bg-white/[0.06] px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-2xl">
          {PART_SPECS.map((part, index) => {
            const Icon = part.icon;
            const selected = !customModel && part.id === activeSpec.id;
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
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span className="whitespace-nowrap">{part.name}</span>
              </button>
            );
          })}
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
        {/* Full-Screen Left Liquid Glass V5 Sidebar */}
        {!isSplitMode && (
          <aside className="flex shrink-0 flex-row gap-1.5 overflow-x-auto border-b border-white/18 bg-white/[0.055] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-2xl md:w-64 md:flex-col md:overflow-y-auto md:border-r md:border-b-0">
            {PART_SPECS.map((part, index) => {
              const Icon = part.icon;
              const selected = !customModel && part.id === activeSpec.id;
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
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="truncate">{part.shortTag}</span>
                    </div>
                  </div>
                </button>
              );
            })}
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
              dpr={[1, 2]}
              gl={{ alpha: true, antialias: true }}
              onPointerMissed={() => setActiveHotspotId(null)}
            >
              {/* Balanced Studio HDRI Environment (zero floor glare blowout) */}
              <Suspense fallback={null}>
                <Environment
                  files="/assets/texas_golden_hour.hdr"
                  resolution={128}
                  environmentIntensity={0.78}
                />
              </Suspense>

              {/* Sculpted 3-Point Aerospace Studio Rim & Key Lighting */}
              <ambientLight intensity={0.28} />
              <hemisphereLight args={['#e2e8f0', '#0c1528', 0.56]} />
              <directionalLight
                position={[8, 12, 7]}
                intensity={1.35}
                color="#fff8f0"
                castShadow
              />
              <directionalLight
                position={[-9, 7, -8]}
                intensity={1.15}
                color="#7dd3fc"
              />
              <directionalLight
                position={[5, 4, -10]}
                intensity={0.85}
                color="#c4b5fd"
              />
              <directionalLight
                position={[0, -4, 6]}
                intensity={0.38}
                color="#cbd5e1"
              />

              <OrbitControls
                ref={controlsRef}
                enableDamping
                dampingFactor={0.07}
                autoRotate={autoRotate}
                autoRotateSpeed={1.2}
                minDistance={3.4}
                maxDistance={28}
              />

              <CameraResetRig
                resetNonce={resetNonce}
                explode={explode}
                controlsRef={controlsRef}
              />

              <StudioTurntable />

              <ContactShadows
                position={[0, -2.51, 0]}
                opacity={0.65}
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

              <EffectComposer multisampling={4}>
                <Bloom mipmapBlur luminanceThreshold={1.22} intensity={0.35} />
              </EffectComposer>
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
                    onClick={() => setResetNonce((n) => n + 1)}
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
        dpr={[1, 1.5]}
        gl={{ alpha: true, antialias: true }}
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
        </group>
      </Canvas>
    </div>
  );
};

export default ComponentInspectorModal;
