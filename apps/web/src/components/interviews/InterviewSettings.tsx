'use client'

// Interviews > Settings, Admin only (user, 2026-12-25): the module's colours, its rules, the choices in the candidate
// form's dropdowns and the wording of the invitation email. A colour shows on this screen as it is picked and for
// everyone once saved. The questions themselves are on Interview Form.

import { useState } from 'react'
import { P } from '@/lib/palette'
import { apiPut, errMsg } from '@/lib/api'
import { SALE_HEAD_DEFAULT, inkOn } from '@/lib/saleHead'
import { ColorPicker } from '@/components/ui/ColorPicker'
import StyledSelect from '@/components/ui/StyledSelect'
import { Field } from '@/components/sales/saleUi'
import { FONT, IC, HUES, DURATIONS, Btn, ErrorBox, Panel, Pill, ScreenHead, STATUS, RESULT, inputCls, paint, type HeadOf, type IvSettings } from './shared'

const TONES = { ...RESULT, ...STATUS }
const HEADS: [HeadOf | '', string][] = [['', 'All Interviews'], ['schedule', 'Schedule Interview'], ['walkin', 'Walk-in'], ['form', 'Interview Form']]
/** PillSelect's look: solid navy, so it reads on whatever heading colour is picked */
const pill: React.CSSProperties = { padding: '4px 12px', borderRadius: 40, border: 0, background: P.navy, color: '#fff', fontFamily: FONT, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', cursor: 'pointer' }
const sub: React.CSSProperties = { margin: '0 0 8px', fontSize: 12.5, fontWeight: 700, color: P.navy, fontFamily: FONT }
const note: React.CSSProperties = { margin: '4px 0 0', fontSize: 11.5, fontWeight: 600, color: P.teal, fontFamily: FONT }

/** The choices of one dropdown: a cross removes one, Enter adds one. */
function Choices({ label, value, onChange }: { label: string; value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState('')
  const add = () => {
    const v = text.trim()
    if (v && !value.some(x => x.toLowerCase() === v.toLowerCase())) onChange([...value, v])
    setText('')
  }
  return (
    <div role="group" aria-label={label} style={{ marginBottom: 12, fontFamily: FONT }}><Field label={label}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '6px 8px', border: '1.5px solid #E0DDD5', borderRadius: 8 }}>
        {value.map(v => (
          <span key={v} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 4px 2px 9px', borderRadius: 99, background: P.fillTeal, color: P.navy, fontSize: 12, fontWeight: 600 }}>
            {v}
            <button type="button" aria-label={`Remove ${v}`} title="Remove" disabled={value.length === 1} onClick={() => onChange(value.filter(x => x !== v))}
              style={{ border: 0, background: 'none', color: '#DC2626', fontSize: 15, fontWeight: 700, lineHeight: 1, padding: '0 4px', cursor: value.length === 1 ? 'default' : 'pointer', opacity: value.length === 1 ? 0.3 : 1 }}>×</button>
          </span>
        ))}
        <input value={text} onChange={e => setText(e.target.value)} onBlur={add} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }}
          aria-label={`Add to ${label}`} placeholder="Type one and press Enter" style={{ flex: '1 1 150px', minWidth: 0, border: 0, outline: 0, background: 'none', fontSize: 12.5, color: P.navy, fontFamily: FONT }} />
      </div>
    </Field></div>
  )
}

export default function InterviewSettings({ saved, onBack, onSaved, notify }: {
  saved: IvSettings; onBack: () => void; onSaved: () => Promise<unknown>; notify: (m: string, t?: 'success' | 'error') => void
}) {
  const [s, setS] = useState(saved)
  const [base, setBase] = useState(saved)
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
        <Panel title="Colours" icon={IC.star} action={(s.headColor || Object.keys({ ...s.heads, ...s.colors }).length > 0) && <button type="button" onClick={() => set({ headColor: '', heads: {}, colors: {} })} style={pill}>Standard Colours</button>}>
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

        <Panel title="Dropdown Choices" icon={IC.list}>
          <Choices label="How they found us" value={s.sources} onChange={sources => set({ sources })} />
          <Choices label="Preferred shift" value={s.shifts} onChange={shifts => set({ shifts })} />
          <Choices label="Education" value={s.education} onChange={education => set({ education })} />
          <p style={{ ...note, margin: 0 }}>These are the dropdowns under Experience and Expectations on Schedule Interview and Walk-in. A choice you remove stays on the candidates who already have it.</p>
        </Panel>

        <Panel title="Invitation Email" icon={IC.mail}>
          <Field label="Office address"><input className={inputCls} value={s.office} maxLength={255} onChange={e => set({ office: e.target.value })} placeholder="the Meta Voice office" /></Field>
          <p style={{ ...note, marginBottom: 10 }}>Sent to candidates coming in person when the booking names no place.</p>
          <Field label="Closing lines"><textarea className={`${inputCls} resize-none`} rows={4} maxLength={1000} value={s.emailNote} onChange={e => set({ emailNote: e.target.value })} /></Field>
          <p style={note}>Goes at the end of the invitation and of a new time. Left empty, the standard lines return.</p>
        </Panel>
      </div>
    </div>
  )
}
