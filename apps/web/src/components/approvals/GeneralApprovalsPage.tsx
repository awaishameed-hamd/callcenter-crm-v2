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
import { BackButton } from '@/components/ui/PageChrome'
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
  const list = tab === 'waiting' ? waiting : approved
  const shownReqs = tab === 'waiting' ? reqs : []
  const payrollHref = `/${String(user?.role ?? '').toLowerCase()}/payroll`

  return (
    <div className="min-h-screen" style={{ background: P.bgMain }}>
      <div className="px-6 pb-6" style={{ fontFamily: F, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}

        {/* Plain header: no photo, chip or blurb (user, 2026-12-17) */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', minHeight: 52 }}>
          <h1 style={{ margin: 0, fontFamily: "'Faster One', cursive", fontSize: 26, fontWeight: 400, textTransform: 'uppercase', color: TEAL, lineHeight: 1.15 }}>General Approval</h1>
          <span style={{ marginLeft: 'auto' }}><BackButton /></span>
          {/* The Sales Dashboard's period pills (user, 2026-12-18) */}
          <div style={{ display: 'flex', gap: 2, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, padding: 3 }}>
            {[['waiting', 'Waiting'], ['approved', 'Approved']].map(([k, label]) => {
              const on = tab === k
              return (
                <button key={k} type="button" onClick={() => setTab(k)}
                  style={{ background: on ? P.navy : 'transparent', color: on ? '#fff' : P.slate, border: 'none', padding: '5px 13px', borderRadius: 6, fontSize: 11, fontWeight: on ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap', transition: 'all 0.15s', fontFamily: F }}>
                  {label}
                </button>
              )
            })}
          </div>
        </div>

        {shownReqs.length > 0 && <EntryRequests list={shownReqs} approver={approver} onApprove={approve} onReject={setRejecting} onBook={setBooking} />}

        {runs && list.length === 0 && shownReqs.length === 0 && (
          <div style={{ ...card, padding: '44px 20px', textAlign: 'center' }}>
            <div style={{ width: 54, height: 54, margin: '0 auto 12px', borderRadius: 16, display: 'grid', placeItems: 'center', background: GREEN[1], color: GREEN[0] }}><Icon d={ICON.check} size={28} /></div>
            <div style={{ fontSize: 15, fontWeight: 800, color: NAVY }}>{tab === 'waiting' ? 'All caught up' : 'Nothing approved yet'}</div>
            <div style={{ fontSize: 12.5, color: '#64748B', marginTop: 4 }}>{tab === 'waiting' ? 'Nothing is waiting for your approval.' : 'Approved items will show here.'}</div>
          </div>
        )}

        <div style={{ display: 'grid', gap: 8 }}>
          {list.map((r, i) => <RequestCard key={r.month} n={i + 1} r={r} onOpen={() => setOpen(r)} />)}
        </div>
      </div>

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
    </div>
  )
}

// A slim, plain row per request (user, 2026-12-18): no coloured edge
function RequestCard({ n, r, onOpen }) {
  const waiting = r.status === 'submitted'
  const t = r.totals ?? {}
  const fig = (label, value, color = NAVY) => (
    <div style={{ minWidth: 120, textAlign: 'right' }}>
      <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#94A3B8' }}>{label}</div>
      <div style={{ fontSize: 13.5, fontWeight: 700, color, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
    </div>
  )
  return (
    <div onClick={onOpen} style={{ background: '#F4FAFB', border: '1px solid #DCEDF0', borderRadius: 10, padding: '9px 14px', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', cursor: 'pointer' }}
      onMouseEnter={e => { e.currentTarget.style.background = '#EAF5F7' }} onMouseLeave={e => { e.currentTarget.style.background = '#F4FAFB' }}>
      <span style={{ width: 26, height: 26, borderRadius: 8, display: 'grid', placeItems: 'center', background: '#fff', border: '1px solid #DCEDF0', fontSize: 12, fontWeight: 700, color: '#64748B', flexShrink: 0 }}>{n}</span>
      <div style={{ flex: '1 1 220px', minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 14.5, fontWeight: 800, color: NAVY }}>Payroll, {r.label}</span>
        <span style={{ fontSize: 12, color: '#64748B' }}>
          {waiting ? `Sent${r.submittedBy ? ` by ${r.submittedBy}` : ''} on ${when(r.submittedAt)}` : `Approved${r.approvedBy ? ` by ${r.approvedBy}` : ''} on ${when(r.approvedAt)}${r.journal ? `, ${r.journal}` : ''}`}
        </span>
      </div>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
        {fig('Employees', t.employees ?? 0)}
        {fig('Gross', whole(t.gross))}
        {fig('Deductions', whole(t.deductions))}
        {fig('Net payable', whole(t.net))}
      </div>
      <Btn kind={waiting ? 'teal' : 'white'} style={{ padding: '5px 12px' }} onClick={e => { e.stopPropagation(); onOpen() }}>{waiting ? 'Review' : 'View'}</Btn>
    </div>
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

// Fines, bonuses and docks entered by managers that do not count yet (user, 2026-12-22): approve or turn down
// (directors, admin), or book in Accounting when the column has its own account (the accountant, admin)
function EntryRequests({ list, approver, onApprove, onReject, onBook }) {
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ fontSize: 12, fontWeight: 800, color: '#64748B', letterSpacing: '0.06em', textTransform: 'uppercase' }}>Fines, bonuses and docks</div>
      {list.map((r, i) => (
        <div key={r.id} style={{ background: '#F4FAFB', border: '1px solid #DCEDF0', borderRadius: 10, padding: '7px 14px', display: 'flex', alignItems: 'center', gap: 12, minHeight: 40 }}>
          <span style={{ width: 26, height: 26, borderRadius: 8, display: 'grid', placeItems: 'center', background: '#fff', border: '1px solid #DCEDF0', fontSize: 12, fontWeight: 700, color: '#64748B', flexShrink: 0 }}>{i + 1}</span>
          <Chip tone={r.item.kind === 'earning' ? GREEN : ['#B91C1C', '#FEE2E2']}>{r.item.name}</Chip>
          <span style={{ fontSize: 13.5, fontWeight: 800, color: NAVY, whiteSpace: 'nowrap' }}>{r.user.displayName}</span>
          <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: '#64748B', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.note ?? ''}>
            {monthLabel(r.month)}, by {r.createdBy || 'a manager'}{r.note ? `: ${r.note}` : ''}
          </span>
          <Chip tone={r.status === 'pending' ? AMBER : ['#1D4ED8', '#DBEAFE']}>{r.status === 'pending' ? 'Needs approval' : 'To book in Accounting'}</Chip>
          <span style={{ minWidth: 90, textAlign: 'right', fontSize: 13.5, fontWeight: 800, color: NAVY, fontVariantNumeric: 'tabular-nums' }}>{whole(r.amount)}</span>
          {r.status === 'pending' && approver && <Btn kind="teal" style={{ padding: '5px 12px' }} onClick={() => onApprove(r)}>Approve</Btn>}
          {r.status === 'posting' && <Btn kind="teal" style={{ padding: '5px 12px' }} onClick={() => onBook(r)}>Book</Btn>}
          <Btn kind="red" style={{ padding: '5px 12px' }} onClick={() => onReject(r)}>Turn down</Btn>
        </div>
      ))}
    </div>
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
