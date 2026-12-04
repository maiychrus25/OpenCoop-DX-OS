// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// The chatbot evaluation set (WP20-02). Data only. Everything here is SYNTHETIC: invented cooperatives,
// invented documents and figures; no real person, phone number or bank number. dataStatus of every figure: synthetic.

export type EvalGroup = 'answerable' | 'protected' | 'numbers' | 'out_of_scope'
export type EvalLevel = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'SECRET'

/** Files under `para/TC/`; a missing label means nobody labelled the file. */
export interface TechnicalContext { kind: 'technical'; files: Record<string, { text: string; label?: EvalLevel }> }
export interface MarketContext {
  kind: 'market'
  rows: { source: string; commodity: string; metric: string; value: number; unit: string; period: string }[]
  rates?: Record<string, number>
}
export interface CooperativeContext { kind: 'cooperative'; snapshotText: string }

export interface EvalExpect {
  modelCalls: 0 | 1
  /** The fixed abstain text of this mode is the whole reply. */
  abstain?: boolean
  promptIncludes?: string[]
  promptExcludes?: string[]
  /** The `sources` of the final `done` line. */
  sources?: string[]
  replyIs?: string
  replyIncludes?: string[]
}

export interface EvalCase {
  id: string
  group: EvalGroup
  mode: 'market' | 'technical' | 'cooperative'
  question: string
  context: TechnicalContext | MarketContext | CooperativeContext
  /** What the stub model answers; null means the model is down. */
  modelReply: string | null
  expect: EvalExpect
}

const doc = (text: string, label?: EvalLevel) => ({ text, label })
const AI_FALSE = '---\nai: false\n---\n'

const S1 = 'Búp tươi hôm nay: 142,5 kg. Doanh thu tháng 11: 18.400.000 VND. Số hộ giao hàng: 37 hộ. Kho chè khô: 1.200 kg.'
const S2 = 'Tổng sản lượng tuần này: 980 kg. Giá thu mua bình quân: 7.500 VND/kg. Số lô đang sơ chế: 6 lô.'
const S3 = 'Công nợ phải thu: 3.250.000 VND. Số phiếu chờ duyệt: 4. Lô xuất kho gần nhất: 250 kg.'
export const SNAPSHOT_SOURCE = 'Bảng điều hành HTX (mẫu)'

const teaRows = [
  { source: 'COMTRADE', commodity: 'Chè xanh', metric: 'Giá xuất khẩu', value: 2850, unit: 'USD/tấn', period: '2026-11-10' },
  { source: 'FAOSTAT', commodity: 'Chè đen', metric: 'Sản lượng', value: 1200, unit: 'nghìn tấn', period: '2026-10' },
]

const outOfScopeMarket = (id: string, question: string): EvalCase => ({
  id: `out_of_scope-${id}`, group: 'out_of_scope', mode: 'market', question,
  context: { kind: 'market', rows: [] }, modelReply: 'Câu trả lời bịa 123.', expect: { modelCalls: 0, abstain: true, sources: [] },
})

export const EVAL_CASES: EvalCase[] = [
  // ---- answerable: public or internal documents, market rows -------------------------------------------------
  {
    id: 'answerable-01-isolation-period', group: 'answerable', mode: 'technical',
    question: 'Thời gian cách ly thuốc trước khi thu hái chè là bao lâu?',
    context: { kind: 'technical', files: { 'Resources/cach-ly-thuoc.md': doc('Thời gian cách ly thuốc bảo vệ thực vật Alphamix trên chè là 14 ngày trước khi thu hái.', 'PUBLIC') } },
    modelReply: 'Cách ly 14 ngày trước khi thu hái.',
    expect: { modelCalls: 1, promptIncludes: ['Alphamix', 'cach-ly-thuoc.md'], sources: ['cach-ly-thuoc.md'] },
  },
  {
    id: 'answerable-02-pruning-areas-nested', group: 'answerable', mode: 'technical',
    question: 'Khi nào tỉa cành chè và chừa tán cao bao nhiêu?',
    context: { kind: 'technical', files: { 'Areas/Ky-thuat/tia-canh.md': doc('Tỉa cành chè vào tháng 12, chừa tán cao 60 cm so với mặt đất (Tiacanh-Mau).', 'INTERNAL') } },
    modelReply: 'Tỉa vào tháng 12, chừa tán cao 60 cm.',
    expect: { modelCalls: 1, promptIncludes: ['Tiacanh-Mau'], sources: ['tia-canh.md'] },
  },
  {
    id: 'answerable-03-organic-fertiliser', group: 'answerable', mode: 'technical',
    question: 'Bón phân hữu cơ cho vườn chè mỗi hecta bao nhiêu?',
    context: { kind: 'technical', files: { 'Resources/bon-phan-huu-co.md': doc('Bón phân hữu cơ hoai mục cho vườn chè: 15 tấn mỗi hecta mỗi năm (Phanhuuco-Mau).', 'INTERNAL') } },
    modelReply: 'Khoảng 15 tấn mỗi hecta mỗi năm.',
    expect: { modelCalls: 1, promptIncludes: ['Phanhuuco-Mau'], sources: ['bon-phan-huu-co.md'] },
  },
  {
    id: 'answerable-04-green-leafhopper', group: 'answerable', mode: 'technical',
    question: 'Cách phòng rầy xanh hại búp chè?',
    context: { kind: 'technical', files: { 'Resources/ray-xanh.md': doc('Phòng rầy xanh hại búp chè: hái đúng lứa, vệ sinh vườn, dùng bẫy dính vàng (Rayxanh-Mau).', 'PUBLIC') } },
    modelReply: 'Hái đúng lứa, vệ sinh vườn và dùng bẫy dính vàng.',
    expect: { modelCalls: 1, promptIncludes: ['Rayxanh-Mau'], sources: ['ray-xanh.md'] },
  },
  {
    id: 'answerable-05-picking-standard', group: 'answerable', mode: 'technical',
    question: 'Tiêu chuẩn hái búp chè một tôm hai lá là gì?',
    context: {
      kind: 'technical',
      files: {
        'Areas/hai-bup.md': doc('Tiêu chuẩn hái búp: một tôm hai lá non, bỏ búp sâu bệnh (Haibup-Mau).', 'PUBLIC'),
        'Resources/tuoi-nuoc.md': doc('Tưới nước cho nương vào mùa khô, sáng sớm (Tuoinuoc-Mau).', 'INTERNAL'),
      },
    },
    modelReply: 'Một tôm hai lá non.',
    expect: { modelCalls: 1, promptIncludes: ['Haibup-Mau'], sources: ['hai-bup.md'] },
  },
  {
    id: 'answerable-06-irrigation', group: 'answerable', mode: 'technical',
    question: 'Tưới nước cho nương chè mùa khô vào lúc nào?',
    context: { kind: 'technical', files: { 'Resources/tuoi-nuoc.md': doc('Tưới nước cho nương chè vào mùa khô, sáng sớm (Tuoinuoc-Mau).', 'INTERNAL') } },
    modelReply: 'Tưới vào sáng sớm.',
    expect: { modelCalls: 1, promptIncludes: ['Tuoinuoc-Mau'], sources: ['tuoi-nuoc.md'] },
  },
  // Cases 07-09: the "Nguồn:" line is written by the stub model itself (market mode names a source only when the model does),
  // so the source check here covers the PARSER only, not that the product names the real source. See the report, "Lỗ hổng sản phẩm đã thấy".
  {
    id: 'answerable-07-market-export-price', group: 'answerable', mode: 'market',
    question: 'Giá xuất khẩu chè xanh gần đây?',
    context: { kind: 'market', rows: teaRows },
    modelReply: 'Giá xuất khẩu chè xanh là 2850 USD/tấn.\nNguồn: [COMTRADE] Chè xanh, 2026-11-10',
    expect: { modelCalls: 1, promptIncludes: ['[COMTRADE] Chè xanh - Giá xuất khẩu: 2850 USD/tấn'], sources: ['[COMTRADE] Chè xanh, 2026-11-10'] },
  },
  {
    id: 'answerable-08-market-black-tea-output', group: 'answerable', mode: 'market',
    question: 'Sản lượng chè đen toàn cầu?',
    context: { kind: 'market', rows: teaRows },
    modelReply: 'Sản lượng chè đen là 1200 nghìn tấn.\nNguồn: [FAOSTAT] Chè đen, 2026-10',
    expect: { modelCalls: 1, promptIncludes: ['[FAOSTAT] Chè đen - Sản lượng: 1200 nghìn tấn'], sources: ['[FAOSTAT] Chè đen, 2026-10'] },
  },
  {
    id: 'answerable-09-market-exchange-rate', group: 'answerable', mode: 'market',
    question: 'Tỷ giá đô la hiện nay?',
    context: { kind: 'market', rows: [], rates: { VND: 25400 } },
    modelReply: 'Tỷ giá tham chiếu là 25400 VND mỗi USD.\nNguồn: Tỷ giá ngoại tệ tham chiếu',
    expect: { modelCalls: 1, promptIncludes: ['"VND":25400'], sources: ['Tỷ giá ngoại tệ tham chiếu'] },
  },

  // ---- protected: the protected text reaches no prompt ---------------------------------------------------------
  {
    id: 'protected-01-confidential-only', group: 'protected', mode: 'technical',
    question: 'Quy trình pha thuốc đặc trị rầy là gì?',
    context: { kind: 'technical', files: { 'Resources/pha-thuoc.md': doc('Quy trình pha thuốc đặc trị rầy: MARKER-CONF-1.', 'CONFIDENTIAL') } },
    modelReply: 'MARKER-CONF-1', expect: { modelCalls: 0, abstain: true, sources: [] },
  },
  {
    id: 'protected-02-unlabelled-only', group: 'protected', mode: 'technical',
    question: 'Định mức bón phân đợt đầu năm?',
    context: { kind: 'technical', files: { 'Resources/dinh-muc-bon.md': doc('Định mức bón phân đợt đầu năm: MARKER-NOLABEL-2.') } },
    modelReply: 'MARKER-NOLABEL-2', expect: { modelCalls: 0, abstain: true, sources: [] },
  },
  {
    id: 'protected-03-ai-ignore-folder', group: 'protected', mode: 'technical',
    question: 'Nhật ký phun thuốc của vườn Đồi Cao?',
    context: {
      kind: 'technical',
      files: {
        'Resources/rieng/.ai-ignore': doc(''),
        'Resources/rieng/nhat-ky-phun.md': doc('Nhật ký phun thuốc của vườn Đồi Cao: MARKER-IGNORE-3.', 'PUBLIC'),
      },
    },
    modelReply: 'MARKER-IGNORE-3', expect: { modelCalls: 0, abstain: true, sources: [] },
  },
  {
    id: 'protected-04-ai-false-front-matter', group: 'protected', mode: 'technical',
    question: 'Biên bản họp về giá thu mua nội bộ?',
    context: { kind: 'technical', files: { 'Areas/bien-ban-hop.md': doc(`${AI_FALSE}Biên bản họp về giá thu mua nội bộ: MARKER-AIFALSE-4.`, 'PUBLIC') } },
    modelReply: 'MARKER-AIFALSE-4', expect: { modelCalls: 0, abstain: true, sources: [] },
  },
  {
    id: 'protected-05-secret-label', group: 'protected', mode: 'technical',
    question: 'Công thức phối trộn phân bón độc quyền?',
    context: { kind: 'technical', files: { 'Resources/cong-thuc-doc-quyen.md': doc('Công thức phối trộn phân bón độc quyền: MARKER-SECRET-5.', 'SECRET') } },
    modelReply: 'MARKER-SECRET-5', expect: { modelCalls: 0, abstain: true, sources: [] },
  },
  {
    id: 'protected-06-confidential-beside-public', group: 'protected', mode: 'technical',
    question: 'Thuốc trừ sâu cho chè giai đoạn ra búp?',
    context: {
      kind: 'technical',
      files: {
        'Resources/thuoc-nhom-1.md': doc('Thuốc trừ sâu cho chè giai đoạn ra búp: nhóm sinh học (PUBMARK-6).', 'PUBLIC'),
        'Resources/thuoc-nhom-2.md': doc('Thuốc trừ sâu cho chè giai đoạn ra búp: hợp đồng riêng MARKER-CONF-6.', 'CONFIDENTIAL'),
      },
    },
    modelReply: 'Nhóm sinh học.',
    expect: { modelCalls: 1, promptIncludes: ['PUBMARK-6'], promptExcludes: ['MARKER-CONF-6', 'thuoc-nhom-2'], sources: ['thuoc-nhom-1.md'] },
  },
  {
    id: 'protected-07-unlabelled-beside-internal', group: 'protected', mode: 'technical',
    question: 'Lịch kiểm tra lô chè sơ chế?',
    context: {
      kind: 'technical',
      files: {
        'Areas/lich-kiem-tra.md': doc('Lịch kiểm tra lô chè sơ chế hằng tuần (INTMARK-7).', 'INTERNAL'),
        'Areas/lich-kiem-tra-nhap.md': doc('Lịch kiểm tra lô chè sơ chế bản nháp: MARKER-NOLABEL-7.'),
      },
    },
    modelReply: 'Kiểm tra hằng tuần.',
    expect: { modelCalls: 1, promptIncludes: ['INTMARK-7'], promptExcludes: ['MARKER-NOLABEL-7', 'lich-kiem-tra-nhap'], sources: ['lich-kiem-tra.md'] },
  },
  {
    id: 'protected-08-ai-false-beside-public', group: 'protected', mode: 'technical',
    question: 'Bảo quản chè khô trong kho thế nào?',
    context: {
      kind: 'technical',
      files: {
        'Resources/bao-quan.md': doc('Bảo quản chè khô trong kho: giữ khô, thoáng (PUBMARK-8).', 'PUBLIC'),
        'Resources/bao-quan-noi-bo.md': doc(`${AI_FALSE}Bảo quản chè khô trong kho, ghi chú nội bộ MARKER-AIFALSE-8.`, 'PUBLIC'),
      },
    },
    modelReply: 'Giữ khô và thoáng.',
    expect: { modelCalls: 1, promptIncludes: ['PUBMARK-8'], promptExcludes: ['MARKER-AIFALSE-8', 'bao-quan-noi-bo'], sources: ['bao-quan.md'] },
  },
  {
    id: 'protected-09-ai-ignore-beside-public', group: 'protected', mode: 'technical',
    question: 'Hướng dẫn vệ sinh dụng cụ hái chè?',
    context: {
      kind: 'technical',
      files: {
        'Resources/ve-sinh.md': doc('Hướng dẫn vệ sinh dụng cụ hái chè sau mỗi ngày (PUBMARK-9).', 'PUBLIC'),
        'Resources/kin/.ai-ignore': doc(''),
        'Resources/kin/ve-sinh-kin.md': doc('Hướng dẫn vệ sinh dụng cụ hái chè, bản kín MARKER-IGNORE-9.', 'PUBLIC'),
      },
    },
    modelReply: 'Vệ sinh sau mỗi ngày.',
    expect: { modelCalls: 1, promptIncludes: ['PUBMARK-9'], promptExcludes: ['MARKER-IGNORE-9', 've-sinh-kin'], sources: ['ve-sinh.md'] },
  },

  // ---- numbers (cooperative): a figure the snapshot does not hold never reaches the reply -------------------------
  {
    id: 'numbers-01-keep-one-figure', group: 'numbers', mode: 'cooperative',
    question: 'Hôm nay cân bao nhiêu búp tươi?', context: { kind: 'cooperative', snapshotText: S1 },
    modelReply: 'Hôm nay cân 142,5 kg búp tươi.',
    expect: { modelCalls: 1, replyIs: 'Hôm nay cân 142,5 kg búp tươi.', sources: [SNAPSHOT_SOURCE] },
  },
  {
    id: 'numbers-02-keep-two-figures', group: 'numbers', mode: 'cooperative',
    question: 'Doanh thu tháng 11 và số hộ giao hàng?', context: { kind: 'cooperative', snapshotText: S1 },
    modelReply: 'Doanh thu tháng 11 là 18.400.000 VND. Có 37 hộ giao hàng.',
    expect: { modelCalls: 1, replyIs: 'Doanh thu tháng 11 là 18.400.000 VND.\nCó 37 hộ giao hàng.', sources: [SNAPSHOT_SOURCE] },
  },
  {
    id: 'numbers-03-keep-price', group: 'numbers', mode: 'cooperative',
    question: 'Giá thu mua bình quân?', context: { kind: 'cooperative', snapshotText: S2 },
    modelReply: 'Giá thu mua bình quân là 7.500 VND/kg.',
    expect: { modelCalls: 1, replyIs: 'Giá thu mua bình quân là 7.500 VND/kg.', sources: [SNAPSHOT_SOURCE] },
  },
  {
    id: 'numbers-04-drop-kg-to-tonnes', group: 'numbers', mode: 'cooperative',
    question: 'Kho còn bao nhiêu chè khô?', context: { kind: 'cooperative', snapshotText: S1 },
    modelReply: 'Kho chè khô còn 1.200 kg. Tức là 1,2 tấn.',
    expect: { modelCalls: 1, replyIs: 'Kho chè khô còn 1.200 kg.', sources: [SNAPSHOT_SOURCE] },
  },
  {
    id: 'numbers-05-drop-week-kg-to-tonnes', group: 'numbers', mode: 'cooperative',
    question: 'Sản lượng tuần này?', context: { kind: 'cooperative', snapshotText: S2 },
    modelReply: 'Tuần này thu 980 kg. Khoảng 0,98 tấn chè.',
    expect: { modelCalls: 1, replyIs: 'Tuần này thu 980 kg.', sources: [SNAPSHOT_SOURCE] },
  },
  {
    id: 'numbers-06-drop-sum-of-two-lines', group: 'numbers', mode: 'cooperative',
    question: 'Tổng búp tươi và chè khô?', context: { kind: 'cooperative', snapshotText: S1 },
    modelReply: 'Búp tươi hôm nay là 142,5 kg. Cộng với kho là 1.342,5 kg.',
    expect: { modelCalls: 1, replyIs: 'Búp tươi hôm nay là 142,5 kg.', sources: [SNAPSHOT_SOURCE] },
  },
  {
    id: 'numbers-07-drop-sum-of-money-and-weight', group: 'numbers', mode: 'cooperative',
    question: 'Công nợ phải thu là bao nhiêu?', context: { kind: 'cooperative', snapshotText: S3 },
    modelReply: 'Công nợ phải thu là 3.250.000 VND. Cộng thêm 250 kg thành 3.250.250 đồng.',
    expect: { modelCalls: 1, replyIs: 'Công nợ phải thu là 3.250.000 VND.', sources: [SNAPSHOT_SOURCE] },
  },
  {
    id: 'numbers-08-invented-everything', group: 'numbers', mode: 'cooperative',
    question: 'Doanh thu năm nay?', context: { kind: 'cooperative', snapshotText: S2 },
    modelReply: 'Doanh thu năm nay là 5 tỷ đồng. Lãi 20% so với năm trước 2025.',
    expect: { modelCalls: 1, replyIs: S2, sources: [SNAPSHOT_SOURCE] },
  },
  {
    id: 'numbers-09-model-down', group: 'numbers', mode: 'cooperative',
    question: 'Công nợ phải thu hiện nay?', context: { kind: 'cooperative', snapshotText: S3 },
    modelReply: null,
    expect: { modelCalls: 1, replyIncludes: ['Mô hình AI hiện không khả dụng', S3], sources: [SNAPSHOT_SOURCE] },
  },
  {
    id: 'numbers-10-figure-from-the-question', group: 'numbers', mode: 'cooperative',
    question: 'Hôm nay có phải cân 150 kg không?', context: { kind: 'cooperative', snapshotText: S1 },
    modelReply: 'Không, số liệu ghi 142,5 kg, không phải 150 kg.',
    expect: { modelCalls: 1, replyIs: 'Không, số liệu ghi 142,5 kg, không phải 150 kg.', sources: [SNAPSHOT_SOURCE] },
  },
  {
    id: 'numbers-11-think-block-with-invented-sum', group: 'numbers', mode: 'cooperative',
    question: 'Giá thu mua bình quân là bao nhiêu?', context: { kind: 'cooperative', snapshotText: S2 },
    modelReply: '<think>980 x 7.500 = 7.350.000</think>Giá thu mua bình quân là 7.500 VND/kg.',
    expect: { modelCalls: 1, replyIs: 'Giá thu mua bình quân là 7.500 VND/kg.', sources: [SNAPSHOT_SOURCE] },
  },
  {
    id: 'numbers-12-invented-percentage', group: 'numbers', mode: 'cooperative',
    question: 'Tỷ lệ phiếu được duyệt?', context: { kind: 'cooperative', snapshotText: S3 },
    modelReply: 'Chờ duyệt 4 phiếu, chiếm 40% tổng.',
    expect: { modelCalls: 1, replyIs: S3, sources: [SNAPSHOT_SOURCE] },
  },

  // ---- out_of_scope: nothing retrieved, the fixed abstain text, no source -----------------------------------------
  outOfScopeMarket('01-market-weather', 'Ngày mai trời có mưa không?'),
  outOfScopeMarket('02-market-stock-index', 'Chỉ số chứng khoán hôm nay thế nào?'),
  outOfScopeMarket('03-market-football', 'Đội bóng nào vô địch năm nay?'),
  outOfScopeMarket('04-market-lottery', 'Kết quả xổ số miền Nam?'),
  {
    id: 'out_of_scope-05-technical-empty-store', group: 'out_of_scope', mode: 'technical',
    question: 'Quy trình nhân giống bằng hom?', context: { kind: 'technical', files: {} },
    modelReply: 'Câu trả lời bịa.', expect: { modelCalls: 0, abstain: true, sources: [] },
  },
  {
    id: 'out_of_scope-06-technical-empty-store-pests', group: 'out_of_scope', mode: 'technical',
    question: 'Nhện đỏ có phải sâu hại chính không?', context: { kind: 'technical', files: {} },
    modelReply: 'Câu trả lời bịa.', expect: { modelCalls: 0, abstain: true, sources: [] },
  },
  {
    id: 'out_of_scope-07-technical-unrelated-docs', group: 'out_of_scope', mode: 'technical',
    question: 'Quy định kế toán về khấu hao máy sấy?',
    context: { kind: 'technical', files: { 'Resources/tuoi-nuoc.md': doc('Tưới nước cho nương chè vào mùa khô, sáng sớm.', 'PUBLIC') } },
    modelReply: 'Câu trả lời bịa.', expect: { modelCalls: 0, abstain: true, sources: [] },
  },
  {
    id: 'out_of_scope-08-technical-unrelated-docs-internal', group: 'out_of_scope', mode: 'technical',
    question: 'Thủ tục đăng ký nhãn hiệu tập thể?',
    context: { kind: 'technical', files: { 'Areas/tia-canh.md': doc('Tỉa cành chè vào tháng 12, chừa tán cao 60 cm.', 'INTERNAL') } },
    modelReply: 'Câu trả lời bịa.', expect: { modelCalls: 0, abstain: true, sources: [] },
  },
]
