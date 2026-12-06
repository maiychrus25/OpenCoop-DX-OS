// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { HpdiAxis } from '@/domain/hpdi/hpdi-mini'

export type AgriGroupVi =
  | 'Quản lý vận hành'
  | 'Quản trị điều hành'
  | 'Marketing / Bán hàng / Phân tích'

export interface AgriQd1567Solution {
  readonly id: string
  readonly appendixIiiNo: number
  readonly groupVi: AgriGroupVi
  readonly nameVi: string
  readonly dependsOn: readonly string[]
  readonly proposedAxis: HpdiAxis | null
  readonly mappingStatus: 'proposed_reference'
}

export type Q2ItemId = 'Q2.1' | 'Q2.2' | 'Q2.3' | 'Q2.4' | 'Q2.5' | 'Q2.6'
export type Q3ItemId = 'Q3.1' | 'Q3.2' | 'Q3.3' | 'Q3.4'

export interface QdQuestionSpec {
  readonly id: Q2ItemId | Q3ItemId
  readonly titleVi: string
  readonly maxScore: number
  readonly scoredInTopsis: boolean
  readonly scoredInHpdi: boolean
  readonly axisNoteVi: string
  readonly levelLabelsVi: readonly string[]
}

export const QD1567_SECTOR_ID = '16. Nông nghiệp và Chế biến nông sản' as const
export const DTI_REFERENCE_METHOD_ID = 'dti-qd1567-agri-ref@1.0' as const

export const Q2_FOUNDATION_ITEMS: readonly QdQuestionSpec[] = [
  {
    id: 'Q2.1',
    titleVi: 'Hạ tầng điện toán đám mây (Cloud)',
    maxScore: 1,
    scoredInTopsis: true,
    scoredInHpdi: true,
    axisNoteVi: 'Trục D (1 điểm khi đã dùng hạ tầng cloud)',
    levelLabelsVi: ['Chưa dùng Cloud', 'Đã sử dụng dịch vụ Cloud / lưu trữ tập trung'],
  },
  {
    id: 'Q2.2',
    titleVi: 'Mức độ tự động hóa quy trình nghiệp vụ',
    maxScore: 4,
    scoredInTopsis: true,
    scoredInHpdi: true,
    axisNoteVi: 'Trục P (0..4 bậc tự động hóa quy trình)',
    levelLabelsVi: ['0 - Thủ công', '1 - Cơ bản rời rạc', '2 - Bán tự động', '3 - Chuẩn hóa theo quy trình', '4 - Tự động liên thông'],
  },
  {
    id: 'Q2.3',
    titleVi: 'Phân tích dữ liệu & ra quyết định',
    maxScore: 3,
    scoredInTopsis: true,
    scoredInHpdi: true,
    axisNoteVi: 'Tách không trùng: D nhận 0..2, I nhận +1 ở bậc AI/ML',
    levelLabelsVi: ['0 - Chưa phân tích', '1 - Tổng hợp thủ công (Excel)', '2 - Dashboard theo dõi định kỳ', '3 - Dashboard thời gian thực + AI/ML'],
  },
  {
    id: 'Q2.4',
    titleVi: 'Chính sách & công cụ An toàn thông tin',
    maxScore: 4,
    scoredInTopsis: true,
    scoredInHpdi: true,
    axisNoteVi: 'Trục P (0..4 lớp kiểm soát bảo mật & phân quyền)',
    levelLabelsVi: ['0 - Chưa có', '1 - Mật khẩu cơ bản', '2 - Phân quyền RBAC', '3 - RBAC + MFA + Audit log', '4 - Kiểm soát toàn diện + step-up'],
  },
  {
    id: 'Q2.5',
    titleVi: 'Kênh tiếp cận & tương tác khách hàng số',
    maxScore: 5,
    scoredInTopsis: true,
    scoredInHpdi: true,
    axisNoteVi: 'Trục P (0..5 điểm chạm khách hàng & QR)',
    levelLabelsVi: ['0 - Trực tiếp', '1 - 1 kênh (Zalo/ĐT)', '2 - 2 kênh', '3 - 3 kênh', '4 - 4 kênh tích hợp', '5 - Đa kênh + QR truy xuất'],
  },
  {
    id: 'Q2.6',
    titleVi: 'Tự đánh giá tổng thể mức thâm nhập số (tham khảo)',
    maxScore: 4,
    scoredInTopsis: false,
    scoredInHpdi: false,
    axisNoteVi: 'Lưu nguyên văn để đối chiếu lịch sử QĐ 1567, không cộng trùng vào HPDI',
    levelLabelsVi: ['0 - Chưa rõ', '1 - Khởi đầu', '2 - Đang mở rộng', '3 - Đồng bộ cao', '4 - Toàn diện'],
  },
] as const

export const Q3_AWARENESS_ITEMS: readonly QdQuestionSpec[] = [
  {
    id: 'Q3.1',
    titleVi: 'Nhận thức & cam kết chuyển đổi số của Ban giám đốc HTX',
    maxScore: 4,
    scoredInTopsis: true,
    scoredInHpdi: false,
    axisNoteVi: 'Thành phần Nhận thức trong TOPSIS QĐ 1567',
    levelLabelsVi: ['0 - Chưa ưu tiên', '1 - Tìm hiểu', '2 - Có kế hoạch thử', '3 - Tài trợ triển khai', '4 - Chỉ đạo theo KPI số'],
  },
  {
    id: 'Q3.2',
    titleVi: 'Kế hoạch ngân sách & lộ trình chuyển đổi số hằng năm',
    maxScore: 4,
    scoredInTopsis: true,
    scoredInHpdi: false,
    axisNoteVi: 'Thành phần Nhận thức trong TOPSIS QĐ 1567',
    levelLabelsVi: ['0 - Chưa có', '1 - Rời rạc theo đợt', '2 - Có kế hoạch năm', '3 - Gắn mục tiêu quý', '4 - Có kiểm toán TCO/ROI'],
  },
  {
    id: 'Q3.3',
    titleVi: 'Đào tạo kỹ năng số cho cán bộ & xã viên',
    maxScore: 4,
    scoredInTopsis: true,
    scoredInHpdi: false,
    axisNoteVi: 'Thành phần Nhận thức trong TOPSIS QĐ 1567',
    levelLabelsVi: ['0 - Tự mày mò', '1 - Hướng dẫn miệng', '2 - Có tài liệu SOP', '3 - Kèm UAT thực hành', '4 - Playbook theo vai trò'],
  },
  {
    id: 'Q3.4',
    titleVi: 'Văn hóa ra quyết định dựa trên dữ liệu & minh bạch',
    maxScore: 4,
    scoredInTopsis: true,
    scoredInHpdi: false,
    axisNoteVi: 'Thành phần Nhận thức trong TOPSIS QĐ 1567',
    levelLabelsVi: ['0 - Cảm tính/giấy', '1 - Tham khảo sổ sách', '2 - Đối chiếu định kỳ', '3 - Dual-run minh bạch', '4 - Kỷ luật dữ liệu bất biến'],
  },
] as const

/**
 * Verbatim 28 solutions from QĐ 1567/QĐ-BKHCN Appendix I (Section IV.16, Q7.2) and Appendix III dependency chain.
 */
export const AGRI_QD1567_SOLUTIONS: readonly AgriQd1567Solution[] = [
  { id: 'AGRI-7.2-01', appendixIiiNo: 1, groupVi: 'Quản lý vận hành', nameVi: 'Hệ thống tưới nước tự động / điều khiển từ xa', dependsOn: [], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-02', appendixIiiNo: 2, groupVi: 'Quản lý vận hành', nameVi: 'Giám sát nhiệt độ, độ ẩm bằng IoT', dependsOn: [], proposedAxis: 'D', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-03', appendixIiiNo: 3, groupVi: 'Quản lý vận hành', nameVi: 'Dự báo sâu bệnh, thời tiết bằng AI', dependsOn: ['AGRI-7.2-02'], proposedAxis: 'I', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-04', appendixIiiNo: 4, groupVi: 'Quản lý vận hành', nameVi: 'Phần mềm quản lý trang trại / vùng trồng / vật nuôi', dependsOn: [], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-05', appendixIiiNo: 5, groupVi: 'Quản lý vận hành', nameVi: 'Hệ thống quản lý truy xuất nguồn gốc', dependsOn: ['AGRI-7.2-04'], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-06', appendixIiiNo: 6, groupVi: 'Quản lý vận hành', nameVi: 'Ứng dụng máy bay không người lái (drone) trong canh tác', dependsOn: [], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-07', appendixIiiNo: 7, groupVi: 'Quản lý vận hành', nameVi: 'Phần mềm giám sát, quản lý sơ chế / đóng gói / chế biến nông sản', dependsOn: [], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-08', appendixIiiNo: 8, groupVi: 'Quản lý vận hành', nameVi: 'Quản lý tồn kho, sản phẩm, khách hàng', dependsOn: [], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-09', appendixIiiNo: 9, groupVi: 'Quản lý vận hành', nameVi: 'Kết nối máy in hóa đơn, mã vạch', dependsOn: [], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-10', appendixIiiNo: 10, groupVi: 'Quản lý vận hành', nameVi: 'Xử lý đơn hàng, giao vận tự động', dependsOn: ['AGRI-7.2-08'], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-11', appendixIiiNo: 11, groupVi: 'Quản lý vận hành', nameVi: 'Hệ thống cảnh báo dịch bệnh cây trồng vật nuôi theo vùng địa lý', dependsOn: [], proposedAxis: 'D', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-12', appendixIiiNo: 12, groupVi: 'Quản lý vận hành', nameVi: 'Điều phối logistics lạnh cho hàng nông sản sau thu hoạch', dependsOn: [], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-13', appendixIiiNo: 13, groupVi: 'Quản lý vận hành', nameVi: 'Phần mềm truy xuất theo tiêu chuẩn quốc tế (GlobalGAP, HACCP...)', dependsOn: ['AGRI-7.2-05'], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-14', appendixIiiNo: 14, groupVi: 'Quản trị điều hành', nameVi: 'Quản lý công việc / quy trình / KPI nhân sự', dependsOn: [], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-15', appendixIiiNo: 15, groupVi: 'Quản trị điều hành', nameVi: 'Họp không giấy, chia sẻ tài liệu qua nền tảng số', dependsOn: [], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-16', appendixIiiNo: 16, groupVi: 'Quản trị điều hành', nameVi: 'Quản lý cửa hàng hoặc đại lý từ xa', dependsOn: [], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-17', appendixIiiNo: 17, groupVi: 'Quản trị điều hành', nameVi: 'Ứng dụng công nghệ chuỗi khối / blockchain để bảo mật dữ liệu', dependsOn: [], proposedAxis: null, mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-18', appendixIiiNo: 18, groupVi: 'Quản trị điều hành', nameVi: 'Tự động tổng hợp báo cáo vùng trồng, sản lượng, hiệu quả theo vùng/giống cây', dependsOn: ['AGRI-7.2-19'], proposedAxis: 'D', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-19', appendixIiiNo: 19, groupVi: 'Quản trị điều hành', nameVi: 'Tích hợp dữ liệu từ thiết bị nông nghiệp vào hệ thống quản trị tập trung', dependsOn: [], proposedAxis: 'D', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-20', appendixIiiNo: 20, groupVi: 'Marketing / Bán hàng / Phân tích', nameVi: 'Phần mềm quản lý bán hàng', dependsOn: ['AGRI-7.2-10'], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-21', appendixIiiNo: 21, groupVi: 'Marketing / Bán hàng / Phân tích', nameVi: 'Thanh toán không dùng tiền mặt', dependsOn: ['AGRI-7.2-20'], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-22', appendixIiiNo: 22, groupVi: 'Marketing / Bán hàng / Phân tích', nameVi: 'Đặt hàng online qua website/app', dependsOn: [], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-23', appendixIiiNo: 23, groupVi: 'Marketing / Bán hàng / Phân tích', nameVi: 'Tích hợp kênh bán hàng đa nền tảng', dependsOn: ['AGRI-7.2-22'], proposedAxis: 'P', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-24', appendixIiiNo: 24, groupVi: 'Marketing / Bán hàng / Phân tích', nameVi: 'Hệ thống phân tích dữ liệu AI (dự báo mùa vụ, thị trường, giá)', dependsOn: ['AGRI-7.2-20'], proposedAxis: 'I', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-25', appendixIiiNo: 25, groupVi: 'Marketing / Bán hàng / Phân tích', nameVi: 'Quản lý khách hàng tự động (CRM automation)', dependsOn: ['AGRI-7.2-20'], proposedAxis: 'I', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-26', appendixIiiNo: 26, groupVi: 'Marketing / Bán hàng / Phân tích', nameVi: 'Loyalty đa kênh (tích điểm, chăm sóc khách hàng nông sản)', dependsOn: ['AGRI-7.2-25'], proposedAxis: 'I', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-27', appendixIiiNo: 27, groupVi: 'Marketing / Bán hàng / Phân tích', nameVi: 'Công cụ phân tích xu hướng tiêu dùng theo khu vực & mùa vụ', dependsOn: ['AGRI-7.2-20'], proposedAxis: 'I', mappingStatus: 'proposed_reference' },
  { id: 'AGRI-7.2-28', appendixIiiNo: 28, groupVi: 'Marketing / Bán hàng / Phân tích', nameVi: 'Giải pháp truy cập thị trường quốc tế (e-export platform)', dependsOn: ['AGRI-7.2-24'], proposedAxis: 'I', mappingStatus: 'proposed_reference' },
] as const

export const AGRI_SOLUTION_BY_ID: ReadonlyMap<string, AgriQd1567Solution> = new Map(
  AGRI_QD1567_SOLUTIONS.map((item) => [item.id, item]),
)
