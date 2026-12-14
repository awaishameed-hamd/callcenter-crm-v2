// @ts-nocheck
'use client'

// Payroll screens that record money, opened in place with a Back button: Fines & Bonuses (amounts that
// land in a month's salary) and Payments (pay everyone left or picked people, with the slip). Payments do
// not wait for the director's approval; each person is paid what is left of their net pay.

import { useCallback, useEffect, useMemo, useState } from 'react'
import StyledSelect from '@/components/ui/StyledSelect'
import DateInput from '@/components/ui/DateInput'
import AttachBox, { attachments } from '@/components/accounting/AttachBox'
import { FilterBar, FilterSearch, FilterCount } from '@/components/ui/PageChrome'
import { fileHref } from '@/lib/storage'
import { Panel, get, post, del, errText, todayPk } from '@/components/accounting/arShared'
import {
  F, NAVY, TEAL, P, monthLabel, amount, whole, shortDate, EARN, DEDUCT, ICON, Icon, PAY_METHODS, monthOptions, yearOptions,
  Card, Btn, Chip, Choice, Field, inputCss, MiniTable, td, card,
} from './payrollShared'

// ── Fines & Bonuses ──────────────────────────────────────────────────────────

// Three tabs (user, 2026-12-14): Advance (the Advance type only), Bonus (types added to salary), Fines (other types taken off)
const ADVANCE = 'payroll_item_advance'
const ENTRY_TABS = [
  { key: 'advance', label: 'Advance', heading: 'Book an advance', none: 'advances', of: i => i.id === ADVANCE, pick: ADVANCE },
  { key: 'bonus', label: 'Bonus', heading: 'Add a bonus', none: 'bonuses', of: i => i.kind === 'earning', pick: 'payroll_item_bonus' },
  { key: 'fine', label: 'Fines', heading: 'Add a fine', none: 'fines', of: i => i.kind === 'deduction' && i.id !== ADVANCE, pick: 'payroll_item_fine' },
]

export function EntriesView({ sheet, month, items, preset, flash, onBack, onChanged }) {
  const active = items.filter(i => i.isActive && i.kind !== 'info')
  const tabs = ENTRY_TABS.filter(t => active.some(t.of))
  const [tabKey, setTabKey] = useState(tabs[0]?.key ?? 'bonus')
  const tab = ENTRY_TABS.find(t => t.key === tabKey)
  const types = active.filter(tab.of)
  const firstType = (t) => (active.some(i => i.id === t.pick && t.of(i)) ? t.pick : active.filter(t.of).length === 1 ? active.find(t.of).id : '')
  const [form, setForm] = useState({ itemId: firstType(tab), userId: preset ?? '', amount: '', note: '', month })
  const switchTab = (k) => { const t = ENTRY_TABS.find(x => x.key === k); setTabKey(k); setForm(f => ({ ...f, itemId: firstType(t) })) }
  const [list, setList] = useState(null)
  const [saving, setSaving] = useState(false)
  const set = (k) => (v) => setForm(f => ({ ...f, [k]: v }))
  const load = useCallback(() => get('/payroll/entries', { month: form.month }).then(setList).catch(() => setList([])), [form.month])
  useEffect(() => { setList(null); load() }, [load])

  const people = useMemo(() => sheet.lines.map(l => ({ value: l.userId, label: `${l.userCode}  ${l.name}${l.department ? `, ${l.department}` : ''}` })), [sheet])
  const kind = active.find(i => i.id === form.itemId)?.kind
  const changed = () => { load(); if (form.month === month) onChanged() }

  async function save() {
    if (!form.itemId || !form.userId || !(Number(form.amount) > 0)) return flash('Pick the type and the employee, and enter an amount.', false)
    setSaving(true)
    try {
      await post('/payroll/entries', { month: form.month, itemId: form.itemId, userId: form.userId, amount: Number(form.amount), note: form.note.trim() || null })
      flash(`Saved to ${monthLabel(form.month)}.`)
      setForm(f => ({ ...f, userId: '', amount: '', note: '' })); changed()
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }
  async function remove(id) {
    try { await del(`/payroll/entries/${id}`); changed(); flash('Removed.') } catch (e) { flash(errText(e), false) }
  }
  const shown = list?.filter(e => tab.of(e.item)) ?? null

  return (
    <Panel title="Fines & Bonuses" chip={monthLabel(form.month)} onClose={onBack} home={false}>
      <div style={{ display: 'inline-flex', gap: 4, background: '#EEF3F6', borderRadius: 12, padding: 4, marginBottom: 16 }}>
        {tabs.map(t => {
          const on = t.key === tabKey
          return (
            <button key={t.key} type="button" onClick={() => switchTab(t.key)}
              style={{ padding: '8px 22px', borderRadius: 9, border: 'none', cursor: 'pointer', fontFamily: F, fontSize: 13, fontWeight: 800, background: on ? TEAL : 'transparent', color: on ? '#fff' : NAVY, boxShadow: on ? '0 2px 6px rgba(30,132,150,0.3)' : 'none' }}>
              {t.label}
            </button>
          )
        })}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 360px) minmax(0, 1fr)', gap: 18, alignItems: 'start' }}>
        <div style={{ ...card, boxShadow: 'none', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h4 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: NAVY }}>{tab.heading}</h4>
          {tab.key !== 'advance' && (
            <Field label="Type">
              <StyledSelect value={form.itemId} onChange={set('itemId')} placeholder="Pick a type" options={types.map(i => ({ value: i.id, label: i.name }))} />
            </Field>
          )}
          <Field label="Employee"><StyledSelect value={form.userId} onChange={set('userId')} placeholder="Type a name or ID" options={people} /></Field>
          <Field label="Amount (PKR)">
            <input type="number" min="0" step="1" value={form.amount} onChange={e => set('amount')(e.target.value)} placeholder="0"
              style={{ ...inputCss, fontWeight: 800, fontSize: 15, color: kind === 'deduction' ? '#B91C1C' : kind === 'earning' ? '#15803D' : NAVY }} />
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', gap: 10 }}>
            <Field label="Month"><StyledSelect value={form.month.slice(5)} onChange={v => set('month')(`${form.month.slice(0, 4)}-${v}`)} options={monthOptions} /></Field>
            <Field label="Year"><StyledSelect value={form.month.slice(0, 4)} onChange={v => set('month')(`${v}-${form.month.slice(5)}`)} options={yearOptions(form.month)} /></Field>
          </div>
          <Field label="Note (optional)"><input value={form.note} onChange={e => set('note')(e.target.value)} placeholder="For example: QA score below target" style={inputCss} maxLength={200} /></Field>
          <Btn kind="teal" icon={ICON.plus} onClick={save} disabled={saving} style={{ justifyContent: 'center', padding: '10px 16px' }}>{saving ? 'Saving…' : 'Save'}</Btn>
          {tab.key !== 'advance' && <div style={{ fontSize: 11, color: '#94A3B8' }}>A new type, like Provident Fund or EOBI, is added under Settings, Columns.</div>}
          <div style={{ fontSize: 11, color: '#94A3B8' }}>The employee gets a notification when this is saved.</div>
        </div>

        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
            <h4 style={{ margin: 0, flex: 1, fontSize: 14, fontWeight: 800, color: NAVY }}>{monthLabel(form.month)} <span style={{ color: '#94A3B8', fontWeight: 600, fontSize: 12 }}>{shown ? `${shown.length} entries` : 'Loading…'}</span></h4>
          </div>
          <MiniTable heads={['#', 'ID', 'Employee', 'Type', 'Note', 'Amount', '']}>
            {shown?.length === 0 && <tr><td colSpan={7} style={td({ textAlign: 'center', color: '#94A3B8', padding: 28 })}>No {tab.none} for {monthLabel(form.month)} yet.</td></tr>}
            {(shown ?? []).map((e, i) => (
              <tr key={e.id} style={{ background: i % 2 ? '#FAFCFC' : '#fff' }}>
                <td style={td({ textAlign: 'center', color: '#94A3B8', width: 44 })}>{i + 1}</td>
                <td style={td()}>{e.user.userCode}</td>
                <td style={td({ fontWeight: 700, color: NAVY })}>{e.user.displayName}</td>
                <td style={td()}><Chip tone={e.item.kind === 'earning' ? EARN : DEDUCT}>{e.item.name}</Chip></td>
                <td style={td({ color: '#64748B', whiteSpace: 'normal' })}>{e.note ?? ''}</td>
                <td style={td({ textAlign: 'right', fontWeight: 800, color: e.item.kind === 'earning' ? '#15803D' : '#B91C1C' })}>{amount(e.amount)}</td>
                <td style={td({ width: 36, textAlign: 'center' })}><button onClick={() => remove(e.id)} title="Remove" style={{ background: 'none', border: 'none', color: '#B91C1C', cursor: 'pointer' }}><Icon d={ICON.close} size={14} stroke={2.2} /></button></td>
              </tr>
            ))}
          </MiniTable>
        </div>
      </div>
    </Panel>
  )
}

// ── Payments ─────────────────────────────────────────────────────────────────

export function PaymentsView({ sheet, month, preset, flash, onBack, onChanged }) {
  const [accounts, setAccounts] = useState([])
  const [picked, setPicked] = useState(preset ?? [])
  const [paying, setPaying] = useState(preset?.length ? { userIds: preset } : null)
  const [slipFor, setSlipFor] = useState(null)
  const [undoFor, setUndoFor] = useState(null)
  useEffect(() => { get('/payroll/payment-accounts').then(setAccounts).catch(() => {}) }, [])

  const [q, setQ] = useState('')
  const unpaid = sheet.lines.filter(l => l.balance > 0)
  const shown = q.trim() ? unpaid.filter(l => `${l.name} ${l.userCode} ${l.bank ?? ''} ${l.accountTitle ?? ''} ${l.accountNo ?? l.iban ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())) : unpaid
  const t = sheet.totals
  const pct = t.net > 0 ? Math.min(100, Math.round((t.paid / t.net) * 100)) : 0
  const pickedSum = unpaid.filter(l => picked.includes(l.userId)).reduce((s, l) => s + l.balance, 0)
  const toggle = (id) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]))
  const done = () => { setPaying(null); setPicked([]); onChanged() }

  return (
    <Panel title="Payments" chip={sheet.label} onClose={onBack} home={false}
      right={<span style={{ color: '#E2E8F0', fontSize: 12, fontWeight: 700 }}>Paid {whole(t.paid)} of {whole(t.net)}</span>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <FilterBar style={{ marginBottom: 0 }}>
          <FilterSearch value={q} onChange={setQ} placeholder="Name, ID, bank or account" width={260} />
          <FilterCount>{shown.length} of {unpaid.length} left to pay</FilterCount>
        </FilterBar>
        <div>
          <div style={{ height: 10, borderRadius: 99, background: '#E2E8F0', overflow: 'hidden' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: `linear-gradient(90deg, ${TEAL}, #16A34A)`, borderRadius: 99 }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#64748B', fontWeight: 700, marginTop: 6 }}>
            <span>{t.paidCount} paid in full</span><span>{t.toPay} left to pay, {whole(t.left)}</span>
          </div>
        </div>

        {paying && <PayForm sheet={sheet} month={month} accounts={accounts} target={paying}
          lines={paying.all ? unpaid : unpaid.filter(l => paying.userIds.includes(l.userId))} onCancel={() => setPaying(null)} onDone={done} flash={flash} />}

        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
            <h4 style={{ margin: 0, flex: 1, fontSize: 14, fontWeight: 800, color: NAVY }}>Left to pay</h4>
            {unpaid.length > 0 && <>
              <Btn disabled={!picked.length} onClick={() => setPaying({ userIds: picked })}>Pay selected{picked.length ? `: ${picked.length} ${picked.length === 1 ? 'person' : 'people'}, ${whole(pickedSum)}` : ''}</Btn>
              <Btn kind="teal" icon={ICON.cash} onClick={() => setPaying({ all: true })}>Pay everyone left: {whole(t.left)}</Btn>
            </>}
          </div>
          {unpaid.length === 0 ? (
            <div style={{ ...card, boxShadow: 'none', padding: 22, textAlign: 'center', color: '#15803D', fontWeight: 800 }}>Everyone is paid for {sheet.label}.</div>
          ) : (
            <MiniTable heads={[<input key="a" type="checkbox" checked={shown.length > 0 && shown.every(l => picked.includes(l.userId))}
              onChange={e => setPicked(p => (e.target.checked ? [...new Set([...p, ...shown.map(l => l.userId)])] : p.filter(id => !shown.some(l => l.userId === id))))} />, 'ID', 'Name', 'Bank', 'Account Title', 'Account No', 'Net Payable', 'Paid', 'Balance']}>
              {shown.length === 0 && <tr><td colSpan={9} style={td({ textAlign: 'center', color: '#94A3B8', padding: 24 })}>No one matches the search.</td></tr>}
              {shown.map((l, i) => {
                const on = picked.includes(l.userId)
                return (
                  <tr key={l.userId} onClick={() => toggle(l.userId)} style={{ cursor: 'pointer', background: on ? '#E0F2F4' : i % 2 ? '#FAFCFC' : '#fff' }}>
                    <td style={td({ textAlign: 'center', width: 40 })}><input type="checkbox" readOnly checked={on} /></td>
                    <td style={td()}>{l.userCode}</td>
                    <td style={td({ fontWeight: 700, color: NAVY })}>{l.name}</td>
                    <td style={td()}>{l.bank ?? ''}</td>
                    <td style={td()}>{l.accountTitle ?? ''}</td>
                    <td style={td()}>{l.accountNo ?? l.iban ?? ''}</td>
                    <td style={td({ textAlign: 'right' })}>{amount(l.net)}</td>
                    <td style={td({ textAlign: 'right' })}>{amount(l.paid)}</td>
                    <td style={td({ textAlign: 'right', fontWeight: 800, color: '#0E5F6E' })}>{amount(l.balance)}</td>
                  </tr>
                )
              })}
            </MiniTable>
          )}
        </div>

        <div>
          <h4 style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 800, color: NAVY }}>Payments made <span style={{ color: '#94A3B8', fontWeight: 600, fontSize: 12 }}>each one is a payment voucher in Accounting</span></h4>
          {sheet.payments.length === 0 && <div style={{ fontSize: 12.5, color: '#94A3B8' }}>No payments yet.</div>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {sheet.payments.map(p => (
              <div key={p.id} style={{ ...card, boxShadow: 'none', padding: '12px 14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <span style={{ width: 40, height: 40, borderRadius: 12, background: '#E0F2F4', color: TEAL, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon d={ICON.cash} size={20} /></span>
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <div style={{ fontWeight: 800, color: NAVY, fontSize: 13.5 }}>{whole(p.amount)} <span style={{ fontWeight: 600, color: '#64748B', fontSize: 12 }}>to {p.count} {p.count === 1 ? 'person' : 'people'}</span></div>
                    <div style={{ fontSize: 11.5, color: '#64748B' }}>{[shortDate(p.date), p.methodLabel, p.account, p.reference && `Ref ${p.reference}`, p.note].filter(Boolean).join(', ')}</div>
                    {p.files.length > 0 && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 5 }}>
                        {p.files.map(f => <a key={f.id} href={fileHref(f.filePath, { name: f.originalName })} target="_blank" rel="noreferrer" style={{ fontSize: 11, fontWeight: 700, color: TEAL, background: '#F0FAFB', border: '1px solid #BFE3E8', borderRadius: 7, padding: '2px 8px', textDecoration: 'none' }}>{f.originalName}</a>)}
                      </div>
                    )}
                  </div>
                  {p.voucher && <Chip tone={['#0E5F6E', '#E0F2F4']}>{p.voucher.voucherNumber}</Chip>}
                  <Btn style={{ padding: '5px 11px' }} onClick={() => setSlipFor(slipFor === p.id ? null : p.id)}>{p.files.length ? 'Add slip' : 'Attach slip'}</Btn>
                  <Btn kind="red" style={{ padding: '5px 11px' }} onClick={() => setUndoFor(undoFor === p.id ? null : p.id)}>Undo</Btn>
                </div>
                {slipFor === p.id && <SlipBox payment={p} onDone={() => { setSlipFor(null); onChanged() }} flash={flash} />}
                {undoFor === p.id && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 10, padding: '10px 12px', borderRadius: 10, background: '#FEF2F2', fontSize: 12.5, color: '#991B1B' }}>
                    <span style={{ flex: 1 }}>Voucher {p.voucher?.voucherNumber ?? ''} is reversed in Accounting and these {p.count} people show as unpaid again.</span>
                    <Btn style={{ padding: '5px 11px' }} onClick={() => setUndoFor(null)}>Keep it</Btn>
                    <Btn kind="red" style={{ padding: '5px 11px' }} onClick={async () => {
                      try { await del(`/payroll/payments/${p.id}`); setUndoFor(null); onChanged(); flash('Payment undone.') } catch (e) { flash(errText(e), false) }
                    }}>Undo payment</Btn>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Panel>
  )
}

function PayForm({ sheet, month, accounts, target, lines, onCancel, onDone, flash }) {
  const [f, setF] = useState({ date: todayPk(), method: 'online_transfer', paymentAccountId: '', reference: '', note: '' })
  const [files, setFiles] = useState([])
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (!f.paymentAccountId && accounts[0]) setF(x => ({ ...x, paymentAccountId: accounts[0].id })) }, [accounts]) // eslint-disable-line
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v }))
  const total = lines.reduce((s, l) => s + l.balance, 0)

  async function pay() {
    if (!f.paymentAccountId) return flash('Pick the account the money is paid from.', false)
    setSaving(true)
    try {
      const r = await post(`/payroll/runs/${month}/pay`, { ...target, ...f, reference: f.reference.trim() || null, note: f.note.trim() || null, attachments: attachments(files) })
      flash(`Paid ${r.count} ${r.count === 1 ? 'person' : 'people'}, ${whole(r.amount)}.`); onDone()
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }

  return (
    <div style={{ ...card, padding: 16, borderLeft: `4px solid ${TEAL}` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <h4 style={{ margin: 0, flex: 1, fontSize: 14.5, fontWeight: 800, color: NAVY }}>
          {target.all ? `Pay everyone left for ${sheet.label}` : lines.length === 1 ? `Pay ${lines[0].name}` : `Pay ${lines.length} people`}
        </h4>
        <span style={{ fontSize: 22, fontWeight: 900, color: NAVY }}>{whole(total)}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        <Field label="Payment method" style={{ gridColumn: '1 / -1' }}><Choice value={f.method} onChange={set('method')} options={PAY_METHODS} /></Field>
        <Field label="Date"><DateInput value={f.date} onChange={e => set('date')(e.target.value)} style={inputCss} /></Field>
        <Field label="Paid from">
          <StyledSelect value={f.paymentAccountId} onChange={set('paymentAccountId')} placeholder="Pick a bank or cash account"
            options={accounts.map(a => ({ value: a.id, label: `${a.accountCode}  ${a.accountName}` }))} />
        </Field>
        <Field label={f.method === 'cheque' ? 'Cheque number' : 'Reference'}>
          <input value={f.reference} onChange={e => set('reference')(e.target.value)} placeholder={f.method === 'cheque' ? '000123' : 'Transfer ID'} style={inputCss} maxLength={100} />
        </Field>
        <Field label="Note (optional)"><input value={f.note} onChange={e => set('note')(e.target.value)} style={inputCss} maxLength={200} /></Field>
        <Field label="Payment slip" style={{ gridColumn: '1 / -1' }}><AttachBox files={files} setFiles={setFiles} /></Field>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
        <Btn onClick={onCancel} disabled={saving}>Cancel</Btn>
        <Btn kind="teal" icon={ICON.cash} onClick={pay} disabled={saving || !lines.length}>{saving ? 'Paying…' : `Pay ${whole(total)}`}</Btn>
      </div>
    </div>
  )
}

function SlipBox({ payment, onDone, flash }) {
  const [files, setFiles] = useState([])
  const [saving, setSaving] = useState(false)
  return (
    <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <AttachBox files={files} setFiles={setFiles} />
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Btn kind="teal" disabled={saving || !files.length} onClick={async () => {
          setSaving(true)
          try { await post(`/payroll/payments/${payment.id}/attachments`, { attachments: attachments(files) }); flash('Slip attached.'); onDone() }
          catch (e) { flash(errText(e), false) } finally { setSaving(false) }
        }}>{saving ? 'Saving…' : 'Save slip'}</Btn>
      </div>
    </div>
  )
}
