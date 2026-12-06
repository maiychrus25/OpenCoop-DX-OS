// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Sample content of the Workspace demo (DXOS_WORKSPACE_DEMO). Only the shell reads it, and only when the demo is on.

import type { ToneName, HomeTileEntry } from './WorkspaceApps'
import type { WorkspaceIconName } from './WorkspaceIcons'
import type { WorkspaceNoteData } from './workspace-prefs'

export const DEMO_HOME_TILES: readonly HomeTileEntry[] = [
  { id: 'files', title: 'Tài liệu', sub: 'Tri thức dùng chung', icon: 'files', tone: 'blue' },
  { id: 'members', title: 'Thành viên', sub: 'Kết nối hợp tác xã', icon: 'users', tone: 'coral' },
  { id: 'agent', title: 'Xưởng AI', sub: 'Đề xuất & bằng chứng', icon: 'sparkles', tone: 'violet' },
  { id: 'store', title: 'Kho ứng dụng', sub: 'Mở rộng không gian', icon: 'store', tone: 'green' },
  { id: 'notes', title: 'Ghi chú', sub: 'Giữ lại ý tưởng', icon: 'note', tone: 'amber' },
  { id: 'settings', title: 'Cài đặt', sub: 'Theo cách của anh', icon: 'grid', tone: 'slate' },
]

export interface SampleDocumentRecord {
  id: string
  title: string
  type: string
  date: string
  folder: 'general' | 'forms' | 'certificates'
  tone: ToneName
  body: string
}

export const SAMPLE_DOCUMENTS: readonly SampleDocumentRecord[] = [
  {
    id: 'plan',
    title: 'Kế hoạch hoạt động tuần',
    type: 'DOC',
    date: '01 thg 12',
    folder: 'general',
    tone: 'blue',
    body:
      'KẾ HOẠCH HOẠT ĐỘNG TUẦN\nHồ sơ minh họa trong Core OS\n\nMục tiêu tuần\nCùng rà soát tiến độ công việc, cập nhật hồ sơ và chuẩn bị cuộc họp thành viên.\n\nThứ Ba\n• Hoàn thiện danh sách đầu việc.\n• Kiểm tra các hồ sơ cần bổ sung.\n\nThứ Năm\n• Trao đổi với các tổ sản xuất.\n• Tổng hợp câu hỏi của thành viên.\n\nThứ Sáu\n• Họp tổng kết tuần.\n• Thống nhất kế hoạch tuần tiếp theo.\n\nĐây là nội dung mẫu để trải nghiệm giao diện tài liệu.',
  },
  {
    id: 'meeting',
    title: 'Biên bản họp thành viên',
    type: 'DOC',
    date: '30 thg 11',
    folder: 'general',
    tone: 'violet',
    body:
      'BIÊN BẢN HỌP THÀNH VIÊN\nTài liệu minh họa trong Core OS\n\nNội dung trao đổi\n1. Cập nhật công việc trong tháng.\n2. Ghi nhận ý kiến từ các tổ sản xuất.\n3. Thống nhất lịch trao đổi tuần sau.\n\nKết luận\nCác nhóm cập nhật đầu việc vào không gian chung. Những quyết định tài chính cần được người có thẩm quyền rà soát và phê duyệt.',
  },
  {
    id: 'form',
    title: 'Mẫu đăng ký thành viên',
    type: 'PDF',
    date: '28 thg 11',
    folder: 'forms',
    tone: 'coral',
    body:
      'MẪU ĐĂNG KÝ THÀNH VIÊN\nBản xem trước minh họa\n\nHọ và tên: ............................................\nTổ phụ trách: ..........................................\nNgày tham gia dự kiến: ..............................\n\nMẫu này minh họa cách trình bày tài liệu trong Core OS.',
  },
  {
    id: 'cert',
    title: 'Danh mục hồ sơ chứng nhận',
    type: 'SHEET',
    date: '26 thg 11',
    folder: 'certificates',
    tone: 'green',
    body:
      'DANH MỤC HỒ SƠ CHỨNG NHẬN\nDữ liệu minh họa\n\nHồ sơ tổ chức: Đã tập hợp (Nhóm quản trị)\nHồ sơ quy trình: Đang rà soát (Nhóm kỹ thuật)\nTài liệu tham khảo: Đã cập nhật',
  },
]

export interface SampleMember {
  initials: string
  name: string
  role: string
  group: string
  tone: ToneName
}

export const SAMPLE_MEMBERS: readonly SampleMember[] = [
  { initials: 'NH', name: 'Nguyễn Minh Hà', role: 'Trưởng HTX', group: 'Ban quản trị', tone: 'green' },
  { initials: 'TL', name: 'Trần Thị Lan', role: 'Kế toán', group: 'Tài chính', tone: 'violet' },
  { initials: 'LH', name: 'Lê Văn Hùng', role: 'Cán bộ kỹ thuật', group: 'Tổ kỹ thuật', tone: 'blue' },
  { initials: 'PA', name: 'Phạm Ngọc Anh', role: 'Thành viên', group: 'Tổ sản xuất 01', tone: 'amber' },
]

export interface SampleProposal {
  id: string
  icon: WorkspaceIconName
  tone: ToneName
  title: string
  text: string
  source: string
  evidence: string
  type: string
  acceptLabel: string
  acceptedStatus: string
}

export const SAMPLE_PROPOSALS: readonly SampleProposal[] = [
  {
    id: 'reminder',
    icon: 'calendar',
    tone: 'violet',
    title: 'Nhắc lịch rà soát hồ sơ',
    text: 'Chuẩn bị một lời nhắc cho nhóm quản trị trước cuộc họp cuối tuần.',
    source: 'Kế hoạch hoạt động tuần · Hồ sơ mẫu',
    evidence:
      'Tài liệu mẫu có đầu việc “kiểm tra các hồ sơ cần bổ sung”. Đề xuất này minh họa cách AI trình bày căn cứ trước khi anh quyết định.',
    type: 'Lời nhắc',
    acceptLabel: 'Đồng ý mẫu',
    acceptedStatus: 'Đã đánh dấu đồng ý trong bản mẫu',
  },
  {
    id: 'review',
    icon: 'shield',
    tone: 'amber',
    title: 'Kiểm tra chênh lệch phiếu thu',
    text: 'Có một khoản mẫu cần được kế toán đối chiếu trước khi xác nhận.',
    source: 'Phiếu minh họa PT-024 · Sổ mẫu',
    evidence:
      'Kịch bản mẫu: số tiền trong phiếu là 2.400.000 đ, số nhập trong sổ là 2.450.000 đ. Chênh lệch 50.000 đ cần được người phụ trách kiểm tra.',
    type: 'Cần đối soát',
    acceptLabel: 'Đánh dấu đã xem',
    acceptedStatus: 'Đã đánh dấu đã xem trong bản mẫu',
  },
]

export interface StoreExtraCard {
  id: string
  title: string
  icon: WorkspaceIconName
  tone: ToneName
  sub: string
  desc: string
  tag: string
}

export const STORE_EXTRAS: readonly StoreExtraCard[] = [
  {
    id: 'tea',
    title: 'OpenTea',
    icon: 'leaf',
    tone: 'green',
    sub: 'Từ vùng trồng đến sản phẩm.',
    desc: 'Không gian nghiệp vụ cho hợp tác xã chè.',
    tag: 'Ngành chè',
  },
  {
    id: 'shrimp',
    title: 'Nuôi tôm',
    icon: 'fish',
    tone: 'blue',
    sub: 'Theo dõi ao nuôi, cùng phát triển.',
    desc: 'Nhật ký ao nuôi và thông tin thu hoạch.',
    tag: 'Thủy sản',
  },
]

export const SAMPLE_NOTE_DATA: WorkspaceNoteData = {
  title: 'Một chút ý tưởng…',
  body: 'Những việc muốn làm hôm nay\n\n☐ Rà soát kế hoạch tuần\n☐ Xem đề xuất từ Xưởng AI\n☐ Chuẩn bị nội dung họp thành viên\n\nMột không gian gọn gàng, một ngày làm việc nhẹ nhàng.',
}
