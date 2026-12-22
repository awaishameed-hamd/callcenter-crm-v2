'use client'

// One interview from end to end: the candidate, the actions for where it stands, the interview
// form HR fills while talking to them, and the full trail of what happened when.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { P } from '@/lib/palette'
import { apiGet, apiPost, apiPut, errMsg } from '@/lib/api'
import { fileHref } from '@/lib/storage'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import StyledSelect from '@/components/ui/StyledSelect'
import { Svg, withAlpha, RAJDHANI } from '@/components/sales/saleUi'
import CandidateModal from './CandidateModal'
import ActionModal, { type Action } from './ActionModal'
import {
  FONT, SLATE, IC, STATUS, RESULT, Btn, Panel, ScreenHead, HeadPill, Detail, Segmented, StatusPill, ResultPill, CopyBtn, WhatsAppIcon, ErrorBox, labelStyle,
  fmtStamp, fmtDay, fmtTime, fmtDob, relTime, money, years, waNumber, useNow,
  type InterviewFull, type Meta, type FormFull, type Question, type Result, type InterviewEvent,
} from './shared'

const cls = 'w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[13px] text-gray-800 placeholder-gray-400 outline-none transition focus:bg-white focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20'

// Palette and Attendance Report status shades
const EVENT: Record<string, { label: string; icon: string; color: string }> = {
  SCHEDULED:         { label: 'Interview scheduled', icon: IC.calendar, color: P.navy },
  WALK_IN:           { label: 'Walked in',           icon: IC.walk,     color: '#D97706' },
  EMAIL_SENT:        { label: 'Email sent',          icon: IC.mail,     color: P.teal },
  EMAIL_FAILED:      { label: 'Email not sent',      icon: IC.mail,     color: '#DC2626' },
  REMINDER:          { label: '30 minute reminder sent to HR', icon: IC.bell, color: '#7C3AED' },
  REMINDER_SEEN:     { label: 'Reminder seen',       icon: IC.bell,     color: SLATE },
  CALLED:            { label: 'Called the candidate', icon: IC.phone,   color: P.teal },
  RESCHEDULED:       { label: 'Rescheduled',         icon: IC.refresh,  color: P.brick },
  ARRIVED:           { label: 'Arrived',             icon: IC.check,    color: '#D97706' },
  NO_SHOW:           { label: 'Did not come',        icon: IC.x,        color: '#DC2626' },
  CANCELLED:         { label: 'Cancelled',           icon: IC.x,        color: SLATE },
  EVALUATION_SAVED:  { label: 'Answers saved',       icon: IC.form,     color: P.navy },
  COMPLETED:         { label: 'Interview completed', icon: IC.star,     color: '#16A34A' },
  CANDIDATE_UPDATED: { label: 'Candidate details updated', icon: IC.user, color: SLATE },
  NOTE:              { label: 'Note',                icon: IC.note,     color: P.navy },
  AUTO_REJECTED:     { label: 'Rejected automatically', icon: IC.x,     color: '#DC2626' },
  CONVERTED:         { label: 'Made an employee',    icon: IC.user,     color: '#16A34A' },
}

function eventText(e: InterviewEvent) {
  if (e.type === 'RESCHEDULED' && e.data?.to) {
    const moved = `${e.data.from ? `From ${fmtStamp(e.data.from)} to` : 'To'} ${fmtStamp(e.data.to)}`
    return e.note ? `${moved}. ${e.note}` : moved
  }
  return e.note ?? ''
}

// ── One question ────────────────────────────────────────────────────────────

// Same buttons as the Attendance Report's status picker: solid colour when chosen
function Chip({ on, onClick, children, color = P.teal, disabled }: { on: boolean; onClick: () => void; children: React.ReactNode; color?: string; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      style={{ minWidth: 38, padding: '6px 14px', borderRadius: 8, fontSize: 12, fontWeight: 700, fontFamily: FONT, cursor: disabled ? 'default' : 'pointer', transition: 'all 0.15s',
        border: `1.5px solid ${on ? color : P.border}`, background: on ? color : '#F8FAFC', color: on ? '#fff' : P.textMuted, boxShadow: on ? `0 2px 8px ${color}40` : 'none' }}>
      {children}
    </button>
  )
}

function Answer({ q, value, onChange, readOnly }: { q: Question; value: any; onChange: (v: any) => void; readOnly: boolean }) {
  switch (q.type) {
    case 'rating': return (
      <div style={{ display: 'flex', gap: 6 }}>
        {[1, 2, 3, 4, 5].map(n => <Chip key={n} on={Number(value) === n} disabled={readOnly} onClick={() => onChange(Number(value) === n ? '' : n)} color={n <= 2 ? '#DC2626' : n === 3 ? '#D97706' : P.teal}>{n}</Chip>)}
        <span style={{ alignSelf: 'center', fontSize: 11.5, color: P.textMuted, marginLeft: 4 }}>1 poor, 5 excellent</span>
      </div>
    )
    case 'yesno': return (
      <div style={{ display: 'flex', gap: 6 }}>
        <Chip on={value === 'yes'} disabled={readOnly} onClick={() => onChange(value === 'yes' ? '' : 'yes')} color={P.teal}>Yes</Chip>
        <Chip on={value === 'no'} disabled={readOnly} onClick={() => onChange(value === 'no' ? '' : 'no')} color="#DC2626">No</Chip>
      </div>
    )
    case 'choice': return (q.options ?? []).length <= 5
      ? <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{(q.options ?? []).map(o => <Chip key={o} on={value === o} disabled={readOnly} color={P.navy} onClick={() => onChange(value === o ? '' : o)}>{o}</Chip>)}</div>
      : <StyledSelect value={value ?? ''} onChange={onChange} disabled={readOnly} placeholder="Choose" options={(q.options ?? []).map(o => ({ value: o, label: o }))} />
    case 'number': return <input type="number" className={cls} style={{ maxWidth: 200 }} value={value ?? ''} readOnly={readOnly} onChange={e => onChange(e.target.value)} />
    case 'textarea': return <textarea className={`${cls} resize-none`} rows={2} value={value ?? ''} readOnly={readOnly} onChange={e => onChange(e.target.value)} />
    default: return <input className={cls} value={value ?? ''} readOnly={readOnly} onChange={e => onChange(e.target.value)} />
  }
}

const answered = (v: any) => v !== undefined && v !== null && v !== ''

const headPill: React.CSSProperties = { fontSize: 11, padding: '2px 8px', borderRadius: 9999, background: 'rgba(255,255,255,0.18)', color: '#E2E8F0', fontWeight: 700, fontFamily: FONT, whiteSpace: 'nowrap', flexShrink: 0 }
const notice: React.CSSProperties = { marginBottom: 10, padding: '9px 12px', borderRadius: 8, fontSize: 12.5, fontWeight: 600 }

// ── Drawer ──────────────────────────────────────────────────────────────────

export default function InterviewDrawer({ id, meta, forms, onClose, onChanged, onOpen, onDuplicate, notify }: {
  id: string; meta: Meta | null; forms: FormFull[]
  onClose: () => void; onChanged: () => void; onOpen: (id: string) => void; onDuplicate: (iv: InterviewFull) => void
  notify: (msg: string, type?: 'success' | 'error') => void
}) {
  const now = useNow()
  const router = useRouter()
  const { user: me } = useAuth()
  const [iv, setIv] = useState<InterviewFull | null>(null)
  const [loadError, setLoadError] = useState('')
  const [modal, setModal] = useState<Action | 'candidate' | null>(null)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')

  // Evaluation being filled
  const [formId, setFormId] = useState('')
  const [answers, setAnswers] = useState<Record<string, any>>({})
  const [rating, setRating] = useState<number | ''>('')
  const [result, setResult] = useState<Result>('PENDING')
  const [remarks, setRemarks] = useState('')
  const [interviewerId, setInterviewerId] = useState('')
  const [dirty, setDirty] = useState(false)
  const [evalError, setEvalError] = useState('')
  const [editingDone, setEditingDone] = useState(false)

  const take = useCallback((x: InterviewFull, resetForm = true) => {
    setIv(x)
    if (resetForm) {
      setFormId(x.formId ?? '')
      setAnswers(x.answers ?? {})
      setRating(x.rating ?? '')
      setResult(x.result)
      setRemarks(x.remarks ?? '')
      setInterviewerId(x.interviewerId ?? '')
      setDirty(false)
      setEvalError('')
      setEditingDone(false)
    }
  }, [])

  useEffect(() => {
    setIv(null); setLoadError('')
    apiGet<InterviewFull>(`/interviews/${id}`).then(x => take(x)).catch(e => setLoadError(errMsg(e, 'Could not open this interview.')))
  }, [id, take])

  const close = () => { if (dirty && !confirm('You have answers that are not saved. Close anyway?')) return; onClose() }
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !modal) close() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })

  // Answered questions are kept with the interview, so later edits to the form do not change them
  const questions: Question[] = useMemo(() => {
    if (!iv || !formId) return []
    if (formId === iv.formId && iv.formSnapshot?.length) return iv.formSnapshot
    if (formId === iv.form?.id && iv.form.questions) return iv.form.questions
    return forms.find(f => f.id === formId)?.questions ?? []
  }, [iv, formId, forms])

  const after = (x: InterviewFull, msg?: string) => { take(x, !dirty); setModal(null); onChanged(); if (msg) notify(msg) }

  async function quick(path: string, body: unknown, msg: string) {
    if (!iv) return
    setBusy(path)
    try { after(await apiPost<InterviewFull>(`/interviews/${iv.id}/${path}`, body), msg) }
    catch (e) { notify(errMsg(e, 'Could not save.'), 'error') }
    finally { setBusy('') }
  }

  async function saveEval(complete: boolean) {
    if (!iv) return
    setEvalError(''); setBusy(complete ? 'complete' : 'save')
    try {
      const x = await apiPut<InterviewFull>(`/interviews/${iv.id}/evaluation`, { formId, answers, rating: rating === '' ? null : rating, remarks, result, interviewerId: interviewerId || null, complete })
      take(x); onChanged()
      notify(complete ? `Interview completed: ${RESULT[x.result].label}` : 'Answers saved')
    } catch (e) { setEvalError(errMsg(e, 'Could not save the answers.')) }
    finally { setBusy('') }
  }

  async function addNote() {
    if (!iv || !note.trim()) return
    setBusy('note')
    try { take(await apiPost<InterviewFull>(`/interviews/${iv.id}/notes`, { note }), !dirty); setNote('') }
    catch (e) { notify(errMsg(e, 'Could not add the note.'), 'error') }
    finally { setBusy('') }
  }

  // Make Employee (user, 2026-12-23): the staff form opens filled from the candidate; saving it links the profile here
  const converted = iv?.events.find(e => e.type === 'CONVERTED')
  const makeEmployee = () => {
    if (!iv) return
    const base = me?.role === 'ADMIN' ? '/admin/users' : me?.role === 'DIRECTOR' ? '/director/users' : '/manager/team'
    router.push(`${base}?fromInterview=${iv.id}`)
  }

  const st = iv?.status
  const done = st === 'COMPLETED'
  const readOnly = st === 'CANCELLED' || (done && !editingDone)
  const answeredCount = questions.filter(q => answered(answers[q.id])).length
  const requiredLeft = questions.filter(q => q.required && !answered(answers[q.id])).length
  const c = iv?.candidate
  const upcoming = st === 'SCHEDULED' && iv?.scheduledAt

  if (iv && modal === 'candidate') return <CandidateModal mode="edit" meta={meta} interview={iv} onClose={() => setModal(null)} onSaved={x => after(x, 'Candidate updated')} />

  return (
    <>
      <div style={{ fontFamily: FONT }}>
        <ScreenHead onBack={close} title={c?.fullName ?? (loadError ? 'Interview' : 'Loading...')} pills={iv && <>
          <HeadPill>{iv.position}</HeadPill>
          {iv.kind === 'WALK_IN' && <HeadPill>Walk-in</HeadPill>}
          {iv.scheduledAt && <HeadPill>{fmtDay(iv.scheduledAt)}, {fmtTime(iv.scheduledAt)}{upcoming ? ` (${relTime(iv.scheduledAt, now)})` : ''}</HeadPill>}
          <HeadPill bg={STATUS[iv.status].bg} text={STATUS[iv.status].text}>{STATUS[iv.status].label}</HeadPill>
          {iv.result !== 'PENDING' && <HeadPill bg={RESULT[iv.result].bg} text={RESULT[iv.result].text}>{RESULT[iv.result].label}</HeadPill>}
          {iv.rescheduleCount > 0 && <HeadPill>Rescheduled {iv.rescheduleCount}x</HeadPill>}
        </>} />
        {iv && (
          <div style={{ background: '#fff', border: `1px solid ${P.border}`, borderRadius: 12, padding: '8px 14px', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
              {(st === 'SCHEDULED' || st === 'NO_SHOW') && <Btn small tone="success" icon={IC.check} disabled={!!busy} onClick={() => quick('arrived', {}, 'Marked as arrived')}>Mark Arrived</Btn>}
              {st !== 'COMPLETED' && <Btn small tone="ghost" icon={IC.refresh} onClick={() => setModal('reschedule')}>{st === 'NO_SHOW' || st === 'CANCELLED' ? 'Book Again' : 'Reschedule'}</Btn>}
              {st === 'SCHEDULED' && <Btn small tone="ghost" icon={IC.phone} disabled={!!busy} onClick={() => quick('notes', { type: 'CALLED' }, 'Call recorded in the trail')}>Called</Btn>}
              {st === 'SCHEDULED' && c?.email && <Btn small tone="ghost" icon={IC.mail} disabled={!!busy} onClick={() => quick('email', {}, 'Invitation emailed again')}>Resend Email</Btn>}
              {st === 'SCHEDULED' && <Btn small tone="danger" icon={IC.x} onClick={() => setModal('noshow')}>No-show</Btn>}
              {st !== 'COMPLETED' && st !== 'CANCELLED' && <Btn small tone="danger" onClick={() => setModal('cancel')}>Cancel</Btn>}
              <span style={{ flex: 1 }} />
              {iv.result === 'SELECTED' && (converted
                ? <span style={{ fontSize: 12, fontWeight: 700, color: '#16A34A' }}>Employee {converted.data?.userCode}</span>
                : <Btn small tone="success" icon={IC.user} onClick={makeEmployee} title="Open a new staff profile filled from this candidate">Make Employee</Btn>)}
              <Btn small tone="ghost" icon={IC.copy} onClick={() => onDuplicate(iv)} title="A new interview with the same position, form and time, for another candidate">Duplicate</Btn>
              <Btn small tone="ghost" icon={IC.form} onClick={() => setModal('details')}>Edit Details</Btn>
              <Btn small tone="ghost" icon={IC.user} onClick={() => setModal('candidate')}>Edit Candidate</Btn>
              <Btn small tone="danger" icon={IC.trash} title="Delete interview" onClick={() => setModal('delete')} />
            </div>
          </div>
        )}

        {loadError && <div style={{ padding: 20 }}><ErrorBox text={loadError} /></div>}
        {!iv && !loadError && <div style={{ padding: 40, textAlign: 'center', color: P.textMuted, fontSize: 13 }}>Loading...</div>}

        {iv && c && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingBottom: 24 }}>
            {/* Left: candidate, interview, trail */}
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr)', gap: 12, alignItems: 'start' }}>
              <Panel title="1. Candidate">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
                  <a href={`tel:${c.phone}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 8, background: withAlpha(P.teal, 0.1), color: P.teal, fontSize: 13, fontWeight: 700, textDecoration: 'none' }}><Svg d={IC.phone} size={13} />{c.phone}</a>
                  <CopyBtn text={c.phone} />
                  <a href={`https://wa.me/${waNumber(c.phone)}`} target="_blank" rel="noreferrer" title="WhatsApp" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 8, background: '#E7F8EE', color: '#16A34A' }}><WhatsAppIcon size={15} /></a>
                  {c.cvKey && <a href={fileHref(c.cvKey, { name: c.cvName ?? 'CV' })} target="_blank" rel="noreferrer" style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 8, background: P.navy, color: '#fff', fontSize: 12, fontWeight: 700, textDecoration: 'none' }}><Svg d={IC.doc} size={13} />Open CV</a>}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '9px 12px' }}>
                  <Detail label="Father name">{c.fatherName}</Detail>
                  <Detail label="CNIC">{c.cnic}</Detail>
                  <Detail label="Email" span={2}>{c.email}</Detail>
                  <Detail label="Alternate phone">{c.altPhone}</Detail>
                  <Detail label="Gender">{c.gender}</Detail>
                  <Detail label="Date of birth">{fmtDob(c.dateOfBirth)}</Detail>
                  <Detail label="City">{c.city}</Detail>
                  <Detail label="Address" span={2}>{c.address}</Detail>
                  <Detail label="Education">{c.education}</Detail>
                  <Detail label="Experience">{[years(c.experienceYears), c.callCenterYears !== null && c.callCenterYears !== undefined ? `${years(c.callCenterYears)} call center` : ''].filter(Boolean).join(', ')}</Detail>
                  <Detail label="Last company">{c.lastCompany}</Detail>
                  <Detail label="Last designation">{c.lastDesignation}</Detail>
                  <Detail label="Current salary">{money(c.currentSalary)}</Detail>
                  <Detail label="Expected salary">{money(c.expectedSalary)}</Detail>
                  <Detail label="Preferred shift">{c.preferredShift}</Detail>
                  <Detail label="Can join from">{fmtDob(c.availableFrom)}</Detail>
                  <Detail label="Found us through">{c.source}</Detail>
                  <Detail label="Referred by">{c.referredBy}</Detail>
                  {c.notes && <Detail label="Notes" span={2}><span style={{ fontWeight: 500, whiteSpace: 'pre-wrap' }}>{c.notes}</span></Detail>}
                </div>
              </Panel>

              <Panel title="2. Interview">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '9px 12px' }}>
                  <Detail label={iv.kind === 'WALK_IN' ? 'Walked in' : 'Date and time'}>{iv.scheduledAt ? fmtStamp(iv.scheduledAt) : fmtStamp(iv.arrivedAt ?? iv.createdAt)}</Detail>
                  <Detail label="Duration">{`${iv.durationMin} minutes`}</Detail>
                  <Detail label="Mode">{iv.mode}</Detail>
                  <Detail label="Interviewer">{iv.interviewer?.displayName}</Detail>
                  {iv.location && <Detail label={iv.mode === 'Video' ? 'Meeting link' : iv.mode === 'Phone' ? 'Call note' : 'Location'} span={2}>{/^https?:\/\//.test(iv.location) ? <a href={iv.location} target="_blank" rel="noreferrer" style={{ color: P.teal }}>{iv.location}</a> : iv.location}</Detail>}
                  <Detail label="Arrived">{iv.arrivedAt ? fmtStamp(iv.arrivedAt) : ''}</Detail>
                  <Detail label="Completed">{iv.completedAt ? fmtStamp(iv.completedAt) : ''}</Detail>
                  <Detail label="Scheduled by">{iv.createdBy?.displayName}</Detail>
                  <Detail label="Form">{iv.form?.name}</Detail>
                </div>
              </Panel>

            </div>

            {/* Right: the interview form */}
            <section style={{ minHeight: 0, display: 'flex', flexDirection: 'column', background: '#fff', borderRadius: 12, border: `1px solid ${P.border}`, boxShadow: '0 2px 12px rgba(0,0,0,0.06)', overflow: 'hidden' }}>
              <header style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 14px', background: SLATE, flexShrink: 0, flexWrap: 'wrap', minHeight: 36, boxSizing: 'border-box' }}>
                <h3 style={{ margin: 0, fontFamily: FONT, fontSize: 13, fontWeight: 800, color: '#F1F5F9', letterSpacing: '0.06em', textTransform: 'uppercase' }}>3. Interview Form</h3>
                {questions.length > 0 && <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 9999, background: 'rgba(255,255,255,0.18)', color: '#E2E8F0', fontWeight: 700 }}>{answeredCount} of {questions.length} answered{requiredLeft ? `, ${requiredLeft} required left` : ''}</span>}
                <div style={{ width: 260, marginLeft: 'auto' }}>
                  <StyledSelect value={formId} disabled={readOnly} placeholder="Choose the interview form" onChange={v => { setFormId(v); setDirty(true) }}
                    options={forms.filter(f => f.isActive || f.id === formId).map(f => ({ value: f.id, label: f.kind === 'WALK_IN' ? `${f.name} (walk-in)` : f.name }))} />
                </div>
              </header>
              {questions.length > 0 && <div style={{ height: 3, background: '#F1F5F9', flexShrink: 0 }}><div style={{ height: 3, width: `${(answeredCount / questions.length) * 100}%`, background: P.teal, transition: 'width .3s' }} /></div>}

              <div style={{ padding: '12px 16px' }}>
                {st === 'CANCELLED' && <div style={{ ...notice, background: STATUS.CANCELLED.bg, color: STATUS.CANCELLED.text }}>This interview was cancelled. Use Book Again to give the candidate a new time.</div>}
                {st === 'SCHEDULED' && <div style={{ ...notice, background: STATUS.SCHEDULED.bg, color: STATUS.SCHEDULED.text }}>The candidate has not arrived yet. Mark them as arrived when they come in, then fill the form during the interview.</div>}
                {done && !editingDone && <div style={{ ...notice, background: STATUS.COMPLETED.bg, color: STATUS.COMPLETED.text, display: 'flex', alignItems: 'center', gap: 8 }}>
                  Completed on {fmtStamp(iv.completedAt)}. <button type="button" onClick={() => setEditingDone(true)} style={{ marginLeft: 'auto', border: 0, background: 'transparent', color: P.teal, fontWeight: 800, cursor: 'pointer', fontSize: 12.5 }}>Edit answers</button>
                </div>}
                {!formId && <div style={{ padding: '30px 10px', textAlign: 'center', color: P.textMuted, fontSize: 13 }}>Choose the interview form at the top right to see its questions.</div>}
                {questions.map((q, i) => (
                  <div key={q.id} style={{ padding: '10px 12px', borderRadius: 10, marginBottom: 8, border: answered(answers[q.id]) ? `1.5px solid ${P.teal}55` : '1.5px solid #E2E8F0', background: answered(answers[q.id]) ? P.fillTeal : '#F8FAFC' }}>
                    <div style={{ display: 'flex', gap: 8, marginBottom: 7 }}>
                      <span style={{ fontSize: 13, fontWeight: 800, color: P.teal, minWidth: 20 }}>{i + 1}.</span>
                      <span style={{ fontSize: 13, fontWeight: 700, color: P.navy, lineHeight: 1.4 }}>{q.label}{q.required && <span style={{ color: '#D62828' }}> *</span>}</span>
                    </div>
                    <div style={{ paddingLeft: 28 }}><Answer q={q} value={answers[q.id]} readOnly={readOnly} onChange={v => { setAnswers(a => ({ ...a, [q.id]: v })); setDirty(true) }} /></div>
                  </div>
                ))}

                {formId && (
                  <div style={{ marginTop: 6, padding: '12px 14px', borderRadius: 10, background: '#F8FAFC', border: `1.5px solid ${P.border}` }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '10px 16px', alignItems: 'center' }}>
                      <span style={labelStyle}>Overall rating</span>
                      <div style={{ display: 'flex', gap: 2 }}>
                        {[1, 2, 3, 4, 5].map(n => (
                          <button key={n} type="button" disabled={readOnly} onClick={() => { setRating(rating === n ? '' : n); setDirty(true) }} title={`${n} of 5`}
                            style={{ border: 0, background: 'transparent', padding: 1, cursor: readOnly ? 'default' : 'pointer', color: rating !== '' && n <= rating ? P.gold : '#D5DBE3' }}>
                            <svg width={24} height={24} viewBox="0 0 24 24" fill="currentColor"><path d={IC.star} /></svg>
                          </button>
                        ))}
                      </div>
                      <span style={labelStyle}>Result</span>
                      <div style={{ pointerEvents: readOnly ? 'none' : undefined }}>
                        <Segmented value={result} onChange={v => { setResult(v); setDirty(true) }} options={[['PENDING', 'Not decided'], ['SELECTED', 'Selected'], ['ON_HOLD', 'On hold'], ['REJECTED', 'Rejected']]}
                          colors={{ SELECTED: RESULT.SELECTED.color, REJECTED: RESULT.REJECTED.color, ON_HOLD: RESULT.ON_HOLD.color, PENDING: RESULT.PENDING.color }} />
                      </div>
                      <span style={labelStyle}>Interviewer</span>
                      <div style={{ maxWidth: 300 }}><StyledSelect value={interviewerId} disabled={readOnly} onChange={v => { setInterviewerId(v); setDirty(true) }} placeholder="Who took the interview"
                        options={(meta?.interviewers ?? []).map(u => ({ value: u.id, label: u.managerType ? `${u.displayName} (${u.managerType})` : u.displayName }))} /></div>
                      <span style={{ ...labelStyle, alignSelf: 'start', paddingTop: 6 }}>Remarks</span>
                      <textarea className={`${cls} resize-none`} rows={3} value={remarks} readOnly={readOnly} onChange={e => { setRemarks(e.target.value); setDirty(true) }} placeholder="Overall impression, salary agreed, joining date, next step" />
                    </div>
                  </div>
                )}
              </div>

              {formId && !readOnly && (
                <footer style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', borderTop: `1px solid ${P.border}`, background: '#FAFBFC', flexShrink: 0 }}>
                  <div style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: evalError ? '#DC2626' : P.textMuted, fontWeight: evalError ? 600 : 400 }}>
                    {evalError || (dirty ? 'Unsaved changes' : 'Save as you go; complete it with a result at the end.')}
                  </div>
                  {done && <Btn small onClick={() => take(iv)}>Discard</Btn>}
                  <Btn onClick={() => saveEval(false)} disabled={!!busy}>{busy === 'save' ? 'Saving...' : 'Save Answers'}</Btn>
                  <Btn tone="success" icon={IC.check} onClick={() => saveEval(true)} disabled={!!busy || result === 'PENDING'} title={result === 'PENDING' ? 'Choose the result first' : undefined}>
                    {busy === 'complete' ? 'Saving...' : done ? 'Update Result' : 'Complete Interview'}
                  </Btn>
                </footer>
              )}
            </section>

            <div style={{ display: 'grid', gridTemplateColumns: iv.history.length ? 'minmax(0, 1.6fr) minmax(0, 1fr)' : 'minmax(0, 1fr)', gap: 12, alignItems: 'start' }}>
              <Panel title="4. Trail" badge={`${iv.events.length} step${iv.events.length === 1 ? '' : 's'}`}>
                <div style={{ position: 'relative', paddingLeft: 4 }}>
                  {iv.events.map((e, i) => {
                    const m = EVENT[e.type] ?? { label: e.type, icon: IC.note, color: SLATE }
                    const text = eventText(e)
                    return (
                      <div key={e.id} style={{ display: 'flex', gap: 10, position: 'relative', paddingBottom: i === iv.events.length - 1 ? 2 : 12 }}>
                        {i < iv.events.length - 1 && <span style={{ position: 'absolute', left: 12, top: 26, bottom: 0, width: 2, background: P.border }} />}
                        <span style={{ width: 26, height: 26, borderRadius: 99, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: m.color, color: '#fff', zIndex: 1 }}><Svg d={m.icon} size={13} /></span>
                        <div style={{ minWidth: 0, flex: 1, paddingTop: 2 }}>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                            <span style={{ fontSize: 12.5, fontWeight: 700, color: m.color === SLATE ? P.navy : m.color }}>{m.label}</span>
                            <span style={{ marginLeft: 'auto', fontSize: 11, color: P.textMuted, whiteSpace: 'nowrap' }}>{fmtStamp(e.createdAt)}</span>
                          </div>
                          {text && <div style={{ fontSize: 12, color: P.slate, marginTop: 1, lineHeight: 1.45, wordBreak: 'break-word' }}>{text}</div>}
                          {e.actor && <div style={{ fontSize: 11, color: P.textMuted, marginTop: 1 }}>by {e.actor.displayName}</div>}
                        </div>
                      </div>
                    )
                  })}
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 12 }}>
                  <input className={cls} value={note} onChange={e => setNote(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addNote() }} placeholder="Add a note to the trail" />
                  <Btn small tone="navy" onClick={addNote} disabled={!note.trim() || busy === 'note'}>Add</Btn>
                </div>
              </Panel>

              {iv.history.length > 0 && (
                <Panel title="Earlier interviews" badge={iv.history.length}>
                  {iv.history.map(h => (
                    <button key={h.id} type="button" onClick={() => onOpen(h.id)}
                      style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', border: 0, borderBottom: '1px solid #F1F5F9', background: 'transparent', cursor: 'pointer', textAlign: 'left', fontFamily: FONT }}>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: P.navy }}>{h.position}</span>
                        <span style={{ fontSize: 11.5, color: P.textMuted }}>{fmtStamp(h.scheduledAt ?? h.createdAt)}</span>
                      </span>
                      <StatusPill s={h.status} /><ResultPill r={h.result} />
                    </button>
                  ))}
                </Panel>
              )}
            </div>
          </div>
        )}
      </div>

      {iv && modal && modal !== 'candidate' && (
        <ActionModal action={modal} iv={iv} meta={meta} onClose={() => setModal(null)}
          onDone={x => after(x, { reschedule: 'Interview rescheduled', cancel: 'Interview cancelled', noshow: 'Marked as no-show', details: 'Details saved', delete: '' }[modal])}
          onDeleted={() => { setModal(null); onChanged(); notify('Interview deleted'); onClose() }} />
      )}
    </>
  )
}
