// @ts-nocheck
'use client'

// Payroll Settings, opened in place with a Back button: the Rules (salary cycle, paid leaves, punctuality,
// late coming) and the Columns on the sheet (Bonus, Fine, Provident Fund, EOBI...), on one screen.

import { useEffect, useState } from 'react'
import StyledSelect from '@/components/ui/StyledSelect'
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
        {[['rules', 'Rules'], ['columns', 'Columns']].map(([k, l]) => (
          <button key={k} onClick={() => setPart(k)} style={{ padding: '5px 16px', borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 700, fontFamily: F, background: part === k ? '#fff' : 'transparent', color: part === k ? NAVY : '#E2E8F0' }}>{l}</button>
        ))}
      </div>}>
      {part === 'rules' ? <Rules month={month} flash={flash} onSaved={onChanged} /> : <Columns items={items} departments={departments} flash={flash} onChanged={onChanged} />}
    </Panel>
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

function Columns({ items, departments, flash, onChanged }) {
  const [edit, setEdit] = useState(null)        // {} for a new column, or the column
  const [removing, setRemoving] = useState(null)
  const { others } = useAccounts()
  const how = (i) => i.method === 'manual' ? 'Entered each month' : i.method === 'fixed' ? `Fixed ${amount(i.amount)}` : `${Number(i.amount)}% of ${i.method === 'percent_basic' ? 'basic' : 'gross'}`
  const who = (i) => [...i.roles.map(r => ROLE_OPTS.find(o => o[0] === r)?.[1] ?? r), ...i.departments].join(', ') || 'Everyone'

  async function toggle(i, isActive) {
    try { await put(`/payroll/items/${i.id}`, { ...i, amount: i.amount == null ? null : Number(i.amount), isActive }); onChanged(); flash(isActive ? `${i.name} is on.` : `${i.name} is off.`) }
    catch (e) { flash(errText(e), false) }
  }
  async function remove(i) {
    try { await del(`/payroll/items/${i.id}`); setRemoving(null); onChanged(); flash('Column deleted.') } catch (e) { flash(errText(e), false) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <p style={{ margin: 0, flex: 1, fontSize: 12.5, color: '#64748B' }}>Earnings add to gross salary; deductions come off it. Turn a column off to hide it from new months.</p>
        {!edit && <Btn kind="teal" icon={ICON.plus} onClick={() => setEdit({})}>Add column</Btn>}
      </div>
      {edit && <ColumnForm item={edit} departments={departments} accounts={others} onCancel={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged() }} flash={flash} />}
      <MiniTable heads={['#', 'Column', 'Type', 'Amount', 'Applies to', 'Entries', 'On', '']}>
        {items.map((i, n) => (
          <tr key={i.id} style={{ background: n % 2 ? '#FAFCFC' : '#fff', opacity: i.isActive ? 1 : 0.6 }}>
            <td style={td({ textAlign: 'center', color: '#94A3B8', width: 44 })}>{n + 1}</td>
            <td style={td({ fontWeight: 800, color: NAVY })}>{i.name}{i.isSystem && <span style={{ marginLeft: 6 }}><Chip tone={['#92400E', '#FEF3C7']}>Built in</Chip></span>}</td>
            <td style={td({ textAlign: 'center' })}><Chip tone={i.kind === 'earning' ? EARN : DEDUCT}>{i.kind === 'earning' ? 'Earning' : 'Deduction'}</Chip></td>
            <td style={td()}>{how(i)}{i.accountId ? <span style={{ color: '#94A3B8' }}>, own account</span> : ''}</td>
            <td style={td()}>{who(i)}</td>
            <td style={td({ textAlign: 'center' })}>{i._count?.entries ?? 0}</td>
            <td style={td({ textAlign: 'center' })}><Toggle checked={i.isActive} onChange={v => toggle(i, v)} /></td>
            <td style={td({ textAlign: 'right' })}>
              {removing === i.id ? <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12, color: '#991B1B' }}>
                Delete it?<Btn kind="red" style={{ padding: '4px 10px' }} onClick={() => remove(i)}>Yes</Btn><Btn style={{ padding: '4px 10px' }} onClick={() => setRemoving(null)}>No</Btn>
              </span> : <span style={{ display: 'inline-flex', gap: 6 }}>
                <Btn style={{ padding: '4px 11px' }} onClick={() => setEdit(i)}>Edit</Btn>
                {!i.isSystem && !i._count?.entries && <Btn kind="red" style={{ padding: '4px 11px' }} onClick={() => setRemoving(i.id)}>Delete</Btn>}
              </span>}
            </td>
          </tr>
        ))}
      </MiniTable>
    </div>
  )
}

function ColumnForm({ item, departments, accounts, onCancel, onSaved, flash }) {
  const [f, setF] = useState({
    name: item.name ?? '', kind: item.kind ?? 'deduction', method: item.method ?? 'manual', amount: item.amount != null ? String(Number(item.amount)) : '',
    roles: item.roles ?? [], departments: item.departments ?? [], accountId: item.accountId ?? '', isActive: item.isActive ?? true,
  })
  const [saving, setSaving] = useState(false)
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v, ...(k === 'kind' && v === 'earning' && x.method === 'percent_gross' ? { method: 'manual' } : {}) }))
  const methods = Object.entries(METHOD_LABEL).filter(([m]) => f.kind === 'deduction' || m !== 'percent_gross')

  async function save() {
    setSaving(true)
    const body = { ...f, amount: f.method === 'manual' ? null : Number(f.amount), accountId: f.kind === 'deduction' ? f.accountId || null : null }
    try {
      if (item.id) await put(`/payroll/items/${item.id}`, body); else await post('/payroll/items', body)
      flash(item.id ? 'Column saved.' : `${f.name} added to the sheet.`); onSaved()
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }

  return (
    <div style={{ ...card, padding: 16, borderLeft: `4px solid ${TEAL}` }}>
      <h4 style={{ margin: '0 0 14px', fontSize: 14.5, fontWeight: 800, color: NAVY }}>{item.id ? `Edit ${item.name}` : 'New column'}</h4>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
        <Field label="Column name"><input value={f.name} onChange={e => set('name')(e.target.value)} placeholder="For example: Provident Fund, EOBI, Overtime" style={inputCss} maxLength={60} autoFocus /></Field>
        <Field label="It is"><Choice value={f.kind} onChange={set('kind')} options={[['earning', 'Added to salary'], ['deduction', 'Taken off salary']]} disabled={item._count?.entries > 0} /></Field>
        <Field label="Amount" hint={f.method === 'manual' ? 'Entered per person under Fines & Bonuses.' : 'Fines & Bonuses entries still add on top.'} style={{ gridColumn: '1 / -1' }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Choice value={f.method} onChange={set('method')} options={methods} />
            {f.method !== 'manual' && <input type="number" min="0" step="0.01" value={f.amount} onChange={e => set('amount')(e.target.value)} placeholder={f.method === 'fixed' ? 'PKR' : '%'} style={{ ...inputCss, width: 120 }} />}
          </div>
        </Field>
        <Field label="Applies to roles" hint="None picked: everyone."><MultiChips value={f.roles} onChange={set('roles')} options={ROLE_OPTS} /></Field>
        {departments.length > 0 && <Field label="Applies to campaigns" hint="None picked: every campaign."><MultiChips value={f.departments} onChange={set('departments')} options={departments.map(d => [d, d])} /></Field>}
        {f.kind === 'deduction' && (
          <Field label="Post to its own account (optional)" hint="For money held for someone, like Provident Fund payable or an advance." style={{ gridColumn: '1 / -1' }}>
            <StyledSelect value={f.accountId} onChange={set('accountId')} placeholder="No separate account" options={[{ value: '', label: 'No separate account' }, ...accounts]} />
          </Field>
        )}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
        <Btn onClick={onCancel} disabled={saving}>Cancel</Btn>
        <Btn kind="teal" onClick={save} disabled={saving || !f.name.trim()}>{saving ? 'Saving…' : 'Save column'}</Btn>
      </div>
    </div>
  )
}
