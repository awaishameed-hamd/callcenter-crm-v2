// @ts-nocheck
'use client'

// Payroll Settings, in a bar on top laid out as Excel's (user, 2026-12-25), the same as Accounting's: the rules of pay, the
// sheet's columns and auto rules, the staff and the accounts, and the statutory parts (PayrollStatutorySetup). A switch or a
// box in the bar is kept as soon as it is set; what needs more than one box opens a small popup with its own Save.

import { useEffect, useState } from 'react'
import DataTable from '@/components/ui/DataTable'
import StyledSelect from '@/components/ui/StyledSelect'
import MultiSelect from '@/components/ui/MultiSelect'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { DeleteConfirm } from '@/components/ui/DeleteConfirm'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { FilterBar, FilterSearch, FilterCount } from '@/components/ui/PageChrome'
import { RibbonPage, SettingsList, Pop, PopField, PopCheck, popInput, popNote, popLink, useSaid, Glyph, RI } from '@/components/ui/Ribbon'
import { useVerticals } from '@/lib/verticals'
import { useKept } from '@/lib/drill'
import { get, post, put, del, errText, useAccounts } from '@/components/accounting/arShared'
import { TEAL, NAVY, monthLabel, shortDate, ordinal, amount, periodOf, SLAB_TYPES, METHOD_LABEL, ROLE_OPTS, EARN, DEDUCT, Chip, colName, under, num, RowToggle, SetHead } from './payrollShared'
import { AutoRules, RulePop } from './PayrollRules'
import { statutoryGroups, StatutoryPop } from './PayrollStatutorySetup'

/** The things of the bar that are tables of their own */
const SCREENS = { salary: Columns, info: Columns, auto: AutoRules, staff: Staff, journal: JournalAccounts }

export function SettingsView({ month, items, departments, flash, onBack, onChanged }) {
  const [page, setPage] = useKept('part', 'rules')   // a tab or a table of the bar
  const [s, setS] = useState(null), [st, setSt] = useState(null), [staff, setStaff] = useState([])
  const [pop, setPop] = useState(null)   // { key } and what it is about: a column, a rule, a statutory part
  const [tick, setTick] = useState(0), [said, say] = useSaid()
  const bad = (e) => say({ bad: true, text: errText(e) })
  useEffect(() => { Promise.all([get('/payroll/settings'), get('/payroll/statutory'), get('/payroll/staff')]).then(([a, b, c]) => { setS(a); setSt(b); setStaff(c) }).catch(bad) }, []) // eslint-disable-line

  /** Only what is sent changes */
  async function save(b) { setS(await put('/payroll/settings', b)); say({ text: 'Saved' }); onChanged() }
  /** Each part is changed on its own; the rest goes back as it is */
  async function saveStat(b) {
    setSt(await put('/payroll/statutory', { ...st, ...Object.fromEntries(Object.entries(b).map(([k, v]) => [k, { ...st[k], ...v }])) }))
    say({ text: 'Saved' }); onChanged()
  }
  const set = (b) => save(b).catch(bad), setStat = (b) => saveStat(b).catch(bad)
  const open = (key, more = {}) => () => setPop({ key, ...more })
  const go = (key) => () => setPage(key)
  const addTo = (key, more) => () => { setPage(more.screen); setPop({ key, ...more }) }
  const close = () => setPop(null)
  const saved = () => { setTick(n => n + 1); onChanged() }

  const cycle = s && periodOf(month, s.cycleStartDay), removed = BUILTINS.filter(([k]) => s?.columns?.[k] === 'removed')
  const sent = ' Months already sent keep their own.'
  const tabs = !s || !st ? [] : [
    { key: 'rules', name: 'Rules', groups: [
      { name: 'Salary month', items: [
        { key: 'cycleStartDay', kind: 'pick', label: 'Starts on the', width: 64, at: s.cycleStartDay, onSet: v => set({ cycleStartDay: Number(v) }), options: Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: ordinal(i + 1) })), words: 'salary cycle payroll period',
          name: 'Salary month starts on the', note: `${monthLabel(month)} runs ${shortDate(cycle.from)} to ${shortDate(cycle.to)}.${sent}` },
      ] },
      { name: 'Paid leaves', items: [
        { key: 'paidLeavesPerMonth', kind: 'num', label: 'Paid leaves a month', at: s.paidLeavesPerMonth, max: 31, onSet: v => set({ paidLeavesPerMonth: v }), note: 'Approved leave days paid to everyone. More for one person: open their row on the sheet.' },
        { key: 'quotaCoversAbsents', kind: 'check', label: 'Unused ones cover absents', on: s.quotaCoversAbsents, onSet: v => set({ quotaCoversAbsents: v }), note: 'A paid leave nobody asked for also pays for a day absent.' },
      ] },
      { name: 'Punctuality is kept with', items: [
        { key: 'maxAbsents', kind: 'num', label: 'Absents up to', at: s.punctuality.maxAbsents, max: 31, onSet: v => set({ punctuality: { maxAbsents: v } }), words: 'punctuality', name: 'Punctuality, absents up to', note: 'More than this many absents in the month and the punctuality amount is lost.' },
        { key: 'maxLateDays', kind: 'num', label: 'Late days up to', at: s.punctuality.maxLateDays, max: 31, empty: 'Any', onSet: v => set({ punctuality: { maxLateDays: v } }), words: 'punctuality', name: 'Punctuality, late days up to', note: 'More than this many late days and it is lost. Empty: being late never costs it.' },
        { key: 'leaveKeepsIt', kind: 'check', label: 'Paid leave is not an absent', newColumn: true, on: s.punctuality.leaveKeepsIt, onSet: v => set({ punctuality: { leaveKeepsIt: v } }), words: 'punctuality', note: 'Counted for punctuality only.' },
        { key: 'halfDayKeepsIt', kind: 'check', label: 'Half day is not an absent', on: s.punctuality.halfDayKeepsIt !== false, onSet: v => set({ punctuality: { halfDayKeepsIt: v } }), words: 'punctuality', note: 'Counted for punctuality only. Off: each half day is half an absent.' },
      ] },
      { name: 'Late coming', items: [
        { key: 'every', kind: 'num', label: 'A cut for every', at: s.late.every || null, min: 1, max: 31, empty: 'Off', unit: 'late days', onSet: v => set({ late: { every: v ?? 0, ...(v && !s.late.everyDays ? { everyDays: 1 } : {}) } }), words: 'late days rule', note: 'For example every 2 late days. Empty: late days are not counted together.' },
        { key: 'everyDays', kind: 'num', label: 'It cuts', at: s.late.everyDays, max: 31, unit: 'days of basic', disabled: !s.late.every, onSet: v => set({ late: { everyDays: v } }), words: 'late days rule', name: 'That cut is', note: 'Taken off the basic salary each time.' },
        { key: 'freeDays', kind: 'num', label: 'Free late days a month', at: s.late.freeDays || null, min: 1, max: 31, empty: 'None', onSet: v => set({ late: { freeDays: v ?? 0 } }), note: 'The first late days of each month cost nothing.' },
        { key: 'cuts', kind: 'big', label: 'Cuts by Minutes', icon: RI.clock, tone: '#B45309', onClick: open('cuts'), shows: s.late.slabs.map(cutText).join(', ') || 'None', words: 'late slabs half day', note: `What one late day costs, by how late. The first ${s.late.spareMinutes} minutes are grace, set in Daily Attendance, Attendance Time.` },
      ] },
      { name: 'Pay slip', items: [{ key: 'slipNote', kind: 'big', label: 'Closing Line', icon: RI.doc, tone: '#1E5AA8', onClick: open('slipNote'), shows: s.slipNote || 'None', words: 'pay slip note', note: 'The line at the foot of every pay slip. The logo, name and address come from Accounting Settings, Company Profile.' }] },
    ] },
    { key: 'columns', name: 'Columns', first: 'salary', groups: [
      { name: 'On the payroll sheet', items: [
        { key: 'salary', kind: 'big', label: 'Salary Columns', icon: RI.coins, active: page === 'salary', onClick: go('salary'), words: 'bonus fine dock allowance deduction' },
        { key: 'info', kind: 'big', label: 'Information Columns', icon: RI.grid, tone: '#1E5AA8', width: 78, active: page === 'info', onClick: go('info'), words: 'sales bank details' },
        { key: 'auto', kind: 'big', label: 'Auto Rules', icon: RI.star, tone: '#B7791F', active: page === 'auto', onClick: go('auto'), words: 'target bonus sales' },
      ] },
      { name: 'Add', items: [
        { key: 'add-salary', label: 'Salary Column', icon: RI.plus, words: 'add new', onClick: addTo('column', { screen: 'salary', item: { kind: 'deduction' } }) },
        { key: 'add-info', label: 'Information Column', icon: RI.plus, words: 'add new', onClick: addTo('column', { screen: 'info', item: { kind: 'info', method: 'sales_final_approved' } }) },
        { key: 'add-rule', label: 'Auto Rule', icon: RI.plus, words: 'add new', onClick: addTo('rule', { screen: 'auto', item: {} }) },
      ] },
      ...(removed.length ? [{ name: 'Bring back', items: removed.map(([k, label]) => ({ key: `back-${k}`, label, icon: RI.undo, tone: '#15803D', hint: 'Deleted earlier. It comes back switched off.', onClick: () => set({ columns: { [k]: 'off' } }) })) }] : []),
    ] },
    { key: 'people', name: 'Staff and Accounts', first: 'staff', groups: [
      { name: 'Staff', items: [{ key: 'staff', kind: 'big', label: 'Staff on Payroll', icon: RI.people, active: page === 'staff', onClick: go('staff'), words: 'salary applies core management owners' }] },
      { name: 'Accounting', items: [{ key: 'journal', kind: 'big', label: 'Journal Accounts', icon: RI.book, tone: '#6D28D9', active: page === 'journal', onClick: go('journal'), words: 'salary expense payable debit credit' }] },
    ] },
    { key: 'statutory', name: 'Tax and Statutory', groups: statutoryGroups({ b: st, set: setStat, open: (key, part, on) => open('stat', { what: key, part, on }) }) },
  ]
  const at = tabs.find(t => t.key === page) ?? tabs.find(t => t.groups.some(g => g.items.some(i => i.key === page))) ?? tabs[0]
  const shown = SCREENS[page] ? page : at?.first, Screen = SCREENS[shown]
  return (
    <RibbonPage title="Payroll Settings" find="Find a setting" at={shown ?? at?.key} tabs={tabs} tab={at?.key} onTab={k => setPage(tabs.find(t => t.key === k).first ?? k)} right={said} onBack={onBack}>
      {at && (Screen ? <Screen key={shown} info={shown === 'info'} s={s} save={save} set={set} staff={staff} items={items} tick={tick} open={(key, item) => setPop({ key, item })} flash={flash} onChanged={onChanged} />
        : <><SetHead title={at.name} /><SettingsList tab={at} id={`payroll-settings-${at.key}`} /></>)}
      {pop?.key === 'cuts' && <CutsPop s={s} onSave={save} onClose={close} />}
      {pop?.key === 'slipNote' && <SlipNotePop s={s} onSave={save} onClose={close} />}
      {pop?.key === 'column' && <ColumnPop item={pop.item} s={s} saveSettings={save} departments={departments} onClose={close} onSaved={saved} />}
      {pop?.key === 'rule' && <RulePop rule={pop.item} items={items} onClose={close} onSaved={saved} />}
      {pop?.key === 'stat' && <StatutoryPop {...pop} b={st} staff={staff} onSave={saveStat} onClose={close} />}
    </RibbonPage>
  )
}

const two = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 10px' }

// ── Late coming: what one late day costs, by how many minutes ─────────────────
const CUT = { per_minute: v => `PKR ${v} a minute`, per_minute_salary: v => `salary a minute x ${v}`, fixed: v => `PKR ${v}`, day_fraction: v => (Number(v) === 1 ? 'a full day' : `${v} of a day`) }
const cutText = (x) => `${x.to ? `${x.from} to ${x.to}` : `${x.from} and over`} minutes, ${CUT[x.type](x.value)}`

function CutsPop({ s, onSave, onClose }) {
  const spare = Number(s.late.spareMinutes) || 0, none = (v) => (v === '' || v == null ? null : Number(v))
  const [rows, setRows] = useState(() => s.late.slabs.map(x => ({ ...x, to: x.to ?? '' })))
  const change = (i, p) => setRows(rows.map((x, j) => (j === i ? { ...x, ...p } : x)))
  // Ready-made ones: adding one trims or replaces those it overlaps
  const READY = [
    { from: 61, to: null, type: 'day_fraction', value: 0.5 }, { from: 121, to: null, type: 'day_fraction', value: 1 }, { from: 31, to: 60, type: 'day_fraction', value: 0.25 },
    { from: spare + 1, to: 30, type: 'per_minute', value: 10 }, { from: spare + 1, to: null, type: 'fixed', value: 500 },
  ].filter(x => x.from > spare)
  function addReady(np) {
    const pe = np.to ?? Infinity, kept = []
    for (const x of rows) {
      const xf = Number(x.from), xe = none(x.to) ?? Infinity
      if (xf >= np.from && xe <= pe) continue
      if (xf < np.from && xe >= np.from) { kept.push({ ...x, to: np.from - 1 }); if (xe > pe) kept.push({ ...x, from: pe + 1 }); continue }
      if (xf <= pe && xe > pe) { kept.push({ ...x, from: pe + 1 }); continue }
      kept.push(x)
    }
    setRows([...kept, { ...np, to: np.to ?? '' }].sort((x, y) => Number(x.from) - Number(y.from)))
  }
  function addOne() {
    const last = rows.at(-1), from = last ? (none(last.to) == null ? Number(last.from) + 30 : Number(last.to) + 1) : spare + 1
    setRows([...rows, { from, to: '', type: 'per_minute', value: 10 }])
  }
  const box = (i, k, more = {}) => <input inputMode="decimal" value={rows[i][k]} aria-label={`Cut ${i + 1}, ${k}`} onChange={e => change(i, { [k]: e.target.value.replace(/[^\d.]/g, '') })} style={{ ...popInput, height: 24, padding: '0 5px', textAlign: 'center' }} {...more} />
  const cols = { display: 'grid', gridTemplateColumns: '64px 64px 1fr 62px 18px', gap: 6, alignItems: 'center' }
  return (
    <Pop title="Cuts by Minutes Late" width={470} onClose={onClose}
      onSave={() => onSave({ late: { slabs: rows.map(x => ({ ...x, from: Math.max(Number(x.from) || 0, spare + 1), to: none(x.to) })) } })}>
      {rows.length > 0 && <div style={{ ...cols, fontSize: 11, fontWeight: 700, color: TEAL }}><span>From</span><span>To</span><span>Cuts</span><span>Value</span><span /></div>}
      {rows.map((x, i) => (
        <div key={i} style={cols}>
          {box(i, 'from', { title: `${spare + 1} or more: the first ${spare} minutes are grace` })}{box(i, 'to', { placeholder: 'No limit' })}
          <StyledSelect compact value={x.type} onChange={type => type && change(i, { type })} options={SLAB_TYPES} />
          {box(i, 'value', { title: x.type === 'day_fraction' ? '0.5 is half a day' : x.type === 'per_minute_salary' ? 'Times the salary of a minute' : 'PKR' })}
          <button type="button" aria-label={`Remove cut ${i + 1}`} title="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))} style={{ ...popLink('#B91C1C'), fontSize: 15, lineHeight: 1 }}>×</button>
        </div>
      ))}
      {!rows.length && <p style={popNote}>None yet: being late cuts nothing by itself.</p>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button type="button" onClick={addOne} style={popLink()}>+ Add a cut</button>
        <div style={{ flex: 1 }}><StyledSelect compact value="" placeholder="Or pick a ready-made one" onChange={v => v !== '' && addReady(READY[v])} options={READY.map((x, i) => ({ value: String(i), label: cutText(x) }))} /></div>
      </div>
      <p style={popNote}>Minutes come from the login time. The first {spare} are grace and are never charged.</p>
    </Pop>
  )
}

function SlipNotePop({ s, onSave, onClose }) {
  const [v, setV] = useState(s.slipNote ?? '')
  return (
    <Pop title="Pay Slip, Closing Line" onClose={onClose} onSave={() => onSave({ slipNote: v })}>
      <input value={v} maxLength={200} autoFocus aria-label="Closing line" onChange={e => setV(e.target.value)} style={popInput} />
      <p style={popNote}>At the foot of every pay slip. Empty: nothing is printed there.</p>
    </Pop>
  )
}

// ── Staff: whose salary applies, and who is core management ───────────────────
function Staff({ s, set, staff }) {
  const [q, setQ] = useState('')
  const off = new Set(s.notOnPayroll ?? []), core = new Set(s.coreManagement ?? [])
  const flip = (list, id, on) => (on ? [...list, id] : [...list].filter(x => x !== id))
  const shown = staff.filter(p => `${p.name} ${p.userCode} ${p.designation} ${p.department ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <>
      <SetHead title="Staff on Payroll" />
      <FilterBar><FilterSearch value={q} onChange={setQ} placeholder="Name, ID or designation" width={240} /><FilterCount>{shown.length - shown.filter(p => off.has(p.id)).length} of {shown.length} on payroll</FilterCount></FilterBar>
      <DataTable id="payroll-staff" rows={shown} loading={!staff.length} rowKey={p => p.id} minWidth={900} rowStyle={p => (off.has(p.id) ? { opacity: 0.55 } : undefined)}
        columns={[
          num,
          { key: 'userCode', label: 'ID', width: 90, align: 'center', render: p => p.userCode },
          { key: 'name', label: 'Name', width: 200, render: p => <b style={{ color: NAVY }}>{p.name}</b> },
          { key: 'designation', label: 'Designation', width: 170, render: p => p.designation },
          { key: 'department', label: 'Campaign', width: 150, render: p => p.department ?? '' },
          { key: 'basic', label: 'Basic salary', width: 120, align: 'right', render: p => amount(p.basic) },
          { key: 'applies', label: 'Salary applies', width: 120, align: 'center', render: p => <RowToggle checked={!off.has(p.id)} onChange={v => set({ notOnPayroll: flip(off, p.id, !v) })} /> },
          { key: 'core', label: 'Core management', width: 140, align: 'center', render: p => <RowToggle checked={core.has(p.userCode)} onChange={v => set({ coreManagement: flip(core, p.userCode, v) })} /> },
        ]} />
      <p style={under}>Switch off Salary applies for anyone left off the sheet, such as an owner; they stay active users. Payroll also shows net payable without core management.</p>
    </>
  )
}

// ── The salary journal: every line approval posts, and its account ────────────
function JournalAccounts({ flash, onChanged }) {
  const { all } = useAccounts()
  const [rows, setRows] = useState(null)
  useEffect(() => { get('/payroll/journal-accounts').then(setRows).catch(e => { setRows([]); flash(errText(e), false) }) }, []) // eslint-disable-line
  async function save(row, change) {
    try {
      setRows(await put('/payroll/journal-accounts', { key: row.key, ...change })); onChanged()
      flash(row.fixedSide ? 'Saved. Payroll approved from now on posts to it.' : 'Saved. Payroll sent for approval from now on uses it.')
    } catch (e) { flash(errText(e), false) }
  }
  return (
    <>
      <SetHead title="Journal Accounts" />
      <DataTable id="payroll-journal" rows={rows ?? []} loading={!rows} rowKey={r => r.key} minWidth={760}
        columns={[
          num,
          { key: 'label', label: 'Journal line', width: 230, render: r => <b style={{ color: NAVY }}>{r.label}</b> },
          { key: 'side', label: 'Side', width: 110, align: 'center', render: r => (r.fixedSide
            ? <span title="Salaries are always debit and salaries payable credit, or the entry would not balance" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{r.side === 'debit' ? 'Debit' : 'Credit'}<Glyph d={RI.lock} size={12} /></span>
            : <StyledSelect compact value={r.side} onChange={side => side && side !== r.side && save(r, { side })} options={[{ value: 'debit', label: 'Debit' }, { value: 'credit', label: 'Credit' }]} />) },
          { key: 'code', label: 'Code', width: 110, align: 'center', render: r => all.find(x => x.id === r.accountId)?.accountCode ?? '' },
          { key: 'account', label: 'Account', width: 320, render: r => <StyledSelect compact value={r.accountId} onChange={accountId => accountId && accountId !== r.accountId && save(r, { accountId })} placeholder="Type to search an account"
            options={all.filter(x => !r.type || x.accountType === r.type).map(x => ({ value: x.id, label: x.accountName, code: x.accountCode }))} /> },
        ]} />
      <p style={under}>Management or non management comes from the department on each profile. A salary column with its own account, such as an advance, is listed by itself. Approved months keep the journal they posted.</p>
    </>
  )
}

// ── Columns ──────────────────────────────────────────────────────────────────

// Arrears and Performance Bonus are core: always on the sheet, never deleted; listed so they can be renamed or set up (user, 2026-12-22)
const CORE_ITEMS = ['payroll_item_arrears', 'payroll_item_bonus']
/** The Fines & Bonuses tab a column sits under, which also decides which managers may enter it. */
const GROUP_LABEL = { bonus: 'Bonus', arrears: 'Arrears', fine: 'Fine', dock: 'Dock', advance: 'Advance', other: 'Other' }
const GROUPS = { earning: [['bonus', 'Bonus type'], ['other', 'Other earning']], deduction: [['fine', 'Fine'], ['dock', 'Dock'], ['other', 'Other deduction']] }
/** Sheet columns that are not fines or bonuses; on or off lives in the payroll settings. */
const BUILTINS = [
  ['travelling', 'Travelling allowance', 'earning', 'Amount from each profile'],
  ['other', 'Other allowance', 'earning', 'Amount from each profile'],
  ['lateDock', 'Late coming', 'deduction', 'Worked out by the late coming rules'],
  ['paid', 'Paid', 'detail', 'Paid so far this month'],
  ['balance', 'Balance', 'detail', 'Still to pay'],
  ['bank', 'Bank', 'detail', 'From each profile'],
  ['accountTitle', 'Account title', 'detail', 'From each profile'],
  ['accountNo', 'Account number', 'detail', 'From each profile'],
]
/** How a built-in salary column can be worked out; 'source' is where it comes from by default. */
const BUILTIN_METHODS = {
  travelling: ['source', 'manual', 'fixed', 'percent_basic'],
  other: ['source', 'manual', 'fixed', 'percent_basic'],
  lateDock: ['source', 'manual'],
}
const SOURCE_LABEL = { travelling: 'From each profile', other: 'From each profile', lateDock: 'Late coming rules' }
/** What an information column can show, and what that is: the person's sales dated in the payroll month, or a profile fact. */
const PROFILE = 'From the employee profile.'
const INFO = {
  sales_submitted: ['Sales submitted', 'Every sale the person submitted in the payroll month.'],
  sales_pending: ['Sales waiting for manager', 'Sales still waiting for a manager to approve or reject.'],
  sales_manager_approved: ['Sales passed by manager', 'Sales a manager approved, whatever the director decided after.'],
  sales_final_approved: ['Sales final approved', 'Sales the director gave final approval.'],
  sales_rejected: ['Sales rejected', 'Sales rejected by a manager or the director.'],
  paid: ['Paid so far', 'What has been paid to the person for the payroll month.'],
  balance: ['Balance still to pay', 'Net payable minus what has been paid.'],
  per_day: ['Per day salary', 'Basic salary divided by the working days of the month.'],
  total_package: ['Total package', 'Basic salary plus punctuality, travelling and other allowance from the profile.'],
  bank: ['Bank', PROFILE], account_title: ['Account title', PROFILE], account_no: ['Account number', PROFILE], iban: ['IBAN', PROFILE],
  joining_date: ['Date of joining', PROFILE], leaving_date: ['Date of leaving', 'For someone made inactive: the date they left.'],
  cnic: ['CNIC', PROFILE], father_name: ['Father name', PROFILE], phone: ['Phone', PROFILE],
}

function Columns({ info, s, save, items, open, flash, onChanged }) {
  const [removing, setRemoving] = useState(null), menu = useRowMenu()
  const how = (i) => i.method === 'source' ? null : i.method === 'manual' ? 'Entered each month' : i.method === 'fixed' ? `Fixed ${amount(i.amount)}` : `${Number(i.amount)}% of ${i.method === 'percent_basic' ? 'basic' : 'gross'}`
  const who = (i) => (i ? [...i.roles.map(r => ROLE_OPTS.find(o => o[0] === r)?.[1] ?? r), ...i.departments].join(', ') : '') || 'Everyone'
  const all = [
    ...BUILTINS.filter(([k]) => s.columns[k] !== 'removed').map(([k, label, kind, sub]) => {
      const rule = s.rules?.[k]
      return { key: k, label: colName(s, k, label), kind, sub: (rule && how(rule)) ?? sub, rule, on: s.columns[k] === 'on', edit: { ...rule, builtin: k, name: colName(s, k, label), kind, sub },
        put: state => save({ columns: { [k]: state } }) }
    }),
    ...items.filter(i => !i.builtin).map(i => ({ key: i.id, label: i.name, kind: i.kind, sub: i.kind === 'info' ? INFO[i.method]?.[0] ?? i.method : how(i), rule: i, on: i.isActive, item: i, edit: i, core: CORE_ITEMS.includes(i.id) })),
  ]
  const rows = info ? all.filter(c => c.kind === 'detail' || c.kind === 'info') : all.filter(c => c.kind === 'earning' || c.kind === 'deduction').sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'earning' ? -1 : 1))
  async function flip(c, on) {
    try { if (c.item) { await put(`/payroll/items/${c.item.id}`, { ...c.item, amount: c.item.amount == null ? null : Number(c.item.amount), isActive: on }); onChanged() } else await c.put(on ? 'on' : 'off'); flash(`${c.label} is ${on ? 'on' : 'off'}.`) }
    catch (e) { flash(errText(e), false) }
  }
  const cell = {
    kind: { key: 'kind', label: 'Type', width: 110, align: 'center', render: c => <Chip tone={c.kind === 'earning' ? EARN : DEDUCT}>{c.kind === 'earning' ? 'Earning' : 'Deduction'}</Chip> },
    group: { key: 'group', label: 'Group', width: 100, align: 'center', render: c => GROUP_LABEL[c.item?.category] ?? 'Other' },
  }
  return (
    <>
      <SetHead title={info ? 'Information Columns' : 'Salary Columns'} />
      <DataTable id={info ? 'payroll-info-columns' : 'payroll-salary-columns'} rows={rows} rowKey={c => c.key} minWidth={info ? 760 : 980} onRowClick={c => open('column', c.edit)} onRowContextMenu={(e, c) => menu.open(e, c)}
        rowStyle={c => ({ cursor: 'pointer', ...(c.on ? {} : { opacity: 0.55 }) })}
        columns={[
          num,
          { key: 'label', label: 'Column', width: 210, render: c => <b style={{ color: NAVY }}>{c.label}</b> },
          ...(info ? [] : [cell.kind, cell.group]),
          { key: 'sub', label: info ? 'Shows' : 'Amount', width: 290, render: c => `${c.sub}${!info && c.rule?.accountId ? ', own account' : ''}${c.item?.needsApproval ? ', needs approval' : ''}` },
          { key: 'who', label: 'Applies to', width: 210, render: c => who(c.rule) },
          { key: 'on', label: 'On', width: 80, align: 'center', resizable: false, render: c => <RowToggle checked={c.on} disabled={c.core} onChange={v => flip(c, v)} /> },
        ]} />
      <p style={under}>{info ? 'Shown on the sheet for reference; no money involved.' : 'Earnings add to gross salary, deductions come off it.'} Click one to change it, right-click to delete it. A column is switched off before it is deleted.</p>
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[
        { label: 'Edit', onClick: () => open('column', menu.menu.row.edit) },
        // Switched off before it is deleted, so nothing on the sheet vanishes by accident
        { label: 'Delete', tone: 'danger', disabled: menu.menu.row.on || menu.menu.row.core, title: menu.menu.row.core ? 'A core column stays on the sheet' : menu.menu.row.on ? 'Switch it off first' : undefined, onClick: () => setRemoving(menu.menu.row) },
      ]} />}
      {removing && (
        <DeleteConfirm eyebrow="PAYROLL COLUMNS" title="Delete Column" name={removing.label} confirmLabel="Delete" onClose={() => setRemoving(null)}
          onConfirm={async () => { if (removing.item) { await del(`/payroll/items/${removing.item.id}`); onChanged() } else await removing.put('removed'); setRemoving(null); flash(`${removing.label} deleted.`) }}>
          Delete the column <strong style={{ color: NAVY }}>{removing.label}</strong>? {removing.item ? 'Past payrolls keep its amounts. Adding a column of the same name brings it back.' : 'It can be brought back from the bar above.'}
        </DeleteConfirm>
      )}
    </>
  )
}

/** A column, new or not. A built-in detail only changes its name; a built-in salary column is set up like any other. */
function ColumnPop({ item, s, saveSettings, departments, onClose, onSaved }) {
  const isInfo = item.kind === 'info' || item.kind === 'detail', builtin = item.builtin
  const { others } = useAccounts(), { verticals } = useVerticals()
  const [f, setF] = useState({
    name: item.name ?? '', kind: item.kind ?? 'deduction', method: item.method ?? (builtin ? 'source' : 'manual'), amount: item.amount != null ? String(Number(item.amount)) : '',
    roles: item.roles ?? [], departments: item.departments ?? [], accountId: item.accountId ?? '', isActive: item.isActive ?? true,
    category: item.category ?? (item.kind === 'earning' ? 'bonus' : 'fine'), needsApproval: item.needsApproval ?? false,
  })
  const set = (p) => setF(x => ({ ...x, ...p }))
  const setKind = (kind) => kind && kind !== f.kind && set({ kind, category: kind === 'earning' ? 'bonus' : 'fine', ...(kind === 'earning' && f.method === 'percent_gross' ? { method: 'manual' } : {}) })
  const fixedGroup = CORE_ITEMS.includes(item.id) || item.category === 'advance'
  const campaigns = [...new Set([...verticals.filter(v => v.isActive && !v.isOther).map(v => v.name), 'Management', ...departments, ...f.departments])]
  const methods = builtin
    ? BUILTIN_METHODS[builtin]?.map(m => ({ value: m, label: m === 'source' ? SOURCE_LABEL[builtin] : METHOD_LABEL[m] })) ?? []
    : Object.entries(METHOD_LABEL).filter(([m]) => f.kind === 'deduction' || m !== 'percent_gross').map(([value, label]) => ({ value, label }))
  const needsAmount = !isInfo && ['fixed', 'percent_basic', 'percent_gross'].includes(f.method)
  const entered = item._count?.entries > 0   // its type stays as it is

  async function save() {
    const body = { ...f, amount: needsAmount ? Number(f.amount) : null, accountId: isInfo ? null : f.accountId || null }
    if (builtin) {
      const { method, amount, roles, accountId } = body
      await saveSettings({ labels: { ...s.labels, [builtin]: f.name.trim() }, ...(isInfo ? {} : { rules: { ...s.rules, [builtin]: { method, amount, roles, departments: f.departments, accountId } } }) })
    } else { item.id ? await put(`/payroll/items/${item.id}`, body) : await post('/payroll/items', body); onSaved() }
  }
  const pick = (label, value, onChange, options, more = {}) => <PopField label={label}><StyledSelect compact value={value} onChange={onChange} options={options} {...more} /></PopField>
  return (
    <Pop title={item.id || builtin ? `Edit ${item.name}` : isInfo ? 'New Information Column' : 'New Salary Column'} width={460} onClose={onClose} onSave={save} disabled={!f.name.trim() || (needsAmount && f.amount === '')}>
      <div style={two}>
        <PopField label="Column name" span={2}><input value={f.name} autoFocus maxLength={60} onChange={e => set({ name: e.target.value })} placeholder={isInfo ? 'For example Approved Sales' : 'For example Provident Fund'} style={popInput} /></PopField>
        {isInfo && !builtin && pick('Shows', f.method, method => method && set({ method }), Object.entries(INFO).map(([value, [label]]) => ({ value, label })))}
        {!isInfo && <>
          {pick('It is', f.kind, setKind, [{ value: 'earning', label: 'Added to salary' }, { value: 'deduction', label: 'Taken off salary' }], { disabled: entered || !!builtin })}
          {!builtin && pick('Group in Fines & Bonuses', f.category, category => category && set({ category }), fixedGroup ? [{ value: f.category, label: GROUP_LABEL[f.category] }] : GROUPS[f.kind].map(([value, label]) => ({ value, label })), { disabled: fixedGroup })}
          {pick('Worked out as', f.method, method => method && set({ method }), methods)}
          {needsAmount && <PopField label={f.method === 'fixed' ? 'Amount (PKR)' : 'Percent'}>{f.method === 'fixed' ? <MoneyInput whole value={f.amount} onChange={amount => set({ amount })} style={{ ...popInput, textAlign: 'right' }} /> : <input inputMode="decimal" value={f.amount} onChange={e => set({ amount: e.target.value.replace(/[^\d.]/g, '') })} style={{ ...popInput, textAlign: 'right' }} />}</PopField>}
          {pick('Posts to', f.accountId, accountId => set({ accountId }), [{ value: '', label: 'No separate account' }, ...others], { placeholder: 'No separate account' })}
        </>}
        {!(isInfo && builtin) && <>
          <PopField label="For roles"><MultiSelect compact value={f.roles} onChange={roles => set({ roles })} allLabel="All roles" options={ROLE_OPTS.map(([value, label]) => ({ value, label }))} /></PopField>
          <PopField label="For campaigns"><MultiSelect compact value={f.departments} onChange={v => set({ departments: v })} allLabel="All campaigns" options={campaigns.map(d => ({ value: d, label: d }))} /></PopField>
        </>}
      </div>
      {!isInfo && !builtin && <PopCheck on={f.needsApproval} onChange={needsApproval => set({ needsApproval })}>An entry waits in General Approval before it counts</PopCheck>}
      <p style={popNote}>{isInfo ? (builtin ? `${item.sub}. Only the name can change; it shows on the sheet and the slip.` : INFO[f.method]?.[1])
        : f.method === 'manual' ? 'Typed per person under Fines & Bonuses. Floor managers enter bonuses, fines and docks; HR bonuses and docks; Other is for Accounting.'
        : f.method === 'source' ? `${item.sub}. Fines & Bonuses entries add to it.`
        : f.kind === 'deduction' ? 'Its own account is for money held for someone, like Provident Fund.' : 'Its own account is an expense account, such as Travelling Expense, instead of salaries.'}</p>
    </Pop>
  )
}
