// @ts-nocheck
'use client'

// Payroll, laid out like Accounting's Vendors page: the photo header with its buttons, KPI cards, then the
// month's sheet in the CRM filter bar and table. Nothing opens in a pop-up: a person's month, Fines & Bonuses,
// Payments and Settings open in place with a Back button. The sheet is worked out live (GET /payroll/runs/:month)
// until it is sent; then it is frozen, the director approves (the salary journal posts to Accounting).
// Payments do not wait for approval.

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import PillSelect from '@/components/ui/PillSelect'
import DataTable from '@/components/ui/DataTable'
import Toast from '@/components/ui/Toast'
import { FilterBar, FilterSep, FilterSearch, FilterCount, ColumnPicker, BackButton } from '@/components/ui/PageChrome'
import { Hero } from '@/components/accounting/scenes'
import { ExportBtn, makePDF, makeXLSX } from '@/components/accounting/shared'
import { get, post, put, errText } from '@/components/accounting/arShared'
import StyledSelect from '@/components/ui/StyledSelect'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { DialogShell, DialogHead } from '@/components/ui/DeleteConfirm'
import {
  F, NAVY, TEAL, P, thisMonth, shortDate, amount, whole, STATUS, EARN, ICON, Icon, monthOptions, yearOptions,
  Card, Kpi, Btn, Chip, inputCss, card, colName, MONEY_INFO,
} from './payrollShared'
import { TransactionsTab } from '@/components/accounting/TransactionsTab'
import { voucherEntry, VoucherView } from '@/components/accounting/GeneralLedgerTab'
import { StaffView } from './PayrollStaff'
import { EntriesView, PaymentsView } from './PayrollTabs'
import { SettingsView } from './PayrollSetup'
import { LoansView, SettlementsView } from './PayrollStatutory'
import { useKept } from '@/lib/drill'

const COLS_KEY = 'payroll:columns'

/** Core management (user, 2026-12-15): Hammad Tariq, Zulqarnain Haider, Muhammad Talha, Awais Hameed */
const CORE_MANAGEMENT = ['M0001', 'M0003', 'M0004', 'M0007']

export default function PayrollPage() {
  const { user } = useAuth()
  const canApprove = user?.role === 'ADMIN' || user?.role === 'DIRECTOR'
  const canSubmit = user?.role !== 'DIRECTOR'   // admin or accountant submits; a director only approves (user, 2026-12-17)
  const [month, setMonth] = useKept('month', '')   // picked on open, below; kept in the address so Back returns to it
  const [sheet, setSheet] = useState(null)
  const [error, setError] = useState('')
  const [items, setItems] = useState([])
  const [view, setView] = useKept<any>('screen', { name: 'sheet' })   // sheet | staff {id} | entries {preset} | payments {preset} | settings
  const [voucher, setVoucher] = useState(null)   // a payment voucher opened from the sheet: { edit } or { view }
  const [toast, setToast] = useState(null)
  const flash = (message, ok = true) => setToast({ message, type: ok ? 'success' : 'error' })

  // Opens on last month until its salary is approved and paid in full, then on this month
  useEffect(() => {
    // General Approval's Open the full sheet links here with ?month=
    const asked = new URLSearchParams(window.location.search).get('month')
    if (/^\d{4}-\d{2}$/.test(asked ?? '')) { setMonth(asked!); return }
    const now = thisMonth(), [y, m] = now.split('-').map(Number)
    const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
    get(`/payroll/runs/${prev}`)
      .then(s => setMonth(s.lines.length && (s.status !== 'approved' || s.lines.some(l => l.balance > 0)) ? prev : now))
      .catch(() => setMonth(now))
  }, [])

  const load = useCallback(() => {
    if (!month) return
    setError('')
    return get(`/payroll/runs/${month}`).then(setSheet).catch(e => setError(errText(e, 'The payroll could not be loaded.')))
  }, [month])
  const loadItems = useCallback(() => get('/payroll/items').then(setItems).catch(() => {}), [])
  useEffect(() => { setSheet(null); load() }, [load])
  useEffect(() => { loadItems() }, [loadItems])

  const back = () => setView({ name: 'sheet' })
  const openVoucher = (id) => voucherEntry(id).then(setVoucher).catch(e => flash(errText(e, 'Could not open the voucher.'), false))
  const departments = useMemo(() => [...new Set((sheet?.lines ?? []).map(l => l.department).filter(Boolean))].sort(), [sheet])
  const common = { sheet, month, flash, onBack: back, onChanged: load }

  return (
    <div className="min-h-screen" style={{ background: P.bgMain }}>
      <div className="px-6 pt-4 pb-6" style={{ fontFamily: F }}>
        {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
        {error && <Card style={{ marginBottom: 12 }}><div style={{ fontSize: 13, color: '#B91C1C' }}>{error}</div></Card>}

        {view.name === 'staff' && sheet && (
          <StaffView {...common} line={sheet.lines.find(l => l.userId === view.id)}
            onAddEntry={id => setView({ name: 'entries', preset: id })} onPay={id => setView({ name: 'payments', preset: [id] })} />
        )}
        {view.name === 'entries' && sheet && <EntriesView {...common} items={items} preset={view.preset} />}
        {view.name === 'payments' && sheet && <PaymentsView {...common} preset={view.preset} />}
        {/* Kept behind an entry opened from them, like the sheet */}
        {(view.name === 'loans' || view.name === 'settlements') && (
          <div style={{ display: voucher?.edit ? 'none' : undefined }}>
            {view.name === 'loans' ? <LoansView flash={flash} onBack={back} onChanged={load} onVoucher={openVoucher} />
              : <SettlementsView canApprove={canApprove} flash={flash} onBack={back} onChanged={load} onVoucher={openVoucher} />}
          </div>
        )}
        {view.name === 'settings' && <SettingsView month={month} items={items} departments={departments} flash={flash} onBack={back} onChanged={() => { loadItems(); load() }} />}

        {view.name === 'sheet' && month && (
          // Opened here, with the sheet kept behind it, so Back returns to the same page and filters (user, 2026-12-18)
          <div style={{ display: voucher?.edit ? 'none' : undefined }}>
            <SheetHome sheet={sheet} month={month} setMonth={setMonth} canApprove={canApprove} canSubmit={canSubmit} departments={departments} flash={flash}
              onSheet={setSheet} onVoucher={openVoucher} go={(name, extra = {}) => setView({ name, ...extra })} />
          </div>
        )}
        {voucher?.edit && <TransactionsTab voucher={voucher.edit} home={false} onClose={() => setVoucher(null)}
          onSaved={() => { setVoucher(null); flash('Saved in Accounting and on payroll.'); load() }} />}
        {voucher?.view && <VoucherView v={voucher.view} onClose={() => setVoucher(null)} />}
      </div>
    </div>
  )
}

// ── The month at a glance ────────────────────────────────────────────────────

function SheetHome({ sheet, month, setMonth, canApprove, canSubmit, departments, flash, onSheet, onVoucher, go }) {
  const [confirm, setConfirm] = useState(null)   // submit
  const [showJournal, setShowJournal] = useState(false)   // the salary journal popup (user, 2026-12-18)
  const base = usePathname().split('/payroll')[0]   // /admin, /director or /manager
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const t = sheet?.totals
  // Under the cards (user, 2026-12-15): QA Dock, and net payable without the core management
  const qaCol = sheet?.columns?.find(c => /^qa\s*dock/i.test(c.name))
  // Every bonus type (Performance, Attendance, Target...); a month sent before the groups is read by name
  const bonusCols = (sheet?.columns ?? []).filter(c => c.kind === 'earning' && (c.category ? c.category === 'bonus' : /bonus/i.test(c.name)))
  const bonusOf = (items) => bonusCols.reduce((s, c) => s + (items?.[c.id] ?? 0), 0)
  const bonusPeople = (sheet?.lines ?? []).filter(l => !l.excluded && bonusOf(l.items) > 0).length
  const coreNet = (sheet?.lines ?? []).filter(l => !l.excluded && CORE_MANAGEMENT.includes(l.userCode)).reduce((s, l) => s + l.net, 0)
  const status = STATUS[sheet?.status] ?? STATUS.draft
  const draft = sheet?.status === 'draft'

  async function act(kind) {
    setBusy(true)
    try {
      const path = { submit: 'submit', approve: 'approve', sendBack: 'send-back', publish: 'publish', unpublish: 'unpublish' }[kind]
      onSheet(await post(`/payroll/runs/${month}/${path}`, kind === 'sendBack' ? { note: note.trim() } : undefined))
      setConfirm(null); setNote('')
      flash({ submit: 'Sent to the director for approval.', approve: 'Approved. The salary journal is posted in Accounting.', sendBack: 'Sent back to the accountant.', publish: 'Published. Everyone sees their pay slip on their Profile.', unpublish: 'Unpublished. The pay slips are hidden from Profiles.' }[kind])
    } catch (e) { flash(errText(e), false) } finally { setBusy(false) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Title a little lower and the banner shorter: less gap above the cards (user, 2026-12-21) */}
      <Hero scene="payroll" height={124}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap', minHeight: 52, marginTop: 24, marginBottom: 10 }}>
          <h1 style={{ margin: 0, fontFamily: "'Faster One', cursive", fontSize: 26, fontWeight: 400, textTransform: 'uppercase', color: TEAL, lineHeight: 1.15 }}>Payroll</h1>
          {/* The month's status as a stamp, like PAID on a payslip (user, 2026-12-19) */}
          {sheet && <span style={{ transform: 'rotate(-7deg)', border: `2.25px solid ${status.tone[0]}`, color: status.tone[0], borderRadius: 7, padding: '1px 11px', fontFamily: "'Rajdhani', sans-serif", fontSize: 18, fontWeight: 700, letterSpacing: '0.16em', lineHeight: 1.3, textTransform: 'uppercase', whiteSpace: 'nowrap', opacity: 0.8 }}>{status.label}</span>}
          <span style={{ marginLeft: 'auto' }}><BackButton clear /></span>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>   {/* one row, never two (user, 2026-12-21) */}
          {draft && canSubmit && <Btn kind="teal" icon={ICON.send} onClick={() => setConfirm('submit')} disabled={!sheet.lines.length}>Submit for approval</Btn>}
          {/* Pay slips reach Profiles only once published, after the month's end, approved or not (user, 2026-12-21) */}
          {sheet?.ended && (
            <Btn kind={sheet.publishedAt ? 'white' : 'teal'} icon={ICON.send} onClick={() => setConfirm(sheet.publishedAt ? 'unpublish' : 'publish')}
              title={sheet.publishedAt ? `Published ${shortDate(sheet.publishedAt)}` : 'Put the pay slips on everyone\'s Profile'}>{sheet.publishedAt ? 'Unpublish' : 'Publish'}</Btn>
          )}
          {/* Approving, sending back and undoing live in Approvals, General Approval (user, 2026-12-17) */}
          {(sheet?.status === 'submitted' || sheet?.status === 'approved') && canApprove && (
            <Link href={`${base}/approvals/general`} style={{ textDecoration: 'none' }}>
              <Btn kind={sheet.status === 'submitted' ? 'green' : 'white'} icon={ICON.check}>{sheet.status === 'submitted' ? 'Review in General Approval' : 'Open in General Approval'}</Btn>
            </Link>
          )}
          {sheet?.status === 'submitted' && <Btn icon={ICON.bank} onClick={() => setShowJournal(true)}>Salary Journal</Btn>}
          <Btn icon={ICON.gift} onClick={() => go('entries')}>Fines & Bonuses</Btn>
          <Btn icon={ICON.cash} onClick={() => go('payments')}>Payments</Btn>
          {/* Phase 7: only once switched on in Settings, Statutory */}
          {sheet?.features?.loans && <Btn icon={ICON.wallet} onClick={() => go('loans')}>Loans</Btn>}
          {sheet?.features?.settlement && <Btn icon={ICON.people} onClick={() => go('settlements')}>Final Settlement</Btn>}
          <Btn icon={ICON.cog} onClick={() => go('settings')}>Settings</Btn>
        </div>
      </Hero>

      {sheet && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
          <Kpi onClick={() => document.getElementById('payroll-sheet-top')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} label="Employees" value={t.employees} tone={[NAVY, '#E8EEF7']}
            note={sheet.lines.length > t.employees ? `${sheet.lines.length - t.employees} left out` : `${sheet.workingDays} working days`} />
          <Kpi onClick={() => document.getElementById('payroll-sheet-top')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} label="Gross salary" value={whole(t.gross)} tone={[TEAL, '#E0F2F4']} note={`Basic ${whole(t.basicForMonth)}`} />
          <Kpi onClick={() => go('entries')} label="Bonus" value={whole(bonusOf(t.items))} tone={['#6D28D9', '#EDE9FE']} note={bonusPeople ? `${bonusPeople} employee${bonusPeople === 1 ? '' : 's'}` : 'No bonus this month'} />
          <Kpi onClick={() => go('entries')} label="Deductions" value={whole(t.deductions)} tone={['#B91C1C', '#FDECEC']} note={`QA Dock ${whole(qaCol ? t.items?.[qaCol.id] ?? 0 : 0)}`} />
          <Kpi onClick={() => document.getElementById('payroll-sheet-top')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} label="Net payable" value={whole(t.net)} tone={['#15803D', '#DCF5E5']} note={`Ex Mgmt ${whole(t.net - coreNet)}`} hint="Net payable without core management (Hammad Tariq, Zulqarnain Haider, Muhammad Talha, Awais Hameed)" />
          <Kpi onClick={() => go('payments')} label="Paid" value={whole(t.paid)} tone={['#B7791F', '#FBF0D6']} note={t.toPay ? `${t.toPay} left, ${whole(t.left)}` : 'Everyone paid'} />
        </div>
      )}

      {confirm && sheet && (
        <section style={{ ...card, padding: '14px 18px', borderLeft: `4px solid ${confirm === 'sendBack' ? '#DC2626' : TEAL}`, display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 260, fontSize: 13, color: '#475569' }}>
            <div style={{ fontWeight: 800, color: NAVY, fontSize: 14, marginBottom: 2 }}>
              {{ submit: `Submit ${sheet.label} for approval?`, approve: `Approve ${sheet.label}?`, sendBack: 'Send it back to the accountant?', publish: `Publish ${sheet.label} pay slips?`, unpublish: `Unpublish ${sheet.label} pay slips?` }[confirm]}
            </div>
            {confirm === 'submit' && `${t.employees} people, net payable ${whole(t.net)}. The figures freeze and go to the director.${sheet.salaryMissing.length ? ` ${sheet.salaryMissing.length} people have no basic salary.` : ''}`}
            {confirm === 'approve' && `Posts the salary journal to Accounting on ${shortDate(sheet.period.to)}: ${whole(t.net)} to Salaries Payable.`}
            {confirm === 'publish' && `Everyone on this payroll sees their ${sheet.label} pay slip on their Profile.`}
            {confirm === 'unpublish' && `The ${sheet.label} pay slips disappear from Profiles until you publish again.`}
            {confirm === 'sendBack' && (
              <input value={note} onChange={e => setNote(e.target.value)} autoFocus placeholder="What needs fixing? For example: check the bonus for the Auto team" style={{ ...inputCss, marginTop: 6 }} maxLength={500} />
            )}
          </div>
          <Btn onClick={() => { setConfirm(null); setNote('') }} disabled={busy}>Cancel</Btn>
          <Btn kind={confirm === 'sendBack' || confirm === 'unpublish' ? 'red' : confirm === 'approve' ? 'green' : 'teal'} disabled={busy || (confirm === 'sendBack' && !note.trim())} onClick={() => act(confirm)}>
            {busy ? 'Working…' : { submit: 'Submit', approve: 'Approve and post', sendBack: 'Send back', publish: 'Publish', unpublish: 'Unpublish' }[confirm]}
          </Btn>
        </section>
      )}

      {sheet && draft && sheet.returnNote && <Strip tone="amber" icon={ICON.undo}><b>Returned for changes:</b> {sheet.returnNote}</Strip>}
      {sheet && draft && sheet.salaryMissing.length > 0 && (
        <Strip tone="amber" icon={ICON.alert}>
          <b>{sheet.salaryMissing.length} {sheet.salaryMissing.length === 1 ? 'person has' : 'people have'} no basic salary:</b>{' '}
          {sheet.salaryMissing.slice(0, 8).map(s => s.name).join(', ')}{sheet.salaryMissing.length > 8 ? ` and ${sheet.salaryMissing.length - 8} more` : ''}. Add it under Users.
        </Strip>
      )}
      {sheet && draft && sheet.taxYearMissing && <Strip tone="amber" icon={ICON.alert}><b>No income tax slabs for tax year {sheet.taxYearMissing} yet:</b> last year&apos;s are used. Add them in Settings, Statutory.</Strip>}
      {sheet?.status === 'submitted' && <Strip tone="teal" icon={ICON.clock}><b>Waiting for the director.</b> Sent{sheet.meta.submittedBy ? ` by ${sheet.meta.submittedBy}` : ''}; the figures are frozen.</Strip>}
      {showJournal && (
        <DialogShell width={1000}>
          <DialogHead color={NAVY} eyebrow="PAYROLL" title="Salary Journal" sub={`${sheet.label}, posts on approval`} onClose={() => setShowJournal(false)} />
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px', background: P.bgMain }}><JournalPreview month={month} /></div>
        </DialogShell>
      )}

      <Sheet sheet={sheet} month={month} setMonth={setMonth} departments={departments} onVoucher={onVoucher} onRow={l => go('staff', { id: l.userId })} />
    </div>
  )
}

function Strip({ tone, icon, children }) {
  const c = tone === 'amber' ? ['#92400E', '#FFFBEB', '#FDE68A'] : ['#0E5F6E', '#ECFEFF', '#A5F3FC']
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '9px 14px', borderRadius: 12, background: c[1], border: `1px solid ${c[2]}`, color: c[0], fontSize: 12.5 }}>
      <Icon d={icon} size={17} /><span>{children}</span>
    </div>
  )
}

// ── The sheet ────────────────────────────────────────────────────────────────

/** Every column of the sheet: key, heading, the value, and whether it is money. */
function sheetColumns(sheet) {
  const earn = sheet.columns.filter(c => c.kind === 'earning'), ded = sheet.columns.filter(c => c.kind === 'deduction')
  const m = (key, label, get, tone = null) => ({ key, label, get, money: true, tone })
  const d = (key, label, get) => ({ key, label, get, days: true })
  const s = (key, label, get) => ({ key, label, get })
  // Built-in columns switched off or deleted in Settings stay off the sheet (months saved before had no switches: all on)
  const on = (k) => (sheet.settings?.columns?.[k] ?? 'on') === 'on'
  const only = (k, col) => (on(k) ? [col] : [])
  const nm = (k, fallback) => colName(sheet.settings, k, fallback)
  return [
    s('code', 'ID', l => l.userCode), s('name', 'Name', l => l.name), s('department', 'Campaign', l => l.department ?? ''), s('designation', 'Designation', l => l.designation ?? ''),
    m('basic', 'Basic Salary', l => l.basic),
    d('working', 'Working Days', l => l.workingDays), d('present', 'Present', l => l.present + l.upcoming), d('leave', 'Paid Leave', l => l.paidLeave),
    d('unpaid', 'Unpaid Leave', l => l.leave - l.paidLeave), d('absent', 'Absent', l => l.absent + l.notEmployed), d('half', 'Half Days', l => l.halfDays ?? 0), d('lateDays', 'Late Days', l => l.lateDays), d('lateMin', 'Late Minutes', l => l.lateMinutes),
    m('bfm', 'Basic for Month', l => l.basicForMonth), m('punct', 'Punctuality', l => l.punctuality), ...only('travelling', m('travel', nm('travelling', 'Travelling'), l => l.travelling)), ...only('other', m('other', nm('other', 'Other Allowance'), l => l.other)),
    ...earn.map(c => m(`i_${c.id}`, c.name, l => l.items[c.id] ?? 0, 'earn')),
    m('gross', 'Gross Salary', l => l.gross, 'bold'),
    ...only('lateDock', m('lateDock', nm('lateDock', 'Late Dock'), l => l.lateDock, 'ded')),
    ...ded.map(c => m(`i_${c.id}`, c.name, l => l.items[c.id] ?? 0, 'ded')),
    m('ded', 'Total Deductions', l => l.deductions, 'ded'),
    m('net', 'Net Payable', l => l.net, 'net'),
    ...only('paid', m('paid', nm('paid', 'Paid'), l => l.paid)), ...only('balance', m('balance', nm('balance', 'Balance'), l => l.balance, 'bold')),
    s('vouchers', 'Payment Vouchers', l => (l.vouchers ?? []).map(v => v.voucherNumber).join(', ')),
    ...only('bank', s('bank', nm('bank', 'Bank'), l => l.bank ?? '')), ...only('accountTitle', s('title', nm('accountTitle', 'Account Title'), l => l.accountTitle ?? '')), ...only('accountNo', s('acc', nm('accountNo', 'Account No'), l => l.accountNo ?? l.iban ?? '')),
    ...sheet.columns.filter(c => c.kind === 'info').map(c => (MONEY_INFO.includes(c.method) ? m : s)(`info_${c.id}`, c.name, l => l.info?.[c.id] ?? '')),
  ]
}

function Sheet({ sheet, month, setMonth, departments, onRow, onVoucher }) {
  const [q, setQ] = useKept('q', '')
  const [dept, setDept] = useKept('dept', '')
  const [desig, setDesig] = useKept('desig', '')
  const [pay, setPay] = useKept('pay', '')   // paid = nothing left to pay, unpaid = a balance left (user, 2026-12-17)
  const [hidden, setHidden] = useState([])   // hidden rather than shown, so a new column appears by itself
  useEffect(() => { try { setHidden(JSON.parse(localStorage.getItem(COLS_KEY) ?? '[]')) } catch { /* private mode */ } }, [])
  const all = useMemo(() => (sheet ? sheetColumns(sheet) : []), [sheet])
  const visible = useMemo(() => all.filter(c => !hidden.includes(c.key)), [all, hidden])
  const setVisible = (keys) => {
    const h = all.map(c => c.key).filter(k => !keys.includes(k))
    setHidden(h); try { localStorage.setItem(COLS_KEY, JSON.stringify(h)) } catch { /* private mode */ }
  }
  const designations = useMemo(() => [...new Set((sheet?.lines ?? []).map(l => l.designation).filter(Boolean))].sort(), [sheet])
  const rows = useMemo(() => (sheet?.lines ?? []).filter(l => (!dept || l.department === dept) && (!desig || l.designation === desig)
    && (!pay || (pay === 'unpaid') === (l.balance > 0.005))
    && (!q || `${l.name} ${l.userCode} ${l.accountTitle ?? ''}`.toLowerCase().includes(q.toLowerCase()))), [sheet, q, dept, desig, pay])

  // Each column as wide as its longest value or its heading, so the sheet reads like a spreadsheet
  const columns = useMemo(() => {
    const fit = (c) => {
      const longest = rows.reduce((w, l) => Math.max(w, String(c.money ? amount(c.get(l)) : c.get(l)).length), 0)
      return Math.min(c.key === 'name' || c.key === 'vouchers' ? 380 : 260, Math.max(56, Math.round(c.label.length * 7.4 + 30), Math.round(longest * 7.3 + 30)))
    }
    const tone = { earn: '#166534', ded: '#B91C1C', net: '#0E5F6E' }
    return [
      { key: 'n', label: '#', width: 46, render: (_, i) => i + 1 },
      ...visible.map(c => ({
        key: c.key, label: c.label, width: fit(c), align: c.money ? 'right' : c.days ? 'center' : 'left',
        cellStyle: { fontWeight: c.tone === 'bold' || c.tone === 'net' || c.key === 'name' ? 800 : c.money || c.days ? 600 : 500, color: tone[c.tone] ?? (c.key === 'name' ? NAVY : '#1a1a1a'), background: c.tone === 'net' ? '#F0FAFB' : undefined },
        render: l => c.key === 'vouchers' ? <span title={c.get(l)}>{(l.vouchers ?? []).map((v, i) => <span key={v.id}>{i > 0 && ', '}<button type="button" onClick={e => { e.stopPropagation(); onVoucher(v.id) }} style={{ border: 'none', background: 'none', padding: 0, font: 'inherit', cursor: 'pointer', color: '#0E5F6E', fontWeight: 700, textDecoration: 'underline' }}>{v.voucherNumber}</button></span>)}</span>
          : c.key === 'name' && l.excluded ? <span>{l.name} <Chip>{l.held ? 'Arrears next month' : 'Left out'}</Chip></span> : c.money ? amount(c.get(l)) : c.get(l),
      })),
    ]
  }, [visible, rows])

  const counted = rows.filter(l => !l.excluded)
  const foot = { padding: '8px 12px', fontSize: 12, fontWeight: 800, color: '#0E5F6E', borderTop: `2px solid ${TEAL}`, background: '#E0F2F4', whiteSpace: 'nowrap', position: 'sticky', bottom: 0 }

  return (
    <div id="payroll-sheet-top">
      <FilterBar style={{ marginBottom: 8 }}>
        <PillSelect value={month.slice(5)} onChange={v => setMonth(`${month.slice(0, 4)}-${v}`)} options={monthOptions} minWidth={120} />
        <PillSelect value={month.slice(0, 4)} onChange={v => setMonth(`${v}-${month.slice(5)}`)} options={yearOptions(month)} minWidth={84} />
        <FilterSep />
        <FilterSearch value={q} onChange={setQ} placeholder="Name, ID or account title" width={220} />
        <PillSelect value={dept} onChange={setDept} minWidth={150} options={[{ value: '', label: 'All campaigns' }, ...departments.map(d => ({ value: d, label: d }))]} />
        <PillSelect value={desig} onChange={setDesig} minWidth={150} options={[{ value: '', label: 'All designations' }, ...designations.map(d => ({ value: d, label: d }))]} />
        <PillSelect label="Status" value={pay} onChange={setPay} minWidth={120} searchable={false} options={[{ value: '', label: 'All' }, { value: 'paid', label: 'Paid' }, { value: 'unpaid', label: 'Unpaid' }]} />
        {sheet && <ColumnPicker columns={all.map(c => ({ key: c.key, label: c.label }))} visible={visible.map(c => c.key)} onChange={setVisible} />}
        {sheet && (() => {
          const save = (pdf) => exportSheet(pdf, sheet, visible, rows, [dept, desig, pay && (pay === 'paid' ? 'Paid' : 'Unpaid'), q && `"${q}"`].filter(Boolean).join(', '))
          return <ExportBtn onPDF={() => save(true)} onXLSX={() => save(false)} disabled={!rows.length} />
        })()}
        {sheet && <FilterCount>{rows.length} {rows.length === 1 ? 'person' : 'people'}</FilterCount>}
      </FilterBar>
      <DataTable id="payroll-sheet" columns={columns} rows={rows} loading={!sheet} rowKey={l => l.userId} onRowClick={onRow} stickyHeader
        rowStyle={l => (l.excluded ? { opacity: 0.45 } : undefined)}
        containerStyle={{ maxHeight: '70vh', overflow: 'auto' }}
        emptyText={sheet?.lines.length ? 'Nobody matches the filters.' : 'No staff for this month.'}
        footer={rows.length > 0 && (
          <tfoot>
            <tr>
              {columns.map((c, i) => {
                const col = visible[i - 1]
                return <td key={c.key} style={{ ...foot, textAlign: col?.money ? 'right' : col?.days ? 'center' : 'left' }}>
                  {i === 1 ? 'TOTAL' : col?.money ? amount(counted.reduce((s, l) => s + (col.get(l) || 0), 0)) : ''}
                </td>
              })}
            </tr>
          </tfoot>
        )} />
    </div>
  )
}

/** The sheet as it is on screen: only the people the filters show and the columns picked. */
function exportSheet(pdf, sheet, cols, shown, filters) {
  const lines = shown.filter(l => !l.excluded), rupees = pdf ? amount : (v) => Math.round(Number(v || 0))
  const title = `Payroll ${sheet.label}`, subtitle = `${shortDate(sheet.period.from)} to ${shortDate(sheet.period.to)}, ${sheet.workingDays} working days, ${STATUS[sheet.status]?.label ?? sheet.status}${filters ? `, filtered: ${filters}` : ''}`
  const body = lines.map((l, i) => [i + 1, ...cols.map(c => (c.money ? rupees(c.get(l)) : c.get(l)))])
  const footerRow = ['', ...cols.map((c, i) => (i === 0 && !c.money ? 'TOTAL' : c.money ? rupees(lines.reduce((s, l) => s + (c.get(l) || 0), 0)) : ''))]
  return pdf
    ? makePDF({ title, subtitle, orientation: 'landscape', wide: true, cols: [{ label: '#' }, ...cols.map(c => ({ label: c.label, right: c.money, center: c.days }))], body, footerRow })
    : makeXLSX({
      filename: `${title}.xlsx`, sheetName: sheet.label, title, subtitle, headers: ['#', ...cols.map(c => c.label)], rows: body, footerRow,
      moneyCols: cols.flatMap((c, i) => (c.money ? [i + 1] : [])),
      colWidths: [5, ...cols.map(c => (['name', 'title', 'acc'].includes(c.key) ? 26 : c.key === 'code' ? 9 : 14))],
    })
}

/** The salary journal approval will post (user, 2026-12-17), so the director sees the ledgers before approving. */
/**
 * The salary journal approval posts (user, 2026-12-18), editable while the month waits for approval: ledgers,
 * amounts, descriptions and extra lines (right-click a line to remove it). The salary expense lines keep the
 * sheet's account and amount; only their description changes. Saved only when debit and credit balance.
 */
export function JournalPreview({ month, onDirty = null }) {
  const [j, setJ] = useState(null)
  const [rows, setRows] = useState([])
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const [accounts, setAccounts] = useState([])
  const menu = useRowMenu()
  const load = d => { setJ(d); setRows(d.lines.map(l => ({ ...l, debit: l.debit ? String(l.debit) : '', credit: l.credit ? String(l.credit) : '' }))) }
  useEffect(() => { get(`/payroll/runs/${month}/journal`).then(load).catch(e => setErr(errText(e))) }, [month])
  useEffect(() => { get('/accounting/accounts', { postingOnly: 1, active: 1 }).then(l => setAccounts(l ?? [])).catch(() => {}) }, [])
  const pick = l => [l.accountId ?? '', (l.description ?? '').trim(), Number(l.debit) || 0, Number(l.credit) || 0]
  const dirty = !!j && JSON.stringify(rows.map(pick)) !== JSON.stringify(j.lines.map(pick))
  useEffect(() => { onDirty?.(dirty) }, [dirty]) // eslint-disable-line
  const set = (i, patch) => setRows(rs => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  const sum = side => rows.reduce((t, l) => t + (Number(l[side]) || 0), 0)
  const diff = Math.round((sum('debit') - sum('credit')) * 100) / 100
  async function save(body) {
    setSaving(true)
    try { load(await put(`/payroll/runs/${month}/journal`, body)); setErr('') } catch (e) { setErr(errText(e)) } finally { setSaving(false) }
  }
  const fmt = v => Math.round(Number(v || 0)).toLocaleString('en-US')   // whole rupees
  const th = { padding: '9px 12px', fontSize: 10.5, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#64748B', background: '#F3F6F9', textAlign: 'center' }
  const td = { padding: '7px 10px', fontSize: 13, color: NAVY, borderTop: '1px solid #EEF2F6' }
  const num = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600, whiteSpace: 'nowrap' }
  const box = { ...inputCss, height: 34, fontSize: 13 }
  if (!j) return err ? <Strip tone="amber" icon={ICON.alert}>{err}</Strip> : null
  const options = accounts.map(a => ({ value: a.id, label: a.accountName }))
  return (
    <section style={{ ...card, padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '10px 16px', fontSize: 12, color: '#64748B', borderBottom: '1px solid #EEF2F6' }}>
        Posts to Accounting{j.date ? ` on ${shortDate(j.date)}` : ''}. Change any line except the salary expense amounts and accounts. Right-click a line to remove it.
      </div>
      {err && <div style={{ padding: '8px 16px', fontSize: 12.5, color: '#B91C1C', background: '#FEF2F2' }}>{err}</div>}
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr>
          <th style={{ ...th, width: 40 }}>#</th><th style={{ ...th, width: 105 }}>Code</th><th style={{ ...th, width: 240 }}>Account</th><th style={th}>Description</th>
          <th style={{ ...th, width: 140 }}>Debit</th><th style={{ ...th, width: 140 }}>Credit</th>
        </tr></thead>
        <tbody>
          {rows.map((l, i) => (
            <tr key={l.key} onContextMenu={l.locked ? undefined : e => menu.open(e, i)} style={l.locked ? undefined : { cursor: 'context-menu' }}>
              <td style={{ ...td, textAlign: 'center', color: '#94A3B8' }}>{i + 1}</td>
              <td style={{ ...td, textAlign: 'center', fontVariantNumeric: 'tabular-nums', color: '#475569' }}>{accounts.find(a => a.id === l.accountId)?.accountCode ?? l.accountCode ?? ''}</td>
              <td style={{ ...td, fontWeight: 700 }}>
                {l.locked
                  ? <span title="Salary expense: change it in Payroll Settings" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{l.accountName}<span style={{ color: '#94A3B8' }}><Icon d={ICON.lock} size={13} /></span></span>
                  : <StyledSelect slim value={l.accountId} onChange={v => set(i, { accountId: v })} options={options.length ? options : [{ value: l.accountId, label: l.accountName }]} placeholder="Type to search an account" />}
              </td>
              <td style={td}><input value={l.description ?? ''} maxLength={200} onChange={e => set(i, { description: e.target.value })} style={box} /></td>
              {['debit', 'credit'].map(side => (
                <td key={side} style={num}>
                  {l.locked ? fmt(l[side])
                    : <MoneyInput whole value={l[side]} placeholder="0" onChange={v => set(i, { [side]: v, ...(Number(v) ? { [side === 'debit' ? 'credit' : 'debit']: '' } : {}) })} style={{ ...box, textAlign: 'right', fontWeight: 600 }} />}
                </td>
              ))}
            </tr>
          ))}
          <tr style={{ background: '#F8FAFC' }}>
            <td style={td} /><td style={{ ...td, fontWeight: 800 }} colSpan={3}>Total{diff ? <span style={{ marginLeft: 10, fontSize: 12, fontWeight: 700, color: '#B91C1C' }}>Out of balance by {fmt(Math.abs(diff))}</span> : null}</td>
            <td style={{ ...num, fontWeight: 800 }}>{fmt(sum('debit'))}</td><td style={{ ...num, fontWeight: 800 }}>{fmt(sum('credit'))}</td>
          </tr>
        </tbody>
      </table>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderTop: '1px solid #EEF2F6', flexWrap: 'wrap' }}>
        <Btn icon={ICON.plus} style={{ padding: '6px 12px' }} onClick={() => setRows(rs => [...rs, { key: `new-${Date.now()}`, locked: false, accountId: '', accountName: '', description: '', debit: '', credit: '' }])}>Add line</Btn>
        <span style={{ flex: 1 }} />
        {dirty && <Btn style={{ padding: '6px 12px' }} disabled={saving} onClick={() => load(j)}>Discard changes</Btn>}
        {!dirty && j.edited && <Btn style={{ padding: '6px 12px' }} disabled={saving} onClick={() => save({ reset: true })}>Back to the sheet's journal</Btn>}
        <Btn kind="teal" icon={ICON.check} style={{ padding: '6px 12px' }} disabled={!dirty || !!diff || saving}
          title={diff ? 'Debit and credit must be equal' : undefined}
          onClick={() => save({ lines: rows.map(r => ({ key: r.key, accountId: r.accountId, description: r.description, debit: Number(r.debit) || 0, credit: Number(r.credit) || 0 })) })}>
          {saving ? 'Saving…' : 'Save journal'}
        </Btn>
      </div>
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[{ label: 'Remove line', tone: 'danger', onClick: (at => () => setRows(rs => rs.filter((_, k) => k !== at)))(menu.menu.row) }]} />}
    </section>
  )
}
