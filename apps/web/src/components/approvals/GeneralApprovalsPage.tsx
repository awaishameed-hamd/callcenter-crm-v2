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

const AMBER = ['#B45309', '#FEF3C7'], GREEN = ['#15803D', '#DCFCE7']
const when = d => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }) : '')

export default function GeneralApprovalsPage() {
  const { user } = useAuth()
  const [runs, setRuns] = useState(null)
  const [tab, setTab] = useState('waiting')
  const [open, setOpen] = useState(null)
  const [toast, setToast] = useState(null)
  const flash = (message, ok = true) => setToast({ message, type: ok ? 'success' : 'error' })

  const load = useCallback(() => get('/payroll/history').then(setRuns).catch(e => flash(errText(e), false)), [])
  useEffect(() => { load() }, [load])

  const waiting = (runs ?? []).filter(r => r.status === 'submitted')
  const approved = (runs ?? []).filter(r => r.status === 'approved')
  const list = tab === 'waiting' ? waiting : approved
  const payrollHref = `/${String(user?.role ?? '').toLowerCase()}/payroll`

  return (
    <div className="min-h-screen" style={{ background: P.bgMain }}>
      <div className="px-6 pt-4 pb-6" style={{ fontFamily: F, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}

        {/* Plain header: no photo, chip or blurb (user, 2026-12-17) */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0, fontFamily: "'Faster One', cursive", fontSize: 29, fontWeight: 400, textTransform: 'uppercase', color: TEAL, lineHeight: 1.15 }}>General Approval</h1>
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

        {runs && list.length === 0 && (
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
  const [busy, setBusy] = useState(false)
  const [journalDirty, setJournalDirty] = useState(false)   // unsaved journal changes hold Approve back

  async function act(path, body, msg) {
    setBusy(true)
    try { await post(`/payroll/runs/${r.month}/${path}`, body); flash(msg); onDone() }
    catch (e) { flash(errText(e), false) } finally { setBusy(false) }
  }

  return (
    <>
      <DialogShell width={1000}>
        {/* Soft teal header, flat (no gradient, not heavy), Rajdhani title (user, 2026-12-18) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '13px 20px', background: '#E4F3F6', borderBottom: '1px solid #C9E5EA', borderTop: `4px solid ${TEAL}`, color: NAVY, flexShrink: 0 }}>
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
              <div style={{ ...card, padding: '14px 18px', display: 'flex', gap: 12, alignItems: 'flex-start', borderLeft: `4px solid ${GREEN[0]}` }}>
                <span style={{ color: GREEN[0], marginTop: 1 }}><Icon d={ICON.check} size={20} /></span>
                <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.5 }}>
                  <b style={{ color: NAVY }}>Locked.</b> {r.journal ? `Salary journal ${r.journal} is posted in Accounting. ` : ''}
                  Later changes to salaries, attendance, fines or settings do not touch this month. If it was approved by mistake, undo it: the journal comes out of the books and the month goes back to draft for changes.
                </div>
              </div>
            )}
          {mode === 'sendBack' && (
            <div style={{ ...card, padding: '14px 18px', borderLeft: '4px solid #DC2626' }}>
              <div style={{ fontWeight: 800, color: NAVY, fontSize: 14, marginBottom: 6 }}>What needs fixing?</div>
              <input value={note} onChange={e => setNote(e.target.value)} autoFocus maxLength={500} style={inputCss}
                placeholder="For example: check the bonus for the Auto team" />
            </div>
          )}
          {mode === 'approve' && (
            <div style={{ ...card, padding: '14px 18px', borderLeft: `4px solid ${GREEN[0]}`, fontSize: 13, color: '#475569' }}>
              <b style={{ color: NAVY }}>Approve {r.label}?</b> The salary journal posts to Accounting: {whole(t.net)} to Salaries Payable, advances taken off. The month is then locked.
            </div>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 22px', borderTop: '1px solid #E6EAF0', background: '#fff', flexWrap: 'wrap' }}>
          <Link href={`${payrollHref}?month=${r.month}`} style={{ fontSize: 13, fontWeight: 700, color: TEAL, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Icon d={ICON.people} size={16} /> Open the full sheet
          </Link>
          <span style={{ flex: 1 }} />
          {waiting && !mode && <>
            <Btn kind="red" icon={ICON.undo} onClick={() => setMode('sendBack')}>Send back</Btn>
            <Btn kind="green" icon={ICON.check} disabled={journalDirty} title={journalDirty ? 'Save the journal first' : undefined} onClick={() => setMode('approve')}>Approve and post</Btn>
          </>}
          {waiting && mode && <>
            <Btn onClick={() => { setMode(null); setNote('') }} disabled={busy}>Cancel</Btn>
            {mode === 'sendBack'
              ? <Btn kind="red" disabled={busy || !note.trim()} onClick={() => act('send-back', { note: note.trim() }, 'Sent back to the accountant.')}>{busy ? 'Working…' : 'Send back'}</Btn>
              : <Btn kind="green" disabled={busy} onClick={() => act('approve', undefined, 'Approved. The salary journal is posted in Accounting.')}>{busy ? 'Working…' : 'Yes, approve'}</Btn>}
          </>}
          {!waiting && <Btn kind="red" icon={ICON.undo} onClick={() => setMode('undo')}>Undo approval</Btn>}
        </div>
      </DialogShell>

      {mode === 'undo' && (
        <DeleteConfirm eyebrow="PAYROLL APPROVAL" title="Undo Approval" name={r.label} confirmLabel="Yes, Undo"
          onClose={() => setMode(null)}
          onConfirm={async () => { await post(`/payroll/runs/${r.month}/undo-approval`); flash('Approval undone. The month is a draft again.'); onDone() }}>
          {r.journal ? <>Salary journal <b>{r.journal}</b> will be <span className="font-semibold text-red-600">permanently deleted</span> from Accounting. </> : null}
          {r.label} payroll goes back to draft, so it can be changed, sent and approved again. Are you sure?
        </DeleteConfirm>
      )}
    </>
  )
}
