import React, { useEffect, useState } from 'react';
import {
  X,
  Box,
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
  Expand,
  Gauge,
  Droplets,
  Cable,
  Cog,
  Cpu,
  Radio,
} from 'lucide-react';
import type { InspectablePartId } from '../sim/types';
import { useSimStore } from '../store/useSimStore';
import { PartMiniPreviewCanvas } from './ComponentInspectorModal';

export interface LivePartGlassCardProps {
  partId: InspectablePartId;
  onSelectPart: (id: InspectablePartId) => void;
  onOpenStudio: (id: InspectablePartId) => void;
  onClose: () => void;
}

interface LivePartMeta {
  id: InspectablePartId;
  name: string;
  shortName: string;
  subsystem: string;
  accentDotClass: string;
  accentTextClass: string;
  icon: React.FC<{ className?: string }>;
  role: string;
  specs: Array<{ label: string; value: string }>;
  principle: string;
}

const LIVE_PARTS: LivePartMeta[] = [
  {
    id: 'raptor33',
    name: 'Cụm 33 động cơ Raptor',
    shortName: '33 Raptor',
    subsystem: 'Tầng đẩy Super Heavy',
    accentDotClass: 'bg-orange-400 shadow-[0_0_8px_rgba(251,146,60,0.85)]',
    accentTextClass: 'text-orange-300',
    icon: Flame,
    role: 'Tạo tổng lực đẩy 8.200 tấn lực khi cất cánh, điều khiển véc tơ lực đẩy và hãm tốc tầng đẩy khi quay về tháp.',
    specs: [
      { label: 'Lực đẩy đơn', value: '250 tấn lực' },
      { label: 'Tổng cất cánh', value: '8.200 tấn' },
      { label: 'Bố trí cụm', value: '20 · 10 · 3 tâm' },
      { label: 'Hạ cánh', value: '13 -> 5 -> 3' },
    ],
    principle:
      '20 động cơ vòng ngoài lắp cố định để giảm khối lượng cơ cấu xoay và tăng lực đẩy cất cánh. 13 động cơ bên trong điều khiển véc tơ qua bộ truyền động điện biên độ 15 độ để bù nhiễu gió ngang và cân bằng trục đứng khi tiếp cận tháp.',
  },
  {
    id: 'holddown20',
    name: 'Bệ phóng và 20 ngàm kẹp',
    shortName: '20 ngàm kẹp',
    subsystem: 'Bệ phóng Starbase',
    accentDotClass: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)]',
    accentTextClass: 'text-amber-300',
    icon: Anchor,
    role: 'Chịu tải trọng tổ hợp trên 5.000 tấn trong giai đoạn nạp nhiên liệu và neo giữ tầng đẩy khi kích hoạt cụm 33 động cơ Raptor.',
    specs: [
      { label: 'Ngàm giữ', value: '20 ngàm thủy lực' },
      { label: 'Mặt bệ phóng', value: 'Cao 22 m' },
      { label: 'Chống sốc âm', value: 'Tấm phun nước' },
      { label: 'Thời gian nhả', value: 'Dưới 0,3 giây' },
    ],
    principle:
      '20 ngàm thủy lực phân bố đều quanh vành bệ khóa chặt vào các điểm chịu lực ở đuôi tầng đẩy. Khi cảm biến xác nhận áp suất buồng đốt 33 động cơ đạt ngưỡng danh định, toàn bộ ngàm đồng loạt rút mở dưới 0,3 giây.',
  },
  {
    id: 'hotstage',
    name: 'Vành thoát lửa tách tầng nóng',
    shortName: 'Tách tầng nóng',
    subsystem: 'Khớp nối liên tầng',
    accentDotClass: 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.85)]',
    accentTextClass: 'text-rose-300',
    icon: Layers,
    role: 'Cho phép tầng trên Starship khai hỏa 6 động cơ Raptor trước khi tách rời tầng đẩy, duy trì gia tốc dương liên tục và tăng tải trọng quỹ đạo.',
    specs: [
      { label: 'Cấu trúc', value: 'Giàn thép hở' },
      { label: 'Động cơ Ship', value: '6 Raptor khai hỏa' },
      { label: 'Tầng đẩy giữ', value: '3 động cơ tâm' },
      { label: 'Bảo vệ bồn', value: 'Vòm dẫn dòng nhiệt' },
    ],
    principle:
      'Tầng đẩy giảm lực đẩy về 3 động cơ tâm ngay trước khi 6 động cơ tầng trên đánh lửa. Vòm chắn thép chuyển hướng dòng khí xả siêu nóng thoát ngang qua các ô giàn hở, bảo vệ đỉnh bồn nhiên liệu tầng đẩy.',
  },
  {
    id: 'gridfins',
    name: '4 cánh lưới thép không gỉ',
    shortName: 'Cánh lưới thép',
    subsystem: 'Khí động tầng đẩy',
    accentDotClass: 'bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.85)]',
    accentTextClass: 'text-sky-300',
    icon: Grid,
    role: 'Điều khiển quỹ đạo hồi quyển siêu thanh và cận âm của tầng đẩy Super Heavy, dẫn hướng thân tên lửa vào hành lang tiếp cận tháp.',
    specs: [
      { label: 'Vật liệu', value: '4 cánh thép không gỉ hàn' },
      { label: 'Khối lượng', value: '3 tấn mỗi cánh' },
      { label: 'Truyền động', value: 'Mô tơ điện lớn' },
      { label: 'Trạng thái', value: 'Mở cố định' },
    ],
    principle:
      'Kết cấu ô lưới cắt dòng khí siêu thanh với mô men bản lề nhỏ, cho phép cơ cấu điện xoay cánh nhanh và chính xác. Bộ điều khiển bay phối hợp góc lái từng cánh để triệt tiêu sai lệch ngang trước pha đốt hãm.',
  },
  {
    id: 'fueltanks',
    name: 'Bồn nhiên liệu LOX và Methane',
    shortName: 'Bồn LOX/CH4',
    subsystem: 'Kết cấu thân thép 304L',
    accentDotClass: 'bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.85)]',
    accentTextClass: 'text-cyan-300',
    icon: Cylinder,
    role: 'Chứa hơn 3.400 tấn oxy lỏng và methane lỏng siêu lạnh, cấu thành trực tiếp thân vỏ chịu lực chính bằng thép không gỉ 304L.',
    specs: [
      { label: 'Vỏ bồn', value: 'Thép 304L dày 4 mm' },
      { label: 'Nhiệt độ', value: 'Âm 183 đến âm 162 °C' },
      { label: 'Ngăn bồn', value: 'LOX trên · CH4 dưới' },
      { label: 'Cấp nhiên liệu', value: 'Ống tâm LOX xuyên CH4' },
    ],
    principle:
      'Trên tầng đẩy Super Heavy, khoang oxy lỏng đặt phía trên khoang methane lỏng và ngăn cách bằng vòm chung chịu áp suất chênh lệch. Ống dẫn tâm xuyên qua bồn methane đưa oxy lỏng xuống cụm động cơ, còn tầng trên Starship bố trí ngược lại.',
  },
  {
    id: 'chopsticks',
    name: 'Cánh tay gắp và chốt đỡ',
    shortName: 'Đôi đũa gắp',
    subsystem: 'Tháp Mechazilla 146 m',
    accentDotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]',
    accentTextClass: 'text-emerald-300',
    icon: Crosshair,
    role: 'Thu hồi tầng đẩy trực tiếp trên không và tái định vị lên bệ phóng, loại bỏ khối lượng chân đáp khỏi thân tên lửa.',
    specs: [
      { label: 'Chiều cao tháp', value: '146 m' },
      { label: 'Cánh tay gắp', value: 'Dài 36 m mỗi bên' },
      { label: 'Giảm chấn', value: 'Ray trượt thủy lực' },
      { label: 'Điểm tỳ tải', value: '2 chốt dưới cánh lưới' },
    ],
    principle:
      'Khi vận tốc thẳng đứng của tầng đẩy tiến về 0 m/s giữa hai cánh tay, xi lanh thủy lực khép kẹp để hai chốt đỡ tỳ lên ray đệm. Cơ cấu giảm chấn hấp thụ động năng dư, giảm tải xung kích lên kết cấu tháp.',
  },
  {
    id: 'pez_starlink',
    name: 'Khoang thả vệ tinh Starlink V3',
    shortName: 'Khoang Starlink V3',
    subsystem: 'Khoang tải trọng Starship',
    accentDotClass: 'bg-indigo-400 shadow-[0_0_8px_rgba(129,140,248,0.85)]',
    accentTextClass: 'text-indigo-300',
    icon: Satellite,
    role: 'Chứa và triển khai chuỗi vệ tinh Starlink V3 xếp phẳng lên quỹ đạo Trái Đất tầm thấp qua khe trượt cơ khí mà không cần tách bỏ vỏ mũi khí động.',
    specs: [
      { label: 'Cửa khoang', value: 'Khe trượt Pez hẹp' },
      { label: 'Cánh pin V3', value: '2 cánh gấp 3 đoạn' },
      { label: 'Liên kết quang', value: '2 cụm laser vỏ vàng' },
      { label: 'Động cơ đẩy', value: 'Ion Argon hiệu ứng Hall' },
    ],
    principle:
      'Cửa trượt mở khe ngang vừa khít tiết diện vệ tinh để giữ nguyên độ cứng kết cấu mũi tàu khi tái nhập. Cụm trượt dẫn hướng đẩy tuần tự từng vệ tinh Starlink V3 ra ngoài trước khi 2 cánh pin mặt trời 3 đoạn tự bung mở.',
  },
  {
    id: 'heatshield',
    name: '18.000 gạch chắn nhiệt lục giác',
    shortName: 'Gạch chắn nhiệt',
    subsystem: 'Bảo vệ tái nhập khí quyển',
    accentDotClass: 'bg-red-400 shadow-[0_0_8px_rgba(248,113,113,0.85)]',
    accentTextClass: 'text-red-300',
    icon: Shield,
    role: 'Cách nhiệt cho vỏ thép 304L ở mặt bụng tàu Starship trước dòng plasma siêu thanh ở vận tốc tái nhập 27.000 km/h.',
    specs: [
      { label: 'Số lượng', value: '18.000 viên lục giác' },
      { label: 'Chịu nhiệt', value: 'Lên tới 1.400 °C' },
      { label: 'Liên kết', value: 'Chốt cơ khí nhanh' },
      { label: 'Lớp lót phụ', value: 'Chăn sợi cách nhiệt' },
    ],
    principle:
      'Hình học lục giác đồng nhất triệt tiêu khe hở thẳng dọc thân và duy trì khe giãn nở nhiệt nhỏ, ngăn nứt vỡ gạch gốm khi lớp vỏ thép co giãn theo biên độ nhiệt lớn.',
  },
  {
    id: 'flaps4',
    name: '4 cánh tà khí động Starship',
    shortName: '4 cánh tà',
    subsystem: 'Lượn bụng và lật hạ cánh',
    accentDotClass: 'bg-teal-400 shadow-[0_0_8px_rgba(45,212,191,0.85)]',
    accentTextClass: 'text-teal-300',
    icon: Wind,
    role: 'Ổn định tư thế rơi ngang ở góc tấn lớn qua tầng khí quyển dày, tiêu tán động năng khí động trước pha lật đứng hạ cánh.',
    specs: [
      { label: 'Bố trí', value: '2 mũi · 2 đuôi' },
      { label: 'Biên độ gập', value: '0 đến 75 độ' },
      { label: 'Truyền động', value: 'Mô tơ điện hộp số' },
      { label: 'Bản lề', value: 'Bọc chắn nhiệt kín' },
    ],
    principle:
      'Điều khiển độc lập góc gập cặp cánh mũi và cánh đuôi làm dịch chuyển tâm áp lực khí động, duy trì cân bằng góc chúc, góc lăn và khởi tạo mô men lật thẳng đứng khi kích hoạt động cơ.',
  },
  {
    id: 'raptor_vac',
    name: 'Cụm 6 động cơ tàu Starship',
    shortName: '6 Raptor Ship',
    subsystem: '3 chân không và 3 khí quyển',
    accentDotClass: 'bg-violet-400 shadow-[0_0_8px_rgba(167,139,250,0.85)]',
    accentTextClass: 'text-violet-300',
    icon: Sparkles,
    role: 'Tăng tốc tàu Starship lên vận tốc quỹ đạo bằng 3 động cơ chân không và thực hiện cơ động lật đứng, hạ cánh bằng 3 động cơ khí quyển tâm.',
    specs: [
      { label: 'Chân không', value: '3 Raptor Vacuum' },
      { label: 'Khí quyển', value: '3 Raptor xoay 15°' },
      { label: 'Xung lực riêng', value: 'Khoảng 380 giây' },
      { label: 'Vòi phun', value: 'Chuông giãn nở lớn' },
    ],
    principle:
      '3 động cơ chân không dùng chuông giãn nở lớn gắn cố định để nâng xung lực riêng ngoài khí quyển. Trong pha hạ cánh, 3 động cơ tâm xoay khớp 15 độ tạo mô men lật đứng và hãm tốc tiếp đất.',
  },
  {
    id: 'header_tanks',
    name: 'Bình nhiên liệu đỉnh mũi',
    shortName: 'Bình đỉnh mũi',
    subsystem: 'Khoang mũi Starship',
    accentDotClass: 'bg-blue-400 shadow-[0_0_8px_rgba(96,165,250,0.85)]',
    accentTextClass: 'text-blue-300',
    icon: Gauge,
    role: 'Chứa lượng oxy lỏng và methane lỏng riêng biệt tại khoang mũi để nuôi 3 động cơ khí quyển trong pha lật đứng và hạ cánh, đồng thời dịch chuyển trọng tâm về phía trước.',
    specs: [
      { label: 'Bố trí bình', value: '2 bình cầu LOX và CH4' },
      { label: 'Vị trí lắp', value: 'Đỉnh khoang mũi tàu' },
      { label: 'Sức chứa', value: 'Khoảng 20 tấn' },
      { label: 'Nhiệm vụ', value: 'Đốt lật và hạ cánh' },
    ],
    principle:
      'Hai bình cầu chịu áp suất cao giữ nhiên liệu siêu lạnh ổn định, hạn chế sóng sánh và bay hơi trong pha lượn bụng ngang. Hệ ống dẫn chạy dọc thân cấp thẳng nhiên liệu cho 3 động cơ tâm trước cú lật hạ cánh.',
  },
  {
    id: 'deluge_plate',
    name: 'Tấm thép phun nước chống sốc âm',
    shortName: 'Tấm phun nước',
    subsystem: 'Bệ phóng Starbase',
    accentDotClass: 'bg-sky-300 shadow-[0_0_8px_rgba(125,211,252,0.85)]',
    accentTextClass: 'text-sky-200',
    icon: Droplets,
    role: 'Hấp thụ sóng xung kích âm thanh và bức xạ nhiệt cực lớn từ 33 động cơ Raptor ngay dưới bệ phóng, bảo vệ móng bê tông Starbase.',
    specs: [
      { label: 'Cấu tạo tấm', value: 'Thép dày đa lớp đục lỗ' },
      { label: 'Đường kính', value: 'Khoảng 14 m dưới tâm' },
      { label: 'Môi chất', value: 'Nước áp suất cao' },
      { label: 'Kích hoạt', value: 'Trước đánh lửa 3 giây' },
    ],
    principle:
      'Nước áp suất cao đi vào vành góp phía dưới, chia đều qua khoang vách ngăn nội bộ rồi phun mạnh qua hàng trăm lỗ vòi trên mặt tấm thép. Màng nước dày tạo đệm hấp thụ áp suất động và làm nguội luồng lửa tức thì.',
  },
  {
    id: 'qd_arm',
    name: 'Cánh tay tiếp nhiên liệu nhanh',
    shortName: 'Tay tiếp nhiên liệu',
    subsystem: 'Tháp Mechazilla 146 m',
    accentDotClass: 'bg-emerald-300 shadow-[0_0_8px_rgba(110,231,183,0.85)]',
    accentTextClass: 'text-emerald-200',
    icon: Cable,
    role: 'Cung cấp oxy lỏng, methane lỏng, khí trơ và điện nguồn cho tầng trên Starship tại độ cao 90 m, đồng thời giữ ổn định thân tàu khi gió lớn.',
    specs: [
      { label: 'Cao độ lắp', value: '90 m trên thân tháp' },
      { label: 'Chức năng', value: 'Nạp lạnh và giữ tàu' },
      { label: 'Khớp nối', value: 'Đầu ngắt nhanh chịu lạnh' },
      { label: 'Thu hồi', value: 'Xoay lùi sát thân tháp' },
    ],
    principle:
      'Đầu nối ngắt nhanh áp sát cổng nạp trên thân Starship suốt giai đoạn nạp siêu lạnh. Đúng thời điểm cất cánh, cơ cấu nhả khớp tức thì và cánh tay giàn xoay lùi về phía tháp để mở hành lang phóng an toàn.',
  },
  {
    id: 'drawworks',
    name: 'Hệ thống tời cáp và ròng rọc',
    shortName: 'Tời cáp tháp',
    subsystem: 'Tháp Mechazilla 146 m',
    accentDotClass: 'bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.85)]',
    accentTextClass: 'text-amber-200',
    icon: Cog,
    role: 'Nâng hạ cụm trượt và đôi cánh tay Chopsticks dọc thân tháp 146 m để xếp chồng Starship và hạ tầng đẩy Super Heavy về bệ phóng.',
    specs: [
      { label: 'Máy tời', value: 'Tời trống hạng nặng' },
      { label: 'Dẫn động', value: 'Cụm mô tơ điện lớn' },
      { label: 'Ròng rọc đỉnh', value: 'Cụm bánh xe ở 144 m' },
      { label: 'Tải nâng', value: 'Trên 300 tấn' },
    ],
    principle:
      'Trống tời ở chân tháp dẫn động bằng cụm động cơ điện mô men xoắn cao, quấn nhả hệ cáp thép nhiều nhánh qua khối ròng rọc đỉnh tháp. Cơ chế bội lực ròng rọc kiểm soát cao độ cụm trượt chính xác đến từng centimet.',
  },
  {
    id: 'flap_actuators',
    name: 'Truyền động điện cánh lướt',
    shortName: 'Mô tơ cánh tà',
    subsystem: 'Khí động tàu Starship',
    accentDotClass: 'bg-teal-300 shadow-[0_0_8px_rgba(94,234,212,0.85)]',
    accentTextClass: 'text-teal-200',
    icon: Cpu,
    role: 'Cung cấp lực xoay nhanh và chính xác cho 4 cánh tà khí động dưới áp suất động rất lớn trong pha rơi bụng và cú lật hạ cánh.',
    specs: [
      { label: 'Động cơ', value: 'Mô tơ điện hiệu suất cao' },
      { label: 'Nguồn điện', value: 'Pin điện áp cao độc lập' },
      { label: 'Hộp số', value: 'Hành tinh nhiều cấp' },
      { label: 'Ưu điểm', value: 'Không dùng dầu thủy lực' },
    ],
    principle:
      'Khối pin điện áp cao cấp dòng tức thời cho cặp mô tơ điện xoay trục đầu vào hộp số hành tinh. Hộp số khuếch đại mô men xoắn truyền tới trục bản lề cánh tà, bảo đảm đáp ứng nhanh trước tải khí động siêu thanh.',
  },
  {
    id: 'avionics_starlink',
    name: 'Khoang điện tử bay và ăng-ten',
    shortName: 'Điện tử và Starlink',
    subsystem: 'Hệ thống điều khiển bay',
    accentDotClass: 'bg-purple-400 shadow-[0_0_8px_rgba(192,132,252,0.85)]',
    accentTextClass: 'text-purple-300',
    icon: Radio,
    role: 'Xử lý dẫn đường tự động với kiến trúc dự phòng ba lớp và truyền dữ liệu đo xa kèm hình ảnh trực tiếp qua mạng vệ tinh Starlink.',
    specs: [
      { label: 'Máy tính bay', value: '3 kênh dự phòng độc lập' },
      { label: 'Cảm biến', value: 'Quán tính IMU và sao' },
      { label: 'Ăng-ten', value: 'Mảng pha phẳng Starlink' },
      { label: 'Liên lạc', value: 'Xuyên pha tái nhập' },
    ],
    principle:
      'Ba máy tính bay tính toán song song quỹ đạo và so sánh biểu quyết liên tục để loại trừ lỗi đơn điểm. Cụm ăng-ten mảng pha phẳng ở mặt lưng duy trì đường truyền dữ liệu và video trực tiếp ngay cả khi bao quanh bởi plasma.',
  },
];

export const LivePartGlassCard: React.FC<LivePartGlassCardProps> = ({
  partId,
  onSelectPart,
  onOpenStudio,
  onClose,
}) => {
  const timeOfDay = useSimStore((s) => s.visuals.timeOfDay);
  const isDarkSky = timeOfDay === 'night';
  const [miniExplode, setMiniExplode] = useState(0);

  useEffect(() => {
    setMiniExplode(0);
  }, [partId]);

  const part = LIVE_PARTS.find((p) => p.id === partId) ?? LIVE_PARTS[0];
  const PartIcon = part.icon;

  return (
    <aside
      aria-label={`Thông tin chi tiết ${part.name}`}
      className={`${
        isDarkSky ? 'liquid-glass-bar-dark' : 'liquid-glass-bar'
      } fixed top-4 bottom-[104px] left-[84px] z-30 flex w-[620px] max-w-[calc(100vw-100px)] flex-col overflow-hidden rounded-3xl sm:flex-row`}
    >
      {/* Left Column: Sleek Frosted Info, Specs, Operating Principle & 10-Part Switcher */}
      <div
        className={`flex min-h-0 w-full shrink-0 flex-col border-b sm:w-[295px] sm:border-r sm:border-b-0 ${
          isDarkSky ? 'border-white/14' : 'border-white/40'
        }`}
      >
        {/* Top Header */}
        <div
          className={`flex shrink-0 items-start justify-between gap-2 border-b px-3.5 pt-3 pb-2.5 ${
            isDarkSky ? 'border-white/14' : 'border-white/35'
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="mb-0.5 flex items-center gap-1.5">
              <span className={`h-2 w-2 shrink-0 rounded-full ${part.accentDotClass}`} />
              <span
                className={`truncate text-[10px] font-bold tracking-wider uppercase ${
                  isDarkSky ? part.accentTextClass : 'text-slate-700'
                }`}
              >
                {part.subsystem}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <PartIcon
                className={`h-4 w-4 shrink-0 ${
                  isDarkSky ? part.accentTextClass : 'text-slate-900'
                }`}
              />
              <h2
                className={`font-display truncate text-sm font-bold ${
                  isDarkSky ? 'text-white' : 'text-slate-950'
                }`}
              >
                {part.name}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng thẻ thông số"
            title="Thoát chế độ soi trực tiếp"
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-all duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-1 sm:hidden ${
              isDarkSky
                ? 'border-white/20 bg-white/10 text-slate-200 hover:bg-white/20 hover:text-white focus-visible:ring-white/80'
                : 'border-white/55 bg-white/38 text-slate-900 hover:bg-white/65 hover:text-slate-950 focus-visible:ring-slate-900/70'
            }`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Scrollable Body with Minimalist Thin Frosted Scrollbar */}
        <div className="glass-scroll flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
          {/* Concise Role Summary */}
          <p
            className={`text-[11.5px] leading-relaxed font-medium ${
              isDarkSky ? 'text-slate-100/95' : 'text-slate-900'
            }`}
          >
            {part.role}
          </p>

          {/* 2x2 Frosted Spec Pills */}
          <div className="grid grid-cols-2 gap-1.5">
            {part.specs.map((spec) => (
              <div
                key={spec.label}
                className={`rounded-2xl border px-2.5 py-2 ${
                  isDarkSky
                    ? 'border-white/15 bg-slate-950/42 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                    : 'border-white/50 bg-white/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.72)]'
                }`}
              >
                <div
                  className={`text-[9px] font-bold tracking-wide uppercase ${
                    isDarkSky ? part.accentTextClass : 'text-slate-700'
                  }`}
                >
                  {spec.label}
                </div>
                <div
                  className={`font-mono-tech mt-0.5 text-[11px] leading-snug font-bold ${
                    isDarkSky ? 'text-white' : 'text-slate-950'
                  }`}
                >
                  {spec.value}
                </div>
              </div>
            ))}
          </div>

          {/* Brief Operating Principle */}
          <div
            className={`rounded-2xl border p-2.5 ${
              isDarkSky
                ? 'border-white/12 bg-slate-950/38'
                : 'border-white/48 bg-white/32'
            }`}
          >
            <div
              className={`mb-1 text-[10px] font-bold tracking-wider uppercase ${
                isDarkSky ? 'text-slate-300' : 'text-slate-800'
              }`}
            >
              Nguyên lý hoạt động
            </div>
            <p
              className={`text-[11px] leading-relaxed ${
                isDarkSky ? 'text-slate-200/90' : 'text-slate-900'
              }`}
            >
              {part.principle}
            </p>
          </div>

          {/* 10-Part Quick-Jump Switcher */}
          <div className="space-y-1.5 pt-0.5">
            <div className="flex items-center justify-between">
              <span
                className={`text-[10px] font-bold tracking-wider uppercase ${
                  isDarkSky ? 'text-slate-300' : 'text-slate-800'
                }`}
              >
                Chuyển nhanh {LIVE_PARTS.length} cụm
              </span>
              <span
                className={`font-mono-tech text-[10px] font-semibold ${
                  isDarkSky ? 'text-slate-400' : 'text-slate-700'
                }`}
              >
                {LIVE_PARTS.findIndex((p) => p.id === part.id) + 1}/{LIVE_PARTS.length}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {LIVE_PARTS.map((item) => {
                const Icon = item.icon;
                const isSelected = item.id === part.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectPart(item.id)}
                    className={`flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-left text-[10.5px] font-semibold transition-all duration-150 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-1 ${
                      isSelected
                        ? isDarkSky
                          ? 'bg-white text-slate-950 shadow-[0_4px_14px_rgba(255,255,255,0.22)] [text-shadow:none] focus-visible:ring-white/80'
                          : 'bg-slate-900 text-white shadow-[0_4px_14px_rgba(15,23,42,0.26)] focus-visible:ring-slate-900/70'
                        : isDarkSky
                          ? 'border border-white/14 bg-slate-950/38 text-slate-200 hover:border-white/30 hover:bg-white/12 hover:text-white focus-visible:ring-white/80'
                          : 'border border-white/48 bg-white/34 text-slate-900 hover:border-white/75 hover:bg-white/60 hover:text-slate-950 focus-visible:ring-slate-900/70'
                    }`}
                  >
                    <Icon
                      className={`h-3 w-3 shrink-0 ${
                        isSelected
                          ? isDarkSky
                            ? 'text-slate-950'
                            : 'text-white'
                          : isDarkSky
                            ? item.accentTextClass
                            : 'text-slate-800'
                      }`}
                    />
                    <span className="truncate">{item.shortName}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Pinned Bottom Glass Footer */}
        <div
          className={`flex shrink-0 items-center gap-1.5 border-t px-3 py-2.5 ${
            isDarkSky
              ? 'border-white/14 bg-slate-950/35'
              : 'border-white/40 bg-white/22'
          }`}
        >
          <button
            type="button"
            onClick={() => onOpenStudio(part.id)}
            className={`${
              isDarkSky ? 'liquid-glass-active' : 'liquid-glass-active-light'
            } h-8 flex-1 px-2.5 text-[11px] font-bold`}
          >
            <Box className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Mở Studio tách 3D</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className={`${
              isDarkSky ? 'liquid-glass-pill-dark' : 'liquid-glass-pill'
            } h-8 shrink-0 px-3 text-[11px] font-semibold`}
          >
            Thoát soi
          </button>
        </div>
      </div>

      {/* Right Column: Clean Interactive 3D Mini-Preview + Explode Slider */}
      <div className="relative flex min-h-[240px] min-w-[260px] flex-1 flex-col p-2.5">
        {/* Dedicated Interactive 3D Mini-Preview Stage */}
        <div
          className={`relative min-h-0 flex-1 overflow-hidden rounded-2xl border ${
            isDarkSky
              ? 'border-white/16 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
              : 'border-white/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.55)]'
          }`}
          style={{
            background:
              'radial-gradient(ellipse at 50% 38%, rgba(30, 41, 59, 0.84) 0%, rgba(15, 23, 42, 0.9) 58%, rgba(7, 11, 20, 0.94) 100%)',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng thẻ thông số"
            className="absolute top-2.5 right-2.5 z-10 hidden h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-slate-950/55 text-slate-200 backdrop-blur-md transition-all duration-150 hover:bg-white/20 hover:text-white active:scale-95 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/80 sm:flex"
          >
            <X className="h-3.5 w-3.5" />
          </button>
          <PartMiniPreviewCanvas partId={partId} explode={miniExplode} />
        </div>

        {/* Compact Explode Slider Right Below 3D Mini-Preview */}
        <div
          className={`mt-2.5 flex shrink-0 flex-col gap-1 rounded-2xl border px-3 py-2 ${
            isDarkSky
              ? 'border-white/14 bg-slate-950/42'
              : 'border-white/50 bg-white/38 shadow-[inset_0_1px_0_rgba(255,255,255,0.72)]'
          }`}
        >
          <div className="flex items-center justify-between text-[10.5px]">
            <span
              className={`flex items-center gap-1.5 font-bold ${
                isDarkSky ? 'text-slate-100' : 'text-slate-900'
              }`}
            >
              <Expand className="h-3 w-3 shrink-0" />
              <span>Bung linh kiện</span>
            </span>
            <span
              className={`font-mono-tech font-bold tabular-nums ${
                isDarkSky ? 'text-sky-300' : 'text-slate-950'
              }`}
            >
              {Math.round(miniExplode * 100)}%
            </span>
          </div>
          <input
            type="range"
            aria-label="Bung linh kiện 3D mini"
            min={0}
            max={1}
            step={0.01}
            value={miniExplode}
            onChange={(e) => setMiniExplode(parseFloat(e.target.value))}
            className="h-1.5 w-full cursor-pointer"
          />
        </div>
      </div>
    </aside>
  );
};

export default LivePartGlassCard;
