// @ts-nocheck
'use client'

// Payroll: one screen per month, in the Accounting module's look. The sheet is worked out live from
// attendance, profiles, columns and entries (GET /payroll/runs/:month) until the accountant sends it;
// then it is frozen, the director approves (the salary journal posts to Accounting) and salaries are paid.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { P } from '@/lib/palette'
import PillSelect from '@/components/ui/PillSelect'
import DataTable from '@/components/ui/DataTable'
import { Hero } from '@/components/accounting/scenes'
import { makeXLSX } from '@/components/accounting/shared'
import { get, post, put, del, errText } from '@/components/accounting/arShared'
import {
  F, NAVY, TEAL, MONTHS, monthLabel, thisMonth, shortDate, amount, whole, STATUS, EARN, DEDUCT, ICON, Icon,
  Card, Kpi, Btn, Chip, Switch, Toast, Modal,
} from './payrollShared'
import { EntriesTab, PaymentsTab } from './PayrollTabs'
import { ColumnsTab, RulesTab } from './PayrollSetup'

const SECTIONS = [
  ['sheet', 'Payroll Sheet', ICON.sheet, `linear-gradient(135deg, ${P.navyGr} 0%, ${P.tealDk} 100%)`],
  ['entries', 'Fines & Bonuses', ICON.gift, `linear-gradient(135deg, #7B3F00 0%, ${P.gold} 100%)`],
  ['payments', 'Payments', ICON.pay, `linear-gradient(135deg, ${P.tealDk} 0%, ${P.tealGr} 100%)`],
  ['columns', 'Columns', ICON.columns, 'linear-gradient(135deg, #1565C0 0%, #1E88E5 100%)'],
  ['rules', 'Rules', ICON.rules, 'linear-gradient(135deg, #6A1B9A 0%, #AB47BC 100%)'],
]
const blank = (v) => (v ? amount(v) : '')

export default function PayrollPage() {
  const { user } = useAuth()
  const canApprove = user?.role === 'ADMIN' || user?.role === 'DIRECTOR'
  const [month, setMonth] = useState(thisMonth)
  const [sheet, setSheet] = useState(null)
  const [error, setError] = useState('')
  const [items, setItems] = useState([])
  const [tab, setTab] = useState('sheet')
  const [open, setOpen] = useState(null)          // userId of the row shown in the drawer
  const [preset, setPreset] = useState(null)      // employee picked for a new fine or bonus
  const [dialog, setDialog] = useState(null)      // 'submit' | 'approve' | 'sendBack'
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState(null)
  const flash = (msg, ok = true) => { setToast({ msg, ok }); setTimeout(() => setToast(null), 3500) }

  const load = useCallback(() => {
    setError('')
    return get(`/payroll/runs/${month}`).then(setSheet).catch(e => setError(errText(e, 'The payroll could not be loaded.')))
  }, [month])
  const loadItems = useCallback(() => get('/payroll/items').then(setItems).catch(() => {}), [])
  useEffect(() => { setSheet(null); load() }, [load])
  useEffect(() => { loadItems() }, [loadItems])

  const draft = sheet?.status === 'draft'
  const departments = useMemo(() => [...new Set((sheet?.lines ?? []).map(l => l.department).filter(Boolean))].sort(), [sheet])

  async function act(kind, body) {
    setBusy(true)
    try {
      const path = { submit: 'submit', approve: 'approve', sendBack: 'send-back' }[kind]
      setSheet(await post(`/payroll/runs/${month}/${path}`, body))
      setDialog(null)
      flash({ submit: 'Sent to the director for approval.', approve: 'Approved. The salary journal is posted in Accounting.', sendBack: 'Sent back to the accountant.' }[kind])
    } catch (e) { flash(errText(e), false) } finally { setBusy(false) }
  }

  const year = Number(month.slice(0, 4)), now = Number(thisMonth().slice(0, 4))
  const years = Array.from({ length: Math.max(now + 1, year) - 2026 + 1 }, (_, i) => String(2026 + i))
  const t = sheet?.totals
  const status = STATUS[sheet?.status] ?? STATUS.draft

  return (
    <div className="min-h-screen" style={{ background: P.bg }}>
      <div className="px-6 pt-4 pb-6" style={{ display: 'flex', flexDirection: 'column', gap: 16, fontFamily: F }}>
        <Toast toast={toast} />

        {/* ── Header on the payroll desk photo ── */}
        <Hero scene="payroll" height={250}>
          <h1 style={{ margin: 0, fontFamily: "'Faster One', cursive", fontSize: 29, fontWeight: 400, textTransform: 'uppercase', color: TEAL, lineHeight: 1.15 }}>Payroll</h1>
          <p style={{ margin: '2px 0 0', fontSize: 12, color: P.muted }}>
            {sheet ? `${sheet.label}: ${shortDate(sheet.period.from)} to ${shortDate(sheet.period.to)}, ${sheet.workingDays} working days` : 'Loading…'}
          </p>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: '12px 0 12px' }}>
            <PillSelect value={month.slice(5)} onChange={v => setMonth(`${month.slice(0, 4)}-${v}`)} minWidth={130}
              options={MONTHS.map((m, i) => ({ value: String(i + 1).padStart(2, '0'), label: m }))} />
            <PillSelect value={String(year)} onChange={v => setMonth(`${v}-${month.slice(5)}`)} minWidth={90} options={years.map(y => ({ value: y, label: y }))} />
            {sheet && <Chip tone={status.tone}>{status.label}</Chip>}
            {sheet?.status === 'approved' && <Chip tone={t.toPay ? ['#92400E', '#FEF3C7'] : EARN}>{t.toPay ? `Paid ${t.paidCount} of ${t.paidCount + t.toPay}` : 'All paid'}</Chip>}
            {sheet?.meta?.journal && <Chip tone={['#0E5F6E', '#E0F2F4']} title="Salary journal in Accounting">{sheet.meta.journal.voucherNumber}</Chip>}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
            {draft && <Btn icon={ICON.check} onClick={() => setDialog('submit')} disabled={!sheet?.lines.length}>Submit for approval</Btn>}
            {sheet?.status === 'submitted' && canApprove && <>
              <Btn icon={ICON.check} color="linear-gradient(135deg, #15803D 0%, #16A34A 100%)" onClick={() => setDialog('approve')}>Approve and post</Btn>
              <Btn kind="danger" onClick={() => setDialog('sendBack')}>Send back</Btn>
            </>}
            {sheet?.status === 'approved' && t.toPay > 0 && <Btn icon={ICON.pay} onClick={() => setTab('payments')}>Pay salaries</Btn>}
            {sheet && <Btn kind="secondary" icon={ICON.download} onClick={() => exportSheet(sheet)} disabled={!sheet.lines.length}>Export Excel</Btn>}
          </div>

          <div className="flex flex-wrap gap-2.5" style={{ maxWidth: 640 }}>
            {SECTIONS.map(([key, label, icon, grad]) => (
              <button key={key} onClick={() => setTab(key)} className="flex items-center gap-2 px-4 py-2 rounded-full font-semibold text-xs transition-all"
                style={{ background: grad, color: '#fff', letterSpacing: '0.02em', border: 'none', cursor: 'pointer', boxShadow: tab === key ? `0 0 0 3px #fff, 0 0 0 5px ${P.gold}` : '0 1px 4px rgba(0,0,0,0.18)', opacity: tab === key ? 1 : 0.88 }}>
                <Icon d={icon} size={15} />{label}
              </button>
            ))}
          </div>
        </Hero>

        {error && <Card><div style={{ fontSize: 13, color: '#B91C1C' }}>{error}</div></Card>}
        {!sheet && !error && <Card><div style={{ fontSize: 13, color: '#94A3B8' }}>Working out the payroll…</div></Card>}

        {sheet && (tab === 'sheet' || tab === 'payments') && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>
            <Kpi label="Employees" value={t.employees} icon={ICON.people} tone={[NAVY, '#E8EEF7']}
              note={sheet.lines.length > t.employees ? `${sheet.lines.length - t.employees} left out this month` : `${sheet.workingDays} working days`} />
            <Kpi label="Gross salary" value={whole(t.gross)} icon={ICON.wallet} tone={[TEAL, '#E0F2F4']} note={`Basic ${whole(t.basicForMonth)}`} />
            <Kpi label="Deductions" value={whole(t.deductions)} icon={ICON.minus} tone={['#B91C1C', '#FEE2E2']} note={t.lateDock ? `Late coming ${whole(t.lateDock)}` : 'No late deductions'} />
            <Kpi label="Net payable" value={whole(t.net)} icon={ICON.check} tone={['#166534', '#DCFCE7']}
              note={sheet.status === 'approved' ? `Paid ${whole(t.paid)}` : sheet.status === 'submitted' ? 'Waiting for the director' : 'Draft, updates live'} />
          </div>
        )}

        {sheet && tab === 'sheet' && <>
          {draft && sheet.returnNote && (
            <Banner tone="amber" title="Sent back by the director">{sheet.returnNote}</Banner>
          )}
          {draft && sheet.salaryMissing.length > 0 && (
            <Banner tone="amber" title={`${sheet.salaryMissing.length} ${sheet.salaryMissing.length === 1 ? 'person has' : 'people have'} no basic salary in their profile`}>
              {sheet.salaryMissing.slice(0, 12).map(s => s.name).join(', ')}{sheet.salaryMissing.length > 12 ? ` and ${sheet.salaryMissing.length - 12} more` : ''}.
              {' '}Add it under Users, or leave them out of this month from their row.
            </Banner>
          )}
          {sheet.status === 'submitted' && (
            <Banner tone="teal" title={`Sent for approval${sheet.meta.submittedBy ? ` by ${sheet.meta.submittedBy}` : ''}`}>
              The figures are frozen. {canApprove ? 'Approve to post the salary journal, or send it back with a reason.' : 'The director will approve it or send it back.'}
            </Banner>
          )}
          <SheetTable sheet={sheet} departments={departments} onRow={l => setOpen(l.userId)} />
        </>}

        {sheet && tab === 'entries' && (
          <EntriesTab month={month} lines={sheet.lines} items={items} preset={preset} onPresetUsed={() => setPreset(null)}
            onChanged={m => { if (m === month) load() }} flash={flash} />
        )}
        {sheet && tab === 'payments' && <PaymentsTab sheet={sheet} month={month} onChanged={load} flash={flash} />}
        {tab === 'columns' && <ColumnsTab items={items} departments={departments} onChanged={() => { loadItems(); load() }} flash={flash} />}
        {tab === 'rules' && <RulesTab month={month} onSaved={load} flash={flash} />}
      </div>

      {open && sheet && (
        <StaffDrawer line={sheet.lines.find(l => l.userId === open)} sheet={sheet} month={month} draft={draft}
          onClose={() => setOpen(null)} onChanged={load} flash={flash}
          onAddEntry={id => { setPreset(id); setOpen(null); setTab('entries') }} />
      )}

      {dialog === 'submit' && (
        <Modal title={`Submit ${sheet.label} for approval`} onClose={() => setDialog(null)}>
          <p style={{ margin: '0 0 12px', fontSize: 13, color: '#475569' }}>The figures are frozen and sent to the director. Fines, bonuses and rule changes stop applying to this month unless the director sends it back.</p>
          <Summary sheet={sheet} />
          {sheet.salaryMissing.length > 0 && <p style={{ fontSize: 12, color: '#B45309', fontWeight: 700 }}>{sheet.salaryMissing.length} people have no basic salary and will be paid nothing.</p>}
          <DialogButtons onCancel={() => setDialog(null)} onOk={() => act('submit')} busy={busy} label="Submit" />
        </Modal>
      )}
      {dialog === 'approve' && (
        <Modal title={`Approve ${sheet.label}`} onClose={() => setDialog(null)}>
          <p style={{ margin: '0 0 12px', fontSize: 13, color: '#475569' }}>The salary journal posts to Accounting on {shortDate(sheet.period.to)}: salary expense against Salaries Payable. Salaries can be paid after this.</p>
          <Summary sheet={sheet} />
          <DialogButtons onCancel={() => setDialog(null)} onOk={() => act('approve')} busy={busy} label="Approve and post" />
        </Modal>
      )}
      {dialog === 'sendBack' && <SendBack onCancel={() => setDialog(null)} onOk={note => act('sendBack', { note })} busy={busy} />}
    </div>
  )
}

function Banner({ tone, title, children }) {
  const c = tone === 'amber' ? ['#92400E', '#FFFBEB', '#FDE68A'] : ['#0E5F6E', '#ECFEFF', '#A5F3FC']
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: '12px 16px', borderRadius: 12, background: c[1], border: `1px solid ${c[2]}`, color: c[0], fontSize: 12.5 }}>
      <Icon d={tone === 'amber' ? ICON.alert : ICON.clock} size={20} />
      <div><div style={{ fontWeight: 800, marginBottom: 2 }}>{title}</div><div style={{ color: '#475569' }}>{children}</div></div>
    </div>
  )
}

function Summary({ sheet }) {
  const t = sheet.totals
  return (
    <div style={{ background: '#F8FAFC', border: `1px solid ${P.border}`, borderRadius: 10, padding: '6px 14px', marginBottom: 12 }}>
      {[['Employees', t.employees], ['Gross salary', whole(t.gross)], ['Deductions', whole(t.deductions)], ['Net payable', whole(t.net)]].map(([k, v], i) => (
        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', fontSize: 13, borderTop: i ? `1px solid ${P.border}` : 'none', fontWeight: i === 3 ? 800 : 600, color: NAVY }}><span>{k}</span><span>{v}</span></div>
      ))}
    </div>
  )
}

function DialogButtons({ onCancel, onOk, busy, label, disabled = false }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
      <Btn kind="secondary" onClick={onCancel} disabled={busy}>Cancel</Btn>
      <Btn onClick={onOk} disabled={busy || disabled}>{busy ? 'Working…' : label}</Btn>
    </div>
  )
}

function SendBack({ onCancel, onOk, busy }) {
  const [note, setNote] = useState('')
  return (
    <Modal title="Send back to the accountant" onClose={onCancel}>
      <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: NAVY, marginBottom: 6 }}>What needs fixing?</label>
      <textarea value={note} onChange={e => setNote(e.target.value)} rows={4} autoFocus placeholder="For example: check the bonus for the sales team"
        style={{ width: '100%', padding: 10, borderRadius: 9, border: '1.5px solid #CBD5E1', fontSize: 13, fontFamily: F, resize: 'vertical', boxSizing: 'border-box' }} />
      <DialogButtons onCancel={onCancel} onOk={() => onOk(note.trim())} busy={busy} label="Send back" disabled={!note.trim()} />
    </Modal>
  )
}

// ── The sheet ────────────────────────────────────────────────────────────────

function SheetTable({ sheet, departments, onRow }) {
  const [q, setQ] = useState('')
  const [dept, setDept] = useState('')
  const earn = sheet.columns.filter(c => c.kind === 'earning'), ded = sheet.columns.filter(c => c.kind === 'deduction')
  const approved = sheet.status === 'approved'
  const rows = sheet.lines.filter(l => (!dept || l.department === dept) && (!q || `${l.name} ${l.userCode}`.toLowerCase().includes(q.toLowerCase())))
  const num = (key, label, get, opts = {}) => ({
    key, label, width: opts.width ?? 96, align: 'right',
    cellStyle: { fontWeight: opts.bold ? 800 : 600, color: opts.color ?? NAVY, background: opts.bg },
    render: l => (opts.always ? amount(get(l)) : blank(get(l))),
  })
  const sumOf = (get) => rows.filter(l => !l.excluded).reduce((s, l) => s + (get(l) || 0), 0)
  const columns = [
    { key: 'n', label: '#', width: 44, render: (_, i) => i + 1 },
    { key: 'name', label: 'Name', width: 180, render: l => (
      <div style={{ lineHeight: 1.25 }}>
        <div style={{ fontWeight: 700, color: NAVY }}>{l.name}{l.excluded && <span style={{ marginLeft: 6 }}><Chip>Left out</Chip></span>}</div>
        <div style={{ fontSize: 11, color: '#94A3B8' }}>{l.userCode}{l.extraPaidLeaves ? `, ${l.extraPaidLeaves} extra paid leave${l.extraPaidLeaves > 1 ? 's' : ''}` : ''}</div>
      </div>
    ) },
    { key: 'department', label: 'Campaign', width: 110, render: l => l.department ?? '' },
    { key: 'designation', label: 'Designation', width: 115, render: l => l.designation ?? '' },
    num('basic', 'Basic Salary', l => l.basic, { always: true }),
    { key: 'days', label: 'Present', width: 78, align: 'center', render: l => <span title={`${l.paidDays} paid days of ${l.workingDays}`} style={{ fontWeight: 700, color: NAVY }}>{l.present + l.upcoming}<span style={{ color: '#94A3B8', fontWeight: 600 }}> / {l.workingDays}</span></span> },
    { key: 'leave', label: 'Leave', width: 70, align: 'center', render: l => l.leave ? <span title={`${l.paidLeave} paid`}>{l.leave}{l.paidLeave < l.leave ? <span style={{ color: '#B91C1C' }}> ({l.leave - l.paidLeave} unpaid)</span> : ''}</span> : '' },
    { key: 'absent', label: 'Absent', width: 70, align: 'center', cellStyle: { color: '#B91C1C', fontWeight: 700 }, render: l => (l.absent + l.notEmployed) || '' },
    { key: 'late', label: 'Late', width: 80, align: 'center', render: l => l.lateDays ? <span>{l.lateDays}<span style={{ fontSize: 10.5, color: '#94A3B8' }}> ({l.lateMinutes}m)</span></span> : '' },
    num('bfm', 'Basic for Month', l => l.basicForMonth, { always: true, width: 110 }),
    num('punct', 'Punctuality', l => l.punctuality),
    num('allow', 'Allowances', l => l.travelling + l.other),
    ...earn.map(c => num(`i_${c.id}`, c.name, l => l.items[c.id], { color: '#166534' })),
    num('gross', 'Gross Salary', l => l.gross, { always: true, bold: true, width: 110 }),
    num('lateDock', 'Late Dock', l => l.lateDock, { color: '#B91C1C' }),
    ...ded.map(c => num(`i_${c.id}`, c.name, l => l.items[c.id], { color: '#B91C1C' })),
    num('ded', 'Deductions', l => l.deductions, { color: '#B91C1C', bold: true }),
    num('net', 'Net Payable', l => l.net, { always: true, bold: true, width: 115, color: '#0E5F6E', bg: '#F0FAFB' }),
    ...(approved ? [{ key: 'paid', label: 'Paid', width: 80, align: 'center', render: l => l.excluded ? '' : l.paymentId ? <Chip tone={EARN}>Paid</Chip> : <Chip>Unpaid</Chip> }] : []),
    { key: 'bank', label: 'Bank', width: 120, render: l => l.bank ?? '' },
    { key: 'title', label: 'Account Title', width: 150, render: l => l.accountTitle ?? '' },
    { key: 'acc', label: 'Account No', width: 170, render: l => l.accountNo ?? l.iban ?? '' },
  ]
  const foot = { padding: '9px 10px', fontSize: 12, fontWeight: 800, color: P.tealDk, borderTop: `2px solid ${P.tealGr}`, textAlign: 'right', background: '#E0F2F4' }
  const totalCells = {
    basic: sumOf(l => l.basic), bfm: sumOf(l => l.basicForMonth), punct: sumOf(l => l.punctuality), allow: sumOf(l => l.travelling + l.other),
    gross: sumOf(l => l.gross), lateDock: sumOf(l => l.lateDock), ded: sumOf(l => l.deductions), net: sumOf(l => l.net),
    ...Object.fromEntries(sheet.columns.map(c => [`i_${c.id}`, sumOf(l => l.items[c.id])])),
  }

  return (
    <Card pad={0} style={{ overflow: 'hidden' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '12px 14px', borderBottom: `1px solid ${P.border}` }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name or ID"
          style={{ height: 34, width: 240, padding: '0 12px', borderRadius: 99, border: `1.5px solid #CBD5E1`, fontSize: 12.5, fontFamily: F, outline: 'none' }} />
        <PillSelect value={dept} onChange={setDept} minWidth={170} options={[{ value: '', label: 'All campaigns' }, ...departments.map(d => ({ value: d, label: d }))]} />
        <span style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>{rows.length} of {sheet.lines.length} people. Click a row for the full breakdown.</span>
      </div>
      <DataTable id="payroll-sheet" columns={columns} rows={rows} rowKey={l => l.userId} onRowClick={onRow} stickyHeader
        rowStyle={l => (l.excluded ? { opacity: 0.45 } : { cursor: 'pointer' })}
        containerStyle={{ border: 'none', borderRadius: 0, maxHeight: '68vh' }}
        emptyText="Nobody matches."
        footer={rows.length > 0 && (
          <tfoot>
            <tr>
              {columns.map((c, i) => (
                <td key={c.key} style={{ ...foot, textAlign: i === 1 ? 'left' : 'right', position: 'sticky', bottom: 0 }}>
                  {i === 1 ? 'TOTAL' : totalCells[c.key] != null ? amount(totalCells[c.key]) : ''}
                </td>
              ))}
            </tr>
          </tfoot>
        )} />
    </Card>
  )
}

function exportSheet(sheet) {
  const earn = sheet.columns.filter(c => c.kind === 'earning'), ded = sheet.columns.filter(c => c.kind === 'deduction')
  const headers = ['#', 'ID', 'Name', 'Campaign', 'Designation', 'Basic Salary', 'Working Days', 'Present', 'Paid Leave', 'Unpaid Leave', 'Absent', 'Late Days', 'Late Minutes',
    'Basic for Month', 'Punctuality', 'Travelling', 'Other Allowance', ...earn.map(c => c.name), 'Gross Salary', 'Late Dock', ...ded.map(c => c.name), 'Total Deductions', 'Net Payable',
    'Bank', 'Account Title', 'Account No', 'IBAN']
  const lines = sheet.lines.filter(l => !l.excluded)
  const r = (v) => Math.round(Number(v || 0))
  const rows = lines.map((l, i) => [i + 1, l.userCode, l.name, l.department ?? '', l.designation ?? '', r(l.basic), l.workingDays, l.present + l.upcoming, l.paidLeave, l.leave - l.paidLeave,
    l.absent + l.notEmployed, l.lateDays, l.lateMinutes, r(l.basicForMonth), r(l.punctuality), r(l.travelling), r(l.other), ...earn.map(c => r(l.items[c.id])), r(l.gross), r(l.lateDock),
    ...ded.map(c => r(l.items[c.id])), r(l.deductions), r(l.net), l.bank ?? '', l.accountTitle ?? '', l.accountNo ?? '', l.iban ?? ''])
  const sum = (f) => r(lines.reduce((s, l) => s + (f(l) || 0), 0))
  const footerRow = ['', '', 'TOTAL', '', '', sum(l => l.basic), '', '', '', '', '', '', '', sum(l => l.basicForMonth), sum(l => l.punctuality), sum(l => l.travelling), sum(l => l.other),
    ...earn.map(c => sum(l => l.items[c.id])), sum(l => l.gross), sum(l => l.lateDock), ...ded.map(c => sum(l => l.items[c.id])), sum(l => l.deductions), sum(l => l.net), '', '', '', '']
  makeXLSX({
    filename: `Payroll ${sheet.label}.xlsx`, sheetName: sheet.label, title: `Payroll ${sheet.label}`,
    subtitle: `${shortDate(sheet.period.from)} to ${shortDate(sheet.period.to)}, ${sheet.workingDays} working days, ${STATUS[sheet.status]?.label ?? sheet.status}`,
    headers, rows, footerRow,
    colWidths: headers.map(h => (h === 'Name' || h === 'Account Title' ? 26 : h === 'Account No' || h === 'IBAN' ? 28 : h === '#' ? 5 : 14)),
  })
}

// ── One person's month ───────────────────────────────────────────────────────

function StaffDrawer({ line: l, sheet, month, draft, onClose, onChanged, flash, onAddEntry }) {
  const [entries, setEntries] = useState([])
  const [saving, setSaving] = useState(false)
  const loadEntries = useCallback(() => get('/payroll/entries', { month }).then(all => setEntries(all.filter(e => e.userId === l?.userId))).catch(() => {}), [month, l?.userId])
  useEffect(() => { loadEntries() }, [loadEntries])
  if (!l) return null

  async function override(body) {
    setSaving(true)
    try { await put(`/payroll/runs/${month}/staff/${l.userId}`, body); await onChanged() }
    catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }
  async function removeEntry(id) {
    try { await del(`/payroll/entries/${id}`); loadEntries(); onChanged(); flash('Removed.') } catch (e) { flash(errText(e), false) }
  }

  const Row = ({ k, v, color = NAVY, strong = false, sub = null }) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '6px 0', fontSize: 13, borderTop: strong ? `1px solid ${P.border}` : 'none' }}>
      <span style={{ color: strong ? NAVY : '#64748B', fontWeight: strong ? 800 : 500 }}>{k}{sub && <span style={{ fontSize: 11, color: '#94A3B8' }}> {sub}</span>}</span>
      <span style={{ fontWeight: strong ? 900 : 700, color }}>{amount(v)}</span>
    </div>
  )
  const tiles = [
    ['Working days', l.workingDays, NAVY], ['Present', l.present + l.upcoming, '#166534'], ['Paid leave', `${l.paidLeave}${l.leave > l.paidLeave ? ` of ${l.leave}` : ''}`, TEAL],
    ['Absent', l.absent, '#B91C1C'], ['Late days', l.lateDays, '#B45309'], ...(l.notEmployed ? [['Not yet joined or left', l.notEmployed, '#64748B']] : []),
  ]
  const earn = sheet.columns.filter(c => c.kind === 'earning'), ded = sheet.columns.filter(c => c.kind === 'deduction')

  return (
    <div onMouseDown={e => { if (e.target === e.currentTarget) onClose() }} style={{ position: 'fixed', inset: 0, zIndex: 900, background: 'rgba(15,23,42,0.35)' }}>
      <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 'min(460px, 100vw)', background: '#F8FAFC', boxShadow: '-10px 0 40px rgba(0,0,0,0.18)', overflowY: 'auto', fontFamily: F }}>
        <div style={{ background: `linear-gradient(135deg, ${NAVY} 0%, ${TEAL} 100%)`, color: '#fff', padding: '18px 20px', position: 'sticky', top: 0, zIndex: 1 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
            <div>
              <div style={{ fontSize: 18, fontWeight: 800 }}>{l.name}</div>
              <div style={{ fontSize: 12, opacity: 0.85 }}>{[l.userCode, l.designation, l.department].filter(Boolean).join(', ')}</div>
            </div>
            <button onClick={onClose} aria-label="Close" style={{ background: 'rgba(255,255,255,0.18)', border: 'none', color: '#fff', borderRadius: 8, width: 30, height: 30, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon d={ICON.close} size={15} stroke={2.2} /></button>
          </div>
          <div style={{ marginTop: 12, fontSize: 12, opacity: 0.85 }}>Net payable for {sheet.label}</div>
          <div style={{ fontSize: 26, fontWeight: 900 }}>{whole(l.net)}</div>
        </div>

        <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            {tiles.map(([k, v, c]) => (
              <div key={k} style={{ background: '#fff', border: `1px solid ${P.border}`, borderRadius: 10, padding: '8px 10px' }}>
                <div style={{ fontSize: 10.5, color: '#64748B', fontWeight: 700 }}>{k}</div>
                <div style={{ fontSize: 17, fontWeight: 900, color: c }}>{v}</div>
              </div>
            ))}
          </div>

          {draft && (
            <Card title="This month only" sub="Changes here apply to this person for this month.">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: NAVY }}>Extra paid leaves<div style={{ fontSize: 11, color: '#94A3B8', fontWeight: 500 }}>On top of {sheet.settings.paidLeavesPerMonth} for everyone</div></div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Btn kind="secondary" style={{ padding: '4px 11px' }} disabled={saving || !l.extraPaidLeaves} onClick={() => override({ extraPaidLeaves: l.extraPaidLeaves - 1 })}>−</Btn>
                  <span style={{ minWidth: 26, textAlign: 'center', fontSize: 16, fontWeight: 900, color: NAVY }}>{l.extraPaidLeaves}</span>
                  <Btn kind="secondary" style={{ padding: '4px 11px' }} disabled={saving} onClick={() => override({ extraPaidLeaves: l.extraPaidLeaves + 1 })}>+</Btn>
                </div>
              </div>
              <Switch checked={l.excluded} disabled={saving} onChange={v => override({ excluded: v })} label="Leave out of this month's payroll" />
            </Card>
          )}

          <Card title="Salary breakdown">
            <Row k="Basic salary" v={l.basic} sub="(full month)" />
            <Row k="Basic for the month" v={l.basicForMonth} sub={`(${l.paidDays} of ${l.workingDays} days)`} />
            {l.punctuality > 0 && <Row k="Punctuality" v={l.punctuality} />}
            {l.travelling > 0 && <Row k="Travelling" v={l.travelling} />}
            {l.other > 0 && <Row k="Other allowance" v={l.other} />}
            {earn.filter(c => l.items[c.id]).map(c => <Row key={c.id} k={c.name} v={l.items[c.id]} color="#166534" />)}
            <Row k="Gross salary" v={l.gross} strong />
            {l.lateDock > 0 && <Row k="Late coming" v={l.lateDock} color="#B91C1C" />}
            {ded.filter(c => l.items[c.id]).map(c => <Row key={c.id} k={c.name} v={l.items[c.id]} color="#B91C1C" />)}
            <Row k="Total deductions" v={l.deductions} color="#B91C1C" strong />
            <Row k="Net payable" v={l.net} color="#0E5F6E" strong />
          </Card>

          {l.lateList.length > 0 && (
            <Card title="Late days" sub={`${sheet.settings.late.spareMinutes} minutes are forgiven each day`}>
              {l.lateList.map(d => (
                <div key={d.date} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', fontSize: 12.5, borderTop: `1px solid ${P.border}60` }}>
                  <span style={{ color: NAVY, fontWeight: 600 }}>{shortDate(d.date)}</span>
                  <span style={{ color: '#B45309', fontWeight: 700 }}>{d.minutes} min late</span>
                  <span style={{ color: d.dock ? '#B91C1C' : '#94A3B8', fontWeight: 700, minWidth: 70, textAlign: 'right' }}>{d.dock ? amount(d.dock) : 'No cut'}</span>
                </div>
              ))}
            </Card>
          )}

          <Card title="Fines and bonuses" action={draft && <Btn kind="secondary" icon={ICON.plus} style={{ padding: '5px 11px' }} onClick={() => onAddEntry(l.userId)}>Add</Btn>}>
            {entries.length === 0 && <div style={{ fontSize: 12.5, color: '#94A3B8' }}>None this month.</div>}
            {entries.map(e => (
              <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', fontSize: 12.5, borderTop: `1px solid ${P.border}60` }}>
                <Chip tone={e.item.kind === 'earning' ? EARN : DEDUCT}>{e.item.name}</Chip>
                <span style={{ flex: 1, color: '#64748B', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.note ?? ''}</span>
                <span style={{ fontWeight: 800, color: NAVY }}>{amount(e.amount)}</span>
                {draft && <button onClick={() => removeEntry(e.id)} title="Remove" style={{ background: 'none', border: 'none', color: '#B91C1C', cursor: 'pointer', padding: 2 }}><Icon d={ICON.close} size={14} stroke={2.2} /></button>}
              </div>
            ))}
          </Card>

          <Card title="Bank details">
            {[['Bank', l.bank], ['Account title', l.accountTitle], ['Account no', l.accountNo], ['IBAN', l.iban]].map(([k, v]) => (
              <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '5px 0', fontSize: 12.5 }}>
                <span style={{ color: '#64748B' }}>{k}</span><span style={{ fontWeight: 700, color: v ? NAVY : '#CBD5E1' }}>{v || 'Not in profile'}</span>
              </div>
            ))}
          </Card>
        </div>
      </div>
    </div>
  )
}
