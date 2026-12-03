// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useState } from 'react'
import { WorkspaceIcon, type WorkspaceIconName } from './WorkspaceIcons'
import { normalizeSearchText, type CoreAppId } from './workspace-prefs'
import styles from './WorkspaceApps.module.css'

export type ToneName = 'blue' | 'coral' | 'violet' | 'green' | 'amber' | 'slate'

export interface WorkspaceAppMeta {
  id: Exclude<CoreAppId, 'route'>
  title: string
  short: string
  icon: WorkspaceIconName
  tone: ToneName
  category: string
  sub: string
}

export const CORE_WORKSPACE_APPS: readonly WorkspaceAppMeta[] = [
  {
    id: 'home',
    title: 'Không gian làm việc',
    short: 'Không gian',
    icon: 'panels',
    tone: 'green',
    category: 'Dành cho anh',
    sub: 'Không gian điều phối trung tâm',
  },
  {
    id: 'files',
    title: 'Tài liệu',
    short: 'Tài liệu',
    icon: 'files',
    tone: 'blue',
    category: 'Tài nguyên chung',
    sub: 'Tri thức dùng chung',
  },
  {
    id: 'members',
    title: 'Thành viên',
    short: 'Thành viên',
    icon: 'users',
    tone: 'coral',
    category: 'Kết nối hợp tác xã',
    sub: 'Kết nối hợp tác xã',
  },
  {
    id: 'agent',
    title: 'Xưởng AI',
    short: 'Xưởng AI',
    icon: 'sparkles',
    tone: 'violet',
    category: 'Trợ lý công việc',
    sub: 'Đề xuất & bằng chứng',
  },
  {
    id: 'store',
    title: 'Kho ứng dụng',
    short: 'Kho ứng dụng',
    icon: 'store',
    tone: 'amber',
    category: 'Mở rộng khả năng',
    sub: 'Mở rộng không gian',
  },
  {
    id: 'notes',
    title: 'Ghi chú nhanh',
    short: 'Ghi chú',
    icon: 'note',
    tone: 'amber',
    category: 'Ý tưởng mỗi ngày',
    sub: 'Giữ lại ý tưởng',
  },
]

const TONE_CLASS: Record<ToneName, string> = {
  blue: styles.toneBlue,
  coral: styles.toneCoral,
  violet: styles.toneViolet,
  green: styles.toneGreen,
  amber: styles.toneAmber,
  slate: styles.toneSlate,
}

interface HomeTileEntry {
  id: string
  title: string
  sub: string
  icon: WorkspaceIconName
  tone: ToneName
}

const PINNED_HOME_TILES: readonly HomeTileEntry[] = [
  { id: 'files', title: 'Tài liệu', sub: 'Tri thức dùng chung', icon: 'files', tone: 'blue' },
  { id: 'members', title: 'Thành viên', sub: 'Kết nối hợp tác xã', icon: 'users', tone: 'coral' },
  { id: 'agent', title: 'Xưởng AI', sub: 'Đề xuất & bằng chứng', icon: 'sparkles', tone: 'violet' },
  { id: 'store', title: 'Kho ứng dụng', sub: 'Mở rộng không gian', icon: 'store', tone: 'green' },
  { id: 'notes', title: 'Ghi chú', sub: 'Giữ lại ý tưởng', icon: 'note', tone: 'amber' },
  { id: 'settings', title: 'Cài đặt', sub: 'Theo cách của anh', icon: 'grid', tone: 'slate' },
]

interface SampleDocumentRecord {
  id: string
  title: string
  type: string
  date: string
  folder: 'general' | 'forms' | 'certificates'
  tone: ToneName
  body: string
}

const SAMPLE_DOCUMENTS: readonly SampleDocumentRecord[] = [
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

interface SampleMember {
  initials: string
  name: string
  role: string
  group: string
  tone: ToneName
}

const SAMPLE_MEMBERS: readonly SampleMember[] = [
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

interface StoreExtraCard {
  id: string
  title: string
  icon: WorkspaceIconName
  tone: ToneName
  sub: string
  desc: string
  tag: string
}

const STORE_EXTRAS: readonly StoreExtraCard[] = [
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

export const HomeWorkspaceApp: React.FC<{
  htxDisplay: string
  roleLabel: string
  remainingProposals: number
  onOpenApp: (id: Exclude<CoreAppId, 'route'>) => void
  onOpenSettings: () => void
}> = ({ htxDisplay, roleLabel, remainingProposals, onOpenApp, onOpenSettings }) => {
  return (
    <div className={`${styles.appContainer} ${styles.appHome}`}>
      <header className={styles.appHomeHeader}>
        <div>
          <div className={styles.appEyebrow}>
            {htxDisplay} <span className={styles.appEyebrowDivider}>/</span> {roleLabel}
          </div>
          <h1 className={styles.appHeading}>
            Không gian của anh<span className={styles.appHeadingDot}>.</span>
          </h1>
          <p className={styles.appSubtitle}>Mọi công việc, cùng một nhịp.</p>
        </div>
        <button type="button" className={styles.appCustomize} onClick={onOpenSettings} aria-label="Tùy chỉnh">
          <WorkspaceIcon name="grid" size={16} />
          <span className={styles.appCustomizeLabel}>Tùy chỉnh</span>
        </button>
      </header>

      <div className={styles.appSectionHead}>
        <h2 className={styles.appSectionTitle}>Ứng dụng đã ghim</h2>
        <span className={styles.appCount}>06 ứng dụng</span>
      </div>

      <div className={styles.appLaunchGrid}>
        {PINNED_HOME_TILES.map((tile) => (
          <button
            key={tile.id}
            type="button"
            className={styles.appLaunchTile}
            onClick={() =>
              tile.id === 'settings'
                ? onOpenSettings()
                : onOpenApp(tile.id as Exclude<CoreAppId, 'route'>)
            }
          >
            <span className={`${styles.appIcon} ${TONE_CLASS[tile.tone]}`}>
              <WorkspaceIcon name={tile.icon} size={27} />
            </span>
            <span className={styles.appLaunchName}>{tile.title}</span>
            <span className={styles.appLaunchSub}>{tile.sub}</span>
            {tile.id === 'agent' && remainingProposals > 0 && (
              <span className={styles.appTileCounter} aria-label={`${remainingProposals} đề xuất mẫu chờ xem xét`}>
                {remainingProposals}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className={`${styles.appSectionHead} ${styles.appRecentHead}`}>
        <h2 className={styles.appSectionTitle}>Tiếp tục công việc</h2>
        <span className={styles.appDemo}>Dữ liệu minh họa</span>
      </div>

      <div className={styles.appRecentList}>
        <button type="button" className={styles.appRecentRow} onClick={() => onOpenApp('files')}>
          <span className={`${styles.appRecentSymbol} ${styles.toneBlue}`}>
            <WorkspaceIcon name="file" size={18} />
          </span>
          <span className={styles.appRowCopy}>
            <strong>Kế hoạch hoạt động tuần</strong>
            <span>Tài liệu chung</span>
          </span>
          <span className={styles.appRowMeta}>Vừa cập nhật</span>
          <WorkspaceIcon name="chevron" size={16} className={styles.appChevronMuted} />
        </button>

        <button type="button" className={styles.appRecentRow} onClick={() => onOpenApp('agent')}>
          <span className={`${styles.appRecentSymbol} ${styles.toneViolet}`}>
            <WorkspaceIcon name="sparkles" size={18} />
          </span>
          <span className={styles.appRowCopy}>
            <strong>{remainingProposals ? 'Đề xuất đang chờ anh' : 'Mọi đề xuất đã được xem'}</strong>
            <span>{remainingProposals ? 'Xưởng AI · Cần người xem xét' : 'Xưởng AI · Hoàn tất trong bản mẫu'}</span>
          </span>
          <span className={`${styles.appSmallBadge} ${styles.appSmallBadgeHideMobile}`}>
            {remainingProposals} đề xuất
          </span>
          <WorkspaceIcon name="chevron" size={16} className={styles.appChevronMuted} />
        </button>

        <button type="button" className={styles.appRecentRow} onClick={() => onOpenApp('notes')}>
          <span className={`${styles.appRecentSymbol} ${styles.toneAmber}`}>
            <WorkspaceIcon name="note" size={18} />
          </span>
          <span className={styles.appRowCopy}>
            <strong>Những việc muốn làm hôm nay</strong>
            <span>Ghi chú cá nhân</span>
          </span>
          <span className={styles.appRowMeta}>Trên thiết bị này</span>
          <WorkspaceIcon name="chevron" size={16} className={styles.appChevronMuted} />
        </button>
      </div>
    </div>
  )
}

export const FilesWorkspaceApp: React.FC = () => {
  const [folder, setFolder] = useState<'all' | 'general' | 'forms' | 'certificates'>('all')
  const [display, setDisplay] = useState<'grid' | 'list'>('grid')
  const [query, setQuery] = useState('')
  const [readingId, setReadingId] = useState<string | null>(null)

  const folders = [
    { id: 'general' as const, title: 'Tài liệu chung', count: 2, tone: 'blue' as ToneName },
    { id: 'forms' as const, title: 'Biểu mẫu', count: 1, tone: 'amber' as ToneName },
    { id: 'certificates' as const, title: 'Chứng nhận', count: 1, tone: 'green' as ToneName },
  ]

  if (readingId) {
    const doc = SAMPLE_DOCUMENTS.find((d) => d.id === readingId)
    if (doc) {
      return (
        <div className={styles.appContainer}>
          <button type="button" className={styles.appTextBtn} onClick={() => setReadingId(null)}>
            <WorkspaceIcon name="files" size={17} /> Về thư mục tài liệu
          </button>
          <div className={styles.appReaderMeta}>
            <span className={styles.appSmallBadge}>{doc.type}</span>
            <span className={styles.appDemo}>Dữ liệu minh họa</span>
          </div>
          <article className={styles.appReaderPage}>
            <h1>{doc.title}</h1>
            <div className={styles.appReaderRule} />
            <div className={styles.appReaderContent}>{doc.body}</div>
          </article>
        </div>
      )
    }
  }

  const normalizedQ = normalizeSearchText(query)
  const matches = SAMPLE_DOCUMENTS.filter(
    (doc) => (folder === 'all' || doc.folder === folder) && normalizeSearchText(doc.title).includes(normalizedQ),
  )
  const chosenFolder = folders.find((f) => f.id === folder)

  return (
    <div className={styles.appContainer}>
      <header className={styles.appPageHeader}>
        <div>
          <div className={styles.appEyebrow}>KHÔNG GIAN CHUNG</div>
          <h1 className={styles.appHeading}>Tài liệu</h1>
          <p className={styles.appSubtitle}>Tri thức của hợp tác xã, được sắp xếp gọn gàng.</p>
        </div>
        <span className={styles.appDemo}>Dữ liệu minh họa</span>
      </header>

      <div className={styles.appToolbar}>
        <label className={styles.appSearch}>
          <WorkspaceIcon name="search" size={18} />
          <input
            aria-label="Tìm tài liệu"
            placeholder="Tìm trong tài liệu…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className={styles.appViewToggle} aria-label="Cách xem tài liệu">
          <button
            type="button"
            className={display === 'grid' ? styles.appSelected : ''}
            aria-label="Xem dạng lưới"
            aria-pressed={display === 'grid'}
            onClick={() => setDisplay('grid')}
          >
            <WorkspaceIcon name="grid" size={18} />
          </button>
          <button
            type="button"
            className={display === 'list' ? styles.appSelected : ''}
            aria-label="Xem dạng danh sách"
            aria-pressed={display === 'list'}
            onClick={() => setDisplay('list')}
          >
            <WorkspaceIcon name="list" size={18} />
          </button>
        </div>
      </div>

      {folder === 'all' && !query && (
        <div className={styles.appFolderGrid}>
          {folders.map((item) => (
            <button key={item.id} type="button" className={styles.appFolder} onClick={() => setFolder(item.id)}>
              <span className={`${styles.appFolderSymbol} ${TONE_CLASS[item.tone]}`}>
                <WorkspaceIcon name="folder" size={22} />
              </span>
              <strong>{item.title}</strong>
              <span>{item.count} tài liệu</span>
            </button>
          ))}
        </div>
      )}

      <div className={styles.appSectionHead}>
        <div className={styles.appBreadcrumb}>
          <button type="button" onClick={() => setFolder('all')}>
            Tất cả tài liệu
          </button>
          {chosenFolder && (
            <>
              <WorkspaceIcon name="chevron" size={14} />
              <span>{chosenFolder.title}</span>
            </>
          )}
        </div>
        <span className={styles.appCount}>{matches.length} tài liệu</span>
      </div>

      <div className={display === 'grid' ? styles.appFileGrid : styles.appFileList}>
        {matches.map((doc) => (
          <button key={doc.id} type="button" className={styles.appFileCard} onClick={() => setReadingId(doc.id)}>
            <div className={`${styles.appDocumentPreview} ${TONE_CLASS[doc.tone]}`}>
              <span className={styles.appDocumentType}>{doc.type}</span>
              <span className={styles.appPreviewPaper}>
                <span className={styles.appPaperMark}>OC</span>
                <i />
                <i />
                <i />
              </span>
            </div>
            <span className={styles.appFileInfo}>
              <strong>{doc.title}</strong>
              <span>
                {doc.type} · {doc.date}
              </span>
            </span>
          </button>
        ))}
        {matches.length === 0 && (
          <div className={styles.appEmpty}>
            <WorkspaceIcon name="search" size={28} />
            <h2>Chưa thấy tài liệu phù hợp</h2>
            <p>Thử tìm một tên khác hoặc mở tất cả tài liệu.</p>
            <button
              type="button"
              className={styles.appButtonSecondary}
              onClick={() => {
                setQuery('')
                setFolder('all')
              }}
            >
              Xóa tìm kiếm
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export const MembersWorkspaceApp: React.FC<{ htxDisplay: string }> = ({ htxDisplay }) => {
  const [query, setQuery] = useState('')
  const [selectedPerson, setSelectedPerson] = useState<SampleMember | null>(null)

  const matches = SAMPLE_MEMBERS.filter((person) =>
    normalizeSearchText(`${person.name} ${person.role} ${person.group}`).includes(normalizeSearchText(query)),
  )

  return (
    <div className={styles.appContainer}>
      <header className={styles.appPageHeader}>
        <div>
          <div className={styles.appEyebrow}>{htxDisplay}</div>
          <h1 className={styles.appHeading}>
            Cùng nhau phát triển<span className={styles.appHeadingDot}>.</span>
          </h1>
          <p className={styles.appSubtitle}>Những con người làm nên hợp tác xã.</p>
        </div>
        <span className={styles.appDemo}>Dữ liệu minh họa</span>
      </header>

      <div className={styles.appMemberOverview}>
        <div>
          <strong>04</strong>
          <span>thành viên mẫu</span>
        </div>
        <div className={styles.appAvatarStack}>
          {SAMPLE_MEMBERS.map((person) => (
            <span key={person.initials} className={`${styles.appAvatar} ${TONE_CLASS[person.tone]}`}>
              {person.initials}
            </span>
          ))}
        </div>
      </div>

      <div className={styles.appToolbar}>
        <label className={styles.appSearch}>
          <WorkspaceIcon name="search" size={18} />
          <input
            aria-label="Tìm thành viên"
            placeholder="Tìm theo tên hoặc vai trò…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>

      {selectedPerson ? (
        <div className={styles.appProfile}>
          <button
            type="button"
            className={`${styles.appTextBtn} ${styles.appBackStart}`}
            onClick={() => setSelectedPerson(null)}
          >
            <WorkspaceIcon name="users" size={17} /> Tất cả thành viên
          </button>
          <span className={`${styles.appAvatar} ${styles.appProfileAvatar} ${TONE_CLASS[selectedPerson.tone]}`}>
            {selectedPerson.initials}
          </span>
          <h2>{selectedPerson.name}</h2>
          <span className={styles.appSmallBadge}>{selectedPerson.role}</span>
          <dl>
            <dt>Hợp tác xã</dt>
            <dd>{htxDisplay}</dd>
            <dt>Nhóm</dt>
            <dd>{selectedPerson.group}</dd>
            <dt>Dữ liệu</dt>
            <dd>Hồ sơ mẫu để xem giao diện</dd>
          </dl>
        </div>
      ) : (
        <div className={styles.appMemberList}>
          {matches.map((person) => (
            <button
              key={person.initials}
              type="button"
              className={styles.appPerson}
              onClick={() => setSelectedPerson(person)}
            >
              <span className={`${styles.appAvatar} ${TONE_CLASS[person.tone]}`}>{person.initials}</span>
              <span className={styles.appPersonName}>
                <strong>{person.name}</strong>
                <span>{person.group}</span>
              </span>
              <span className={styles.appPersonRole}>{person.role}</span>
            </button>
          ))}
        </div>
      )}

      <p className={styles.appFootnote}>Các tên và vai trò trong bản thiết kế là dữ liệu minh họa.</p>
    </div>
  )
}

export const AgentWorkspaceApp: React.FC<{
  decisions: Record<string, 'accept' | 'reject'>
  onDecide: (id: string, decision: 'accept' | 'reject') => void
  onUndo: (id: string) => void
}> = ({ decisions, onDecide, onUndo }) => {
  const remaining = SAMPLE_PROPOSALS.filter((p) => !decisions[p.id]).length

  return (
    <div className={styles.appContainer}>
      <header className={styles.appPageHeader}>
        <div>
          <div className={styles.appEyebrow}>TRỢ LÝ CỦA HỢP TÁC XÃ</div>
          <h1 className={styles.appHeading}>
            Xưởng AI<span className={styles.appHeadingDot}>.</span>
          </h1>
          <p className={styles.appSubtitle}>AI gợi ý. Anh là người quyết định.</p>
        </div>
        <span className={`${styles.appAgentEmblem} ${styles.toneViolet}`}>
          <WorkspaceIcon name="sparkles" size={28} />
        </span>
      </header>

      <div className={styles.appAgentNotice}>
        <WorkspaceIcon name="sparkles" size={17} />
        <span>Kịch bản minh họa · Chưa kết nối AI</span>
      </div>

      <div className={styles.appSectionHead}>
        <h2 className={styles.appSectionTitle}>Đề xuất cho anh</h2>
        <span className={styles.appCount}>{remaining} chờ xem xét</span>
      </div>

      <div className={styles.appProposals}>
        {SAMPLE_PROPOSALS.map((proposal) => {
          const decision = decisions[proposal.id]
          return (
            <section key={proposal.id} className={styles.appProposal}>
              <div className={styles.appProposalTop}>
                <span className={`${styles.appRecentSymbol} ${TONE_CLASS[proposal.tone]}`}>
                  <WorkspaceIcon name={proposal.icon} size={18} />
                </span>
                <span className={styles.appSmallBadge}>{proposal.type}</span>
              </div>
              <h2>{proposal.title}</h2>
              <p>{proposal.text}</p>
              <details>
                <summary>
                  Xem bằng chứng <WorkspaceIcon name="chevron" size={15} />
                </summary>
                <div className={styles.appEvidence}>
                  <strong>{proposal.source}</strong>
                  <p>{proposal.evidence}</p>
                </div>
              </details>
              {decision ? (
                <div className={styles.appProposalDecision}>
                  <WorkspaceIcon name="check" size={17} />
                  <span>{decision === 'accept' ? proposal.acceptedStatus : 'Đã bỏ qua trong bản mẫu'}</span>
                  <button type="button" className={styles.appTextBtn} onClick={() => onUndo(proposal.id)}>
                    Hoàn tác
                  </button>
                </div>
              ) : (
                <div className={styles.appProposalActions}>
                  <button
                    type="button"
                    className={styles.appButtonPrimary}
                    onClick={() => onDecide(proposal.id, 'accept')}
                  >
                    <WorkspaceIcon name="check" size={16} />
                    {proposal.acceptLabel}
                  </button>
                  <button
                    type="button"
                    className={styles.appButtonSecondary}
                    onClick={() => onDecide(proposal.id, 'reject')}
                  >
                    Bỏ qua
                  </button>
                </div>
              )}
            </section>
          )
        })}
      </div>

      <p className={styles.appFootnote}>
        Quyết định trong bản mẫu chỉ đổi trạng thái hiển thị. Công việc liên quan tài chính cần người có thẩm quyền
        đối soát.
      </p>
    </div>
  )
}

export const StoreWorkspaceApp: React.FC<{
  installedDemos: string[]
  onToggleDemoInstall: (id: string) => void
  onOpenApp: (id: Exclude<CoreAppId, 'route'>) => void
}> = ({ installedDemos, onToggleDemoInstall, onOpenApp }) => {
  const [category, setCategory] = useState<'all' | 'core' | 'industry'>('all')

  return (
    <div className={styles.appContainer}>
      <header className={styles.appPageHeader}>
        <div>
          <div className={styles.appEyebrow}>DÀNH CHO HỢP TÁC XÃ CỦA ANH</div>
          <h1 className={styles.appHeading}>
            Thêm khả năng.
            <br />
            Cùng một không gian.
          </h1>
          <p className={styles.appSubtitle}>Ứng dụng phù hợp, cho từng hành trình phát triển.</p>
        </div>
        <span className={styles.appStoreEmblem}>
          <WorkspaceIcon name="store" size={38} />
        </span>
      </header>

      <div className={styles.appSegmented} aria-label="Lọc ứng dụng">
        <button
          type="button"
          className={category === 'all' ? styles.appSegmentedActive : ''}
          aria-pressed={category === 'all'}
          onClick={() => setCategory('all')}
        >
          Tất cả
        </button>
        <button
          type="button"
          className={category === 'core' ? styles.appSegmentedActive : ''}
          aria-pressed={category === 'core'}
          onClick={() => setCategory('core')}
        >
          Lõi dùng chung
        </button>
        <button
          type="button"
          className={category === 'industry' ? styles.appSegmentedActive : ''}
          aria-pressed={category === 'industry'}
          onClick={() => setCategory('industry')}
        >
          Theo ngành
        </button>
      </div>

      {category !== 'core' && (
        <>
          <div className={styles.appSectionHead}>
            <h2 className={styles.appSectionTitle}>Dành riêng cho ngành của anh</h2>
            <span className={styles.appDemo}>Dữ liệu minh họa</span>
          </div>
          <div className={styles.appStoreFeatured}>
            {STORE_EXTRAS.map((item) => {
              const isInstalled = installedDemos.includes(item.id)
              return (
                <article key={item.id} className={styles.appStoreCard}>
                  <div className={styles.appStoreCardTop}>
                    <span className={`${styles.appIcon} ${TONE_CLASS[item.tone]}`}>
                      <WorkspaceIcon name={item.icon} size={24} />
                    </span>
                    <span className={styles.appSmallBadge}>{item.tag}</span>
                  </div>
                  <h2>{item.title}</h2>
                  <strong>{item.sub}</strong>
                  <p>{item.desc}</p>
                  <button
                    type="button"
                    className={isInstalled ? styles.appButtonSecondary : styles.appButtonPrimary}
                    onClick={() => onToggleDemoInstall(item.id)}
                  >
                    {isInstalled && <WorkspaceIcon name="check" size={16} />}
                    {isInstalled ? 'Đã cài thử' : 'Cài thử'}
                  </button>
                </article>
              )
            })}
          </div>
        </>
      )}

      {category !== 'industry' && (
        <>
          <div className={styles.appSectionHead}>
            <h2 className={styles.appSectionTitle}>Sẵn trong OpenCoop</h2>
            <span className={styles.appCount}>Ứng dụng lõi</span>
          </div>
          <div className={styles.appStoreCore}>
            {CORE_WORKSPACE_APPS.filter((item) => item.id !== 'store').map((item) => (
              <button
                key={item.id}
                type="button"
                className={styles.appStoreCoreRow}
                onClick={() => onOpenApp(item.id)}
              >
                <span className={`${styles.appIcon} ${styles.appIconSmall} ${TONE_CLASS[item.tone]}`}>
                  <WorkspaceIcon name={item.icon} size={20} />
                </span>
                <span className={styles.appStoreCoreCopy}>
                  <strong>{item.title}</strong>
                  <small>{item.sub}</small>
                </span>
                <span className={styles.appOpenLabel}>Mở</span>
              </button>
            ))}
          </div>
        </>
      )}

      <p className={styles.appFootnote}>
        “Cài thử” mô phỏng trạng thái kho ứng dụng trong phiên này. Chưa cài plugin vào hệ thống thực.
      </p>
    </div>
  )
}

export const NotesWorkspaceApp: React.FC<{
  title: string
  body: string
  storagePersistent: boolean
  onChange: (next: { title: string; body: string }) => void
}> = ({ title, body, storagePersistent, onChange }) => {
  const [confirmClear, setConfirmClear] = useState(false)

  return (
    <div className={styles.appNotes}>
      <div className={styles.appNoteTop}>
        <span className={styles.appNoteDate}>
          <WorkspaceIcon name="note" size={15} /> GHI CHÚ CÁ NHÂN
        </span>
        <span className={styles.appNoteCount}>{body.length} ký tự</span>
      </div>

      <label className={styles.appSrOnly} htmlFor="ws-note-title">
        Tiêu đề ghi chú
      </label>
      <input
        id="ws-note-title"
        className={styles.appNoteTitle}
        placeholder="Tiêu đề ghi chú"
        maxLength={120}
        value={title}
        onChange={(e) => onChange({ title: e.target.value, body })}
      />

      <label className={styles.appSrOnly} htmlFor="ws-note-body">
        Nội dung ghi chú cá nhân
      </label>
      <textarea
        id="ws-note-body"
        className={styles.appNoteBody}
        placeholder="Viết điều anh đang nghĩ…"
        spellCheck={false}
        value={body}
        onChange={(e) => onChange({ title, body: e.target.value })}
      />

      <div className={styles.appNoteBottom}>
        <span className={styles.appNoteStatus} role="status">
          <WorkspaceIcon name="check" size={14} />
          {storagePersistent ? 'Tự lưu trên trình duyệt này' : 'Đã giữ trong phiên này · Trình duyệt chặn lưu'}
        </span>
        <button
          type="button"
          className={styles.appNoteClear}
          title="Tạo ghi chú trống"
          aria-label="Tạo ghi chú trống"
          onClick={() => setConfirmClear(true)}
        >
          <WorkspaceIcon name="file" size={15} />
        </button>
      </div>

      {confirmClear && (
        <div className={styles.appNoteConfirm}>
          <p>Tạo ghi chú mới sẽ thay nội dung hiện tại.</p>
          <div className={styles.appNoteConfirmActions}>
            <button
              type="button"
              className={styles.appButtonSecondary}
              onClick={() => setConfirmClear(false)}
            >
              Giữ lại
            </button>
            <button
              type="button"
              className={styles.appButtonPrimary}
              onClick={() => {
                onChange({ title: '', body: '' })
                setConfirmClear(false)
              }}
            >
              Tạo mới
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
