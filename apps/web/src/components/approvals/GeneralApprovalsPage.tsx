// @ts-nocheck
'use client'

// General Approval (user, 2026-12-17): requests that need a director's or admin's sign-off, in one place instead
// of notifications. Payroll for now; more kinds will join it. Each opens in a review window: approve, send back,
// or, once approved, undo after a red are-you-sure popup.

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useAuth } from '@/contexts/AuthContext'
import Toast from '@/components/ui/Toast'
import { DialogShell, DialogHead, DeleteConfirm } from '@/components/ui/DeleteConfirm'
import { Hero } from '@/components/accounting/scenes'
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

        <Hero scene="payroll" height={168}>
          <span style={{ display: 'inline-block', fontSize: 10.5, fontWeight: 800, letterSpacing: '0.14em', textTransform: 'uppercase', padding: '4px 10px', borderRadius: 20, background: '#E0F2F4', color: '#0E5F6E' }}>Approvals</span>
          <h1 style={{ margin: '10px 0 6px', fontFamily: "'Faster One', cursive", fontSize: 29, fontWeight: 400, textTransform: 'uppercase', color: TEAL, lineHeight: 1.15 }}>General Approval</h1>
          <p style={{ margin: '0 0 14px', fontSize: 13, color: '#475569', maxWidth: 520 }}>Everything that needs your sign-off. Approved items are locked, and can be undone if approved by mistake.</p>
          <div style={{ display: 'inline-flex', gap: 4, padding: 4, borderRadius: 12, background: '#fff', border: '1px solid #E6EAF0', boxShadow: '0 2px 8px rgba(19,46,87,0.06)' }}>
            {[['waiting', 'Waiting', waiting.length, AMBER], ['approved', 'Approved', approved.length, GREEN]].map(([k, label, n, tone]) => {
              const on = tab === k
              return (
                <button key={k} type="button" onClick={() => setTab(k)}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 14px', borderRadius: 9, border: 0, cursor: 'pointer', fontFamily: F, fontSize: 13, fontWeight: 700,
                    background: on ? NAVY : 'transparent', color: on ? '#fff' : '#475569' }}>
                  {label}
                  <span style={{ minWidth: 20, padding: '1px 7px', borderRadius: 99, fontSize: 11, fontWeight: 800, background: on ? 'rgba(255,255,255,0.18)' : tone[1], color: on ? '#fff' : tone[0] }}>{n}</span>
                </button>
              )
            })}
          </div>
        </Hero>

        {runs && list.length === 0 && (
          <div style={{ ...card, padding: '44px 20px', textAlign: 'center' }}>
            <div style={{ width: 54, height: 54, margin: '0 auto 12px', borderRadius: 16, display: 'grid', placeItems: 'center', background: GREEN[1], color: GREEN[0] }}><Icon d={ICON.check} size={28} /></div>
            <div style={{ fontSize: 15, fontWeight: 800, color: NAVY }}>{tab === 'waiting' ? 'All caught up' : 'Nothing approved yet'}</div>
            <div style={{ fontSize: 12.5, color: '#64748B', marginTop: 4 }}>{tab === 'waiting' ? 'Nothing is waiting for your approval.' : 'Approved items will show here.'}</div>
          </div>
        )}

        <div style={{ display: 'grid', gap: 12 }}>
          {list.map(r => <RequestCard key={r.month} r={r} onOpen={() => setOpen(r)} />)}
        </div>
      </div>

      {open && <ReviewWindow r={open} payrollHref={payrollHref} flash={flash} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load() }} />}
    </div>
  )
}

function RequestCard({ r, onOpen }) {
  const waiting = r.status === 'submitted'
  const tone = waiting ? AMBER : GREEN
  const t = r.totals ?? {}
  const fig = (label, value, color = NAVY) => (
    <div style={{ minWidth: 96 }}>
      <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#94A3B8' }}>{label}</div>
      <div style={{ fontSize: 16, fontWeight: 800, color, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
    </div>
  )
  return (
    <div onClick={onOpen} style={{ ...card, padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap', cursor: 'pointer', borderLeft: `5px solid ${tone[0]}`, transition: 'box-shadow .15s, transform .15s' }}
      onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 10px 26px rgba(19,46,87,0.12)'; e.currentTarget.style.transform = 'translateY(-1px)' }}
      onMouseLeave={e => { e.currentTarget.style.boxShadow = card.boxShadow; e.currentTarget.style.transform = 'none' }}>
      <div style={{ width: 46, height: 46, borderRadius: 14, display: 'grid', placeItems: 'center', background: '#E0F2F4', color: TEAL, flexShrink: 0 }}><Icon d={ICON.cash} size={24} /></div>
      <div style={{ flex: '1 1 220px', minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Chip tone={['#0E5F6E', '#E0F2F4']}>Payroll</Chip>
          <Chip tone={tone}>{waiting ? 'Waiting for approval' : 'Approved'}</Chip>
          {r.journal && <Chip tone={['#334155', '#F1F5F9']}>{r.journal}</Chip>}
        </div>
        <div style={{ fontSize: 17, fontWeight: 800, color: NAVY, marginTop: 6 }}>{r.label}</div>
        <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
          {waiting ? `Sent${r.submittedBy ? ` by ${r.submittedBy}` : ''} on ${when(r.submittedAt)}` : `Approved${r.approvedBy ? ` by ${r.approvedBy}` : ''} on ${when(r.approvedAt)}`}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap' }}>
        {fig('Employees', t.employees ?? 0)}
        {fig('Gross', whole(t.gross))}
        {fig('Deductions', whole(t.deductions), '#B91C1C')}
        {fig('Net payable', whole(t.net), '#15803D')}
      </div>
      <Btn kind={waiting ? 'teal' : 'white'} icon={waiting ? ICON.check : ICON.clock} onClick={e => { e.stopPropagation(); onOpen() }}>{waiting ? 'Review' : 'View'}</Btn>
    </div>
  )
}

function ReviewWindow({ r, payrollHref, flash, onClose, onDone }) {
  const waiting = r.status === 'submitted'
  const t = r.totals ?? {}
  const [mode, setMode] = useState(null)   // approve | sendBack | undo
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  async function act(path, body, msg) {
    setBusy(true)
    try { await post(`/payroll/runs/${r.month}/${path}`, body); flash(msg); onDone() }
    catch (e) { flash(errText(e), false) } finally { setBusy(false) }
  }

  return (
    <>
      <DialogShell width={1000}>
        <DialogHead color={waiting ? '#B45309' : '#15803D'} eyebrow="PAYROLL APPROVAL" title={r.label}
          sub={waiting ? `Sent${r.submittedBy ? ` by ${r.submittedBy}` : ''} on ${when(r.submittedAt)}` : `Approved${r.approvedBy ? ` by ${r.approvedBy}` : ''} on ${when(r.approvedAt)}`} onClose={onClose} />
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '18px 22px', background: P.bgMain, display: 'flex', flexDirection: 'column', gap: 14, fontFamily: F }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
            <Kpi icon={ICON.people} label="Employees" value={t.employees ?? 0} tone={[NAVY, '#E8EEF7']} />
            <Kpi icon={ICON.wallet} label="Gross salary" value={whole(t.gross)} tone={[TEAL, '#E0F2F4']} />
            <Kpi icon={ICON.minus} label="Deductions" value={whole(t.deductions)} tone={['#B91C1C', '#FDECEC']} />
            <Kpi icon={ICON.check} label="Net payable" value={whole(t.net)} tone={['#15803D', '#DCF5E5']} />
          </div>
          {waiting
            ? <JournalPreview month={r.month} />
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
            <Btn kind="green" icon={ICON.check} onClick={() => setMode('approve')}>Approve and post</Btn>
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
