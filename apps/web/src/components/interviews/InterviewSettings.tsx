'use client'

// Interviews > Settings, Admin only (user, 2026-12-25): the module's colours, its rules and the wording of the emails,
// with the email shown as a candidate gets it. A colour shows on this screen as it is picked and for everyone once saved.
// The questions are on Interview Form, and a dropdown's choices are kept on the candidate form itself.

import { useEffect, useState } from 'react'
import { P } from '@/lib/palette'
import { apiPost, apiPut, errMsg } from '@/lib/api'
import { SALE_HEAD_DEFAULT, inkOn } from '@/lib/saleHead'
import { ColorPicker } from '@/components/ui/ColorPicker'
import PillSelect from '@/components/ui/PillSelect'
import StyledSelect from '@/components/ui/StyledSelect'
import { Field } from '@/components/sales/saleUi'
import { FONT, IC, HUES, DURATIONS, Btn, ErrorBox, Panel, Pill, ScreenHead, STATUS, RESULT, barFill, inputCls, paint, rgb, type HeadOf, type IvSettings } from './shared'

const TONES = { ...RESULT, ...STATUS }
const HEADS: [HeadOf | '', string][] = [['', 'All Interviews'], ['schedule', 'Schedule Interview'], ['walkin', 'Walk-in'], ['form', 'Interview Form']]
type Mail = 'invite' | 'reschedule' | 'cancel'
const MAILS: { value: Mail; label: string }[] = [{ value: 'invite', label: 'Invitation' }, { value: 'reschedule', label: 'New Time' }, { value: 'cancel', label: 'Cancellation' }]
const COLUMN: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }
/** PillSelect's look: solid navy, so it reads on whatever heading colour is picked */
const pill: React.CSSProperties = { padding: '4px 12px', borderRadius: 40, border: 0, background: P.navy, color: '#fff', fontFamily: FONT, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', cursor: 'pointer' }
const sub: React.CSSProperties = { margin: '0 0 8px', fontSize: 12.5, fontWeight: 700, color: P.navy, fontFamily: FONT }
const note: React.CSSProperties = { margin: '4px 0 0', fontSize: 11.5, fontWeight: 600, color: P.teal, fontFamily: FONT }

/** The email as the candidate gets it, made by the server that sends it, with the wording as it stands on the screen. */
function EmailPreview({ kind, s }: { kind: Mail; s: IvSettings }) {
  const [mail, setMail] = useState<{ subject: string; html: string } | null>(null)
  const [height, setHeight] = useState(480)
  const body = JSON.stringify({ kind, office: s.office, emails: s.emails, emailNote: s.emailNote })
  useEffect(() => {
    let old = false
    const t = setTimeout(() => apiPost<{ subject: string; html: string }>('/interviews/settings/preview', JSON.parse(body)).then(m => { if (!old) setMail(m) }).catch(() => {}), 300)
    return () => { old = true; clearTimeout(t) }
  }, [body])
  if (!mail) return null
  return (
    <div style={{ border: `1px solid ${P.border}`, borderRadius: 8, overflow: 'hidden' }}>
      <p style={{ margin: 0, padding: '7px 12px', borderBottom: `1px solid ${P.border}`, fontSize: 12.5, color: P.navy, fontFamily: FONT }}><b>Subject:</b> {mail.subject}</p>
      <iframe title="Email preview" sandbox="allow-same-origin" srcDoc={mail.html} onLoad={e => setHeight(e.currentTarget.contentDocument?.documentElement.scrollHeight ?? 480)} style={{ display: 'block', width: '100%', height, border: 0 }} />
    </div>
  )
}

export default function InterviewSettings({ saved, onBack, onSaved, notify }: {
  saved: IvSettings; onBack: () => void; onSaved: () => Promise<unknown>; notify: (m: string, t?: 'success' | 'error') => void
}) {
  const [s, setS] = useState(saved)
  const [base, setBase] = useState(saved)
  const [mail, setMail] = useState<Mail>('invite')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dirty = JSON.stringify(s) !== JSON.stringify(base)
  const set = (p: Partial<IvSettings>) => setS(x => ({ ...x, ...p }))
  const num = (k: 'autoRejectDays' | 'reminderMinutes') => ({ className: inputCls, inputMode: 'numeric' as const, value: String(s[k]), onChange: (e: React.ChangeEvent<HTMLInputElement>) => set({ [k]: Number(e.target.value.replace(/\D/g, '').slice(0, 3)) }) })
  // The company's colour, until Interviews has one of its own
  const saleHead = getComputedStyle(document.documentElement).getPropertyValue('--sale-head').trim() || SALE_HEAD_DEFAULT
  const sooner = s.autoRejectDays > 0 && (!base.autoRejectDays || s.autoRejectDays < base.autoRejectDays)

  async function save() {
    setBusy(true); setError('')
    try { const r = await apiPut<IvSettings>('/interviews/settings', s); setS(r); setBase(r); await onSaved(); notify('Settings saved') }
    catch (e) { setError(errMsg(e, 'Could not save the settings.')) }
    finally { setBusy(false) }
  }
  const back = () => { if (!dirty || confirm('Discard the changes to the settings?')) onBack() }

  return (
    <div style={{ display: 'contents', ...paint(s) }}>
      <ScreenHead title="Interview Settings" onBack={back} actions={dirty && <Btn tone="primary" icon={IC.check} onClick={save} disabled={busy}>{busy ? 'Saving...' : 'Save Settings'}</Btn>} />
      <ErrorBox text={error} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: 12, alignItems: 'start' }}>
        <div style={COLUMN}>
          <Panel title="Colours" icon={IC.star} action={(s.headColor || Object.keys({ ...s.heads, ...s.bars, ...s.colors }).length > 0) && <button type="button" onClick={() => set({ headColor: '', heads: {}, bars: {}, colors: {} })} style={pill}>Standard Colours</button>}>
            <p style={sub}>Headings</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px 20px' }}>
              {HEADS.map(([k, label]) => {
                const c = (k && s.heads[k]) || s.headColor || saleHead
                return (
                  <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <ColorPicker value={c} onPick={v => set(k ? { heads: { ...s.heads, [k]: v } } : { headColor: v })} />
                    <span style={{ flex: 1, padding: '6px 14px', borderRadius: 8, background: c, color: inkOn(c), fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontFamily: FONT }}>{label}</span>
                  </div>
                )
              })}
            </div>
            <p style={{ ...note, margin: '8px 0 14px' }}>All Interviews colours every heading; pick one of the other three to give that form its own. Interview Form also covers an opened interview.</p>
            <p style={sub}>Strip behind the candidate's name</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px 20px', marginBottom: 14 }}>
              {HEADS.map(([k, label]) => {
                if (!k) return null
                const c = s.bars[k] ?? P.teal
                return (
                  <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <ColorPicker value={c} onPick={v => set({ bars: { ...s.bars, [k]: v } })} />
                    <span style={{ flex: 1, padding: '6px 14px', borderRadius: 8, border: `1px solid ${P.border}`, background: barFill(rgb(c)), color: inkOn(c), fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontFamily: FONT }}>{label}</span>
                  </div>
                )
              })}
            </div>
            <p style={sub}>Statuses and results</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px 20px' }}>
              {(Object.keys(TONES) as (keyof typeof HUES)[]).map(k => (
                <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <ColorPicker value={s.colors[k] ?? HUES[k][3]} onPick={c => set({ colors: { ...s.colors, [k]: c } })} />
                  <Pill bg={TONES[k].bg} text={TONES[k].text}>{TONES[k].label}</Pill>
                </div>
              ))}
            </div>
            <p style={{ ...note, marginTop: 10 }}>Sales keep their own heading colour from Sale Form.</p>
          </Panel>

          <Panel title="Rules" icon={IC.clock}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px 12px', alignItems: 'start' }}>
              <div>
                <Field label="Reject undecided candidates after (days)"><input {...num('autoRejectDays')} /></Field>
                <p style={{ ...note, ...(sooner ? { color: '#B91C1C' } : {}) }}>{!s.autoRejectDays ? 'Switched off: nobody is rejected automatically.' : sooner ? `Once saved, everyone already undecided for over ${s.autoRejectDays} days is rejected within the hour.` : '0 switches it off.'}</p>
              </div>
              <div>
                <Field label="Remind HR before an interview (minutes)"><input {...num('reminderMinutes')} /></Field>
                <p style={note}>From 5 to 240.</p>
              </div>
              <Field label="Usual interview length"><StyledSelect value={String(s.durationMin)} onChange={v => set({ durationMin: Number(v) })} options={DURATIONS} /></Field>
            </div>
          </Panel>
        </div>

        <Panel title="Emails to Candidates" icon={IC.mail} action={<PillSelect align="right" searchable={false} value={mail} onChange={v => setMail(v as Mail)} options={MAILS} />}>
          {mail !== 'cancel' && <>
            <Field label="Office address"><input className={inputCls} value={s.office} maxLength={255} onChange={e => set({ office: e.target.value })} /></Field>
            <p style={{ ...note, marginBottom: 10 }}>Shown as Where for an in-person interview, unless the booking names another place.</p>
          </>}
          <Field label="Opening lines"><textarea className={`${inputCls} resize-none`} rows={3} maxLength={1000} value={s.emails[mail]} onChange={e => set({ emails: { ...s.emails, [mail]: e.target.value } })} /></Field>
          <div style={{ marginTop: 10 }}><Field label="Closing lines"><textarea className={`${inputCls} resize-none`} rows={3} maxLength={1000} value={mail === 'cancel' ? s.emails.cancelEnd : s.emailNote}
            onChange={e => set(mail === 'cancel' ? { emails: { ...s.emails, cancelEnd: e.target.value } } : { emailNote: e.target.value })} /></Field></div>
          <p style={{ ...note, marginBottom: 12 }}>{'{position} and {when} become the candidate\'s own. A box left empty goes back to the standard lines.'}{mail !== 'cancel' && ' Invitation and New Time share the address and the closing lines.'}</p>
          <p style={sub}>What the candidate gets</p>
          <EmailPreview kind={mail} s={s} />
        </Panel>
      </div>
    </div>
  )
}
