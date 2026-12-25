// @ts-nocheck
'use client'

// Settings, on the main side bar for an admin or director (user, 2026-12-25): one bar on top laid out as Excel's, its tabs the
// sections of the side bar, each with its own settings. Accounting, Payroll and Interviews have pages of their own, opened from here.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import api, { apiGet, apiPut, errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import { useKept } from '@/lib/drill'
import { goAccounting } from '@/lib/accountingNav'
import { crmOptions } from '@/lib/crmOptions'
import { SALE_HEAD_DEFAULT, inkOn, paintSaleHead } from '@/lib/saleHead'
import Toast from '@/components/ui/Toast'
import { RibbonPage, SettingsList, ListPop, Pop, popInput, popNote, useSaid, RI } from '@/components/ui/Ribbon'
import { GRAD } from '@/components/crm/shared'
import { FormManagementTab } from '@/components/crm/FormManagementTab'
import { UserAccessTab } from '@/components/crm/UserAccessTab'
import VerticalsManager from '@/components/admin/VerticalsManager'
import { workingDaysRules } from './AttendanceSettings'
import AttendanceApplicabilitySettings from './AttendanceApplicabilitySettings'

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}` }))
const clock = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
/** Every quarter of an hour, with the time in use when it is another */
const times = (now) => [...new Set([...Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`), now])].sort().map(t => ({ value: t, label: clock(t) }))
const ROLES = [['ADMIN', 'Admin', 30], ['DIRECTOR', 'Director', 30], ['HR_MANAGER', 'HR Manager', 7], ['MANAGER', 'Manager', 7]]
const editDays = (raw) => { let d = {}; try { d = JSON.parse(raw ?? '{}') ?? {} } catch { /* the usual days */ } return Object.fromEntries(ROLES.map(([r, , usual]) => [r, d[r] ?? usual])) }
/** Settings that are a table or a form of their own, shown under the bar */
const SCREENS = { access: 'User Access Levels', verticals: 'Verticals', lineForm: 'Line Form', saleForm: 'Sale Form', staff: 'Who Attendance Applies To', profileForm: 'Profile Form' }
const FORMS = { lineForm: 'client', saleForm: 'sale', profileForm: 'user' }

export default function SettingsPage() {
  const { user } = useAuth(), router = useRouter(), admin = user?.role === 'ADMIN'
  const [page, setPage] = useKept('part', 'dashboard')   // a tab or a screen of the bar
  const [att, setAtt] = useState(null), [opt, setOpt] = useState(null), [head, setHead] = useState(SALE_HEAD_DEFAULT)
  const [pop, setPop] = useState(null), [toast, setToast] = useState(null), [said, say] = useSaid()
  const bad = (e) => say({ bad: true, text: errMsg(e, 'It could not be saved.') })
  useEffect(() => {
    Promise.all([apiGet('/attendance/settings'), crmOptions(), apiGet('/crm/sale-head-color')])
      .then(([a, o, c]) => { setAtt(a); setOpt(o); setHead(c.color ?? SALE_HEAD_DEFAULT) }).catch(e => say({ bad: true, text: errMsg(e, 'The settings could not be read.') }))
  }, []) // eslint-disable-line

  async function saveAtt(key, value) { const r = (await api.patch(`/attendance/settings/${key}`, { value })).data.data; setAtt(x => ({ ...x, [key]: r?.value ?? value })); say({ text: 'Saved' }) }
  async function saveOpt(b) { setOpt(await apiPut('/crm/options', b)); say({ text: 'Saved' }) }
  const a = (key, value) => saveAtt(key, value).catch(bad)
  const screen = (key, icon, note, more = {}) => ({ key, kind: 'big', label: SCREENS[key], icon, note, width: 84, active: page === key, onClick: () => setPage(key), shows: 'Open', ...more })
  const link = (label, icon, onClick, note, more = {}) => ({ key: label, kind: 'big', label, icon, onClick, note, width: 80, shows: 'Open', ...more })
  const base = `/${(user?.role ?? 'admin').toLowerCase()}`
  const acc = (part) => () => { goAccounting('settings', part); router.push(`${base}/accounting`) }
  const pay = (part) => () => router.push(`${base}/payroll?screen=${encodeURIComponent('{"name":"settings"}')}&part=${part}`)
  const hr = (part) => () => router.push(`${base}/hr?screen=settings&part=${part}`)

  let shift = ['19', '4']
  try { const s = JSON.parse(att?.shift_hours ?? ''); shift = s[Object.keys(s).sort().at(-1)].split('-') } catch { /* the usual hours */ }
  // The times of a day: a weekend day without its own takes the weekday's
  const day = (d, name) => {
    const k = (x) => (d ? `${d}_${x}` : x), at = (x, or) => att[k(x)] ?? att[x] ?? or, on = !d || att[`${d}_attendance_enabled`] === 'true'
    return { name, items: [
      ...(d ? [{ key: k('on'), kind: 'check', label: `${name} is a working day`, on, onSet: v => a(`${d}_attendance_enabled`, v ? 'true' : 'false'), note: 'Off: a day off, no attendance is marked.' }] : []),
      ...(on ? [
        { key: k('from'), kind: 'pick', label: 'Counted from', width: 92, at: at('reporting_time', '09:00'), options: times(at('reporting_time', '09:00')), onSet: v => a(k('reporting_time'), v), name: `${name}: counted from`, note: 'A sign-in before this time does not mark attendance.' },
        { key: k('login'), kind: 'pick', label: 'Login time', width: 92, at: at('login_time', '10:00'), options: times(at('login_time', '10:00')), onSet: v => a(k('login_time'), v), name: `${name}: login time`, note: 'Late minutes are counted from this time.', newColumn: !!d },
        { key: k('grace'), kind: 'num', label: 'Late margin', at: Number(at('grace_period_minutes', 15)), min: 1, max: 120, unit: 'minutes', onSet: v => a(k('grace_period_minutes'), String(v)), name: `${name}: late margin`, note: 'Later than this after the login time is late.' },
      ] : []),
    ] }
  }
  const only = (...x) => (admin ? x : [])
  const tabs = !att || !opt ? [] : [
    { key: 'dashboard', name: 'Dashboard', groups: [{ name: 'Shift', items: [
      { key: 'shift-from', kind: 'pick', label: 'From', width: 84, at: shift[0], options: HOURS, onSet: v => a('shift_hours', `${v}-${shift[1]}`), words: 'shift hours time', name: 'Shift starts', note: 'Pakistan time. The Sales Dashboard and Performance count a day by it. From today on; earlier days keep their hours.' },
      { key: 'shift-to', kind: 'pick', label: 'To', width: 84, at: shift[1], options: HOURS, onSet: v => a('shift_hours', `${shift[0]}-${v}`), words: 'shift hours time', name: 'Shift ends', note: 'A day\'s target is spread over these hours.' },
    ] }] },
    ...only({ key: 'team', name: 'My Team', first: 'access', groups: [{ name: 'Sign-in', items: [screen('access', RI.key, 'Who is an agent, manager, director or admin.', { words: 'role permission' })] }] }),
    { key: 'clients', name: 'Clients', first: 'verticals', groups: [{ name: 'Lines', items: [screen('verticals', RI.tag, 'The verticals, their colours and order.', { words: 'campaign' }), ...only(screen('lineForm', RI.list, 'The fields of a client line.', { tone: '#1E5AA8' }))] }] },
    { key: 'approvals', name: 'Approvals', groups: [{ name: 'Rejecting a sale', items: [{ key: 'reasons', kind: 'big', label: 'Reasons of Cancellation', icon: RI.list, tone: '#B91C1C', width: 90, onClick: () => setPop('reasons'), shows: opt.cancelReasons.join(', '), note: 'What a manager or director picks when a sale is rejected. Sales keep the reason they have.' }] }] },
    ...only({ key: 'sales', name: 'Sales Report', groups: [{ name: 'The sale form', items: [
      screen('saleForm', RI.list, 'The fields of the New Sale page.'),
      { key: 'head', kind: 'color', label: 'Heading colour', at: head, note: 'On every sale box: New Sale, Approvals and the Sales Report.', words: 'color sale box', shows: <span style={{ padding: '2px 10px', borderRadius: 6, background: head, color: inkOn(head), fontSize: 11, fontWeight: 700 }}>Personal Information</span>,
        onSet: c => { setHead(c); apiPut('/crm/sale-head-color', { color: c }).then(() => { paintSaleHead(c); say({ text: 'Saved' }) }).catch(bad) } },
    ] }] }),
    { key: 'performance', name: 'Performance', groups: [{ name: 'Targets', items: [
      { key: 'rate', kind: 'num', label: '1 CPA counts as', at: opt.cpaToCpl, min: 1, max: 1000, unit: 'CPL', onSet: v => apiPut('/performance/rate', { cpaToCpl: v }).then(r => { setOpt(o => ({ ...o, cpaToCpl: r.cpaToCpl })); say({ text: 'Saved' }) }).catch(bad), words: 'rate target', note: 'From this month on; earlier months keep what they were counted with.' },
      link('Agents\' Targets', RI.chart, () => router.push(`${base}/performance`), 'Each agent\'s monthly target is set on the Performance page.'),
    ] }] },
    { key: 'attendance', name: 'Attendance', groups: [day('', 'Monday to Friday'), day('saturday', 'Saturday'), day('sunday', 'Sunday'), { name: 'Who', items: [
      { key: 'editing', kind: 'big', label: 'Who Can Edit', icon: RI.lock, tone: '#B45309', onClick: () => setPop('editing'), words: 'working days window permission', shows: ROLES.filter(([r]) => editDays(att.edit_days)[r] > 0).map(([, n]) => n).join(', ') || 'Nobody', note: 'Who may change attendance and working days, and how many days back.' },
      screen('staff', RI.people, 'Whose attendance is marked, by person or a whole role.', { label: 'Staff It Applies To', words: 'applicability' }),
    ] }] },
    ...only({ key: 'interviews', name: 'Interviews', groups: [{ name: 'Interview Settings', items: [
      link('Colours', RI.star, hr('colours'), 'Headings, statuses and results.', { tone: '#B7791F' }), link('Rules and Lists', RI.list, hr('rules'), 'Reminders, automatic rejection, and the lists of the forms.'), link('Emails', RI.mail, hr('invite'), 'What a candidate is sent.', { tone: '#1E5AA8' }),
    ] }] }),
    { key: 'accounting', name: 'Accounting', groups: [{ name: 'Accounting Settings', items: [
      link('Company and Logo', RI.building, acc('company'), 'The name, logo and address on every invoice, pay slip and email.', { words: 'profile' }), link('Books and Entries', RI.book, acc('books'), 'The books lock, currencies, payment methods, terms and reasons.'),
      link('Tax and FBR', RI.percent, acc('tax'), 'Sales tax, withholding and FBR.', { tone: '#B45309' }), link('Fixed Assets', RI.cube, acc('fixed'), 'Asset classes, rooms and depreciation.'), link('Data and Records', RI.upload, acc('data'), 'Imports and the audit trail.', { tone: '#6D28D9' }),
    ] }] },
    { key: 'payroll', name: 'Payroll', groups: [{ name: 'Payroll Settings', items: [
      link('Rules', RI.clock, pay('rules'), 'The salary month, leaves, punctuality, late coming and the pay slip.', { tone: '#B45309' }), link('Columns', RI.grid, pay('salary'), 'The columns of the payroll sheet and the auto rules.', { tone: '#1E5AA8' }),
      link('Staff and Accounts', RI.people, pay('staff'), 'Who is on payroll, and the accounts it posts to.'), link('Tax and Statutory', RI.percent, pay('statutory'), 'Income tax, EOBI, provident fund, gratuity and loans.', { tone: '#6D28D9' }),
    ] }] },
    { key: 'invoicing', name: 'Invoicing', groups: [{ name: 'Client invoices', items: [
      link('Due Date and Methods', RI.calendar, acc('books'), 'When client invoices fall due, and how clients pay. In Accounting Settings, Books and Entries.', { width: 90 }), link('Logo and Address', RI.building, acc('company'), 'What stands at the top of an invoice.', { tone: '#1E5AA8' }),
    ] }] },
    { key: 'chats', name: 'Chats', groups: [{ name: 'Messages', items: [
      { key: 'edit', kind: 'num', label: 'Can be edited for', at: opt.chatEditMinutes || null, min: 1, max: 1440, unit: 'minutes', empty: 'Never', onSet: v => saveOpt({ chatEditMinutes: v ?? 0 }).catch(bad), words: 'chat message edit', name: 'A message can be edited for', note: 'After it is sent, by the one who sent it. Empty: never.' },
    ] }] },
    ...only({ key: 'profile', name: 'Profile', first: 'profileForm', groups: [{ name: 'Employee profile', items: [screen('profileForm', RI.list, 'The fields of an employee\'s profile.')] }] }),
  ]
  const at = tabs.find(t => t.key === page) ?? tabs.find(t => t.groups.some(g => g.items.some(i => i.key === page))) ?? tabs[0]
  const shown = SCREENS[page] && page !== at?.key ? page : at?.first
  const saveButton = ({ onClick, saving }) => <button type="button" onClick={onClick} disabled={saving} style={{ padding: '6px 16px', border: 0, borderRadius: 7, background: GRAD, color: '#fff', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', opacity: saving ? 0.6 : 1 }}>{saving ? 'Saving' : 'Save Changes'}</button>
  return (
    <RibbonPage title="Settings" find="Find a setting" at={shown ?? at?.key} tabs={tabs} tab={at?.key} onTab={setPage} right={said}>
      {at && <>
        {shown === 'access' ? <UserAccessTab setToast={setToast} /> : shown === 'verticals' ? <VerticalsManager /> : shown === 'staff' ? <AttendanceApplicabilitySettings />
          : FORMS[shown] ? <div style={{ background: '#fff', borderRadius: 12, padding: '14px 18px' }}><FormManagementTab key={shown} formType={FORMS[shown]} formLabel={SCREENS[shown]} setToast={setToast} saveButton={saveButton} /></div>
          : <SettingsList tab={at} id={`settings-${at.key}`} />}
      </>}
      {pop === 'reasons' && <ListPop title="Reasons of Cancellation" list={opt.cancelReasons} onClose={() => setPop(null)} onSave={cancelReasons => saveOpt({ cancelReasons })} note="Sales already rejected keep the reason they have." />}
      {pop === 'editing' && <EditingPop att={att} onClose={() => setPop(null)} onSave={async (days, win) => { await saveAtt('edit_days', JSON.stringify(days)); await saveAtt('working_days_edit', JSON.stringify(win)) }} />}
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </RibbonPage>
  )
}

/** Who may change attendance and working days; an empty box: that role cannot */
function EditingPop({ att, onSave, onClose }) {
  const [days, setDays] = useState(() => editDays(att.edit_days)), [win, setWin] = useState(() => workingDaysRules(att.working_days_edit))
  const cols = { display: 'grid', gridTemplateColumns: '1fr 92px 92px 92px', gap: 8, alignItems: 'center' }
  const box = (label, v, onSet) => <input inputMode="numeric" aria-label={label} value={v ?? ''} placeholder="Cannot" onChange={e => { const t = e.target.value.replace(/\D/g, ''); onSet(t === '' ? null : Math.min(365, Number(t))) }} style={{ ...popInput, height: 24, textAlign: 'center' }} />
  return (
    <Pop title="Who Can Edit" width={430} onClose={onClose} onSave={() => onSave(Object.fromEntries(ROLES.map(([r]) => [r, days[r] ?? 0])), win)}>
      <div style={{ ...cols, fontSize: 11, fontWeight: 700, color: P.teal, textAlign: 'center' }}><span /><span>Attendance, days back</span><span>Working days, days back</span><span>Working days, days ahead</span></div>
      {ROLES.map(([r, label]) => (
        <div key={r} style={cols}>
          <span style={{ fontSize: 12.5, color: P.navy }}>{label}</span>
          {box(`${label}, attendance days back`, days[r] || null, v => setDays({ ...days, [r]: v }))}
          {r in win ? <>
            {box(`${label}, working days back`, win[r]?.past, v => setWin({ ...win, [r]: v == null ? null : { future: 365, ...win[r], past: v } }))}
            {box(`${label}, working days ahead`, win[r]?.future, v => setWin({ ...win, [r]: v == null ? null : { past: 0, ...win[r], future: v } }))}
          </> : <><span /><span /></>}
        </div>
      ))}
      <p style={popNote}>Empty: that role cannot change it. For working days, 0 days back is today and later only.</p>
    </Pop>
  )
}
