// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { hasPack, type PackId } from '@/domain/packs/packs'

export type Role = 'manager' | 'officer' | 'farmer' | 'accountant'

/** `icon` is a lucide icon name (see nav-items.tsx); `pack` empty means a core entry every cooperative has. */
export interface MenuEntry {
  label: string
  href: string
  group?: string
  icon?: string
  hidden?: boolean
  pack?: PackId
}

const TEA: PackId = 'tea-core'

// [label, path under the role, group, icon, pack, hidden, menu switch]; a row with a switch is shown only while that switch is on
type Row = [string, string, string, string, PackId?, true?, string?]

const ROWS: Record<Role, Row[]> = {
  manager: [
    ['Tổng quan', 'dashboard', 'Vận hành', 'Home'],
    ['Lịch thu hái', 'schedule', 'Vận hành', 'Calendar', TEA],
    ['Duyệt nhật ký', 'journal-approve', 'Vận hành', 'CheckSquare', TEA],
    ['Vùng trồng', 'farm-zones', 'Vận hành', 'Sprout', TEA],
    ['Danh mục thuốc', 'pesticides', 'Vận hành', 'FlaskConical', TEA],
    ['Giá thu mua', 'leaf-prices', 'Vận hành', 'Banknote', TEA],
    ['Phiếu cân', 'leaf-tickets', 'Vận hành', 'Receipt', TEA],
    ['Vật tư', 'inputs', 'Vận hành', 'Boxes', TEA],
    ['Quyết toán', 'settlements', 'Vận hành', 'Wallet', TEA],
    ['Bán hàng', 'sales', 'Vận hành', 'ShoppingCart', TEA],
    ['Báo cáo vụ/năm', 'reports', 'Vận hành', 'FileText', TEA],
    ['Xưởng sao sấy', 'processing', 'Vận hành', 'Flame', TEA],
    ['Chứng nhận', 'certificates', 'Vận hành', 'Award', TEA],
    ['Lô hàng', 'lots', 'Vận hành', 'Package', TEA],
    ['Quản lý thành viên', 'members', 'Quản trị', 'Users'],
    ['Nông hộ', 'households', 'Quản trị', 'Users'],
    ['Bản đồ đối tác', 'partner-map', 'Quản trị', 'Map', TEA],
    ['Hồ sơ HTX', 'profile', 'Quản trị', 'Landmark'],
    ['Kho tài liệu P.A.R.A', 'documents', 'Quản trị', 'FolderOpen'],
    ['Bản tin', 'bulletin', 'Quản trị', 'Newspaper'],
    ['Thông báo', 'notifications', 'Quản trị', 'Bell'],
    ['Thông báo Zalo', 'zalo', 'Quản trị', 'MessageSquare', TEA],
    ['Phân tích chẩn đoán', 'diagnostics', 'Quản trị', 'Activity', undefined, undefined, 'DXOS_ANOMALY_DRILLDOWN'],
    ['Hành trình chuyển đổi số', 'dx-journey', 'Quản trị', 'Route', undefined, undefined, 'DXOS_DX_JOURNEY'],
    ['Lượt chạy workflow', 'ai/workflow-runs', 'Quản trị', 'Workflow', undefined, undefined, 'DXOS_WORKFLOW_RUNS'],
    ['Chatbot', 'chat', 'Ứng dụng', 'MessageCircle'],
    ['Hội thoại khách', 'conversations', 'Ứng dụng', 'MessageSquare'],
    ['Phiếu chăm sóc', 'care-queue', 'Ứng dụng', 'ClipboardList', undefined, undefined, 'DXOS_CARE_TICKETS'],
    ['Việc của tôi', 'tasks', 'Ứng dụng', 'ListChecks'],
    ['Đề xuất AI', 'ai', 'Ứng dụng', 'Sparkles'],
    ['Luồng sự kiện', 'ai/events', 'Ứng dụng', 'List'],
    ['Sơ đồ workflow', 'ai/workflows', 'Ứng dụng', 'Workflow'],
    ['Kho ứng dụng', 'app-store', 'Ứng dụng', 'Store'],
    ['Ghi chú nhanh', 'notes', 'Ứng dụng', 'NotebookPen', undefined, undefined, 'DXOS_QUICK_NOTES'],
  ],
  officer: [
    ['Tổng quan', 'dashboard', 'Vận hành', 'Home'],
    ['Lịch thu hái', 'schedule', 'Vận hành', 'Calendar', TEA],
    ['Bản đồ', 'farm-zones', 'Vận hành', 'Map', TEA],
    ['Nông hộ', 'households', 'Vận hành', 'Users'],
    ['Nhật ký', 'journal', 'Vận hành', 'FileText', TEA],
    ['Xưởng sao sấy', 'processing', 'Vận hành', 'Flame', TEA],
    ['Chứng nhận', 'certificates', 'Vận hành', 'Award', TEA],
    ['Lô hàng', 'lots', 'Vận hành', 'PackageCheck', TEA],
    ['Nhật ký bệnh', 'diseases', 'Vận hành', 'Stethoscope', TEA],
    ['Danh mục thuốc', 'pesticides', 'Vận hành', 'FlaskConical', TEA],
    ['Tài liệu', 'documents', 'Tài nguyên', 'FolderOpen'],
    ['Bản tin', 'bulletin', 'Tài nguyên', 'Newspaper'],
    ['Chatbot', 'chat', 'Tài nguyên', 'MessageCircle'],
    ['Đề xuất AI', 'ai', 'Tài nguyên', 'Sparkles'],
    ['Phân tích chẩn đoán', 'diagnostics', 'Tài nguyên', 'Activity', undefined, undefined, 'DXOS_ANOMALY_DRILLDOWN'],
    ['Hành trình chuyển đổi số', 'dx-journey', 'Tài nguyên', 'Route', undefined, undefined, 'DXOS_DX_JOURNEY'],
    ['Hội thoại khách', 'conversations', 'Ứng dụng', 'MessageSquare'],
    ['Phiếu chăm sóc', 'care-queue', 'Ứng dụng', 'ClipboardList', undefined, undefined, 'DXOS_CARE_TICKETS'],
    ['Việc của tôi', 'tasks', 'Ứng dụng', 'ListChecks'],
    ['Ghi chú nhanh', 'notes', 'Ứng dụng', 'NotebookPen', undefined, undefined, 'DXOS_QUICK_NOTES'],
    ['Thông báo', 'notifications', 'Cá nhân', 'Bell'],
    ['Tài khoản', 'profile', 'Cá nhân', 'User'],
  ],
  farmer: [
    ['Tổng quan', 'dashboard', 'Canh tác', 'Home'],
    ['Lịch thu hái', 'schedule', 'Canh tác', 'Calendar', TEA],
    ['Nhật ký', 'journal', 'Canh tác', 'FileText', TEA],
    ['Sổ tiền', 'ledger', 'Canh tác', 'Wallet', TEA],
    ['Chẩn đoán', 'diagnosis', 'Canh tác', 'ShieldCheck', TEA],
    ['Cẩm nang', 'handbook', 'Hỗ trợ', 'BookOpen', TEA],
    ['Bản tin', 'bulletin', 'Hỗ trợ', 'Newspaper'],
    ['Thông báo', 'notifications', 'Cá nhân', 'Bell'],
    // reached from the account menu; kept so the breadcrumb can name the page
    ['Tài khoản', 'profile', 'Cá nhân', 'User', undefined, true],
  ],
  accountant: [
    ['Tổng quan', 'dashboard', 'Vận hành', 'Home'],
    ['Bàn cân', 'weighing', 'Vận hành', 'Scale', TEA],
    ['Phiếu cân', 'leaf-tickets', 'Vận hành', 'Receipt', TEA],
    ['Vật tư', 'inputs', 'Vận hành', 'Boxes', TEA],
    ['Quyết toán', 'settlements', 'Vận hành', 'Wallet', TEA],
    ['Đề xuất AI', 'ai', 'Vận hành', 'Sparkles'],
    ['Bán hàng', 'sales', 'Vận hành', 'ShoppingCart', TEA],
    ['Báo cáo vụ/năm', 'reports', 'Vận hành', 'FileText', TEA],
    ['Chatbot', 'chat', 'Vận hành', 'MessageCircle'],
    ['Việc của tôi', 'tasks', 'Ứng dụng', 'ListChecks'],
    ['Phân tích chẩn đoán', 'diagnostics', 'Ứng dụng', 'Activity', undefined, undefined, 'DXOS_ANOMALY_DRILLDOWN'],
    ['Hành trình chuyển đổi số', 'dx-journey', 'Ứng dụng', 'Route', undefined, undefined, 'DXOS_DX_JOURNEY'],
    ['Ghi chú nhanh', 'notes', 'Ứng dụng', 'NotebookPen', undefined, undefined, 'DXOS_QUICK_NOTES'],
    ['Thông báo', 'notifications', 'Cá nhân', 'Bell'],
    ['Tài khoản', 'profile', 'Cá nhân', 'User'],
  ],
}

/**
 * The menu of one role for a cooperative with these packs: core entries, plus the entries of each pack it has.
 * `switchesOn` names the menu switches that are on; a row with a switch is left out unless its name is in the list.
 */
export function menuFor(role: Role, packs: readonly string[], switchesOn: readonly string[] = []): MenuEntry[] {
  return ROWS[role]
    .filter(([, , , , pack, , menuSwitch]) => (!pack || hasPack(packs, pack)) && (!menuSwitch || switchesOn.includes(menuSwitch)))
    .map(([label, path, group, icon, pack, hidden]) => ({
      label,
      href: `/${role}/${path}`,
      group,
      icon,
      ...(hidden && { hidden }),
      ...(pack && { pack }),
    }))
}
