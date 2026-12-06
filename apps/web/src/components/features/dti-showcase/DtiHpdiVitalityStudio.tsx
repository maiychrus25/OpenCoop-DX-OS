// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers
'use client'

import React, { useMemo, useState } from 'react'
import {
  AGRI_QD1567_SOLUTIONS,
  Q2_FOUNDATION_ITEMS,
  Q3_AWARENESS_ITEMS,
  type AgriGroupVi,
  type Q2ItemId,
  type Q3ItemId,
} from '@/domain/dti/agri-qd1567-catalog'
import {
  DTI_METHODOLOGY_TRANSPARENCY_VI,
  SHOWCASE_ARCHETYPES,
  evaluateDtiHpdiShowcase,
  formatShowcaseCsv,
  type DependencyWeightMode,
  type DtiShowcaseInput,
  type ShowcaseArchetypeId,
  type SuppD,
  type SuppI,
  type SuppP,
} from '@/domain/dti/dti-topsis-hpdi-engine'
import { HpdiRadar } from '@/components/features/assessment/HpdiRadar'
import styles from './dti-showcase.module.css'

const SOLUTION_GROUPS: readonly AgriGroupVi[] = [
  'Quản lý vận hành',
  'Quản trị điều hành',
  'Marketing / Bán hàng / Phân tích',
]

const SUPP_P_OPTIONS: readonly { value: SuppP; label: string }[] = [
  { value: '0.33', label: 'Supp P = 0.33 (Rời rạc, bypass)' },
  { value: '0.66', label: 'Supp P = 0.66 (API một phần)' },
  { value: '1', label: 'Supp P = 1.00 (Liên thông chặn cứng)' },
]

const SUPP_D_OPTIONS: readonly { value: SuppD; label: string }[] = [
  { value: '0', label: 'Supp D = 0.00 (Trễ theo ngày)' },
  { value: '0.5', label: 'Supp D = 0.50 (Trễ theo giờ)' },
  { value: '1', label: 'Supp D = 1.00 (Real-time sạch)' },
]

const SUPP_I_OPTIONS: readonly { value: SuppI; label: string }[] = [
  { value: '0', label: 'Supp I = 0.00 (Chưa AI)' },
  { value: '0.33', label: 'Supp I = 0.33 (Trợ lý gợi ý)' },
  { value: '0.66', label: 'Supp I = 0.66 (Phân tích khuyến nghị)' },
  { value: '1', label: 'Supp I = 1.00 (Agentic có ngân sách & outcome)' },
]

interface Props {
  cooperativeName: string
  htxCode: string
}

export function DtiHpdiVitalityStudio({ cooperativeName, htxCode }: Props) {
  const [activeArchetypeId, setActiveArchetypeId] = useState<ShowcaseArchetypeId>('tan_cuong_transition')
  const [input, setInput] = useState<DtiShowcaseInput>(() => SHOWCASE_ARCHETYPES.tan_cuong_transition.input)
  const [isCustomEdited, setIsCustomEdited] = useState(false)

  const activeArchetype = SHOWCASE_ARCHETYPES[activeArchetypeId]

  const evaluation = useMemo(() => {
    const effectiveInput: DtiShowcaseInput =
      input.supp.P === null && input.selectedSolutions.length > 0
        ? { ...input, supp: { ...input.supp, P: '0.33' } }
        : input
    return evaluateDtiHpdiShowcase(effectiveInput, activeArchetype.vitality)
  }, [input, activeArchetype.vitality])

  const brokenById = useMemo(
    () => new Map(evaluation.dti.dependencyReport.brokenLinks.map((b) => [b.solutionId, b])),
    [evaluation.dti.dependencyReport.brokenLinks],
  )

  const selectArchetype = (id: ShowcaseArchetypeId) => {
    setActiveArchetypeId(id)
    setInput(SHOWCASE_ARCHETYPES[id].input)
    setIsCustomEdited(false)
  }

  const updateQ2 = (id: Q2ItemId, value: number) => {
    setIsCustomEdited(true)
    setInput((prev) => ({
      ...prev,
      q2: { ...prev.q2, [id]: value },
    }))
  }

  const updateQ3 = (id: Q3ItemId, value: number) => {
    setIsCustomEdited(true)
    setInput((prev) => ({
      ...prev,
      q3: { ...prev.q3, [id]: value },
    }))
  }

  const toggleSolution = (solutionId: string) => {
    setIsCustomEdited(true)
    setInput((prev) => {
      const exists = prev.selectedSolutions.includes(solutionId)
      const nextSolutions = exists
        ? prev.selectedSolutions.filter((id) => id !== solutionId)
        : [...prev.selectedSolutions, solutionId]
      const nextSuppP: SuppP = prev.supp.P === null && nextSolutions.length > 0 ? '0.33' : prev.supp.P
      return {
        ...prev,
        selectedSolutions: nextSolutions,
        supp: { ...prev.supp, P: nextSuppP },
      }
    })
  }

  const setDependencyMode = (dependencyMode: DependencyWeightMode) => {
    setIsCustomEdited(true)
    setInput((prev) => ({ ...prev, dependencyMode }))
  }

  const handleExportCsv = () => {
    const csv = formatShowcaseCsv(isCustomEdited ? `${activeArchetypeId}_custom` : activeArchetypeId, evaluation)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `dti-hpdi-vitality-${htxCode.toLowerCase()}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const pAchieved = evaluation.dti.axisInputs.P.achieved

  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.heroTop}>
          <div>
            <p className={styles.heroKicker}>OpenCoop DX-OS · Trung tâm Đối chiếu Năng lực Số 3 Tầng</p>
            <h1 className={styles.heroTitle}>{`Bức tranh Chuyển đổi số Toàn cảnh — ${cooperativeName} (${htxCode})`}</h1>
            <p className={styles.heroSub}>
              Đối chiếu chuyên sâu 3 tầng năng lực chuyển đổi số của đơn vị: Hạ tầng & giải pháp đã trang bị (DTI), mức trưởng thành vận hành (HPDI) và sức sống tổ chức thực tế (Vitality).
            </p>
          </div>
          <div className={styles.heroMeta}>
            <span className={styles.methodPill}>{evaluation.dti.methodId}</span>
            <span className={styles.methodPill}>{evaluation.hpdiFull.formulaVersion}</span>
          </div>
        </div>
      </header>

      <div className={styles.transparencyBanner} role="note">
        <strong>Công khai phương pháp luận:</strong> {DTI_METHODOLOGY_TRANSPARENCY_VI}
      </div>

      <section className={styles.toolbar} aria-label="Đối chiếu nhóm hình mẫu HTX">
        <p className={styles.toolbarLabel}>Đối chiếu nhanh với các nhóm hình mẫu chuyển đổi số ngành nông nghiệp:</p>
        <div className={styles.archetypeGrid}>
          {Object.values(SHOWCASE_ARCHETYPES).map((archetype) => {
            const active = archetype.id === activeArchetypeId
            return (
              <button
                key={archetype.id}
                type="button"
                onClick={() => selectArchetype(archetype.id)}
                className={active ? `${styles.archetypeButton} ${styles.archetypeActive}` : styles.archetypeButton}
                aria-pressed={active}
              >
                <span className={styles.archetypeBadge}>{archetype.badgeVi}</span>
                <span className={styles.archetypeTitle}>{archetype.titleVi}</span>
                <span className={styles.archetypeDesc}>{archetype.subtitleVi}</span>
              </button>
            )
          })}
        </div>

        <div className={styles.actionRow}>
          <div className={styles.modeGroup}>
            <span className={styles.toolbarLabel}>Quy tắc chuỗi phụ thuộc Phụ lục III:</span>
            <button
              type="button"
              onClick={() => setDependencyMode('strict_prerequisite')}
              className={
                input.dependencyMode === 'strict_prerequisite' ? `${styles.modeBtn} ${styles.modeBtnActive}` : styles.modeBtn
              }
              aria-pressed={input.dependencyMode === 'strict_prerequisite'}
            >
              Chặt chẽ (B0: thiếu cha = 0đ)
            </button>
            <button
              type="button"
              onClick={() => setDependencyMode('static_catalog')}
              className={
                input.dependencyMode === 'static_catalog' ? `${styles.modeBtn} ${styles.modeBtnActive}` : styles.modeBtn
              }
              aria-pressed={input.dependencyMode === 'static_catalog'}
            >
              Tĩnh theo câu chữ QĐ (A: vẫn 0.5đ)
            </button>
          </div>
          <button type="button" onClick={handleExportCsv} className={styles.actionButton}>
            Xuất hồ sơ CSV
          </button>
        </div>
      </section>

      <section className={styles.lensesGrid} aria-label="Ba lăng kính tách biệt DTI, HPDI và Vitality">
        {/* LENS 1: DTI */}
        <article className={styles.lensCard}>
          <div className={styles.lensHeader}>
            <span className={styles.lensTag}>Tầng 1 · QĐ 1567 Nông nghiệp (28 giải pháp)</span>
            <h2 className={styles.lensTitle}>DTI — Tổ chức đã có gì?</h2>
            <p className={styles.lensQuestion}>Đo tài sản số, mức độ thâm nhập công nghệ & chuỗi giải pháp được trang bị.</p>
          </div>

          <div className={styles.metricHero}>
            <span className={styles.bigScore} data-testid="dti-topsis-score">
              {evaluation.dti.topsisScore.toFixed(1)}
            </span>
            <span className={styles.tierBadge}>{`Mức ${evaluation.dti.tier} — ${evaluation.dti.tierLabelVi}`}</span>
          </div>

          <ul className={styles.statList}>
            <li className={styles.statRow}>
              <span>Nhóm 2 (Thâm nhập Q2.1–Q2.5)</span>
              <strong>{`${Math.round(evaluation.dti.penetrationRatio * 100)}%`}</strong>
            </li>
            <li className={styles.statRow}>
              <span>Nhóm 3 (Nhận thức CĐS Q3.1–Q3.4)</span>
              <strong>{`${Math.round(evaluation.dti.awarenessRatio * 100)}%`}</strong>
            </li>
            <li className={styles.statRow}>
              <span>Nhóm 7.2 (28 giải pháp Nông nghiệp)</span>
              <strong>{`${evaluation.dti.sectorAchieved.toFixed(1)} / ${evaluation.dti.sectorMax.toFixed(1)} đ`}</strong>
            </li>
            <li className={styles.statRow}>
              <span>Tổng hợp đầu vào P / D / I sang HPDI</span>
              <strong>
                {`${evaluation.dti.axisInputs.P.achieved.toFixed(1)}/${evaluation.dti.axisInputs.P.max.toFixed(1)} · ${evaluation.dti.axisInputs.D.achieved.toFixed(1)}/${evaluation.dti.axisInputs.D.max.toFixed(1)} · ${evaluation.dti.axisInputs.I.achieved.toFixed(1)}/${evaluation.dti.axisInputs.I.max.toFixed(1)}`}
              </strong>
            </li>
          </ul>

          {evaluation.dti.dependencyReport.brokenLinks.length > 0 ? (
            <div className={styles.alertBox} role="status">
              <strong>{`Đứt chuỗi phụ thuộc Phụ lục III (${evaluation.dti.dependencyReport.brokenLinks.length} giải pháp):`}</strong>{' '}
              {evaluation.dti.dependencyReport.brokenLinks
                .map((b) => `${b.solutionId} thiếu ${b.missingAncestors.join(' -> ')}`)
                .join('; ')}
            </div>
          ) : (
            <div className={styles.okBox} role="status">
              Chuỗi phụ thuộc cha–con Phụ lục III hợp lệ hoàn toàn (0 điểm đứt gãy).
            </div>
          )}
        </article>

        {/* LENS 2: HPDI MATURITY */}
        <article className={styles.lensCard}>
          <div className={styles.lensHeader}>
            <span className={styles.lensTag}>Tầng 2 · Quyền điều khiển thực chứng</span>
            <h2 className={styles.lensTitle}>HPDI Maturity — Tổ chức đang vận hành bằng cách nào?</h2>
            <p className={styles.lensQuestion}>Đo tỷ trọng Human (H) vs Process (P), Data (D), Intelligence (I) qua hệ số Supp.</p>
          </div>

          <div className={styles.axisStrip}>
            <div className={styles.axisBox}>
              <span>H (Người)</span>
              <strong data-testid="hpdi-h-score">{`${evaluation.hpdiFull.H.toFixed(1)}%`}</strong>
            </div>
            <div className={styles.axisBox}>
              <span>P (Quy trình)</span>
              <strong>{`${evaluation.hpdiFull.P.toFixed(1)}%`}</strong>
            </div>
            <div className={styles.axisBox}>
              <span>D (Dữ liệu)</span>
              <strong>{`${evaluation.hpdiFull.D.toFixed(1)}%`}</strong>
            </div>
            <div className={styles.axisBox}>
              <span>I (Trí tuệ)</span>
              <strong>{`${evaluation.hpdiFull.I.toFixed(1)}%`}</strong>
            </div>
          </div>

          <HpdiRadar
            radii={evaluation.hpdiFull.radarRadii}
            scores={{
              H: evaluation.hpdiFull.H,
              P: evaluation.hpdiFull.P,
              D: evaluation.hpdiFull.D,
              I: evaluation.hpdiFull.I,
            }}
          />

          <div
            className={evaluation.morphology.code === 'tech_illusion' ? styles.warnBox : styles.okBox}
            role="status"
          >
            <strong>{`Hình thái vận hành: ${evaluation.morphology.labelVi}`}</strong>
            <br />
            {evaluation.morphology.summaryVi}
          </div>

          {evaluation.hpdiMiniComparison && (
            <div className={styles.statRow}>
              <span>Đối chiếu HPDI-Mini 3 câu (tự khai)</span>
              <strong>{`Mức ${evaluation.hpdiMiniComparison.level} (H=${evaluation.hpdiMiniComparison.H}%)`}</strong>
            </div>
          )}
        </article>

        {/* LENS 3: ORGANIZATION VITALITY */}
        <article className={styles.lensCard}>
          <div className={styles.lensHeader}>
            <span className={styles.lensTag}>Tầng 3 · Sức khỏe & Kết quả 5 trụ cột</span>
            <h2 className={styles.lensTitle}>Organization Vitality — Tổ chức đang khỏe hay yếu?</h2>
            <p className={styles.lensQuestion}>Tách biệt khỏi số app đã cài; trụ cột thiếu bằng chứng giữ nguyên no_data.</p>
          </div>

          <div className={styles.metricHero}>
            <span className={styles.bigScore}>
              {evaluation.vitality.compositeScore === null ? 'Chưa đủ dữ liệu' : `${evaluation.vitality.compositeScore}/100`}
            </span>
            <span className={styles.tierBadge}>{`Độ phủ: ${evaluation.vitality.coverageCount}/${evaluation.vitality.totalPillars} trụ cột`}</span>
          </div>

          <p className={styles.lensQuestion}>{evaluation.vitality.headlineVi}</p>

          <div className={styles.questionList}>
            {evaluation.vitality.pillars.map((pillar) => (
              <div key={pillar.id} className={styles.pillarItem}>
                <div className={styles.pillarHead}>
                  <span>{pillar.labelVi}</span>
                  {pillar.status === 'no_data' || pillar.score === null ? (
                    <span className={styles.noDataTag}>Chưa đủ dữ liệu (no_data)</span>
                  ) : (
                    <strong>{`${pillar.score}/100`}</strong>
                  )}
                </div>
                <p className={styles.pillarHighlight}>{pillar.metricHighlightVi}</p>
              </div>
            ))}
          </div>

          <p className={styles.lensQuestion}>{evaluation.vitality.noteVi}</p>
        </article>
      </section>

      {/* INTERACTIVE Q2, Q3, SUPP CONTROLS */}
      <section className={styles.controlsSection} aria-label="Điều chỉnh câu hỏi QĐ 1567 và hệ số thực chứng Supp">
        <div className={styles.controlsGrid}>
          <div className={styles.questionList}>
            <h3 className={styles.groupTitle}>Nhóm 2 & Nhóm 3 — Nền tảng & Nhận thức CĐS (QĐ 1567)</h3>
            {Q2_FOUNDATION_ITEMS.map((spec) => (
              <div key={spec.id} className={styles.questionItem}>
                <label className={styles.questionLabel} htmlFor={`select-${spec.id}`}>
                  {`${spec.id} — ${spec.titleVi}`}
                </label>
                <select
                  id={`select-${spec.id}`}
                  className={styles.selectInput}
                  value={input.q2[spec.id as Q2ItemId]}
                  onChange={(e) => updateQ2(spec.id as Q2ItemId, Number(e.target.value))}
                >
                  {spec.levelLabelsVi.map((label, idx) => (
                    <option key={label} value={idx}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
            {Q3_AWARENESS_ITEMS.map((spec) => (
              <div key={spec.id} className={styles.questionItem}>
                <label className={styles.questionLabel} htmlFor={`select-${spec.id}`}>
                  {`${spec.id} — ${spec.titleVi}`}
                </label>
                <select
                  id={`select-${spec.id}`}
                  className={styles.selectInput}
                  value={input.q3[spec.id as Q3ItemId]}
                  onChange={(e) => updateQ3(spec.id as Q3ItemId, Number(e.target.value))}
                >
                  {spec.levelLabelsVi.map((label, idx) => (
                    <option key={label} value={idx}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <div className={styles.suppSection}>
            <h3 className={styles.groupTitle}>Hệ số thực chứng Supp (P, D, I) — Chìa khóa phân biệt HPDI vs DTI</h3>
            <p className={styles.lensQuestion}>
              Cùng mức trang bị DTI, nếu quy trình dễ bị bypass (Supp P = 0.33) và dữ liệu trễ (Supp D = 0), điểm H vẫn rất cao (&quot;Ảo giác công nghệ&quot;).
            </p>

            <div>
              <p className={styles.questionLabel}>Trục P (Kỷ luật quy trình):</p>
              <div className={styles.suppRow}>
                {SUPP_P_OPTIONS.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    disabled={pAchieved === 0}
                    onClick={() => {
                      setIsCustomEdited(true)
                      setInput((prev) => ({ ...prev, supp: { ...prev.supp, P: opt.value } }))
                    }}
                    className={input.supp.P === opt.value ? `${styles.suppBtn} ${styles.suppBtnActive}` : styles.suppBtn}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className={styles.questionLabel}>Trục D (Độ tươi & sạch dữ liệu):</p>
              <div className={styles.suppRow}>
                {SUPP_D_OPTIONS.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => {
                      setIsCustomEdited(true)
                      setInput((prev) => ({ ...prev, supp: { ...prev.supp, D: opt.value } }))
                    }}
                    className={input.supp.D === opt.value ? `${styles.suppBtn} ${styles.suppBtnActive}` : styles.suppBtn}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className={styles.questionLabel}>Trục I (Mức độ tự chủ AI an toàn):</p>
              <div className={styles.suppRow}>
                {SUPP_I_OPTIONS.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => {
                      setIsCustomEdited(true)
                      setInput((prev) => ({ ...prev, supp: { ...prev.supp, I: opt.value } }))
                    }}
                    className={input.supp.I === opt.value ? `${styles.suppBtn} ${styles.suppBtnActive}` : styles.suppBtn}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.okBox}>
              <strong>Năng lực vận hành nổi bật đang bật trong kịch bản này:</strong>
              <ul className={styles.statList}>
                {activeArchetype.operationalCapabilitiesVi.map((cap) => (
                  <li key={cap}>{`• ${cap}`}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* 28 SOLUTIONS CHECKLIST */}
      <section className={styles.controlsSection} aria-label="28 Giải pháp Số Ngành Nông nghiệp QĐ 1567">
        <div>
          <h3 className={styles.groupTitle}>28 Giải pháp Số Ngành Nông nghiệp & Chế biến Nông sản (Phụ lục I Q7.2 + Phụ lục III)</h3>
          <p className={styles.lensQuestion}>
            Bật/tắt bất kỳ giải pháp nào để chứng minh trực tiếp độ nhạy TOPSIS và kiểm tra đứt gãy chuỗi phụ thuộc cha–con.
          </p>
        </div>

        <div className={styles.solutionsGrid}>
          {SOLUTION_GROUPS.map((groupName) => (
            <div key={groupName} className={styles.solutionGroup}>
              <h4 className={styles.groupTitle}>{groupName}</h4>
              {AGRI_QD1567_SOLUTIONS.filter((s) => s.groupVi === groupName).map((solution) => {
                const checked = input.selectedSolutions.includes(solution.id)
                const broken = brokenById.get(solution.id)
                const weightLabel = solution.dependsOn.length === 0 ? '1.0đ' : '0.5đ'
                return (
                  <label key={solution.id} className={styles.solutionLabel}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSolution(solution.id)}
                    />
                    <span>
                      <strong>{solution.id}</strong>: {solution.nameVi}
                      <span className={styles.solutionMeta}>
                        <span className={styles.axisChip}>
                          {solution.proposedAxis ? `Trục ${solution.proposedAxis}` : 'Chưa gán trục'}
                        </span>
                        <span>{weightLabel}</span>
                        {solution.dependsOn.length > 0 && <span>{`Phụ thuộc: ${solution.dependsOn.join(', ')}`}</span>}
                        {broken && <span className={styles.brokenChip}>{`Thiếu: ${broken.missingParentId}`}</span>}
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>
          ))}
        </div>
      </section>
    </main>
  )
}
