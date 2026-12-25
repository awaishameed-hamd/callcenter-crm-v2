'use client'

// Interviews > Settings, Admin only (user, 2026-12-25), in a bar on top laid out as Excel's, as Accounting's and Payroll's: the
// module's colours, its rules, the lists its forms offer, and the emails with a picture of what the candidate gets. What is set
// is kept at once and shows for everyone. The questions are on Interview Form.

import { useEffect, useState } from 'react'
import { P } from '@/lib/palette'
import { apiPost, apiPut, errMsg } from '@/lib/api'
import { SALE_HEAD_DEFAULT, inkOn } from '@/lib/saleHead'
import { PageTitle } from '@/components/ui/PageChrome'
import { RibbonPage, SettingsList, ListPop, Pop, PopField, popInput, popNote, useSaid, RI } from '@/components/ui/Ribbon'
import { useKept } from '@/lib/drill'
import { FONT, HUES, Pill, STATUS, RESULT, barFill, lengths, paint, rgb, type HeadOf, type IvSettings } from './shared'

const HEADS: [HeadOf | '', string, string][] = [
  ['', 'All Interviews', 'Every heading of Interviews without a colour of its own.'], ['schedule', 'Schedule Interview', 'The form that books an interview.'],
  ['walkin', 'Walk-in', 'The form for someone who came in without a booking.'], ['form', 'Interview Form', 'The questions, and an opened interview.'],
]
type Mail = 'invite' | 'reschedule' | 'cancel'
const MAILS: [Mail, string, string, string][] = [
  ['invite', 'Invitation', RI.mail, P.teal], ['reschedule', 'New Time', RI.calendar, '#B45309'], ['cancel', 'Cancellation', RI.undo, '#B91C1C'],
]
/** Lists the forms offer: key, name, what it is, and the word after each line */
const LISTS = [
  ['sources', 'How They Found Us', RI.people, 'Where candidates hear about the job.'], ['education', 'Education', RI.book, 'The candidate\'s highest education.'],
  ['shifts', 'Preferred Shift', RI.clock, 'The shifts a candidate can ask for.'], ['modes', 'Ways of Interviewing', RI.pin, 'In person, by phone and so on.'], ['durations', 'Interview Lengths', RI.clock, 'What a booking can be set to.'],
] as const
/** These three have words of their own in the emails, so their names stay */
const OWN_WORDS = ['In person', 'Phone', 'Video']
const sample = (background: string, color: string, text: string) => <span style={{ display: 'inline-block', width: 190, boxSizing: 'border-box', padding: '2px 10px', borderRadius: 6, background, color, fontSize: 11, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'middle' }}>{text}</span>

/** The email as the candidate gets it, made by the server that sends it. */
function EmailPreview({ kind, s }: { kind: Mail; s: IvSettings }) {
  const [mail, setMail] = useState<{ subject: string; html: string } | null>(null)
  const [height, setHeight] = useState(480)
  const body = JSON.stringify({ kind, office: s.office, emails: s.emails, emailNote: s.emailNote })
  useEffect(() => {
    let old = false
    apiPost<{ subject: string; html: string }>('/interviews/settings/preview', JSON.parse(body)).then(m => { if (!old) setMail(m) }).catch(() => {})
    return () => { old = true }
  }, [body])
  if (!mail) return null
  return (
    <div style={{ maxWidth: 660, border: `1px solid ${P.border}`, borderRadius: 8, overflow: 'hidden', background: '#fff' }}>
      <p style={{ margin: 0, padding: '7px 12px', borderBottom: `1px solid ${P.border}`, fontSize: 12.5, color: P.navy, fontFamily: FONT }}><b>Subject:</b> {mail.subject}</p>
      <iframe title="Email preview" sandbox="allow-same-origin" srcDoc={mail.html} onLoad={e => setHeight(e.currentTarget.contentDocument?.documentElement.scrollHeight ?? 480)} style={{ display: 'block', width: '100%', height, border: 0 }} />
    </div>
  )
}

export default function InterviewSettings({ saved, onBack, onSaved }: { saved: IvSettings; onBack: () => void; onSaved: () => Promise<unknown> }) {
  const [s, setS] = useState(saved)
  const [page, setPage] = useKept<string>('part', 'colours')   // a tab, or an email
  const [pop, setPop] = useState<{ key: string; days?: number } | null>(null)
  const [said, say] = useSaid()
  // The company's colour, until Interviews has one of its own
  const saleHead = getComputedStyle(document.documentElement).getPropertyValue('--sale-head').trim() || SALE_HEAD_DEFAULT

  /** Only what is sent changes */
  async function save(b: object, url = '/interviews/settings') { setS(await apiPut<IvSettings>(url, b)); say({ text: 'Saved' }); onSaved() }
  const set = (b: Partial<IvSettings>) => save(b).catch(e => say({ bad: true, text: errMsg(e, 'It could not be saved.') }))
  const open = (key: string) => () => setPop({ key })
  const close = () => setPop(null)
  const own = !!s.headColor || Object.keys({ ...s.heads, ...s.bars, ...s.colors }).length > 0
  // Fewer days than now rejects people within the hour, so it is asked first
  const setDays = (v: number | null) => { const days = v ?? 0; if (days && (!s.autoRejectDays || days < s.autoRejectDays)) setPop({ key: 'sooner', days }); else set({ autoRejectDays: days }) }

  const tones = (group: typeof STATUS | typeof RESULT, note: string) => (Object.keys(group) as (keyof typeof HUES)[]).map(k => {
    const t = (group as Record<string, { label: string; bg: string; text: string }>)[k]
    return { key: k, kind: 'color', label: t.label, at: s.colors[k] ?? HUES[k][3], onSet: (c: string) => set({ colors: { ...s.colors, [k]: c } }), shows: <Pill bg={t.bg} text={t.text}>{t.label}</Pill>, note }
  })
  const kind = MAILS.find(m => m[0] === page)?.[0]
  const mail: Mail = kind ?? 'invite', mailName = MAILS.find(m => m[0] === mail)![1]
  const tabs = [
    { key: 'colours', name: 'Colours', groups: [
      { name: 'Headings', items: HEADS.map(([k, label, note]) => { const c = (k && s.heads[k]) || s.headColor || saleHead; return { key: `head-${k}`, kind: 'color', label, at: c, onSet: (v: string) => set(k ? { heads: { ...s.heads, [k]: v } } : { headColor: v }), shows: sample(c, inkOn(c), label), note } }) },
      { name: 'Behind the candidate\'s name', items: HEADS.flatMap(([k, label, note]) => { if (!k) return []; const c = s.bars[k] ?? P.teal; return [{ key: `bar-${k}`, kind: 'color', label, at: c, onSet: (v: string) => set({ bars: { ...s.bars, [k]: v } }), shows: sample(barFill(rgb(c)), inkOn(c), label), note }] }) },
      { name: 'Statuses', items: tones(STATUS, 'Where an interview stands.') },
      { name: 'Results', items: tones(RESULT, 'What was decided about the candidate.') },
      { name: 'Reset', items: [{ key: 'reset', kind: 'big', label: 'Standard Colours', icon: RI.undo, disabled: !own, onClick: () => set({ headColor: '', heads: {}, bars: {}, colors: {} }), hint: 'Every colour of this tab goes back to the standard one' }] },
    ] },
    { key: 'rules', name: 'Rules and Lists', groups: [
      { name: 'Candidates', items: [
        { key: 'autoRejectDays', kind: 'num', label: 'Reject undecided after', at: s.autoRejectDays || null, min: 1, max: 365, empty: 'Never', unit: 'days', onSet: setDays, note: 'Someone who came or was interviewed and has no result this long is rejected by itself. Empty: nobody is.' },
        { key: 'reminderMinutes', kind: 'num', label: 'Remind HR before', at: s.reminderMinutes, min: 5, max: 240, unit: 'minutes', onSet: (v: number) => set({ reminderMinutes: v }), note: 'A reminder this long before each booked interview.' },
        { key: 'durationMin', kind: 'pick', label: 'Usual length', width: 100, at: s.durationMin, onSet: (v: string) => set({ durationMin: Number(v) }), options: lengths(s, s.durationMin), note: 'What a new booking starts with.' },
      ] },
      { name: 'Lists on the forms', items: LISTS.map(([key, label, icon, note], i) => ({ key, label, icon, tone: i % 2 ? '#1E5AA8' : P.teal, onClick: open(key), shows: s[key].join(', '), words: 'dropdown choices list', note: `${note} Candidates who already have one that is removed keep it.` })) },
    ] },
    { key: 'emails', name: 'Emails', groups: [
      { name: 'Email to see and word', items: MAILS.map(([k, label, icon, tone]) => ({ key: k, kind: 'big', label, icon, tone, active: k === mail, onClick: () => setPage(k), words: 'email candidate' })) },
      { name: mailName, items: [
        { key: 'opening', label: 'Opening Lines', icon: RI.doc, onClick: open('opening'), words: 'email wording' },
        { key: 'closing', label: 'Closing Lines', icon: RI.doc, tone: '#1E5AA8', onClick: open('closing'), words: 'email wording' },
      ] },
      { name: 'In person', items: [{ key: 'office', kind: 'big', label: 'Office Address', icon: RI.pin, tone: '#B45309', onClick: open('office'), words: 'email location where' }] },
    ] },
  ]
  const at = tabs.find(t => t.key === (kind ? 'emails' : page)) ?? tabs[0]
  const list = LISTS.find(l => l[0] === pop?.key)
  const minutes = list?.[0] === 'durations'
  const shared = 'Invitation and New Time share it.'
  return (
    <div style={{ display: 'contents', ...paint(s) }}>
      <RibbonPage title="Interview Settings" find="Find a setting" at={kind ?? at.key} tabs={tabs} tab={at.key} onTab={setPage} right={said} onBack={onBack}>
        <div style={{ display: 'flex', alignItems: 'center', minHeight: 52, margin: '-16px 0 8px' }}><PageTitle>{at.key === 'emails' ? `${mailName} Email` : at.name}</PageTitle></div>
        {at.key === 'emails' ? <EmailPreview kind={mail} s={s} /> : <SettingsList tab={at} id={`interview-settings-${at.key}`} />}
        {list && <ListPop key={list[0]} title={list[1]} list={s[list[0]]} onClose={close} onSave={(values: unknown[]) => save({ list: list[0], values }, '/interviews/choices')}
          {...(minutes ? { suffix: 'minutes', placeholder: 'Minutes, for example 75', sort: (a: number, b: number) => a - b, clean: (t: string) => { if (!/^\d{1,3}$/.test(t) || Number(t) < 5 || Number(t) > 480) throw new Error('Type minutes from 5 to 480.'); return Number(t) } } : {})}
          {...(list[0] === 'modes' ? { named: (v: string) => OWN_WORDS.includes(v), note: 'The first one is picked on a new booking.' } : {})} />}
        {pop?.key === 'sooner' && (
          <Pop title="Reject Undecided Candidates" width={340} saveLabel={`After ${pop.days} Days`} onClose={close} onSave={() => save({ autoRejectDays: pop.days })}>
            <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.45, color: P.navy }}>Everyone already undecided for over {pop.days} days is rejected within the hour.</p>
          </Pop>
        )}
        {pop?.key === 'opening' && <WordsPop title={`${mailName}, Opening Lines`} value={s.emails[mail]} onClose={close} onSave={v => save({ emails: { [mail]: v } })}
          note="{position}, {when} and {company} become the interview's own. Left empty, the standard lines come back." />}
        {pop?.key === 'closing' && <WordsPop title={`${mailName}, Closing Lines`} value={mail === 'cancel' ? s.emails.cancelEnd : s.emailNote} onClose={close} onSave={v => save(mail === 'cancel' ? { emails: { cancelEnd: v } } : { emailNote: v })}
          note={`${mail === 'cancel' ? '' : `${shared} `}Left empty, the standard lines come back.`} />}
        {pop?.key === 'office' && <WordsPop title="Office Address" value={s.office} max={255} rows={2} onClose={close} onSave={v => save({ office: v })}
          note={`Where an in-person interview is, unless the booking names another place. ${shared} Left empty, it is the address in Accounting Settings, Company Profile.`} />}
      </RibbonPage>
    </div>
  )
}

function WordsPop({ title, value, note, max = 1000, rows = 5, onSave, onClose }: { title: string; value: string; note: string; max?: number; rows?: number; onSave: (v: string) => Promise<void>; onClose: () => void }) {
  const [v, setV] = useState(value)
  return (
    <Pop title={title} width={420} onClose={onClose} onSave={() => onSave(v)}>
      <PopField label={title.split(', ').at(-1)}><textarea value={v} rows={rows} maxLength={max} autoFocus onChange={e => setV(e.target.value)} style={{ ...popInput, height: 'auto', padding: '6px 8px', lineHeight: 1.45, resize: 'none', display: 'block' } as React.CSSProperties} /></PopField>
      <p style={popNote as React.CSSProperties}>{note}</p>
    </Pop>
  )
}
