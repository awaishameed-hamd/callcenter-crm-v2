// @ts-nocheck
'use client'

// Payroll setup: Columns (earnings and deductions on the sheet: bonus, fines, Provident Fund, EOBI...)
// and Rules (salary cycle, paid leaves, punctuality and late coming).

import { useEffect, useState } from 'react'
import { P } from '@/lib/palette'
import StyledSelect from '@/components/ui/StyledSelect'
import { get, post, put, del, errText, useAccounts } from '@/components/accounting/arShared'
import {
  F, NAVY, TEAL, monthLabel, shortDate, ordinal, amount, periodOf, lateDock, SLAB_TYPES, METHOD_LABEL, ROLE_OPTS, EARN, DEDUCT, ICON, Icon,
  Card, Btn, Chip, Choice, MultiChips, Switch, Modal, Field, inputCss,
} from './payrollShared'

// ── Columns ──────────────────────────────────────────────────────────────────

export function ColumnsTab({ items, departments, onChanged, flash }) {
  const [edit, setEdit] = useState(null)        // {} for a new column, or the column
  const [remove, setRemove] = useState(null)
  const { others } = useAccounts()

  async function toggle(i, isActive) {
    try { await put(`/payroll/items/${i.id}`, { ...i, amount: i.amount == null ? null : Number(i.amount), isActive }); onChanged(); flash(isActive ? `${i.name} is on.` : `${i.name} is off. It stays on months that already have amounts.`) }
    catch (e) { flash(errText(e), false) }
  }
  const how = (i) => i.method === 'manual' ? 'Entered each month' : i.method === 'fixed' ? `Fixed ${amount(i.amount)}` : `${Number(i.amount)}% of ${i.method === 'percent_basic' ? 'basic' : 'gross'}`
  const who = (i) => [...i.roles.map(r => ROLE_OPTS.find(o => o[0] === r)?.[1] ?? r), ...i.departments].join(', ') || 'Everyone'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card title="Columns on the payroll sheet" sub="Earnings add to gross salary; deductions come off it. Turn a column off to hide it from new months."
        action={<Btn icon={ICON.plus} onClick={() => setEdit({})}>Add column</Btn>}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 12 }}>
          {items.map(i => (
            <div key={i.id} style={{ border: `1px solid ${P.border}`, borderRadius: 12, padding: 14, background: i.isActive ? '#fff' : '#F8FAFC', opacity: i.isActive ? 1 : 0.7, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ width: 38, height: 38, borderRadius: 11, background: (i.kind === 'earning' ? EARN : DEDUCT)[1], color: (i.kind === 'earning' ? EARN : DEDUCT)[0], display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, fontWeight: 900 }}>
                  {i.kind === 'earning' ? '+' : '−'}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, color: NAVY, fontSize: 14 }}>{i.name}</div>
                  <div style={{ fontSize: 11.5, color: '#64748B' }}>{i.kind === 'earning' ? 'Earning' : 'Deduction'}, {how(i)}</div>
                </div>
                <Switch checked={i.isActive} onChange={v => toggle(i, v)} />
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11 }}>
                <Chip tone={['#1E40AF', '#DBEAFE']}>{who(i)}</Chip>
                {i._count?.entries > 0 && <Chip>{i._count.entries} entries</Chip>}
                {i.accountId && <Chip tone={['#0E5F6E', '#E0F2F4']}>Own account</Chip>}
                {i.isSystem && <Chip tone={['#92400E', '#FEF3C7']}>Built in</Chip>}
              </div>
              <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                <Btn kind="secondary" style={{ padding: '5px 12px' }} onClick={() => setEdit(i)}>Edit</Btn>
                {!i.isSystem && !i._count?.entries && <Btn kind="danger" style={{ padding: '5px 12px' }} onClick={() => setRemove(i)}>Delete</Btn>}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {edit && <ColumnForm item={edit} departments={departments} accounts={others} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged() }} flash={flash} />}
      {remove && (
        <Modal title={`Delete ${remove.name}`} onClose={() => setRemove(null)} width={420}>
          <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>The column is removed from the payroll sheet. It has no amounts entered.</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <Btn kind="secondary" onClick={() => setRemove(null)}>Cancel</Btn>
            <Btn color="#B91C1C" onClick={async () => {
              try { await del(`/payroll/items/${remove.id}`); setRemove(null); onChanged(); flash('Column deleted.') } catch (e) { flash(errText(e), false) }
            }}>Delete</Btn>
          </div>
        </Modal>
      )}
    </div>
  )
}

function ColumnForm({ item, departments, accounts, onClose, onSaved, flash }) {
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
      flash(item.id ? 'Column saved.' : `${f.name} added to the payroll sheet.`); onSaved()
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }

  return (
    <Modal title={item.id ? `Edit ${item.name}` : 'Add a column'} onClose={onClose} width={560}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Field label="Column name"><input value={f.name} onChange={e => set('name')(e.target.value)} placeholder="For example: Provident Fund, EOBI, Overtime" style={inputCss} maxLength={60} autoFocus /></Field>
        <Field label="It is"><Choice value={f.kind} onChange={set('kind')} options={[['earning', 'An earning (added)'], ['deduction', 'A deduction (taken off)']]} disabled={item._count?.entries > 0} /></Field>
        <Field label="How the amount is worked out"
          hint={f.method === 'manual' ? 'Amounts are entered per person under Fines & Bonuses.' : 'Entries under Fines & Bonuses still add on top.'}>
          <Choice value={f.method} onChange={set('method')} options={methods} />
        </Field>
        {f.method !== 'manual' && (
          <Field label={f.method === 'fixed' ? 'Amount each month (PKR)' : 'Percent'}>
            <input type="number" min="0" step="0.01" value={f.amount} onChange={e => set('amount')(e.target.value)} style={{ ...inputCss, maxWidth: 200 }} />
          </Field>
        )}
        <Field label="Applies to roles" hint="Nothing picked means everyone.">
          <MultiChips value={f.roles} onChange={set('roles')} options={ROLE_OPTS} />
        </Field>
        {departments.length > 0 && (
          <Field label="Applies to campaigns" hint="Nothing picked means every campaign.">
            <MultiChips value={f.departments} onChange={set('departments')} options={departments.map(d => [d, d])} />
          </Field>
        )}
        {f.kind === 'deduction' && (
          <Field label="Post to its own account (optional)" hint="For money held for someone, like Provident Fund payable or an advance. Leave blank and the deduction simply lowers salary expense.">
            <StyledSelect value={f.accountId} onChange={set('accountId')} placeholder="No separate account" options={[{ value: '', label: 'No separate account' }, ...accounts]} />
          </Field>
        )}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
        <Btn kind="secondary" onClick={onClose} disabled={saving}>Cancel</Btn>
        <Btn onClick={save} disabled={saving || !f.name.trim()}>{saving ? 'Saving…' : 'Save column'}</Btn>
      </div>
    </Modal>
  )
}

// ── Rules ────────────────────────────────────────────────────────────────────

export function RulesTab({ month, onSaved, flash }) {
  const [s, setS] = useState(null)
  const [saving, setSaving] = useState(false)
  const [eg, setEg] = useState({ basic: 60000, days: 22, minutes: 25 })
  useEffect(() => { get('/payroll/settings').then(setS).catch(e => flash(errText(e), false)) }, []) // eslint-disable-line
  if (!s) return <Card><div style={{ fontSize: 13, color: '#94A3B8' }}>Loading the rules…</div></Card>

  const set = (path, v) => setS(x => {
    const n = structuredClone(x), keys = path.split('.')
    keys.slice(0, -1).reduce((o, k) => o[k], n)[keys.at(-1)] = v
    return n
  })
  const slabs = s.late.slabs
  const setSlab = (i, k, v) => set('late.slabs', slabs.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
  const p = periodOf(month, Number(s.cycleStartDay))
  const perDay = eg.days ? eg.basic / eg.days : 0
  const egCut = lateDock(Number(eg.minutes) || 0, perDay, { ...s.late, slabs: slabs.map(x => ({ ...x, from: Number(x.from), to: x.to === '' || x.to == null ? null : Number(x.to) })) })

  async function save() {
    setSaving(true)
    try {
      const body = { ...s, late: { ...s.late, slabs: slabs.map(x => ({ ...x, to: x.to === '' ? null : x.to })) }, punctuality: { ...s.punctuality, maxLateDays: s.punctuality.maxLateDays === '' ? null : s.punctuality.maxLateDays } }
      setS(await put('/payroll/settings', body)); flash('Rules saved. Draft months use them straight away.'); onSaved()
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }
  const numIn = (path, value, width = 110, extra = {}) => (
    <input type="number" min="0" value={value ?? ''} onChange={e => set(path, e.target.value === '' ? '' : Number(e.target.value))} style={{ ...inputCss, width, ...extra }} />
  )
  const inline = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13, color: NAVY, fontWeight: 600 }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
        <Card title="Salary cycle" sub="The day each payroll month starts.">
          <Field label="Month starts on">
            <StyledSelect value={String(s.cycleStartDay)} onChange={v => set('cycleStartDay', Number(v))}
              options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: i === 0 ? '1st (calendar month)' : `${ordinal(i + 1)} of the month` }))} />
          </Field>
          <div style={{ marginTop: 12, padding: '10px 12px', borderRadius: 10, background: '#F0FAFB', border: '1px solid #BFE3E8', fontSize: 12.5, color: '#0E5F6E', fontWeight: 700 }}>
            {monthLabel(month)} runs {shortDate(p.from)} to {shortDate(p.to)}
          </div>
        </Card>

        <Card title="Paid leaves" sub="Approved leave days that are still paid.">
          <div style={inline}>Everyone gets {numIn('paidLeavesPerMonth', s.paidLeavesPerMonth, 80)} paid leaves a month</div>
          <div style={{ marginTop: 12 }}><Switch checked={s.quotaCoversAbsents} onChange={v => set('quotaCoversAbsents', v)} label="Unused paid leaves also cover absents" /></div>
          <div style={{ marginTop: 10, fontSize: 11.5, color: '#94A3B8' }}>To give one person more paid leaves, open their row on the Payroll Sheet.</div>
        </Card>
      </div>

      <Card title="Punctuality allowance" sub="Paid in full when attendance is clean. A profile's own punctuality amount wins over this default.">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={inline}>Default amount PKR {numIn('punctuality.defaultAmount', s.punctuality.defaultAmount, 120)} for</div>
          <MultiChips value={s.punctuality.defaultRoles} onChange={v => set('punctuality.defaultRoles', v)} options={ROLE_OPTS} />
          <div style={inline}>Lost after more than {numIn('punctuality.maxAbsents', s.punctuality.maxAbsents, 70)} missed days,</div>
          <div style={inline}>or more than {numIn('punctuality.maxLateDays', s.punctuality.maxLateDays, 70)} late days <span style={{ fontSize: 11.5, color: '#94A3B8', fontWeight: 500 }}>(blank: late days never cost it)</span></div>
          <Switch checked={s.punctuality.leaveKeepsIt} onChange={v => set('punctuality.leaveKeepsIt', v)} label="Paid leave days do not count as missed" />
        </div>
      </Card>

      <Card title="Late coming" sub="Minutes late come from attendance login times.">
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginBottom: 16 }}>
          <div style={inline}>Forgive the first {numIn('late.spareMinutes', s.late.spareMinutes, 70)} minutes every day</div>
          <div style={inline}>Shift length {numIn('late.shiftHours', s.late.shiftHours, 70)} hours</div>
        </div>

        <div style={{ fontSize: 11, fontWeight: 800, color: '#64748B', letterSpacing: '0.04em', textTransform: 'uppercase', marginBottom: 8 }}>Deduction by minutes late</div>
        {slabs.length === 0 && <div style={{ fontSize: 12.5, color: '#94A3B8', marginBottom: 8 }}>No deduction rules yet: being late costs nothing per day.</div>}
        {slabs.map((x, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '10px 12px', borderRadius: 10, background: '#F8FAFC', border: `1px solid ${P.border}`, marginBottom: 8, fontSize: 13, color: NAVY, fontWeight: 600 }}>
            <span>From</span>
            <input type="number" min="0" value={x.from} onChange={e => setSlab(i, 'from', e.target.value === '' ? '' : Number(e.target.value))} style={{ ...inputCss, width: 70 }} />
            <span>to</span>
            <input type="number" min="0" value={x.to ?? ''} placeholder="no limit" onChange={e => setSlab(i, 'to', e.target.value === '' ? '' : Number(e.target.value))} style={{ ...inputCss, width: 90 }} />
            <span>minutes late, cut</span>
            <div style={{ width: 230 }}><StyledSelect value={x.type} onChange={v => setSlab(i, 'type', v)} options={SLAB_TYPES} compact /></div>
            <input type="number" min="0" step="0.01" value={x.value} onChange={e => setSlab(i, 'value', e.target.value === '' ? '' : Number(e.target.value))} style={{ ...inputCss, width: 90 }} />
            <span style={{ fontSize: 11.5, color: '#94A3B8', fontWeight: 500 }}>
              {x.type === 'per_minute' ? 'PKR per minute' : x.type === 'per_minute_salary' ? 'x salary per minute' : x.type === 'fixed' ? 'PKR' : '(0.5 = half a day)'}
            </span>
            <button onClick={() => set('late.slabs', slabs.filter((_, j) => j !== i))} title="Remove rule" style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#B91C1C', cursor: 'pointer' }}><Icon d={ICON.close} size={16} stroke={2.2} /></button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
          <Btn kind="secondary" icon={ICON.plus} style={{ padding: '6px 12px' }} onClick={() => {
            const last = slabs.at(-1), from = last ? (last.to === '' || last.to == null ? Number(last.from) + 30 : Number(last.to) + 1) : Number(s.late.spareMinutes) + 1
            set('late.slabs', [...slabs, { from, to: '', type: 'per_minute', value: 10 }])
          }}>Add rule</Btn>
          <Btn kind="secondary" style={{ padding: '6px 12px' }} title="Late more than 60 minutes: half a day's basic is cut"
            onClick={() => set('late.slabs', [...slabs.filter(x => Number(x.from) <= 60 && (x.to !== '' && x.to != null && Number(x.to) <= 60)), { from: 61, to: '', type: 'day_fraction', value: 0.5 }])}>
            Quick: over 60 min cuts half a day
          </Btn>
        </div>

        <div style={inline}>
          Also: every {numIn('late.every', s.late.every, 70)} late days cut {numIn('late.everyDays', s.late.everyDays, 70)} days of basic
          <span style={{ fontSize: 11.5, color: '#94A3B8', fontWeight: 500 }}>(0 turns this off)</span>
        </div>

        <div style={{ marginTop: 16, padding: '12px 14px', borderRadius: 12, background: '#FFFBEB', border: '1px solid #FDE68A', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12.5, color: '#92400E', fontWeight: 600 }}>
          Try it: basic
          <input type="number" value={eg.basic} onChange={e => setEg({ ...eg, basic: Number(e.target.value) })} style={{ ...inputCss, width: 100, height: 32 }} />
          with
          <input type="number" value={eg.days} onChange={e => setEg({ ...eg, days: Number(e.target.value) })} style={{ ...inputCss, width: 60, height: 32 }} />
          working days, late
          <input type="number" value={eg.minutes} onChange={e => setEg({ ...eg, minutes: e.target.value })} style={{ ...inputCss, width: 70, height: 32 }} />
          minutes cuts <span style={{ fontSize: 16, fontWeight: 900, color: '#B91C1C' }}>PKR {amount(egCut)}</span>
        </div>
      </Card>

      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12 }}>
        <span style={{ fontSize: 11.5, color: '#94A3B8' }}>Months already sent or approved keep the rules they were worked out with.</span>
        <Btn icon={ICON.check} onClick={save} disabled={saving} style={{ padding: '10px 22px' }}>{saving ? 'Saving…' : 'Save rules'}</Btn>
      </div>
    </div>
  )
}
