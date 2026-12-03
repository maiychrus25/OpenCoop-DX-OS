<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# WP04-02 — Đặc tả Vitality trung thực (Honest Vitality Specification)

- **Trạng thái:** ĐÃ DUYỆT TRIỂN KHAI WAVE 4 (theo [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md) Mục 14, Nguyên tắc 7 & 9).
- **Repo triển khai code:** `maiychrus25/OpenCoop-UI-Workspace` (nhánh `integrate/wave4-ui`, gói `WP04-03`).
- **Tài liệu hiện trạng gốc:** [WP04-01.md](../wave0/WP04-01.md) và bộ 18 test đặc tả tại `OpenCoop-UI-Workspace:docs/masterplan/wave0/evidence/WP04-01/vitality-current-behavior.test.ts`.

---

## 1. Quyết định bắt buộc của PO

1. **Loại bỏ hoàn toàn `appBonus` và `enabledAppCount` khỏi điểm Vitality** (PO Mục 14). Việc bật/cài app trong App Store là chỉ số mức độ đón nhận công cụ riêng (`adoption`), tuyệt đối không được cộng điểm hay kích hoạt `hasData = true` cho Vitality.
2. **Không tự chấm điểm khi thiếu dữ liệu** (PO Nguyên tắc 7 & Mục 14):
   - Khi thiếu bằng chứng vận hành thật (`0` tài sản và `0` bản ghi hợp lệ, `0` nhân sự HRM thực tế, `0` giao dịch tài chính, v.v.), trụ cột phải trả về `status: 'no_data'`, `score: null`, và hiển thị `Chưa có dữ liệu` — **tuyệt đối không** trả `95/100`, `94/100`, `90/100`, `80/100` hay `65/100`.
3. **Minh bạch nguồn dữ liệu và trạng thái bằng chứng** (PO Nguyên tắc 9):
   - Dùng hợp đồng `DataProvenance` (`'real' | 'synthetic' | 'insufficient_evidence'`) đã chuẩn hóa ở Core (`apps/web/src/domain/shared/data-provenance.ts`).
   - Không gọi Vitality là điểm chính thức khi chưa đủ bằng chứng.

---

## 2. Đặc tả từng trụ cột (`organization-vitality.ts` & `PostgresOrganizationVitalityReader.ts`)

| Trụ cột (`key`) | Trọng số | Điều kiện `hasData = true` trung thực | Lỗi hiện trạng ở WP04-01 phải bỏ | Kết quả khi thiếu dữ liệu |
|---|---|---|---|---|
| `finance` (`0.30`) | `0.30` | Có ít nhất 1 giao dịch thu/chi/chứng từ tài chính thật (`postingCount30d > 0` với dòng tiền thực, hoặc `income30dVnd > 0 \|\| expense30dVnd > 0` kèm định mức rõ ràng; nếu `income === 0 && expense === 0 && overdueSettlements === 0` thì KHÔNG suy `marginRatio = 0.15`) | Suy `marginRatio = 0.15` khi `income30dVnd === 0 && netCashflow30dVnd >= 0` (làm 0 tiền vẫn ra `79`) | `score: null`, `status: 'no_data'`, `dataStatus: 'insufficient_evidence'` |
| `people` (`0.20`) | `0.20` | Phải có dữ liệu HRM thực tế từ `app_org_hrm.employees` (`totalMembers > 0`), KHÔNG dùng fallback `core.htx_memberships` để tự gán `activeMembers = linkedAccounts = totalMembers` cho HTX chưa dùng HRM | Fallback `core.htx_memberships` cộng mặc định phòng ban `4` làm ra điểm giả `94 strong` | `score: null`, `status: 'no_data'`, `dataStatus: 'insufficient_evidence'` |
| `operations` (`0.20`) | `0.20` | `totalAssets > 0 && totalOpsRecords30d > 0` (hoặc có bản ghi vận hành thực tế `totalOpsRecords30d > 0`; không tính `enabledAppCount`) | `compliance = 1` khi `totalAssets === 0`; `validRate = 0.85` khi `totalOpsRecords30d === 0`; `appBonus = Math.min(enabledAppCount, 5) * 3` ra `95 strong` | `score: null`, `status: 'no_data'`, `dataStatus: 'insufficient_evidence'` |
| `market` (`0.15`) | `0.15` | Có đơn bán hàng / doanh thu / chăm sóc khách hàng thực tế có mẫu số hợp lệ (nếu chưa có kỳ trước, KHÔNG tự cộng giả định `growth = +0.25`) | `growth = 0.25` mặc định khi `prevSalesCount30d === 0`; chỉ phiên chat không có đơn bán vẫn chấm `65` | `score: null`, `status: 'no_data'`, `dataStatus: 'insufficient_evidence'` |
| `governance` (`0.15`) | `0.15` | Có ít nhất 1 đề xuất đã được ra quyết định (`proposalsDecided30d > 0`) để tính tỷ lệ duyệt hợp lệ | `approvalRate = 0.75` khi `proposalsDecided30d === 0`; chỉ có 1 đề xuất đang chờ vẫn ra `90 strong` | `score: null`, `status: 'no_data'`, `dataStatus: 'insufficient_evidence'` |

---

## 3. Quy tắc tổng hợp `overallScore`, Độ phủ & Cô lập lỗi

1. **Độ phủ trụ cột (`coverage`) & Điểm tổng (`overallScore`):**
   - Snapshot phải có trường `coverage: { measuredPillars: number; totalPillars: 5; labelVi: string }` (ví dụ: `"2/5 trụ cột có dữ liệu"`), `dataStatus: 'real' | 'synthetic' | 'insufficient_evidence'`, và `isOfficialScore: false` (khi chưa đủ `5/5` bằng chứng thực).
   - Mỗi trụ cột phải có trường `reasonVi` / `reasonCode` và `dataStatus`.
   - **Ngưỡng tổng hợp:** Khi `measuredPillars === 0` (hoặc `< 3` nếu bật chế độ chặt `minimumMeasuredPillars: 3`):
     - `overallScore = null`
     - `dataStatus = 'insufficient_evidence'`
     - UI hiển thị trạng thái `Chưa đủ dữ liệu` thay vì `${overallScore}/100`.
   - Khi `measuredPillars >= 3` và có ít nhất 1 trụ cột bị thiếu: phải gắn nhãn cảnh báo rõ `"Đo trên X/5 trụ cột — chưa phải điểm chính thức"`, KHÔNG được biến 1 trụ cột đơn lẻ thành `95/100` toàn tổ chức!
2. **Feature flag (`DXOS_HONEST_VITALITY`):**
   - Trong quá trình chuyển đổi / kiểm thử đối chiếu, cho phép bọc công tắc `DXOS_HONEST_VITALITY` (hoặc bật trực tiếp trên nhánh `integrate/wave4-ui` sau khi QA kiểm thử đủ 18 ca đảo ngược).
3. **Cô lập lỗi theo trụ cột ở `PostgresOrganizationVitalityReader`:**
   - Từng truy vấn trụ cột phải chạy tách biệt (`Promise.allSettled` / `try-catch` từng trụ cột với kết nối/giao dịch an toàn, không dùng chung một transaction bị `25P02 aborted` kéo sập toàn bộ reader).
   - Khi 1 nguồn dữ liệu lỗi SQL hoặc timeout, **chỉ trụ cột đó** chuyển sang `status: 'no_data'`, `degradedError: true`, `reasonCode: 'source_error'`, 4 trụ cột còn lại vẫn hiển thị bình thường; UI báo rõ trạng thái thiếu nguồn của trụ cột lỗi thay vì biến mất cả panel.
4. **Ngăn điểm giả đi vào AI Chiến lược (`GenerateVitalityStrategyUseCase` & `VitalityLlmAdapter`):**
   - Nếu `overallScore === null` hoặc `dataStatus === 'insufficient_evidence'`, `VitalityLlmAdapter` KHÔNG được gửi điểm giả lên LLM; prompt chỉ nhận thông tin `"Chưa đủ dữ liệu vận hành"` và đề xuất phải tập trung vào việc thu thập bằng chứng nền tảng thay vì giả định `95/100`.

---

## 4. Tiêu chí nghiệm thu bắt buộc (`QA-PF-03` trong `WP04-03`)

1. Đảo ngược toàn bộ các test có nhãn `to flip in WP04-03` trong `vitality-current-behavior.test.ts` sang hành vi trung thực (`5 apps, 0 assets, 0 records` -> `operations.score === null`, `status === 'no_data'`, `overallScore === null`).
2. Xác nhận truyền `enabledAppCount: 5` hay `50` không làm thay đổi điểm `operations` (`+0` điểm thưởng).
3. Xác nhận HTX chỉ có `htx_memberships`, chưa có HRM -> `people.status === 'no_data'`, `score === null` (không còn `94`).
4. Kiểm thử component UI `VitalityStrategyPanel` ở **cả chế độ Sáng/Tối và Mobile 390 px / Desktop 1280 px**: không tràn ngang, hiển thị rõ badge `X/5 trụ cột`, nhãn `Chưa có dữ liệu` / `Chưa đủ bằng chứng`.
