'use client'

// Schedule an interview, register a walk-in, or edit a candidate's details. Opens in the screen, not a dialog
// (user, 2026-12-23), in New Sale's look (user, 2026-12-25): the summary bar with the save button, then the section cards.

import { useRef, useState } from 'react'
import { P } from '@/lib/palette'
import { apiPost, apiPut, errMsg } from '@/lib/api'
import { uploadFile, fileHref } from '@/lib/storage'
import StyledSelect from '@/components/ui/StyledSelect'
import DateInput from '@/components/ui/DateInput'
import TimeInput from '@/components/ui/TimeInput'
import { formatTime12h } from '@/lib/utils'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { useCompact } from '@/hooks/useMediaQuery'
import { Field, SectionCard, SummaryItem, ProgressRing, NotSet, Svg, ICONS, BEBAS, CRISP, withAlpha } from '@/components/sales/saleUi'
import { ErrorBox, Btn, Segmented, ScreenHead, CandidateBar, inputCls, FONT, IC, todayPkt, pktParts, fmtDob, lengths, type Candidate, type InterviewFull, type IvSettings, type Meta } from './shared'

const opts = (list: string[] = [], current?: string) => [...list, ...(current && !list.includes(current) ? [current] : [])].map(v => ({ value: v, label: v }))
const GENDERS = ['Male', 'Female', 'Other']

const CAND_KEYS = ['fullName', 'fatherName', 'phone', 'altPhone', 'email', 'cnic', 'gender', 'dateOfBirth', 'city', 'address',
  'education', 'experienceYears', 'callCenterYears', 'lastCompany', 'lastDesignation', 'currentSalary', 'expectedSalary',
  'preferredShift', 'availableFrom', 'source', 'referredBy', 'notes'] as const
type CandForm = Record<(typeof CAND_KEYS)[number], string>

function fromCandidate(c?: Candidate | null): CandForm {
  const out = {} as CandForm
  for (const k of CAND_KEYS) {
    const v = (c as any)?.[k]
    out[k] = v === null || v === undefined ? '' : (k === 'dateOfBirth' || k === 'availableFrom') ? String(v).slice(0, 10) : String(k === 'experienceYears' || k === 'callCenterYears' ? Number(v) : v)
  }
  return out
}

/** 3520211111111 -> 35202-1111111-1 */
const cnicFmt = (raw: string) => {
  const d = raw.replace(/\D/g, '').slice(0, 13)
  return d.length <= 5 ? d : d.length <= 12 ? `${d.slice(0, 5)}-${d.slice(5)}` : `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`
}

export default function CandidateModal({ mode, meta, interview, copyFrom, onClose, onSaved, onLists }: {
  mode: 'schedule' | 'walkin' | 'edit'
  meta: Meta | null
  /** edit: the interview whose candidate is edited */
  interview?: InterviewFull | null
  /** Duplicate (right-click): a new interview with this one's position, form, mode, place, interviewer and time; a new candidate */
  copyFrom?: InterviewFull | null
  onClose: () => void
  onSaved: (iv: InterviewFull) => void
  /** A dropdown got or lost a choice: read `meta` again */
  onLists: () => void
}) {
  const compact = useCompact()
  const [c, setC] = useState<CandForm>(() => fromCandidate(interview?.candidate))
  const [cv, setCv] = useState<{ key: string; name: string } | null>(interview?.candidate.cvKey ? { key: interview.candidate.cvKey, name: interview.candidate.cvName ?? 'CV' } : null)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const forms = meta?.forms ?? [], settings = meta?.settings
  const firstWalkIn = forms[0]   // one form for walk-in and scheduled (user, 2026-12-23)
  const [formId, setFormId] = useState(copyFrom?.formId ?? firstWalkIn?.id ?? '')
  const posFromForm = (id: string) => (forms.find(f => f.id === id)?.name ?? '').replace(/^Walk-in\s+/i, '')
  const [position, setPosition] = useState(() => copyFrom?.position ?? (firstWalkIn ? posFromForm(firstWalkIn.id) : ''))
  const [date, setDate] = useState(todayPkt())
  const [time, setTime] = useState(() => {
    if (copyFrom?.scheduledAt) return pktParts(copyFrom.scheduledAt).time.slice(0, 5)
    const t = pktParts(new Date(Date.now() + 60 * 60_000)); return `${t.time.slice(0, 2)}:00`
  })
  const [duration, setDuration] = useState(String(copyFrom?.durationMin ?? settings?.durationMin ?? 30))
  const [ivMode, setIvMode] = useState(copyFrom?.mode ?? meta?.modes[0] ?? 'In person')
  const [location, setLocation] = useState(copyFrom?.location ?? '')
  const [interviewerId, setInterviewerId] = useState(copyFrom?.interviewerId ?? '')
  const [sendEmail, setSendEmail] = useState(true)

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const set = (k: keyof CandForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setC(p => ({ ...p, [k]: e.target.value }))
  const pick = (k: keyof CandForm) => (v: string) => setC(p => ({ ...p, [k]: v }))
  /** A dropdown whose choices HR keeps here, on the form (user, 2026-12-25) */
  const choices = (key: 'education' | 'preferredShift' | 'source', list: 'education' | 'shifts' | 'sources') => {
    const send = async (value: string, remove = false) => {
      setError('')
      try {
        const s = await apiPut<IvSettings>('/interviews/choices', { list, value, remove })
        if (!remove) pick(key)(s[list].find(x => x.toLowerCase() === value.toLowerCase()) ?? value)
        onLists()
      } catch (e) { setError(errMsg(e, 'Could not change the list.')) }
    }
    return <StyledSelect value={c[key]} onChange={pick(key)} options={opts(settings?.[list], c[key])} placeholder="Select" onAdd={v => send(v)} onRemove={v => send(v, true)} />
  }
  const chooseForm = (id: string) => {
    if (!position || position === posFromForm(formId)) setPosition(posFromForm(id))
    setFormId(id)
  }

  async function onFile(f?: File | null) {
    if (!f) return
    if (f.size > 25 * 1024 * 1024) { setError('The CV must be under 25 MB.'); return }
    setUploading(true); setError('')
    try { const up = await uploadFile(f, 'cv'); setCv({ key: up.url, name: up.fileName }) }
    catch (e) { setError(errMsg(e, 'Could not upload the CV.')) }
    finally { setUploading(false) }
  }

  async function submit() {
    setError('')
    if (!c.fullName.trim()) return setError('Enter the candidate\'s full name.')
    if (!c.phone.trim()) return setError('Enter a phone number.')
    if (mode !== 'edit' && !position.trim()) return setError('Choose the interview form or type the position.')
    setSaving(true)
    try {
      const cand = { ...c, cvKey: cv?.key ?? '', cvName: cv?.name ?? '' }
      const details = { formId: formId || undefined, position, durationMin: duration, mode: ivMode, location, interviewerId: interviewerId || undefined }
      const iv = mode === 'edit' ? await apiPut<InterviewFull>(`/interviews/${interview!.id}/candidate`, cand)
        : mode === 'walkin' ? await apiPost<InterviewFull>('/interviews/walk-in', { ...cand, ...details })
        : await apiPost<InterviewFull>('/interviews', { ...cand, ...details, date, time, sendEmail: sendEmail && !!c.email.trim() })
      onSaved(iv)
    } catch (e) { setError(errMsg(e, 'Could not save.')) }
    finally { setSaving(false) }
  }

  const title = mode === 'edit' ? 'Edit Candidate' : mode === 'walkin' ? 'Walk-in Candidate' : 'Schedule Interview'
  const sub = mode === 'walkin' ? 'Came in without an appointment, the interview starts now' : copyFrom ? `A copy of ${copyFrom.candidate.fullName}'s interview, for a new candidate` : undefined
  const interviewers = (meta?.interviewers ?? []).map(u => ({ value: u.id, label: u.displayName }))
  const filled = (list: string[]) => list.filter(v => v.trim()).length
  const slot = mode === 'schedule' ? [position, date, time] : mode === 'walkin' ? [position] : []   // what the interview card needs
  const who = [c.fullName, c.phone]
  const hasEmail = !!c.email.trim()
  const span = (n: number): React.CSSProperties => ({ gridColumn: compact ? '1 / -1' : `span ${n}`, minWidth: 0 })
  const grid = (cols: number): React.CSSProperties => ({ display: 'grid', gridTemplateColumns: `repeat(${compact ? 1 : cols}, minmax(0, 1fr))`, gap: '10px 12px' })

  const interviewCard = mode !== 'edit' && (
    <SectionCard title="Interview" icon={ICONS.calendar} done={filled(slot)} total={slot.length} complete={filled(slot) === slot.length} style={span(2)}>
      <div style={grid(mode === 'walkin' ? 1 : 2)}>
        <Field label="Interview form"><StyledSelect value={formId} onChange={chooseForm} placeholder="Choose a form" options={forms.map(f => ({ value: f.id, label: f.name }))} /></Field>
        <Field label="Position" required><input className={inputCls} value={position} onChange={e => setPosition(e.target.value)} placeholder="e.g. Medicare Agent" /></Field>
        {mode === 'schedule' && <>
          <Field label="Date" required><DateInput value={date} onChange={e => setDate(e.target.value)} className={inputCls} min={todayPkt()} /></Field>
          <Field label="Time (Pakistan)" required><TimeInput className={inputCls} value={time} onChange={setTime} /></Field>
        </>}
        <Field label="Interviewer"><StyledSelect value={interviewerId} onChange={setInterviewerId} placeholder="Who takes it" options={interviewers} /></Field>
        {mode === 'schedule' && <Field label="Duration"><StyledSelect value={duration} onChange={setDuration} options={lengths(settings, duration)} /></Field>}
        <Field label="Mode"><Segmented tall value={ivMode} onChange={setIvMode} options={[...new Set([...(meta?.modes ?? []), ivMode])].map(m => [m, m] as [string, string])} /></Field>
        {mode === 'schedule' && (
          <Field label={ivMode === 'Video' ? 'Meeting link' : ivMode === 'Phone' ? 'Note for the call' : 'Location'}>
            <input className={inputCls} value={location} onChange={e => setLocation(e.target.value)} placeholder={ivMode === 'Video' ? 'Zoom, Meet or WhatsApp link' : ivMode === 'Phone' ? 'Optional' : settings?.office || 'e.g. Head office, 2nd floor'} />
          </Field>
        )}
      </div>
    </SectionCard>
  )
  const candidateCard = (
    <SectionCard title="Candidate" icon={ICONS.person} done={filled(who)} total={2} complete={filled(who) === 2} style={span(4)}>
      <div style={grid(3)}>
        <Field label="Full name" required><input className={inputCls} value={c.fullName} onChange={set('fullName')} placeholder="As on CNIC" autoFocus={mode === 'edit'} /></Field>
        <Field label="Father name"><input className={inputCls} value={c.fatherName} onChange={set('fatherName')} /></Field>
        <Field label="CNIC"><input className={inputCls} value={c.cnic} onChange={e => setC(p => ({ ...p, cnic: cnicFmt(e.target.value) }))} placeholder="00000-0000000-0" maxLength={15} /></Field>
        <Field label="Phone" required><input className={inputCls} value={c.phone} onChange={set('phone')} placeholder="03XX XXXXXXX" /></Field>
        <Field label="Alternate phone"><input className={inputCls} value={c.altPhone} onChange={set('altPhone')} /></Field>
        <Field label="Email"><input className={inputCls} type="email" value={c.email} onChange={set('email')} placeholder="name@example.com" /></Field>
        <Field label="Gender"><StyledSelect value={c.gender} onChange={pick('gender')} options={opts(GENDERS, c.gender)} placeholder="Select" /></Field>
        <Field label="Date of birth"><DateInput value={c.dateOfBirth} onChange={set('dateOfBirth')} className={inputCls} max={todayPkt()} /></Field>
        <Field label="City"><input className={inputCls} value={c.city} onChange={set('city')} /></Field>
        <div style={{ gridColumn: '1 / -1' }}><Field label="Home address"><input className={inputCls} value={c.address} onChange={set('address')} /></Field></div>
      </div>
    </SectionCard>
  )
  const experienceCard = (
    <SectionCard title="Experience and Expectations" icon={IC.briefcase} done={0} total={0} complete={false} style={span(mode === 'edit' ? 6 : 4)}>
      <div style={grid(mode === 'edit' ? 4 : 3)}>
        <Field label="Education">{choices('education', 'education')}</Field>
        <Field label="Total experience (years)"><input className={inputCls} type="number" min={0} step={0.5} value={c.experienceYears} onChange={set('experienceYears')} /></Field>
        <Field label="Call center experience (years)"><input className={inputCls} type="number" min={0} step={0.5} value={c.callCenterYears} onChange={set('callCenterYears')} /></Field>
        <Field label="Last company"><input className={inputCls} value={c.lastCompany} onChange={set('lastCompany')} /></Field>
        <Field label="Last designation"><input className={inputCls} value={c.lastDesignation} onChange={set('lastDesignation')} /></Field>
        <Field label="Preferred shift">{choices('preferredShift', 'shifts')}</Field>
        <Field label="Current salary (Rs)"><MoneyInput whole className={inputCls} value={c.currentSalary} onChange={v => setC(p => ({ ...p, currentSalary: v }))} /></Field>
        <Field label="Expected salary (Rs)"><MoneyInput whole className={inputCls} value={c.expectedSalary} onChange={v => setC(p => ({ ...p, expectedSalary: v }))} /></Field>
        <Field label="Can join from"><DateInput value={c.availableFrom} onChange={set('availableFrom')} className={inputCls} /></Field>
        <Field label="How they found us">{choices('source', 'sources')}</Field>
        <div style={{ gridColumn: compact ? undefined : 'span 2' }}><Field label="Referred by"><input className={inputCls} value={c.referredBy} onChange={set('referredBy')} placeholder="Name of the employee, if referred" /></Field></div>
      </div>
    </SectionCard>
  )
  const notesCard = (
    <SectionCard title="CV and Notes" icon={ICONS.notes} done={0} total={0} complete={false} style={span(2)}>
      <input ref={fileRef} type="file" accept=".pdf,.doc,.docx,.png,.jpg,.jpeg" style={{ display: 'none' }} onChange={e => { onFile(e.target.files?.[0]); e.target.value = '' }} />
      <Field label="CV">
        {cv ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 56, boxSizing: 'border-box', padding: '0 10px', borderRadius: 8, border: `1.5px solid ${withAlpha(P.teal, 0.35)}`, background: P.fillTeal }}>
            <span style={{ color: P.teal, display: 'flex' }}><Svg d={IC.doc} size={18} /></span>
            <a href={fileHref(cv.key, { name: cv.name })} target="_blank" rel="noreferrer" title={cv.name} style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, color: P.navy, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textDecoration: 'none' }}>{cv.name}</a>
            <Btn small onClick={() => fileRef.current?.click()} disabled={uploading}>Replace</Btn>
            <Btn small tone="danger" onClick={() => setCv(null)}>Remove</Btn>
          </div>
        ) : (
          <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading}
            onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); onFile(e.dataTransfer.files?.[0]) }}
            style={{ width: '100%', height: 56, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 8, border: `1.5px dashed ${withAlpha(P.teal, 0.5)}`, background: P.fillTeal, color: P.teal, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', fontFamily: FONT }}>
            <Svg d={IC.upload} size={16} />{uploading ? 'Uploading...' : 'Attach CV (PDF, Word or image), or drop it here'}
          </button>
        )}
      </Field>
      <div style={{ marginTop: 10, flex: 1, display: 'flex', flexDirection: 'column' }}>
        <Field label="Notes" fill><textarea className={`${inputCls} resize-none`} style={{ flex: 1, minHeight: 90 }} value={c.notes} onChange={set('notes')} placeholder="Languages, accent, availability, who to call for reference" /></Field>
      </div>
    </SectionCard>
  )

  return (
    <div style={{ fontFamily: FONT }}>
      <ScreenHead title={title} sub={sub} onBack={onClose} />
      <CandidateBar eyebrow={mode === 'edit' ? 'Candidate' : mode === 'walkin' ? 'Walk-in' : 'New interview'} name={c.fullName.trim() || 'New Candidate'} sub={c.phone || 'No phone yet'}>
        <SummaryItem icon={IC.briefcase} color={P.teal} label="Position" grow>{(mode === 'edit' ? interview?.position : position) || <NotSet />}</SummaryItem>
        {mode === 'schedule' && <>
          <SummaryItem icon={ICONS.calendar} color={P.teal} label="When">{date && time ? `${fmtDob(date)}, ${formatTime12h(time)}` : <NotSet />}</SummaryItem>
          <SummaryItem icon={ICONS.mail} color={P.teal} label="Invitation">
            {hasEmail
              ? <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}><input type="checkbox" checked={sendEmail} onChange={e => setSendEmail(e.target.checked)} style={{ accentColor: P.teal, width: 14, height: 14 }} />Send by email</label>
              : 'Needs an email'}
          </SummaryItem>
        </>}
        <div style={{ display: 'flex', alignItems: 'center', padding: '8px 6px', flexShrink: 0 }} title="Required fields"><ProgressRing done={filled(slot) + filled(who)} total={slot.length + 2} /></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', marginLeft: 'auto', flexShrink: 0 }}>
          <Btn onClick={onClose}>Cancel</Btn>
          <button type="button" onClick={submit} disabled={saving || uploading}
            style={{ padding: '9px 22px', borderRadius: 10, border: 0, background: `linear-gradient(135deg, ${P.teal} 0%, #0E5F6E 100%)`, color: '#fff', fontFamily: BEBAS, ...CRISP, fontSize: 19, letterSpacing: '0.1em', whiteSpace: 'nowrap', cursor: saving || uploading ? 'not-allowed' : 'pointer', opacity: saving || uploading ? 0.65 : 1, boxShadow: '0 10px 22px -12px rgba(30,132,150,0.9)' }}>
            {saving ? 'Saving...' : mode === 'edit' ? 'Save Changes' : mode === 'walkin' ? 'Start Interview' : 'Schedule Interview'}
          </button>
        </div>
      </CandidateBar>
      <ErrorBox text={error} />
      <div style={{ display: 'grid', gridTemplateColumns: compact ? 'minmax(0, 1fr)' : 'repeat(6, minmax(0, 1fr))', gap: 12 }}>
        {mode === 'edit' ? <>{candidateCard}{notesCard}{experienceCard}</> : <>{interviewCard}{candidateCard}{experienceCard}{notesCard}</>}
      </div>
    </div>
  )
}
