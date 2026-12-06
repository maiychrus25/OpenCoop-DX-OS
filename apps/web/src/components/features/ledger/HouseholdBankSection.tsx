// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { Landmark, Save } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import kit from '@/components/features/farmer-web/kit.module.css'
import { HouseholdSearch, type HouseholdHit } from '@/components/features/weighing/HouseholdSearch'
import { fetchJson, LOAD_FAILED_MESSAGE } from '@/lib/api/fetch-json'
import type { BankOption, HouseholdBank } from '@/lib/ledger/types'
import { BankNoticeChannels } from './BankNoticeChannels'
import { ReauthDialog } from './ReauthDialog'
import { discardDraft, draftKey, isReauthRequired, readDraft, signInAgain, sweepDrafts } from './reauth-draft'
import styles from './ledger.module.css'

const ACCOUNT_PATTERN = /^\d{6,19}$/

type HouseholdRef = Pick<HouseholdHit, 'id' | 'name'>
interface BankFields { bin: string; account: string; accountName: string }
/** What the sign-in draft keeps: the household and the three fields. */
interface BankDraft { household: HouseholdRef; fields: BankFields }

/** Bank account of the household: the cooperative pays settlements into it. */
export function HouseholdBankSection({ managerView }: { managerView: boolean }) {
  const { data: session } = useSession()
  const userId = session?.user?.id
  const key = draftKey('bank', userId ?? '')
  const [household, setHousehold] = useState<HouseholdRef | null>(null)
  const [resume, setResume] = useState<BankFields | null>(null)
  const [formKey, setFormKey] = useState(0)

  // Back from the sign-in: the draft brings the household back, and the form starts with the fields it kept.
  useEffect(() => {
    if (!userId) return
    sweepDrafts(userId)
    const draft = readDraft<BankDraft>(key, userId)
    if (!draft) return
    discardDraft(key)
    setHousehold(draft.household)
    setResume(draft.fields)
  }, [key, userId])

  return (
    <section className={kit.pn} aria-labelledby="household-bank-title">
      <div className={kit.ph}><h2 id="household-bank-title">{managerView && <Landmark aria-hidden="true" />}Tài khoản nhận tiền</h2></div>
      <div className={styles.form}>
        <HouseholdSearch key={formKey} label="Hộ" onSelect={h => { setResume(null); setHousehold(h) }} />
        {household && (
          <HouseholdBankForm
            key={household.id}
            managerView={managerView}
            household={household}
            resume={resume}
            draftKey={key}
            userId={userId ?? ''}
            onClear={() => { setHousehold(null); setResume(null); setFormKey(k => k + 1) }}
          />
        )}
      </div>
    </section>
  )
}

interface FormProps {
  managerView: boolean
  household: HouseholdRef
  resume: BankFields | null
  draftKey: string
  userId: string
  onClear: () => void
}

function HouseholdBankForm({ household, onClear, managerView, resume, draftKey: key, userId }: FormProps) {
  const [banks, setBanks] = useState<BankOption[]>([])
  const [bin, setBin] = useState(resume?.bin ?? '')
  const [account, setAccount] = useState(resume?.account ?? '')
  const [accountName, setAccountName] = useState(resume?.accountName ?? '')
  const [resumed, setResumed] = useState(resume !== null)
  const [reauth, setReauth] = useState(false)
  const [saved, setSaved] = useState<HouseholdBank | null>(null)
  // Only the answer of a save carries the notice fields; the initial GET never fills this.
  const [notice, setNotice] = useState<HouseholdBank | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  // The fields kept before the sign-in win over the saved account, which is only read at mount.
  const restored = useRef(resume)

  // Prefill from the household's saved details; null means nothing is saved yet. The account is never logged.
  useEffect(() => {
    let live = true
    Promise.all([
      fetchJson<{ data: BankOption[] }>('/api/banks'),
      fetchJson<{ data: HouseholdBank | null }>(`/api/households/${household.id}/bank`),
    ])
      .then(([banksBody, bankBody]) => {
        if (!live) return
        setBanks(banksBody.data)
        const current = bankBody.data
        if (current) {
          if (!restored.current) {
            setBin(current.bank_bin ?? '')
            setAccount(current.bank_account ?? '')
            setAccountName(current.bank_account_name ?? '')
          }
          setSaved(current)
        }
        setReady(true)
      })
      .catch(() => { if (live) setError(LOAD_FAILED_MESSAGE) })
    return () => { live = false }
  }, [household.id])

  function problem(): string | null {
    if (!bin) return 'Chọn ngân hàng.'
    if (!ACCOUNT_PATTERN.test(account)) return 'Số tài khoản chỉ gồm 6 đến 19 chữ số.'
    if (accountName.trim().length > 60) return 'Tên chủ tài khoản tối đa 60 ký tự.'
    return null
  }

  async function save() {
    const message = problem()
    if (message) { setError(message); return }
    setBusy(true)
    setError('')
    setNotice(null)
    try {
      const res = await fetch(`/api/households/${household.id}/bank`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bank_bin: bin, bank_account: account, bank_account_name: accountName.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (isReauthRequired(res.status, json)) { setReauth(true); return }
      if (!res.ok) { setError(json?.error?.message || 'Không lưu được tài khoản.'); return }
      discardDraft(key)
      setResumed(false)
      setSaved(json.data)
      setNotice(json.data)
    } catch {
      setError('Lỗi kết nối máy chủ.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles.bankForm}>
      <p>Hộ: <strong>{household.name}</strong></p>
      {resumed && <p role="status" className={styles.status}>Đã xác nhận lại. Anh/chị kiểm tra thông tin rồi bấm lưu lần nữa.</p>}
      {saved && (
        <p role="status" className={styles.status}>Đã lưu: {saved.bank_name} · {saved.account_masked}</p>
      )}
      {notice?.notice_skipped !== undefined && (
        <div role="status" className={styles.notice}>
          {notice.notice_skipped === null && (
            <>
              <p>Kênh báo cho chủ hộ:</p>
              <BankNoticeChannels states={{
                in_app: notice.notice_channels?.includes('in_app') ? { on: true, text: 'Đã gửi' } : { on: false, text: 'Chưa gửi' },
                telegram: notice.notice_channels?.includes('telegram') ? { on: true, text: 'Đang gửi' } : { on: false, text: 'Chưa gửi' },
              }} />
            </>
          )}
          {notice.notice_skipped === 'unchanged' && <p>Ngân hàng và số tài khoản không đổi nên không gửi cảnh báo cho chủ hộ.</p>}
          {notice.notice_skipped === 'no_recipient' && <p>Hộ chưa có tài khoản xã viên liên kết trong HTX nên chưa báo được cho chủ hộ. Anh/chị báo trực tiếp cho hộ.</p>}
        </div>
      )}
      <div className={styles.formGrid}>
        <label className={kit.fl}>
          Ngân hàng
          <select className={kit.inp} value={bin} onChange={e => setBin(e.target.value)}>
            <option value="">Chọn ngân hàng</option>
            {banks.map(b => <option key={b.bin} value={b.bin}>{b.name}</option>)}
          </select>
        </label>
        <label className={kit.fl}>
          Số tài khoản
          <input className={kit.inp} inputMode="numeric" value={account} aria-invalid={account !== '' && !ACCOUNT_PATTERN.test(account)}
            onChange={e => setAccount(e.target.value)} />
        </label>
        <label className={kit.fl}>
          Tên chủ tài khoản
          <input className={kit.inp} maxLength={60} value={accountName} onChange={e => setAccountName(e.target.value)} />
        </label>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        <Button variant="secondary" onClick={onClear}>Chọn hộ khác</Button>
        <Button isLoading={busy} disabled={!ready} onClick={save}>{managerView && <Save size={18} aria-hidden="true" />}Lưu tài khoản</Button>
      </div>
      <ReauthDialog
        open={reauth}
        onLater={() => { setReauth(false); discardDraft(key) }}
        onSignIn={() => signInAgain(key, userId, { household: { id: household.id, name: household.name }, fields: { bin, account, accountName } })}
      />
    </div>
  )
}
