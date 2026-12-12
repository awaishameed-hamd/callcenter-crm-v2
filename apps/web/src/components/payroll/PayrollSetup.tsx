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
  Btn, Chip, Choice, MultiChips, Field, inputCss, MiniTable, td, card, Toggle,
} from './payrollShared'

export function SettingsView({ month, items, departments, flash, onBack, onChanged }) {
  const [part, setPart] = useState('rules')
  return (
    <Panel title="Payroll Settings" onClose={onBack} home={false}
      right={<div style={{ display: 'flex', gap: 4, background: 'rgba(255,255,255,0.15)', borderRadius: 10, padding: 3 }}>
        {[['rules', 'Rules'], ['columns', 'Columns'], ['staff', 'Staff']].map(([k, l]) => (
          <button key={k} onClick={() => setPart(k)} style={{ padding: '5px 16px', borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 700, fontFamily: F, background: part === k ? '#fff' : 'transparent', color: part === k ? NAVY : '#E2E8F0' }}>{l}</button>
        ))}
      </div>}>
      {part === 'rules' ? <Rules month={month} flash={flash} onSaved={onChanged} />
        : part === 'staff' ? <StaffApplies flash={flash} onChanged={onChanged} />
        : <Columns items={items} departments={departments} flash={flash} onChanged={onChanged} />}
    </Panel>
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
  const [eg, setEg] = useState({ basic: 60000, days: 22, minutes: 25 })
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
  const egCut = lateDock(Number(eg.minutes) || 0, eg.days ? eg.basic / eg.days : 0, { ...s.late, slabs: slabs.map(x => ({ ...x, from: Number(x.from), to: num(x.to) })) })
  const n = (path, value, width = 80) => <input type="number" min="0" value={value ?? ''} onChange={e => set(path, e.target.value === '' ? '' : Number(e.target.value))} style={{ ...inputCss, width, height: 34 }} />

  async function save() {
    setSaving(true)
    try {
      const body = { ...s, late: { ...s.late, slabs: slabs.map(x => ({ ...x, to: num(x.to) })) }, punctuality: { ...s.punctuality, maxLateDays: num(s.punctuality.maxLateDays) } }
      setS(await put('/payroll/settings', body)); flash('Rules saved. Draft months use them straight away.'); onSaved()
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <div style={box}>
          <H sub="The day each payroll month starts.">Salary cycle</H>
          <StyledSelect value={String(s.cycleStartDay)} onChange={v => set('cycleStartDay', Number(v))}
            options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: i === 0 ? '1st of the month (calendar month)' : `${ordinal(i + 1)} of the month` }))} />
          <div style={{ marginTop: 10, padding: '9px 12px', borderRadius: 10, background: '#F0FAFB', border: '1px solid #BFE3E8', fontSize: 12.5, color: '#0E5F6E', fontWeight: 700 }}>
            {monthLabel(month)} runs {shortDate(p.from)} to {shortDate(p.to)}
          </div>
        </div>

        <div style={box}>
          <H sub="Approved leave days that are still paid.">Paid leaves</H>
          <div style={line}>Everyone gets {n('paidLeavesPerMonth', s.paidLeavesPerMonth, 70)} paid leaves a month</div>
          <label style={{ ...line, marginTop: 12 }}><Toggle checked={s.quotaCoversAbsents} onChange={v => set('quotaCoversAbsents', v)} />Unused paid leaves also cover absents</label>
          <div style={{ marginTop: 8, fontSize: 11.5, color: '#94A3B8' }}>More for one person: open their row on the sheet.</div>
        </div>

        <div style={box}>
          <H sub="Paid only to staff whose profile has a punctuality amount.">Punctuality</H>
          <div style={line}>Lost after more than {n('punctuality.maxAbsents', s.punctuality.maxAbsents, 60)} absents</div>
          <div style={{ ...line, marginTop: 10 }}>or more than {n('punctuality.maxLateDays', s.punctuality.maxLateDays, 60)} late days <span style={{ fontSize: 11, color: '#94A3B8', fontWeight: 500 }}>(blank: lates never cost it)</span></div>
          <label style={{ ...line, marginTop: 12 }}><Toggle checked={s.punctuality.leaveKeepsIt} onChange={v => set('punctuality.leaveKeepsIt', v)} />Paid leave does not count as absent</label>
        </div>
      </div>

      <div style={box}>
        <H sub="Minutes late come from the attendance login times.">Late coming</H>
        <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', marginBottom: 14 }}>
          <div style={line}>Forgive the first {n('late.spareMinutes', s.late.spareMinutes, 64)} minutes every day</div>
          <div style={line}>Shift length {n('late.shiftHours', s.late.shiftHours, 64)} hours</div>
          <div style={line}>Every {n('late.every', s.late.every, 60)} late days cut {n('late.everyDays', s.late.everyDays, 60)} days of basic <span style={{ fontSize: 11, color: '#94A3B8', fontWeight: 500 }}>(0: off)</span></div>
        </div>

        <MiniTable heads={['#', 'From minute', 'To minute', 'Cut', 'Value', '']}>
          {slabs.length === 0 && <tr><td colSpan={6} style={td({ textAlign: 'center', color: '#94A3B8', padding: 18 })}>No rules yet: being late cuts nothing per day.</td></tr>}
          {slabs.map((x, i) => (
            <tr key={i}>
              <td style={td({ textAlign: 'center', color: '#94A3B8', width: 44 })}>{i + 1}</td>
              <td style={td({ width: 110 })}><input type="number" min="0" value={x.from} onChange={e => setSlab(i, 'from', e.target.value === '' ? '' : Number(e.target.value))} style={{ ...inputCss, height: 32 }} /></td>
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
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '10px 0 14px' }}>
          <Btn icon={ICON.plus} style={{ padding: '6px 12px' }} onClick={() => {
            const last = slabs.at(-1), from = last ? (num(last.to) == null ? Number(last.from) + 30 : Number(last.to) + 1) : Number(s.late.spareMinutes) + 1
            set('late.slabs', [...slabs, { from, to: '', type: 'per_minute', value: 10 }])
          }}>Add rule</Btn>
          <Btn style={{ padding: '6px 12px' }} onClick={() => set('late.slabs', [...slabs.filter(x => num(x.to) != null && Number(x.to) <= 60), { from: 61, to: '', type: 'day_fraction', value: 0.5 }])}>
            Over 60 minutes cuts half a day
          </Btn>
        </div>
        <div style={{ padding: '10px 14px', borderRadius: 12, background: '#FFFBEB', border: '1px solid #FDE68A', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12.5, color: '#92400E', fontWeight: 600 }}>
          Try it: basic
          <input type="number" value={eg.basic} onChange={e => setEg({ ...eg, basic: Number(e.target.value) })} style={{ ...inputCss, width: 96, height: 30 }} />
          with
          <input type="number" value={eg.days} onChange={e => setEg({ ...eg, days: Number(e.target.value) })} style={{ ...inputCss, width: 56, height: 30 }} />
          working days, late
          <input type="number" value={eg.minutes} onChange={e => setEg({ ...eg, minutes: e.target.value })} style={{ ...inputCss, width: 64, height: 30 }} />
          minutes cuts <b style={{ fontSize: 15, color: '#B91C1C' }}>PKR {amount(egCut)}</b>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12 }}>
        <span style={{ fontSize: 11.5, color: '#94A3B8' }}>Months already sent or approved keep their own rules.</span>
        <Btn kind="teal" icon={ICON.check} onClick={save} disabled={saving} style={{ padding: '10px 22px' }}>{saving ? 'Saving…' : 'Save rules'}</Btn>
      </div>
    </div>
  )
}

// ── Columns ──────────────────────────────────────────────────────────────────

// Always on the sheet, so they are not listed below (user, 2026-12-12)
const CORE = ['ID', 'Name', 'Campaign', 'Designation', 'Basic salary', 'Attendance days', 'Basic for month', 'Punctuality', 'Arrears', 'Bonus', 'Gross salary', 'Total deductions', 'Net payable']
const CORE_ITEMS = ['payroll_item_arrears', 'payroll_item_bonus']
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

  const how = (i) => i.method === 'manual' ? 'Entered each month' : i.method === 'fixed' ? `Fixed ${amount(i.amount)}` : `${Number(i.amount)}% of ${i.method === 'percent_basic' ? 'basic' : 'gross'}`
  const who = (i) => [...i.roles.map(r => ROLE_OPTS.find(o => o[0] === r)?.[1] ?? r), ...i.departments].join(', ') || 'Everyone'

  async function setBuiltin(key, state, label) {
    try {
      const s = await put('/payroll/settings', { ...settings, columns: { ...settings.columns, [key]: state } })
      setSettings(s); setRemoving(null); onChanged()
      flash(state === 'on' ? `${label} is on.` : state === 'off' ? `${label} is off.` : `${label} deleted. Restore it from the bottom of this page.`)
    } catch (e) { flash(errText(e), false) }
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
      key: k, label, kind, sub, on: settings?.columns?.[k] === 'on', builtin: true,
      onToggle: v => setBuiltin(k, v ? 'on' : 'off', label), onDelete: () => setBuiltin(k, 'removed', label),
    })),
    ...items.filter(i => !CORE_ITEMS.includes(i.id)).map(i => ({
      key: i.id, label: i.name, kind: i.kind, sub: `${how(i)}, ${who(i)}${i.accountId ? ', own account' : ''}`, on: i.isActive, item: i,
      onToggle: v => toggleItem(i, v), onDelete: () => removeItem(i),
    })),
  ]
  const removed = BUILTINS.filter(([k]) => settings?.columns?.[k] === 'removed')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 280 }}>
          <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.08em', color: '#8A97AB', marginBottom: 7 }}>ALWAYS ON THE SHEET</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {CORE.map(c => <span key={c} style={{ padding: '3px 10px', borderRadius: 99, background: '#F1F5F9', color: '#475569', fontSize: 11.5, fontWeight: 600 }}>{c}</span>)}
          </div>
        </div>
        {!edit && <Btn kind="teal" icon={ICON.plus} onClick={() => setEdit({})}>Add column</Btn>}
      </div>

      {edit && <ColumnForm item={edit} departments={departments} accounts={others} onCancel={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged() }} flash={flash} />}

      {!settings ? <p style={{ margin: 0, fontSize: 13, color: '#94A3B8' }}>Loading the columns…</p> : (
        <MiniTable heads={['#', 'Column', 'Type', 'Amount', 'Applies to', 'Entries', 'On', '']}>
          {Object.keys(KIND).flatMap(kind => cards.filter(c => c.kind === kind)).map((c, n) => {
            const k = KIND[c.kind]
            return (
              <tr key={c.key} style={{ background: n % 2 ? '#FAFCFC' : '#fff', opacity: c.on ? 1 : 0.6 }}>
                <td style={td({ textAlign: 'center', color: '#94A3B8', width: 44 })}>{n + 1}</td>
                <td style={td({ fontWeight: 800, color: NAVY })}>{c.label}</td>
                <td style={td({ textAlign: 'center' })}><Chip tone={k.tone}>{c.kind === 'earning' ? 'Earning' : c.kind === 'deduction' ? 'Deduction' : 'Detail'}</Chip></td>
                <td style={td()}>{c.item ? how(c.item) : c.sub}{c.item?.accountId ? <span style={{ color: '#94A3B8' }}>, own account</span> : ''}</td>
                <td style={td()}>{c.item ? who(c.item) : 'Everyone'}</td>
                <td style={td({ textAlign: 'center' })}>{c.item ? c.item._count?.entries ?? 0 : ''}</td>
                <td style={td({ textAlign: 'center' })}><Toggle checked={c.on} onChange={c.onToggle} /></td>
                <td style={td({ textAlign: 'right', whiteSpace: 'nowrap' })}>
                  {removing === c.key ? <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12, color: '#991B1B' }}>
                    {c.item?._count?.entries ? 'Delete? Past payrolls keep its amounts.' : 'Delete it?'}
                    <Btn kind="red" style={{ padding: '4px 10px' }} onClick={c.onDelete}>Yes</Btn><Btn style={{ padding: '4px 10px' }} onClick={() => setRemoving(null)}>No</Btn>
                  </span> : <span style={{ display: 'inline-flex', gap: 6 }}>
                    {c.item && <Btn style={{ padding: '4px 11px' }} onClick={() => setEdit(c.item)}>Edit</Btn>}
                    <Btn kind="red" style={{ padding: '4px 11px' }} onClick={() => setRemoving(c.key)}>Delete</Btn>
                  </span>}
                </td>
              </tr>
            )
          })}
        </MiniTable>
      )}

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

function ColumnForm({ item, departments, accounts, onCancel, onSaved, flash }) {
  const [f, setF] = useState({
    name: item.name ?? '', kind: item.kind ?? 'deduction', method: item.method ?? 'manual', amount: item.amount != null ? String(Number(item.amount)) : '',
    roles: item.roles ?? [], departments: item.departments ?? [], accountId: item.accountId ?? '', isActive: item.isActive ?? true,
  })
  const [saving, setSaving] = useState(false)
  const { verticals } = useVerticals()
  const campaigns = [...new Set([...verticals.filter(v => v.isActive && !v.isOther).map(v => v.name), 'Management', ...departments, ...f.departments])]
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v, ...(k === 'kind' && v === 'earning' && x.method === 'percent_gross' ? { method: 'manual' } : {}) }))
  const methods = Object.entries(METHOD_LABEL).filter(([m]) => f.kind === 'deduction' || m !== 'percent_gross').map(([value, label]) => ({ value, label }))
  const locked = item._count?.entries > 0

  async function save() {
    setSaving(true)
    const body = { ...f, amount: f.method === 'manual' ? null : Number(f.amount), accountId: f.kind === 'deduction' ? f.accountId || null : null }
    try {
      if (item.id) await put(`/payroll/items/${item.id}`, body); else await post('/payroll/items', body)
      flash(item.id ? `${f.name} saved.` : `${f.name} added to the sheet.`); onSaved()
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }

  return (
    <div style={{ background: '#fff', borderRadius: 16, border: '1px solid #E6EAF0', boxShadow: '0 6px 22px rgba(19,46,87,0.08)', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 20px', background: 'linear-gradient(135deg, #F0FAFB, #FFFFFF)', borderBottom: '1px solid #E6EAF0' }}>
        <span style={{ width: 38, height: 38, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: `linear-gradient(135deg, ${TEAL}, #0E5F6E)`, boxShadow: '0 5px 12px rgba(30,132,150,0.3)' }}><Icon d={item.id ? ICON.cog : ICON.plus} size={18} /></span>
        <div>
          <h4 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: NAVY }}>{item.id ? `Edit ${item.name}` : 'New column'}</h4>
          <p style={{ margin: '2px 0 0', fontSize: 11.5, color: '#64748B' }}>Earnings add to gross salary; deductions come off it.</p>
        </div>
      </div>
      <div style={{ padding: '16px 20px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
        <Field label="Column name"><input value={f.name} onChange={e => set('name')(e.target.value)} placeholder="For example: Provident Fund, EOBI" style={{ ...inputCss, height: 40 }} maxLength={60} autoFocus /></Field>
        <Field label="It is" hint={locked ? 'Has amounts entered, so it stays as it is.' : null}>
          <StyledSelect value={f.kind} onChange={set('kind')} disabled={locked} options={[{ value: 'earning', label: 'Added to salary' }, { value: 'deduction', label: 'Taken off salary' }]} />
        </Field>
        <Field label="Amount" hint={f.method === 'manual' ? 'Typed per person under Fines & Bonuses.' : null}>
          <div style={{ display: 'flex', gap: 8 }}>
            <div style={{ flex: 1, minWidth: 0 }}><StyledSelect value={f.method} onChange={set('method')} options={methods} /></div>
            {f.method !== 'manual' && <input type="number" min="0" step="0.01" value={f.amount} onChange={e => set('amount')(e.target.value)} placeholder={f.method === 'fixed' ? 'PKR' : '%'} style={{ ...inputCss, width: 100, height: 40 }} />}
          </div>
        </Field>
        <Field label="Applies to roles"><MultiSelect value={f.roles} onChange={set('roles')} allLabel="All roles" options={ROLE_OPTS.map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="Applies to campaigns"><MultiSelect value={f.departments} onChange={set('departments')} allLabel="All campaigns" options={campaigns.map(d => ({ value: d, label: d }))} /></Field>
        {f.kind === 'deduction' && (
          <Field label="Post to its own account" hint="Optional: for money held for someone, like Provident Fund or an advance.">
            <StyledSelect value={f.accountId} onChange={set('accountId')} placeholder="No separate account" options={[{ value: '', label: 'No separate account' }, ...accounts]} />
          </Field>
        )}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 20px', background: '#FAFBFC', borderTop: '1px solid #EEF1F5' }}>
        <Btn onClick={onCancel} disabled={saving}>Cancel</Btn>
        <Btn kind="teal" icon={ICON.check} onClick={save} disabled={saving || !f.name.trim() || (f.method !== 'manual' && f.amount === '')}>{saving ? 'Saving…' : 'Save column'}</Btn>
      </div>
    </div>
  )
}
