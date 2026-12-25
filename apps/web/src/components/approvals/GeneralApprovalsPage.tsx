// @ts-nocheck
'use client'

// General Approval (user, 2026-12-17): requests that need a director's or admin's sign-off, in one place instead
// of notifications. Payroll for now; more kinds will join it. Each opens in a review window: approve, send back,
// or, once approved, undo after a red are-you-sure popup.

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useAuth } from '@/contexts/AuthContext'
import Toast from '@/components/ui/Toast'
import { DialogShell, DeleteConfirm } from '@/components/ui/DeleteConfirm'
import { get, post, errText } from '@/components/accounting/arShared'
import { F, NAVY, TEAL, P, whole, ICON, Icon, Kpi, Btn, Chip, inputCss, card } from '@/components/payroll/payrollShared'
import { JournalPreview } from '@/components/payroll/PayrollPage'
import { useKept } from '@/lib/drill'
import { PageShell, PageHeader, HeadPills, FilterBar, FilterSep, FilterSearch, FilterButton, FilterCount } from '@/components/ui/PageChrome'
import DataTable from '@/components/ui/DataTable'
import PillSelect from '@/components/ui/PillSelect'
import { TransactionsTab } from '@/components/accounting/TransactionsTab'
import { monthLabel } from '@/components/payroll/payrollShared'

const AMBER = ['#B45309', '#FEF3C7'], GREEN = ['#15803D', '#DCFCE7']
const when = d => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }) : '')

export default function GeneralApprovalsPage() {
  const { user } = useAuth()
  const approver = user?.role === 'ADMIN' || user?.role === 'DIRECTOR'   // the accountant sees only what waits to be booked
  const [runs, setRuns] = useState(null)
  const [reqs, setReqs] = useState([])
  const [booking, setBooking] = useState(null)
  const [rejecting, setRejecting] = useState(null)
  const [tab, setTab] = useKept('tab', 'waiting')
  const [find, setFind] = useKept('q', '')
  const [typePick, setType] = useKept('type', '')
  const [monthPick, setMonth] = useKept('month', '')
  const [open, setOpen] = useState(null)
  const [toast, setToast] = useState(null)
  const flash = (message, ok = true) => setToast({ message, type: ok ? 'success' : 'error' })

  const load = useCallback(() => {
    (approver ? get('/payroll/history') : Promise.resolve([])).then(setRuns).catch(e => flash(errText(e), false))
    get('/payroll/desk/requests').then(setReqs).catch(() => setReqs([]))
  }, [approver])
  async function approve(r) {
    try { const x = await post(`/payroll/desk/requests/${r.id}/approve`); flash(x.status === 'posting' ? 'Approved. It now waits for Accounting to book it.' : 'Approved. It counts on payroll.'); load() }
    catch (e) { flash(errText(e), false) }
  }
  useEffect(() => { load() }, [load])

  const waiting = (runs ?? []).filter(r => r.status === 'submitted')
  const approved = (runs ?? []).filter(r => r.status === 'approved')
  // One line per request, of either kind. A bonus fills Gross, a fine or dock fills Deductions, as they do on payroll
  const payroll = r => {
    const w = r.status === 'submitted', t = r.totals ?? {}
    return { id: r.month, run: r, type: 'Payroll', name: `${t.employees ?? 0} employees`, month: r.month, by: w ? r.submittedBy : r.approvedBy, at: w ? r.submittedAt : r.approvedAt,
      gross: t.gross, deductions: t.deductions, amount: t.net, note: w ? '' : r.journal, status: w ? 'Waiting for approval' : 'Approved', tone: w ? AMBER : GREEN }
  }
  const entry = r => ({ id: r.id, req: r, type: r.item.name, name: r.user.displayName, month: r.month, by: r.createdBy, at: r.createdAt,
    gross: r.item.kind === 'earning' ? r.amount : 0, deductions: r.item.kind === 'earning' ? 0 : r.amount, amount: r.amount, note: r.note,
    status: r.status === 'pending' ? 'Needs approval' : 'To book in Accounting', tone: r.status === 'pending' ? AMBER : ['#1D4ED8', '#DBEAFE'] })
  const waitingRows = [...waiting.map(payroll), ...reqs.map(entry)], approvedRows = approved.map(payroll)
  const every = [...waitingRows, ...approvedRows]
  const types = [...new Set(every.map(r => r.type))], months = [...new Set(every.map(r => r.month))].sort().reverse()
  // A choice whose last request is gone no longer filters
  const type = types.includes(typePick) ? typePick : '', month = months.includes(monthPick) ? monthPick : ''
  const words = find.trim().toLowerCase()
  const list = (tab === 'waiting' ? waitingRows : approvedRows).filter(r => (!type || r.type === type) && (!month || r.month === month)
    && (!words || [r.type, r.name, r.by, r.note, monthLabel(r.month)].some(x => String(x ?? '').toLowerCase().includes(words))))
  const small = { padding: '1px 9px', fontSize: 11, borderRadius: 7, boxShadow: 'none' }
  const text = (v, bold = false) => <span title={v || undefined} style={{ fontWeight: bold ? 700 : 400, color: bold ? NAVY : '#1a1a1a' }}>{v || ''}</span>
  const money = (key, label) => ({ key, label, width: 120, align: 'right', render: r => <span style={{ fontWeight: key === 'amount' ? 800 : 400, color: NAVY, fontVariantNumeric: 'tabular-nums' }}>{whole(r[key])}</span> })
  const columns = [
    { key: 'n', label: '#', width: 48, resizable: false, render: (_, i) => i + 1 },
    { key: 'type', label: 'Request', width: 140, render: r => text(r.type, true) },
    { key: 'name', label: 'For', width: 160, render: r => text(r.name) },
    { key: 'month', label: 'Month', width: 120, render: r => monthLabel(r.month) },
    { key: 'by', label: tab === 'waiting' ? 'Sent By' : 'Approved By', width: 130, render: r => text(r.by) },
    { key: 'at', label: 'Date', width: 100, align: 'center', render: r => when(r.at) },
    money('gross', 'Gross'), money('deductions', 'Deductions'), money('amount', 'Net Amount'),
    { key: 'note', label: tab === 'waiting' ? 'Note' : 'Journal', width: 150, render: r => text(r.note) },
    { key: 'status', label: 'Status', width: 160, align: 'center', render: r => <Chip tone={r.tone}>{r.status}</Chip> },
    // A payroll opens with a click on its row; fines, bonuses and docks are decided here
    ...(tab === 'waiting' && reqs.length ? [{ key: 'act', label: 'Decide', width: 170, resizable: false, align: 'center', render: r => r.req && (
      <span style={{ display: 'inline-flex', gap: 5 }}>
        {r.req.status === 'pending' && approver && <Btn kind="teal" style={small} onClick={() => approve(r.req)}>Approve</Btn>}
        {r.req.status === 'posting' && <Btn kind="teal" style={small} onClick={() => setBooking(r.req)}>Book</Btn>}
        <Btn kind="red" style={small} onClick={() => setRejecting(r.req)}>Turn down</Btn>
      </span>
    ) }] : []),
  ]
  const payrollHref = `/${String(user?.role ?? '').toLowerCase()}/payroll`

  return (
    <>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      <PageShell>
        <PageHeader title="General Approval" actions={<HeadPills value={tab} onChange={setTab} options={[['waiting', 'Waiting'], ['approved', 'Approved']]} />} />
        <FilterBar>
          <FilterSearch value={find} onChange={setFind} placeholder="Search name, note or month..." width={230} />
          <FilterSep />
          <PillSelect value={type} onChange={setType} dimValue="" minWidth={150} options={[{ value: '', label: 'All Requests' }, ...types.map(t => ({ value: t, label: t }))]} />
          <PillSelect value={month} onChange={setMonth} dimValue="" minWidth={150} options={[{ value: '', label: 'All Months' }, ...months.map(m => ({ value: m, label: monthLabel(m) }))]} />
          {(find || type || month) && <FilterButton onClick={() => { setFind(''); setType(''); setMonth('') }}>Reset</FilterButton>}
          {runs && <FilterCount>{list.length} {list.length === 1 ? 'request' : 'requests'}</FilterCount>}
        </FilterBar>
        <DataTable id={`general-approval-${tab}`} rows={list} columns={columns} rowKey={r => r.id} loading={!runs} skeletonRows={3}
          emptyText={find || type || month ? 'No request matches the filters.' : tab === 'waiting' ? 'All caught up. Nothing is waiting for your approval.' : 'Nothing approved yet.'}
          onRowClick={r => r.run && setOpen(r.run)} rowStyle={r => (r.run ? undefined : { cursor: 'default' })} />
      </PageShell>

      {rejecting && <RejectRequest r={rejecting} flash={flash} onClose={() => setRejecting(null)} onDone={() => { setRejecting(null); load() }} />}
      {booking && (
        <div className="fixed inset-0 z-50 overflow-y-auto" style={{ background: P.bgMain, padding: 20 }}>
          <TransactionsTab home={false} onClose={() => setBooking(null)} payroll={{
            entry: { month: booking.month, itemId: booking.item.id, note: booking.note, request: booking.id }, itemName: booking.item.name,
            people: [{ userId: booking.user.id, amount: booking.amount }], glId: booking.gl, amount: booking.amount,
            label: `${booking.item.name}, ${booking.user.displayName}`, description: `${booking.item.name}, ${booking.user.displayName}`,
            memo: [`${booking.item.name}, ${booking.user.displayName}`, booking.note].filter(Boolean).join(', '), count: 1,
            onDone: () => { setBooking(null); flash('Booked in Accounting. It counts on payroll.'); load() },
          }} />
        </div>
      )}
      {open && <ReviewWindow r={open} payrollHref={payrollHref} flash={flash} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load() }} />}
    </>
  )
}

function ReviewWindow({ r, payrollHref, flash, onClose, onDone }) {
  const waiting = r.status === 'submitted'
  const t = r.totals ?? {}
  const [mode, setMode] = useState(null)   // approve | sendBack | undo
  const [note, setNote] = useState('')
  const [journalDirty, setJournalDirty] = useState(false)   // unsaved journal changes hold Approve back

  // Each action asks in its own popup, which also shows the error (user, 2026-12-18)
  const close = () => { setMode(null); setNote('') }
  const act = (path, body, msg) => async () => { await post(`/payroll/runs/${r.month}/${path}`, body); flash(msg); onDone() }

  return (
    <>
      <DialogShell width={1000}>
        {/* Soft teal header, flat (no gradient, not heavy), Rajdhani title (user, 2026-12-18) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '13px 20px', background: '#E4F3F6', borderBottom: '1px solid #C9E5EA', color: NAVY, flexShrink: 0 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '0.16em', textTransform: 'uppercase', color: TEAL }}>Payroll approval</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 1, minWidth: 0 }}>
              <span style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 25, fontWeight: 700, letterSpacing: '0.02em', lineHeight: 1.1, color: '#135E6B' }}>{r.label}</span>
              <span style={{ fontSize: 12.5, color: '#4B6470', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{waiting ? `Sent${r.submittedBy ? ` by ${r.submittedBy}` : ''} on ${when(r.submittedAt)}` : `Approved${r.approvedBy ? ` by ${r.approvedBy}` : ''} on ${when(r.approvedAt)}`}</span>
            </div>
          </div>
          <Chip tone={waiting ? AMBER : GREEN}>{waiting ? 'Waiting for approval' : 'Approved'}</Chip>
          <button type="button" onClick={onClose} aria-label="Close" style={{ width: 30, height: 30, borderRadius: 8, border: '1px solid #C9E5EA', background: '#fff', color: TEAL, cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>×</button>
        </div>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '18px 22px', background: P.bgMain, display: 'flex', flexDirection: 'column', gap: 14, fontFamily: F }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
            <Kpi icon={ICON.people} label="Employees" value={t.employees ?? 0} tone={[NAVY, '#E8EEF7']} />
            <Kpi icon={ICON.wallet} label="Gross salary" value={whole(t.gross)} tone={[TEAL, '#E0F2F4']} />
            <Kpi icon={ICON.minus} label="Deductions" value={whole(t.deductions)} tone={['#B91C1C', '#FDECEC']} />
            <Kpi icon={ICON.check} label="Net payable" value={whole(t.net)} tone={['#15803D', '#DCF5E5']} />
          </div>
          {waiting
            ? <JournalPreview month={r.month} onDirty={setJournalDirty} />
            : (
              <div style={{ ...card, padding: '14px 18px', display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                <span style={{ color: GREEN[0], marginTop: 1 }}><Icon d={ICON.check} size={20} /></span>
                <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.5 }}>
                  <b style={{ color: NAVY }}>Locked.</b> {r.journal ? `Salary journal ${r.journal} is posted in Accounting. ` : ''}
                  Later changes to salaries, attendance, fines or settings do not touch this month. If it was approved by mistake, undo it: the journal comes out of the books and the month goes back to draft for changes.
                </div>
              </div>
            )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 22px', borderTop: '1px solid #E6EAF0', background: '#fff', flexWrap: 'wrap' }}>
          <Link href={`${payrollHref}?month=${r.month}`} style={{ fontSize: 13, fontWeight: 700, color: TEAL, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Icon d={ICON.people} size={16} /> Open the full sheet
          </Link>
          <span style={{ flex: 1 }} />
          {waiting && <>
            <Btn kind="red" icon={ICON.undo} onClick={() => setMode('sendBack')}>Send back</Btn>
            <Btn kind="green" icon={ICON.check} disabled={journalDirty} title={journalDirty ? 'Save the journal first' : undefined} onClick={() => setMode('approve')}>Approve and post</Btn>
          </>}
          {!waiting && <Btn kind="red" icon={ICON.undo} onClick={() => setMode('undo')}>Undo approval</Btn>}
        </div>
      </DialogShell>

      {mode === 'approve' && (
        <DeleteConfirm green eyebrow="PAYROLL APPROVAL" title="Approve Payroll" name={r.label} confirmLabel="Yes, Approve" busyLabel="Approving"
          onClose={close} onConfirm={act('approve', undefined, 'Approved. The salary journal is posted in Accounting.')}>
          The salary journal will be posted to Accounting and {r.label} payroll will be <span className="font-semibold text-green-700">locked</span>. Net payable is <b>{whole(t.net)}</b>. Are you sure?
        </DeleteConfirm>
      )}

      {mode === 'sendBack' && (
        <DeleteConfirm eyebrow="PAYROLL APPROVAL" title="Send Back" name={r.label} confirmLabel="Send Back" busyLabel="Sending" disabled={!note.trim()}
          onClose={close} onConfirm={act('send-back', { note: note.trim() }, 'Sent back to the accountant.')}>
          <label style={{ display: 'block' }}>What needs fixing?
            <input value={note} onChange={e => setNote(e.target.value)} autoFocus maxLength={500} style={{ ...inputCss, marginTop: 6 }}
              placeholder="For example: check the bonus for the Auto team" />
          </label>
        </DeleteConfirm>
      )}

      {mode === 'undo' && (
        <DeleteConfirm eyebrow="PAYROLL APPROVAL" title="Undo Approval" name={r.label} confirmLabel="Yes, Undo" busyLabel="Undoing"
          onClose={close} onConfirm={act('undo-approval', undefined, 'Approval undone. The month is a draft again.')}>
          {r.journal ? <>Salary journal <b>{r.journal}</b> will be <span className="font-semibold text-red-600">permanently deleted</span> from Accounting. </> : null}
          {r.label} payroll goes back to draft, so it can be changed, sent and approved again. Are you sure?
        </DeleteConfirm>
      )}
    </>
  )
}

function RejectRequest({ r, flash, onClose, onDone }) {
  const [note, setNote] = useState('')
  return (
    <DeleteConfirm eyebrow="GENERAL APPROVAL" title={`Turn down ${r.item.name}`} name={r.user.displayName} confirmLabel="Turn down" busyLabel="Turning down" disabled={!note.trim()} onClose={onClose}
      onConfirm={async () => { await post(`/payroll/desk/requests/${r.id}/reject`, { note: note.trim() }); flash('Turned down. Whoever entered it is told why.'); onDone() }}>
      Turn down <strong style={{ color: NAVY }}>{r.user.displayName}</strong>&apos;s {r.item.name} of {whole(r.amount)} for {monthLabel(r.month)}? It will not count on payroll.
      <input value={note} onChange={e => setNote(e.target.value)} autoFocus placeholder="Why? For example: not earned this month" maxLength={255} style={{ ...inputCss, marginTop: 12, width: '100%' }} />
    </DeleteConfirm>
  )
}
