// @ts-nocheck
'use client'

// Payroll Settings, opened in place with a Back button: the Rules (salary cycle, paid leaves, punctuality,
// late coming) and the Columns on the sheet (Bonus, Fine, Provident Fund, EOBI...), on one screen.

import { useEffect, useState } from 'react'
import StyledSelect from '@/components/ui/StyledSelect'
import MultiSelect from '@/components/ui/MultiSelect'
import { useVerticals } from '@/lib/verticals'
import { Panel, get, post, put, del, errText, useAccounts } from '@/components/accounting/arShared'
import {
  F, NAVY, TEAL, P, monthLabel, shortDate, ordinal, amount, periodOf, lateDock, SLAB_TYPES, METHOD_LABEL, ROLE_OPTS, EARN, DEDUCT, ICON, Icon,
  Btn, Chip, Choice, MultiChips, Field, inputCss, MiniTable, td, card, Toggle, colName,
} from './payrollShared'
import { useKept } from '@/lib/drill'
import { AutoRules } from './PayrollRules'

export function SettingsView({ month, items, departments, flash, onBack, onChanged }) {
  const [part, setPart] = useKept('part', 'rules')
  return (
    <Panel title="Payroll Settings" onClose={onBack} home={false}
      right={<div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ display: 'flex', gap: 2, background: 'rgba(255,255,255,0.15)', borderRadius: 8, padding: 4 }}>{/* sized as the dashboard's pills (user, 2026-12-18) */}
        {[['rules', 'Rules'], ['columns', 'Columns'], ['auto', 'Auto Rules'], ['staff', 'Staff'], ['journal', 'Journal']].map(([k, l]) => (
          <button key={k} onClick={() => setPart(k)} style={{ padding: '5px 13px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: part === k ? 600 : 400, whiteSpace: 'nowrap', fontFamily: F, background: part === k ? '#fff' : 'transparent', color: part === k ? NAVY : '#E2E8F0' }}>{l}</button>
        ))}
        </div>
      </div>}>
      {part === 'rules' ? <Rules month={month} flash={flash} onSaved={onChanged} />
        : part === 'staff' ? <StaffApplies flash={flash} onChanged={onChanged} />
        : part === 'journal' ? <JournalAccounts flash={flash} onChanged={onChanged} />
        : part === 'auto' ? <AutoRules items={items} flash={flash} onChanged={onChanged} />
        : <Columns items={items} departments={departments} flash={flash} onChanged={onChanged} />}
    </Panel>
  )
}

/** Every line of the salary journal approval posts (user, 2026-12-18): salaries, then each column with its own account. */
function JournalAccounts({ flash, onChanged }) {
  const { all } = useAccounts()
  const [rows, setRows] = useState(null)
  useEffect(() => { get('/payroll/journal-accounts').then(setRows).catch(e => flash(errText(e), false)) }, []) // eslint-disable-line
  if (!rows) return <p style={{ margin: 0, fontSize: 13, color: '#94A3B8' }}>Loading the accounts…</p>
  async function save(row, change) {
    try {
      setRows(await put('/payroll/journal-accounts', { key: row.key, ...change })); onChanged()
      flash(row.fixedSide ? 'Saved. Payroll approved from now on posts to it.' : 'Saved. Payroll sent for approval from now on uses it.')
    } catch (e) { flash(errText(e), false) }
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <H sub="Management or non management comes from the department on each profile. A salary column given its own account, such as an advance, is listed here by itself. Approved months keep the journal they posted.">Salary journal accounts</H>
      <MiniTable heads={['#', 'Journal line', 'Side', 'Code', 'Account']}>
        {rows.map((r, n) => (
          <tr key={r.key} style={{ background: n % 2 ? '#FAFCFC' : '#fff' }}>
            <td style={td({ textAlign: 'center', color: '#94A3B8', width: 44 })}>{n + 1}</td>
            <td style={td({ fontWeight: 700, color: NAVY, width: 210 })}>{r.label}</td>
            <td style={td({ textAlign: 'center', width: 130 })}>
              {r.fixedSide
                ? <span title="Salaries are always debit and salaries payable credit, or the entry would not balance" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{r.side === 'debit' ? 'Debit' : 'Credit'}<span style={{ color: '#94A3B8' }}><Icon d={ICON.lock} size={13} /></span></span>
                : <StyledSelect slim value={r.side} onChange={side => side && side !== r.side && save(r, { side })} options={[{ value: 'debit', label: 'Debit' }, { value: 'credit', label: 'Credit' }]} />}
            </td>
            <td style={td({ textAlign: 'center', width: 120 })}>{all.find(x => x.id === r.accountId)?.accountCode ?? ''}</td>
            <td style={td({ minWidth: 280 })}>
              <StyledSelect slim value={r.accountId} onChange={accountId => accountId && accountId !== r.accountId && save(r, { accountId })} placeholder="Type to search an account"
                options={all.filter(x => !r.type || x.accountType === r.type).map(x => ({ value: x.id, label: x.accountName }))} />
            </td>
          </tr>
        ))}
      </MiniTable>
    </div>
  )
}

/** Whose salary applies: switched off people (owners, for example) are left off the payroll sheet. */
function StaffApplies({ flash, onChanged }) {
  const [staff, setStaff] = useState(null)
  const [settings, setSettings] = useState(null)
  const [q, setQ] = useState('')
  useEffect(() => {
    Promise.all([get('/payroll/staff'), get('/payroll/settings')]).then(([a, b]) => { setStaff(a); setSettings(b) }).catch(e => flash(errText(e), false))
  }, []) // eslint-disable-line
  if (!staff || !settings) return <p style={{ margin: 0, fontSize: 13, color: '#94A3B8' }}>Loading staff…</p>
  const off = new Set(settings.notOnPayroll ?? [])
  async function toggle(p, applies) {
    const next = applies ? [...off].filter(id => id !== p.id) : [...off, p.id]
    try { setSettings(await put('/payroll/settings', { ...settings, notOnPayroll: next })); onChanged(); flash(applies ? `${p.name}'s salary now applies.` : `${p.name} is off the payroll.`) }
    catch (e) { flash(errText(e), false) }
  }
  const shown = staff.filter(p => !q.trim() || `${p.name} ${p.userCode} ${p.designation} ${p.department ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <H sub="Switch off anyone whose salary does not apply, such as owners. They stay active users but are left off the payroll sheet.">Salary applies</H>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, ID or designation" style={{ ...inputCss, height: 36, width: 260, marginLeft: 'auto' }} />
      </div>
      <MiniTable heads={['#', 'ID', 'Name', 'Designation', 'Campaign', 'Basic salary', 'Salary applies']}>
        {shown.map((p, n) => {
          const applies = !off.has(p.id)
          return (
            <tr key={p.id} style={{ background: n % 2 ? '#FAFCFC' : '#fff', opacity: applies ? 1 : 0.55 }}>
              <td style={td({ textAlign: 'center', color: '#94A3B8', width: 44 })}>{n + 1}</td>
              <td style={td({ textAlign: 'center' })}>{p.userCode}</td>
              <td style={td({ fontWeight: 700, color: NAVY })}>{p.name}</td>
              <td style={td()}>{p.designation}</td>
              <td style={td()}>{p.department ?? ''}</td>
              <td style={td({ textAlign: 'center' })}>{amount(p.basic)}</td>
              <td style={td({ textAlign: 'center' })}><Toggle checked={applies} onChange={v => toggle(p, v)} /></td>
            </tr>
          )
        })}
      </MiniTable>
    </div>
  )
}

const box = { ...card, boxShadow: 'none', padding: 16 }
const H = ({ children, sub = null }) => (
  <div style={{ marginBottom: 12 }}>
    <h4 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: NAVY, fontFamily: F }}>{children}</h4>
    {sub && <p style={{ margin: '2px 0 0', fontSize: 11.5, color: '#64748B' }}>{sub}</p>}
  </div>
)
const line = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13, color: NAVY, fontWeight: 600 }

// ── Rules ────────────────────────────────────────────────────────────────────

function Rules({ month, flash, onSaved }) {
  const [s, setS] = useState(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => { get('/payroll/settings').then(setS).catch(e => flash(errText(e), false)) }, []) // eslint-disable-line
  if (!s) return <p style={{ margin: 0, fontSize: 13, color: '#94A3B8' }}>Loading the rules…</p>

  const set = (path, v) => setS(x => {
    const n = structuredClone(x), keys = path.split('.')
    keys.slice(0, -1).reduce((o, k) => o[k], n)[keys.at(-1)] = v
    return n
  })
  const slabs = s.late.slabs
  const setSlab = (i, k, v) => set('late.slabs', slabs.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
  const p = periodOf(month, Number(s.cycleStartDay))
  const num = (v) => (v === '' || v == null ? null : Number(v))
  const n = (path, value, width = 80) => <input type="number" min="0" value={value ?? ''} onChange={e => set(path, e.target.value === '' ? '' : Number(e.target.value))} style={{ ...inputCss, width, height: 34 }} />

  async function save() {
    setSaving(true)
    try {
      const body = { ...s, late: { ...s.late, every: Number(s.late.every) || 0, freeDays: Number(s.late.freeDays) || 0, slabs: slabs.map(x => ({ ...x, from: Math.max(Number(x.from) || 0, spare + 1), to: num(x.to) })) }, punctuality: { ...s.punctuality, maxLateDays: num(s.punctuality.maxLateDays) } }
      setS(await put('/payroll/settings', body)); flash('Rules saved. Draft months use them straight away.'); onSaved()
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }

  const spare = Number(s.late.spareMinutes) || 0
  const everyOn = Number(s.late.every) > 0
  const freeOn = Number(s.late.freeDays) > 0
  // Ready-made rules: adding one trims or replaces the rules it overlaps
  const PRESETS: [string, { from: number; to: number | null; type: string; value: number }][] = [
    ['Over 60 minutes cuts half a day', { from: 61, to: null, type: 'day_fraction', value: 0.5 }],
    ['Over 120 minutes cuts a full day', { from: 121, to: null, type: 'day_fraction', value: 1 }],
    ['31 to 60 minutes cuts a quarter day', { from: 31, to: 60, type: 'day_fraction', value: 0.25 }],
    ['PKR 10 a minute up to 30 minutes', { from: spare + 1, to: 30, type: 'per_minute', value: 10 }],
    ['PKR 500 for each late day', { from: spare + 1, to: null, type: 'fixed', value: 500 }],
  ]
  function addPreset(np) {
    const end = (x) => (num(x.to) == null ? Infinity : Number(x.to))
    const pe = np.to == null ? Infinity : np.to
    const kept = []
    for (const x of slabs) {
      const xf = Number(x.from), xe = end(x)
      if (xf >= np.from && xe <= pe) continue
      if (xf < np.from && xe >= np.from) { kept.push({ ...x, to: np.from - 1 }); if (xe > pe) kept.push({ ...x, from: pe + 1 }); continue }
      if (xf <= pe && xe > pe) { kept.push({ ...x, from: pe + 1 }); continue }
      kept.push(x)
    }
    set('late.slabs', [...kept, { ...np, to: np.to ?? '' }].sort((x, y) => Number(x.from) - Number(y.from)))
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 18 }}>
        <RuleCard icon={CAL} accent={['#1E8496', '#0E5F6E']} title="Salary Cycle" sub="The day each payroll month starts">
          <StyledSelect value={String(s.cycleStartDay)} onChange={v => set('cycleStartDay', Number(v))}
            options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: i === 0 ? '1st of the month (calendar month)' : `${ordinal(i + 1)} of the month` }))} />
          <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderRadius: 12, background: 'linear-gradient(135deg, #F0FAFB, #E3F4F6)', border: '1px solid #BFE3E8', fontSize: 12.5, color: '#0E5F6E', fontWeight: 700 }}>
            <Icon d={CAL} size={15} />{monthLabel(month)} runs {shortDate(p.from)} to {shortDate(p.to)}
          </div>
        </RuleCard>

        <RuleCard icon={ICON.gift} accent={['#16A34A', '#166534']} title="Paid Leaves" sub="Approved leave days that are still paid">
          <div style={line}>Everyone gets {n('paidLeavesPerMonth', s.paidLeavesPerMonth, 70)} paid leaves a month</div>
          <label style={{ ...line, marginTop: 14 }}><Toggle checked={s.quotaCoversAbsents} onChange={v => set('quotaCoversAbsents', v)} />Unused paid leaves also cover absents</label>
          <div style={{ marginTop: 10, fontSize: 11.5, color: '#94A3B8' }}>More for one person: open their row on the sheet.</div>
        </RuleCard>

        <RuleCard icon={ICON.check} accent={['#F2AC18', '#C2410C']} title="Punctuality" sub="Paid only to staff with a punctuality amount in their profile">
          <div style={line}>Lost after more than {n('punctuality.maxAbsents', s.punctuality.maxAbsents, 60)} absents</div>
          <div style={{ ...line, marginTop: 10 }}>or more than {n('punctuality.maxLateDays', s.punctuality.maxLateDays, 60)} late days <span style={{ fontSize: 11, color: '#94A3B8', fontWeight: 500 }}>(blank: lates never cost it)</span></div>
          <label style={{ ...line, marginTop: 14 }}><Toggle checked={s.punctuality.leaveKeepsIt} onChange={v => set('punctuality.leaveKeepsIt', v)} />Paid leave does not count as absent</label>
          <label style={{ ...line, marginTop: 10 }}><Toggle checked={s.punctuality.halfDayKeepsIt !== false} onChange={v => set('punctuality.halfDayKeepsIt', v)} />Half days do not count as absent <span style={{ fontSize: 11, color: '#94A3B8', fontWeight: 500 }}>(off: each counts as half an absent)</span></label>
        </RuleCard>
      </div>

      <RuleCard icon={ICON.clock} accent={['#DC2626', '#991B1B']} title="Late Coming" sub="Minutes late come from the attendance login times">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14, marginBottom: 18 }}>
          <div style={tile('#F8FAFC', '#E2E8F0')}>
            <div style={tileLabel}>Grace time</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginTop: 6 }}>
              <span style={{ fontFamily: "'Outfit', sans-serif", fontSize: 30, fontWeight: 700, color: NAVY, lineHeight: 1 }}>{spare}</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#64748B' }}>minutes forgiven every day</span>
            </div>
            <span style={{ display: 'inline-block', marginTop: 10, padding: '3px 10px', borderRadius: 99, background: '#E3E9F3', color: NAVY, fontSize: 11, fontWeight: 700 }}>Set in Daily Attendance, Attendance Time</span>
          </div>

          <div style={tile(everyOn ? '#FEF2F2' : '#F8FAFC', everyOn ? '#FECACA' : '#E2E8F0')}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={tileLabel}>Late days rule</div>
              <Toggle checked={everyOn} onChange={v => { set('late.every', v ? 2 : 0); if (v && !Number(s.late.everyDays)) set('late.everyDays', 1) }} />
            </div>
            {everyOn
              ? <div style={{ ...line, marginTop: 10 }}>Every {n('late.every', s.late.every, 58)} late days cut {n('late.everyDays', s.late.everyDays, 58)} day of basic</div>
              : <div style={{ marginTop: 10, fontSize: 12.5, color: '#94A3B8', lineHeight: 1.5 }}>Off. Switch on to cut a day of basic for every few late days, for example every 2 late days cut 1 day.</div>}
          </div>

          <div style={tile(freeOn ? '#F0FDF4' : '#F8FAFC', freeOn ? '#BBF7D0' : '#E2E8F0')}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={tileLabel}>Free late days</div>
              <Toggle checked={freeOn} onChange={v => set('late.freeDays', v ? 3 : 0)} />
            </div>
            {freeOn
              ? <div style={{ ...line, marginTop: 10 }}>The first {n('late.freeDays', s.late.freeDays, 58)} late days each month cost nothing</div>
              : <div style={{ marginTop: 10, fontSize: 12.5, color: '#94A3B8', lineHeight: 1.5 }}>Off. Switch on to forgive the first few late days each month, for example the first 3.</div>}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 10 }}>
          <span style={{ fontFamily: "'Outfit', sans-serif", fontSize: 14.5, fontWeight: 700, color: NAVY }}>Cut for each late day</span>
          <span style={{ fontSize: 11.5, color: '#94A3B8' }}>By how many minutes late; the grace minutes are never charged</span>
        </div>
        <MiniTable heads={['#', 'From minute', 'To minute', 'Cut', 'Value', '']}>
          {slabs.length === 0 && <tr><td colSpan={6} style={td({ textAlign: 'center', color: '#94A3B8', padding: 18 })}>No rules yet: being late cuts nothing per day.</td></tr>}
          {slabs.map((x, i) => (
            <tr key={i}>
              <td style={td({ textAlign: 'center', color: '#94A3B8', width: 44 })}>{i + 1}</td>
              <td style={td({ width: 110 })}><input type="number" min={spare + 1} value={x.from} onChange={e => setSlab(i, 'from', e.target.value === '' ? '' : Number(e.target.value))}
                onBlur={() => { if (!(Number(x.from) > spare)) setSlab(i, 'from', spare + 1) }} title={`${spare + 1} or more: the first ${spare} minutes are grace`} style={{ ...inputCss, height: 32 }} /></td>
              <td style={td({ width: 120 })}><input type="number" min="0" value={x.to ?? ''} placeholder="No limit" onChange={e => setSlab(i, 'to', e.target.value === '' ? '' : Number(e.target.value))} style={{ ...inputCss, height: 32 }} /></td>
              <td style={td({ minWidth: 220 })}><StyledSelect value={x.type} onChange={v => setSlab(i, 'type', v)} options={SLAB_TYPES} compact /></td>
              <td style={td({ width: 200 })}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="number" min="0" step="0.01" value={x.value} onChange={e => setSlab(i, 'value', e.target.value === '' ? '' : Number(e.target.value))} style={{ ...inputCss, height: 32, width: 90 }} />
                  <span style={{ fontSize: 11, color: '#94A3B8' }}>{x.type === 'per_minute' ? 'PKR a minute' : x.type === 'per_minute_salary' ? 'x salary a minute' : x.type === 'fixed' ? 'PKR' : '0.5 = half day'}</span>
                </div>
              </td>
              <td style={td({ width: 40, textAlign: 'center' })}><button onClick={() => set('late.slabs', slabs.filter((_, j) => j !== i))} title="Remove" style={{ background: 'none', border: 'none', color: '#B91C1C', cursor: 'pointer' }}><Icon d={ICON.close} size={15} stroke={2.2} /></button></td>
            </tr>
          ))}
        </MiniTable>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 12 }}>
          <Btn icon={ICON.plus} style={{ padding: '6px 12px' }} onClick={() => {
            const last = slabs.at(-1), from = last ? (num(last.to) == null ? Number(last.from) + 30 : Number(last.to) + 1) : spare + 1
            set('late.slabs', [...slabs, { from, to: '', type: 'per_minute', value: 10 }])
          }}>Add rule</Btn>
          <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.08em', color: '#94A3B8', margin: '0 4px 0 8px' }}>QUICK ADD</span>
          {PRESETS.map(([label, np]) => (
            <button key={label} onClick={() => addPreset(np)} style={{ padding: '6px 12px', borderRadius: 99, border: '1px solid #FECACA', background: '#FFF5F5', color: '#991B1B', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: F }}>{label}</button>
          ))}
        </div>
      </RuleCard>

      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12 }}>
        <span style={{ fontSize: 11.5, color: '#94A3B8' }}>Months already sent or approved keep their own rules.</span>
        <Btn kind="teal" icon={ICON.check} onClick={save} disabled={saving} style={{ padding: '10px 22px' }}>{saving ? 'Saving…' : 'Save rules'}</Btn>
      </div>
    </div>
  )
}

const CAL = 'M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5'
const tile = (bg, border) => ({ borderRadius: 14, background: bg, border: `1px solid ${border}`, padding: '13px 15px' })
const tileLabel = { fontSize: 10.5, fontWeight: 800, letterSpacing: '0.09em', color: '#64748B', textTransform: 'uppercase' as const }

/** A settings card in the Profile style: accent bar, gradient icon tile, soft circles, Outfit title. */
function RuleCard({ icon, title, sub, accent, children }) {
  const [c1, c2] = accent
  return (
    <div style={{ position: 'relative', overflow: 'hidden', background: '#fff', borderRadius: 18, border: '1px solid #E6EAF0', boxShadow: '0 6px 20px rgba(19,46,87,0.06)' }}>
      <span aria-hidden style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, background: `linear-gradient(180deg, ${c1}, ${c2})` }} />
      <span aria-hidden style={{ position: 'absolute', right: -40, top: -46, width: 130, height: 130, borderRadius: '50%', background: c1, opacity: 0.07 }} />
      <span aria-hidden style={{ position: 'absolute', right: 46, top: -26, width: 62, height: 62, borderRadius: '50%', background: c2, opacity: 0.06 }} />
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px 13px 22px', borderBottom: '1px solid #F1F4F8' }}>
        <span style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: `linear-gradient(135deg, ${c1}, ${c2})`, boxShadow: `0 6px 14px ${c1}45` }}><Icon d={icon} size={19} stroke={2} /></span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontFamily: "'Outfit', sans-serif", fontSize: 16.5, fontWeight: 700, color: NAVY, letterSpacing: '0.01em' }}>{title}</div>
          <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 1 }}>{sub}</div>
        </div>
      </div>
      <div style={{ position: 'relative', padding: '16px 20px 18px 22px' }}>{children}</div>
    </div>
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
const KIND = {
  earning: { label: 'Earnings', sub: 'Added to gross salary', tone: EARN, icon: ICON.plus },
  deduction: { label: 'Deductions', sub: 'Taken off gross salary', tone: DEDUCT, icon: ICON.minus },
  detail: { label: 'Sheet details', sub: 'Shown on the sheet, no money involved', tone: [NAVY, '#E3E9F3'], icon: ICON.bank },
}

function Columns({ items, departments, flash, onChanged }) {
  const [edit, setEdit] = useState(null)          // {} for a new column, or the column
  const [removing, setRemoving] = useState(null)  // key of the card asking "Delete it?"
  const [settings, setSettings] = useState(null)
  const { others } = useAccounts()
  useEffect(() => { get('/payroll/settings').then(setSettings).catch(e => flash(errText(e), false)) }, []) // eslint-disable-line

  const how = (i) => i.method === 'source' ? null : i.method === 'manual' ? 'Entered each month' : i.method === 'fixed' ? `Fixed ${amount(i.amount)}` : `${Number(i.amount)}% of ${i.method === 'percent_basic' ? 'basic' : 'gross'}`
  const who = (i) => [...i.roles.map(r => ROLE_OPTS.find(o => o[0] === r)?.[1] ?? r), ...i.departments].join(', ') || 'Everyone'

  async function setBuiltin(key, state, label) {
    try {
      const s = await put('/payroll/settings', { ...settings, columns: { ...settings.columns, [key]: state } })
      setSettings(s); setRemoving(null); onChanged()
      flash(state === 'on' ? `${label} is on.` : state === 'off' ? `${label} is off.` : `${label} deleted. Restore it from the bottom of this page.`)
    } catch (e) { flash(errText(e), false) }
  }
  // A built-in column: its name, and for a salary column how it is worked out and who it applies to
  async function saveBuiltin(key, name, rule) {
    const s = await put('/payroll/settings', { ...settings, labels: { ...settings.labels, [key]: name }, ...(rule ? { rules: { ...settings.rules, [key]: rule } } : {}) })
    setSettings(s); onChanged()
  }
  async function toggleItem(i, isActive) {
    try { await put(`/payroll/items/${i.id}`, { ...i, amount: i.amount == null ? null : Number(i.amount), isActive }); onChanged(); flash(isActive ? `${i.name} is on.` : `${i.name} is off.`) }
    catch (e) { flash(errText(e), false) }
  }
  async function removeItem(i) {
    try { await del(`/payroll/items/${i.id}`); setRemoving(null); onChanged(); flash(`${i.name} deleted.`) } catch (e) { flash(errText(e), false) }
  }

  const cards = [
    ...BUILTINS.filter(([k]) => settings?.columns?.[k] !== 'removed').map(([k, label, kind, sub]) => ({
      key: k, label: colName(settings, k, label), kind, sub: (settings?.rules?.[k] && how(settings.rules[k])) ?? sub, rule: settings?.rules?.[k],
      on: settings?.columns?.[k] === 'on', builtin: true,
      onToggle: v => setBuiltin(k, v ? 'on' : 'off', label), onDelete: () => setBuiltin(k, 'removed', label),
    })),
    ...items.filter(i => !i.builtin).map(i => ({
      key: i.id, label: i.name, kind: i.kind, sub: i.kind === 'info' ? INFO_LABEL[i.method] ?? i.method : how(i), on: i.isActive, item: i, core: CORE_ITEMS.includes(i.id),
      onToggle: v => toggleItem(i, v), onDelete: () => removeItem(i),
    })),
  ]
  const salary = cards.filter(c => c.kind === 'earning' || c.kind === 'deduction').sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'earning' ? -1 : 1))
  const info = cards.filter(c => c.kind === 'detail' || c.kind === 'info')
  const removed = BUILTINS.filter(([k]) => settings?.columns?.[k] === 'removed')

  const actions = (c) => removing === c.key ? (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12, color: '#991B1B' }}>
      {c.item?._count?.entries ? 'Delete? Past payrolls keep its amounts.' : 'Delete it?'}
      <Btn kind="red" style={{ padding: '4px 10px' }} onClick={c.onDelete}>Yes</Btn><Btn style={{ padding: '4px 10px' }} onClick={() => setRemoving(null)}>No</Btn>
    </span>
  ) : (
    <span style={{ display: 'inline-flex', gap: 6 }}>
      <Btn style={{ padding: '4px 11px' }} onClick={() => setEdit(c.item ?? { ...c.rule, builtin: c.key, name: c.label, kind: c.kind, sub: BUILTINS.find(([k]) => k === c.key)[3] })}>Edit</Btn>
      {/* Turn a column off before deleting it, so nothing on the sheet vanishes by accident */}
      <Btn kind="red" style={{ padding: '4px 11px' }} disabled={c.on || c.core} title={c.core ? 'A core column stays on the sheet' : c.on ? 'Turn it off first' : undefined} onClick={() => setRemoving(c.key)}>Delete</Btn>
    </span>
  )
  const nameCell = (c) => <td style={td({ fontWeight: 800, color: c.on ? NAVY : '#94A3B8' })}>{c.label}</td>
  const form = edit && <ColumnForm item={edit} departments={departments} accounts={others} onBuiltin={saveBuiltin} onCancel={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged() }} flash={flash} />

  if (!settings) return <p style={{ margin: 0, fontSize: 13, color: '#94A3B8' }}>Loading the columns…</p>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      {form}

      <ColumnSection icon={ICON.cash} accent={['#1E8496', '#0E5F6E']} title="Salary Columns" sub="Added to or taken off each person's pay"
        add={<Btn kind="teal" icon={ICON.plus} onClick={() => setEdit({ kind: 'deduction' })}>Add salary column</Btn>}>
        <MiniTable heads={['#', 'Column', 'Type', 'Group', 'Amount', 'Applies to', 'On', '']}>
          {salary.map((c, n) => (
            <tr key={c.key} style={{ background: n % 2 ? '#FAFCFC' : '#fff', color: c.on ? undefined : '#94A3B8' }}>
              <td style={td({ textAlign: 'center', color: '#94A3B8', width: 44 })}>{n + 1}</td>
              {nameCell(c)}
              <td style={td({ textAlign: 'center' })}><Chip tone={c.kind === 'earning' ? EARN : DEDUCT}>{c.kind === 'earning' ? 'Earning' : 'Deduction'}</Chip></td>
              <td style={td({ textAlign: 'center' })}>{c.item ? GROUP_LABEL[c.item.category] ?? 'Other' : 'Other'}</td>
              <td style={td()}>{c.sub}{c.item?.accountId || c.rule?.accountId ? <span style={{ color: '#94A3B8' }}>, own account</span> : ''}{c.item?.needsApproval ? <span style={{ color: '#B45309' }}>, needs approval</span> : ''}</td>
              <td style={td()}>{c.item ?? c.rule ? who(c.item ?? c.rule) : 'Everyone'}</td>
              <td style={td({ textAlign: 'center' })}><Toggle checked={c.on} onChange={c.onToggle} disabled={c.core} /></td>
              <td style={td({ textAlign: 'right', whiteSpace: 'nowrap' })}>{actions(c)}</td>
            </tr>
          ))}
        </MiniTable>
      </ColumnSection>

      <ColumnSection icon={ICON.bank} accent={[NAVY, '#2B4C7E']} title="Information Columns" sub="Shown on the sheet for reference; no money involved"
        add={<Btn kind="teal" icon={ICON.plus} onClick={() => setEdit({ kind: 'info', method: 'sales_final_approved' })}>Add information column</Btn>}>
        <MiniTable heads={['#', 'Column', 'Shows', 'Applies to', 'On', '']}>
          {info.map((c, n) => (
            <tr key={c.key} style={{ background: n % 2 ? '#FAFCFC' : '#fff', color: c.on ? undefined : '#94A3B8' }}>
              <td style={td({ textAlign: 'center', color: '#94A3B8', width: 44 })}>{n + 1}</td>
              {nameCell(c)}
              <td style={td()}>{c.sub}</td>
              <td style={td()}>{c.item ? who(c.item) : 'Everyone'}</td>
              <td style={td({ textAlign: 'center' })}><Toggle checked={c.on} onChange={c.onToggle} /></td>
              <td style={td({ textAlign: 'right', whiteSpace: 'nowrap' })}>{actions(c)}</td>
            </tr>
          ))}
        </MiniTable>
      </ColumnSection>

      {removed.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12.5, color: '#64748B', paddingTop: 12, borderTop: `1px solid ${P.border}` }}>
          Deleted:
          {removed.map(([k, label]) => (
            <button key={k} onClick={() => setBuiltin(k, 'off', label)} title="Bring it back (switched off)" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 10px', borderRadius: 99, border: `1px solid ${P.border}`, background: '#fff', color: NAVY, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: F }}>
              <Icon d={ICON.undo} size={12} />{label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** What an information column can show: counts of the person's sales dated in the payroll month, or a profile fact. */
const INFO_LABEL = {
  sales_submitted: 'Sales submitted',
  sales_pending: 'Sales waiting for manager',
  sales_manager_approved: 'Sales passed by manager',
  sales_final_approved: 'Sales final approved',
  sales_rejected: 'Sales rejected',
  paid: 'Paid so far',
  balance: 'Balance still to pay',
  per_day: 'Per day salary',
  total_package: 'Total package',
  bank: 'Bank',
  account_title: 'Account title',
  account_no: 'Account number',
  iban: 'IBAN',
  joining_date: 'Date of joining',
  leaving_date: 'Date of leaving',
  cnic: 'CNIC',
  father_name: 'Father name',
  phone: 'Phone',
}
const INFO_HINT = {
  sales_submitted: 'Every sale the person submitted in the payroll month.',
  sales_pending: 'Sales still waiting for a manager to approve or reject.',
  sales_manager_approved: 'Sales a manager approved, whatever the director decided after.',
  sales_final_approved: 'Sales the director gave final approval.',
  sales_rejected: 'Sales rejected by a manager or the director.',
  paid: 'What has been paid to the person for the payroll month.',
  balance: 'Net payable minus what has been paid.',
  per_day: 'Basic salary divided by the working days of the month.',
  total_package: 'Basic salary plus punctuality, travelling and other allowance from the profile.',
  bank: 'From the employee profile.',
  account_title: 'From the employee profile.',
  account_no: 'From the employee profile.',
  iban: 'From the employee profile.',
  joining_date: 'From the employee profile.',
  leaving_date: 'For someone made inactive: the date they left.',
  cnic: 'From the employee profile.',
  father_name: 'From the employee profile.',
  phone: 'From the employee profile.',
}

function ColumnSection({ icon, accent, title, sub, add, children }) {
  const [c1, c2] = accent
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <span style={{ width: 36, height: 36, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: `linear-gradient(135deg, ${c1}, ${c2})`, boxShadow: `0 5px 12px ${c1}40` }}><Icon d={icon} size={17} stroke={2} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: "'Outfit', sans-serif", fontSize: 16.5, fontWeight: 700, color: NAVY }}>{title}</div>
          <div style={{ fontSize: 11.5, color: '#64748B' }}>{sub}</div>
        </div>
        {add}
      </div>
      {children}
    </div>
  )
}

/** The add or edit form, inline above the tables. Salary columns: type, amount, who; information columns: what it shows, who. */
function ColumnForm({ item, departments, accounts, onBuiltin, onCancel, onSaved, flash }) {
  const isInfo = item.kind === 'info' || item.kind === 'detail'
  const builtin = item.builtin   // a built-in column: a detail only changes its name; a salary column is set up like any other
  const [f, setF] = useState({
    name: item.name ?? '', kind: item.kind ?? 'deduction', method: item.method ?? (builtin ? 'source' : isInfo ? 'sales_final_approved' : 'manual'), amount: item.amount != null ? String(Number(item.amount)) : '',
    roles: item.roles ?? [], departments: item.departments ?? [], accountId: item.accountId ?? '', isActive: item.isActive ?? true,
    category: item.category ?? ((item.kind ?? 'deduction') === 'earning' ? 'bonus' : 'fine'), needsApproval: item.needsApproval ?? false,
  })
  const fixedGroup = CORE_ITEMS.includes(item.id) || item.category === 'advance'
  const [saving, setSaving] = useState(false)
  const { verticals } = useVerticals()
  const campaigns = [...new Set([...verticals.filter(v => v.isActive && !v.isOther).map(v => v.name), 'Management', ...departments, ...f.departments])]
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v, ...(k === 'kind' && v === 'earning' && x.method === 'percent_gross' ? { method: 'manual' } : {}),
    ...(k === 'kind' && v !== x.kind ? { category: v === 'earning' ? 'bonus' : 'fine' } : {}) }))
  const methods = builtin
    ? BUILTIN_METHODS[builtin]?.map(m => ({ value: m, label: m === 'source' ? SOURCE_LABEL[builtin] : METHOD_LABEL[m] })) ?? []
    : Object.entries(METHOD_LABEL).filter(([m]) => f.kind === 'deduction' || m !== 'percent_gross').map(([value, label]) => ({ value, label }))
  const needsAmount = ['fixed', 'percent_basic', 'percent_gross'].includes(f.method)
  const locked = item._count?.entries > 0 || !!builtin   // a built-in column's type comes from where its amount comes from
  const [c1, c2] = isInfo ? [NAVY, '#2B4C7E'] : f.kind === 'earning' ? ['#16A34A', '#166534'] : ['#1E8496', '#0E5F6E']

  async function save() {
    setSaving(true)
    const body = { ...f, amount: isInfo || !needsAmount ? null : Number(f.amount), accountId: isInfo ? null : f.accountId || null }
    try {
      if (builtin) await onBuiltin(builtin, f.name.trim(), isInfo ? null : { method: body.method, amount: body.amount, roles: body.roles, departments: body.departments, accountId: body.accountId })
      else if (item.id) await put(`/payroll/items/${item.id}`, body); else await post('/payroll/items', body)
      flash(item.id || builtin ? `${f.name} saved.` : `${f.name} added to the sheet.`); onSaved()
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }

  const who = (
    <FormGroup n={isInfo ? 3 : 3} title="Who it applies to">
      <Field label="Roles"><MultiSelect value={f.roles} onChange={set('roles')} allLabel="All roles" options={ROLE_OPTS.map(([value, label]) => ({ value, label }))} /></Field>
      <Field label="Campaigns"><MultiSelect value={f.departments} onChange={set('departments')} allLabel="All campaigns" options={campaigns.map(d => ({ value: d, label: d }))} /></Field>
    </FormGroup>
  )

  return (
    <div style={{ background: '#fff', borderRadius: 18, border: '1px solid #E6EAF0', boxShadow: '0 10px 30px rgba(19,46,87,0.10)', overflow: 'hidden' }}>
      <div style={{ position: 'relative', overflow: 'hidden', display: 'flex', alignItems: 'center', gap: 14, padding: '18px 22px', background: `linear-gradient(135deg, ${c1}, ${c2})`, color: '#fff' }}>
        <span aria-hidden style={{ position: 'absolute', right: -30, top: -50, width: 160, height: 160, borderRadius: '50%', background: '#fff', opacity: 0.08 }} />
        <span aria-hidden style={{ position: 'absolute', right: 110, bottom: -40, width: 90, height: 90, borderRadius: '50%', background: '#fff', opacity: 0.06 }} />
        <span style={{ width: 44, height: 44, borderRadius: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(255,255,255,0.18)', border: '1px solid rgba(255,255,255,0.3)' }}>
          <Icon d={item.id || builtin ? ICON.cog : isInfo ? ICON.bank : f.kind === 'earning' ? ICON.plus : ICON.minus} size={20} stroke={2.2} />
        </span>
        <div style={{ position: 'relative', flex: 1 }}>
          <div style={{ fontFamily: "'Outfit', sans-serif", fontSize: 19, fontWeight: 700 }}>{item.id || builtin ? `Edit ${item.name}` : isInfo ? 'New information column' : 'New salary column'}</div>
          <div style={{ fontSize: 12, opacity: 0.85, marginTop: 2 }}>{isInfo ? 'Shown on the payroll sheet for reference. It does not change anyone\'s pay.' : 'Earnings add to gross salary; deductions come off it.'}</div>
        </div>
        <span style={{ position: 'relative', padding: '4px 12px', borderRadius: 99, background: 'rgba(255,255,255,0.18)', fontSize: 11.5, fontWeight: 800, letterSpacing: '0.05em' }}>
          {isInfo ? 'INFORMATION' : f.kind === 'earning' ? 'EARNING' : 'DEDUCTION'}
        </span>
      </div>

      <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14, background: '#FBFCFD' }}>
        {builtin && isInfo ? (
          <FormGroup n={1} title="Name">
            <Field label="Column name" hint={`${item.sub}. Only the name can change; it shows on the sheet and the slip.`}>
              <input value={f.name} onChange={e => set('name')(e.target.value)} style={{ ...inputCss, height: 40 }} maxLength={60} autoFocus />
            </Field>
          </FormGroup>
        ) : isInfo ? <>
          <FormGroup n={1} title="Name">
            <Field label="Column name"><input value={f.name} onChange={e => set('name')(e.target.value)} placeholder="For example: Approved Sales" style={{ ...inputCss, height: 40 }} maxLength={60} autoFocus /></Field>
          </FormGroup>
          <FormGroup n={2} title="What it shows">
            <Field label="Shows" hint={INFO_HINT[f.method]}>
              <StyledSelect value={f.method} onChange={set('method')} options={Object.entries(INFO_LABEL).map(([value, label]) => ({ value, label }))} />
            </Field>
          </FormGroup>
          {who}
        </> : <>
          <FormGroup n={1} title="Name and type">
            <Field label="Column name"><input value={f.name} onChange={e => set('name')(e.target.value)} placeholder="For example: Provident Fund, EOBI" style={{ ...inputCss, height: 40 }} maxLength={60} autoFocus /></Field>
            <Field label="It is" hint={builtin ? 'Set by where its amount comes from.' : locked ? 'Has amounts entered, so it stays as it is.' : null}>
              <StyledSelect value={f.kind} onChange={set('kind')} disabled={locked} options={[{ value: 'earning', label: 'Added to salary' }, { value: 'deduction', label: 'Taken off salary' }]} />
            </Field>
            {!builtin && <Field label="Group" hint={fixedGroup ? 'Fixed for this column.' : 'Its Fines & Bonuses tab. Floor managers enter bonuses, fines and docks; HR bonuses and docks; Other is for Accounting.'}>
              <StyledSelect value={f.category} onChange={set('category')} disabled={fixedGroup}
                options={fixedGroup ? [{ value: f.category, label: GROUP_LABEL[f.category] }] : GROUPS[f.kind].map(([value, label]) => ({ value, label }))} />
            </Field>}
            {!builtin && <Field label="Needs approval" hint="On: an entry waits in General Approval for a director or admin, and counts once approved.">
              <div style={{ height: 40, display: 'flex', alignItems: 'center' }}><Toggle checked={f.needsApproval} onChange={set('needsApproval')} /></div>
            </Field>}
          </FormGroup>
          <FormGroup n={2} title="Amount">
            <Field label="Worked out as" hint={f.method === 'manual' ? 'Typed per person under Fines & Bonuses.' : f.method === 'source' ? `${item.sub}. Fines & Bonuses entries add to it.` : null}>
              <StyledSelect value={f.method} onChange={set('method')} options={methods} />
            </Field>
            {needsAmount && <Field label={f.method === 'fixed' ? 'Amount (PKR)' : 'Percent'}>
              <input type="number" min="0" step="0.01" value={f.amount} onChange={e => set('amount')(e.target.value)} placeholder={f.method === 'fixed' ? 'PKR' : '%'} style={{ ...inputCss, height: 40 }} />
            </Field>}
            <Field label="Post to its own account" hint={f.kind === 'deduction' ? 'Optional: for money held for someone, like Provident Fund or an advance.' : 'Optional: its own expense account, like Travelling Expense, instead of salaries.'}>
              <StyledSelect value={f.accountId} onChange={set('accountId')} placeholder="No separate account" options={[{ value: '', label: 'No separate account' }, ...accounts]} />
            </Field>
          </FormGroup>
          {who}
        </>}
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 20px', background: '#fff', borderTop: '1px solid #EEF1F5' }}>
        <Btn onClick={onCancel} disabled={saving}>Cancel</Btn>
        <Btn kind="teal" icon={ICON.check} onClick={save} disabled={saving || !f.name.trim() || (!isInfo && needsAmount && f.amount === '')}>{saving ? 'Saving…' : 'Save column'}</Btn>
      </div>
    </div>
  )
}

/** A numbered step inside the column form. */
function FormGroup({ n, title, children }) {
  return (
    <div style={{ background: '#fff', border: '1px solid #EEF1F5', borderRadius: 14, padding: '14px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <span style={{ width: 22, height: 22, borderRadius: 7, display: 'flex', alignItems: 'center', justifyContent: 'center', background: `linear-gradient(135deg, ${TEAL}, #0E5F6E)`, color: '#fff', fontSize: 11.5, fontWeight: 800 }}>{n}</span>
        <span style={{ fontFamily: "'Outfit', sans-serif", fontSize: 14, fontWeight: 700, color: NAVY }}>{title}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 14 }}>{children}</div>
    </div>
  )
}
