// @ts-nocheck
'use client'

// Payroll tabs that record money: Fines & Bonuses (amounts that land in a month's salary)
// and Payments (paying an approved month, all at once or person by person, with the slip).

import { useCallback, useEffect, useMemo, useState } from 'react'
import { P } from '@/lib/palette'
import StyledSelect from '@/components/ui/StyledSelect'
import DateInput from '@/components/ui/DateInput'
import AttachBox, { attachments } from '@/components/accounting/AttachBox'
import { fileHref } from '@/lib/storage'
import { get, post, del, errText, todayPk } from '@/components/accounting/arShared'
import {
  F, NAVY, TEAL, MONTHS, monthLabel, thisMonth, shortDate, amount, whole, EARN, DEDUCT, ICON, Icon, PAY_METHODS,
  Card, Btn, Chip, Choice, Modal, Field, inputCss,
} from './payrollShared'

// ── Fines & Bonuses ──────────────────────────────────────────────────────────

export function EntriesTab({ month, lines, items, preset, onPresetUsed, onChanged, flash }) {
  const active = items.filter(i => i.isActive)
  const blankForm = { itemId: '', userId: '', amount: '', note: '', month }
  const [form, setForm] = useState(blankForm)
  const [list, setList] = useState(null)
  const [saving, setSaving] = useState(false)
  const set = (k) => (v) => setForm(f => ({ ...f, [k]: v }))

  useEffect(() => { if (preset) { setForm(f => ({ ...f, userId: preset })); onPresetUsed() } }, [preset]) // eslint-disable-line
  const load = useCallback(() => get('/payroll/entries', { month: form.month }).then(setList).catch(() => setList([])), [form.month])
  useEffect(() => { setList(null); load() }, [load])

  const people = useMemo(() => lines.map(l => ({ value: l.userId, label: `${l.name}  (${l.userCode})${l.department ? `, ${l.department}` : ''}` })), [lines])
  const kind = active.find(i => i.id === form.itemId)?.kind
  const year = Number(form.month.slice(0, 4)), now = Number(thisMonth().slice(0, 4))
  const years = Array.from({ length: Math.max(now + 1, year) - 2026 + 1 }, (_, i) => String(2026 + i))

  async function save() {
    if (!form.itemId || !form.userId || !(Number(form.amount) > 0)) return flash('Pick the type and the employee, and enter an amount.', false)
    setSaving(true)
    try {
      await post('/payroll/entries', { month: form.month, itemId: form.itemId, userId: form.userId, amount: Number(form.amount), note: form.note.trim() || null })
      flash(`Saved to ${monthLabel(form.month)}.`)
      setForm(f => ({ ...f, userId: '', amount: '', note: '' }))
      load(); onChanged(form.month)
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }
  async function remove(id) {
    try { await del(`/payroll/entries/${id}`); load(); onChanged(form.month); flash('Removed.') } catch (e) { flash(errText(e), false) }
  }

  const earned = (list ?? []).filter(e => e.item.kind === 'earning').reduce((s, e) => s + Number(e.amount), 0)
  const fined = (list ?? []).filter(e => e.item.kind === 'deduction').reduce((s, e) => s + Number(e.amount), 0)

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 380px) 1fr', gap: 16, alignItems: 'start' }}>
      <Card title="Add a fine or bonus" sub="It lands in the salary of the month you pick.">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Field label="Type">
            <StyledSelect value={form.itemId} onChange={set('itemId')} placeholder="Pick a type"
              options={active.map(i => ({ value: i.id, label: `${i.name}  (${i.kind === 'earning' ? 'added' : 'deducted'})` }))} />
          </Field>
          <Field label="Employee">
            <StyledSelect value={form.userId} onChange={set('userId')} placeholder="Type a name or ID" options={people} />
          </Field>
          <Field label="Amount (PKR)">
            <input type="number" min="0" step="1" value={form.amount} onChange={e => set('amount')(e.target.value)} placeholder="0"
              style={{ ...inputCss, fontWeight: 800, fontSize: 15, color: kind === 'deduction' ? '#B91C1C' : kind === 'earning' ? '#166534' : NAVY }} />
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 10 }}>
            <Field label="Month">
              <StyledSelect value={form.month.slice(5)} onChange={v => set('month')(`${form.month.slice(0, 4)}-${v}`)}
                options={MONTHS.map((m, i) => ({ value: String(i + 1).padStart(2, '0'), label: m }))} />
            </Field>
            <Field label="Year">
              <StyledSelect value={String(year)} onChange={v => set('month')(`${v}-${form.month.slice(5)}`)} options={years.map(y => ({ value: y, label: y }))} />
            </Field>
          </div>
          <Field label="Note (optional)">
            <input value={form.note} onChange={e => set('note')(e.target.value)} placeholder="For example: QA score below target" style={inputCss} maxLength={200} />
          </Field>
          <Btn icon={ICON.plus} onClick={save} disabled={saving} style={{ justifyContent: 'center', padding: '10px 16px' }}>{saving ? 'Saving…' : 'Save'}</Btn>
          <div style={{ fontSize: 11, color: '#94A3B8' }}>Need a new type, like Provident Fund or EOBI? Add it under Columns.</div>
        </div>
      </Card>

      <Card title={`${monthLabel(form.month)}`} sub={list ? `${list.length} entries` : 'Loading…'}
        action={list?.length > 0 && (
          <div style={{ display: 'flex', gap: 8 }}>
            <Chip tone={EARN}>Added {amount(earned)}</Chip><Chip tone={DEDUCT}>Deducted {amount(fined)}</Chip>
          </div>
        )}>
        {list?.length === 0 && (
          <div style={{ textAlign: 'center', padding: '30px 10px', color: '#94A3B8', fontSize: 13 }}>
            <Icon d={ICON.gift} size={34} /><div style={{ marginTop: 8 }}>No fines or bonuses for {monthLabel(form.month)} yet.</div>
          </div>
        )}
        {list?.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead>
                <tr>{['#', 'Employee', 'Type', 'Note', 'Amount', ''].map((h, i) => (
                  <th key={i} style={{ padding: '8px 10px', background: P.gold, color: '#1A1A1A', fontSize: 11, fontWeight: 800, textAlign: 'center', whiteSpace: 'nowrap' }}>{h}</th>
                ))}</tr>
              </thead>
              <tbody>
                {list.map((e, i) => (
                  <tr key={e.id} style={{ borderBottom: `1px solid ${P.border}80`, background: i % 2 ? '#F8FBFC' : '#fff' }}>
                    <td style={{ padding: '8px 10px', textAlign: 'center', color: '#94A3B8', width: 40 }}>{i + 1}</td>
                    <td style={{ padding: '8px 10px' }}><div style={{ fontWeight: 700, color: NAVY }}>{e.user.displayName}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>{e.user.userCode}</div></td>
                    <td style={{ padding: '8px 10px' }}><Chip tone={e.item.kind === 'earning' ? EARN : DEDUCT}>{e.item.name}</Chip></td>
                    <td style={{ padding: '8px 10px', color: '#64748B' }}>{e.note ?? ''}</td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: e.item.kind === 'earning' ? '#166534' : '#B91C1C' }}>{amount(e.amount)}</td>
                    <td style={{ padding: '8px 6px', width: 34 }}>
                      <button onClick={() => remove(e.id)} title="Remove" style={{ background: 'none', border: 'none', color: '#B91C1C', cursor: 'pointer' }}><Icon d={ICON.close} size={14} stroke={2.2} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

// ── Payments ─────────────────────────────────────────────────────────────────

export function PaymentsTab({ sheet, month, onChanged, flash }) {
  const [accounts, setAccounts] = useState([])
  const [picked, setPicked] = useState([])
  const [paying, setPaying] = useState(null)      // { all: true } | { userIds }
  const [slipFor, setSlipFor] = useState(null)
  const [undo, setUndo] = useState(null)
  useEffect(() => { get('/payroll/payment-accounts').then(setAccounts).catch(() => {}) }, [])
  useEffect(() => { setPicked([]) }, [sheet])

  if (sheet.status !== 'approved') {
    return (
      <Card>
        <div style={{ textAlign: 'center', padding: '36px 10px', color: '#64748B', fontSize: 13 }}>
          <Icon d={ICON.pay} size={38} color={TEAL} />
          <div style={{ marginTop: 10, fontWeight: 800, color: NAVY, fontSize: 15 }}>Payments open once {sheet.label} is approved</div>
          <div style={{ marginTop: 4 }}>{sheet.status === 'submitted' ? 'It is waiting for the director.' : 'Submit the payroll for approval first.'}</div>
        </div>
      </Card>
    )
  }

  const unpaid = sheet.lines.filter(l => !l.excluded && !l.paymentId && l.net > 0)
  const t = sheet.totals
  const pct = t.paidCount + t.toPay ? Math.round((t.paidCount / (t.paidCount + t.toPay)) * 100) : 100
  const pickedSum = unpaid.filter(l => picked.includes(l.userId)).reduce((s, l) => s + l.net, 0)
  const toggle = (id) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card title="Who is left to pay" sub={`${t.paidCount} paid, ${t.toPay} left`}
        action={unpaid.length > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Btn kind="secondary" disabled={!picked.length} onClick={() => setPaying({ userIds: picked })}>Pay selected{picked.length ? ` (${picked.length}, ${amount(pickedSum)})` : ''}</Btn>
            <Btn icon={ICON.pay} onClick={() => setPaying({ all: true })}>Pay everyone left ({amount(unpaid.reduce((s, l) => s + l.net, 0))})</Btn>
          </div>
        )}>
        <div style={{ height: 10, borderRadius: 99, background: '#E2E8F0', overflow: 'hidden', marginBottom: 6 }}>
          <div style={{ width: `${pct}%`, height: '100%', background: `linear-gradient(90deg, ${TEAL}, #16A34A)`, borderRadius: 99, transition: 'width .4s' }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#64748B', fontWeight: 700, marginBottom: 12 }}>
          <span>Paid {whole(t.paid)}</span><span>Left {whole(t.net - t.paid)}</span>
        </div>
        {unpaid.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 20, color: '#166534', fontWeight: 800, fontSize: 14 }}>Everyone is paid for {sheet.label}.</div>
        ) : (
          <div style={{ overflowX: 'auto', maxHeight: 420 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead>
                <tr>
                  <th style={th}><input type="checkbox" checked={picked.length === unpaid.length} onChange={e => setPicked(e.target.checked ? unpaid.map(l => l.userId) : [])} /></th>
                  {['Name', 'Bank', 'Account Title', 'Account No', 'Net Payable'].map(h => <th key={h} style={th}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {unpaid.map((l, i) => (
                  <tr key={l.userId} onClick={() => toggle(l.userId)} style={{ cursor: 'pointer', borderBottom: `1px solid ${P.border}80`, background: picked.includes(l.userId) ? '#E0F2F4' : i % 2 ? '#F8FBFC' : '#fff' }}>
                    <td style={{ ...td, textAlign: 'center', width: 40 }}><input type="checkbox" readOnly checked={picked.includes(l.userId)} /></td>
                    <td style={td}><div style={{ fontWeight: 700, color: NAVY }}>{l.name}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>{l.userCode}</div></td>
                    <td style={td}>{l.bank ?? <span style={{ color: '#CBD5E1' }}>Not in profile</span>}</td>
                    <td style={td}>{l.accountTitle ?? ''}</td>
                    <td style={td}>{l.accountNo ?? l.iban ?? ''}</td>
                    <td style={{ ...td, textAlign: 'right', fontWeight: 800, color: '#0E5F6E' }}>{amount(l.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Payments made" sub="Each payment is a bank or cash payment voucher in Accounting.">
        {sheet.payments.length === 0 && <div style={{ fontSize: 12.5, color: '#94A3B8' }}>No payments yet.</div>}
        {sheet.payments.map(p => (
          <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '12px 0', borderTop: `1px solid ${P.border}80` }}>
            <div style={{ width: 42, height: 42, borderRadius: 12, background: '#E0F2F4', color: TEAL, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon d={ICON.pay} size={20} /></div>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontWeight: 800, color: NAVY, fontSize: 13.5 }}>{whole(p.amount)} <span style={{ fontWeight: 600, color: '#64748B', fontSize: 12 }}>to {p.count} {p.count === 1 ? 'person' : 'people'}</span></div>
              <div style={{ fontSize: 11.5, color: '#64748B' }}>
                {[shortDate(p.date), p.methodLabel, p.account, p.reference && `Ref ${p.reference}`].filter(Boolean).join(', ')}
              </div>
              {p.files.length > 0 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 5 }}>
                  {p.files.map(f => <a key={f.id} href={fileHref(f.filePath, { name: f.originalName })} target="_blank" rel="noreferrer" style={{ fontSize: 11, fontWeight: 700, color: TEAL, background: '#F0FAFB', border: `1px solid #BFE3E8`, borderRadius: 7, padding: '2px 8px', textDecoration: 'none' }}>{f.originalName}</a>)}
                </div>
              )}
            </div>
            {p.voucher && <Chip tone={['#0E5F6E', '#E0F2F4']}>{p.voucher.voucherNumber}</Chip>}
            <Btn kind="secondary" style={{ padding: '5px 11px' }} onClick={() => setSlipFor(p)}>{p.files.length ? 'Add slip' : 'Attach slip'}</Btn>
            <Btn kind="danger" style={{ padding: '5px 11px' }} onClick={() => setUndo(p)}>Undo</Btn>
          </div>
        ))}
      </Card>

      {paying && <PayModal sheet={sheet} month={month} accounts={accounts} target={paying} lines={paying.all ? unpaid : unpaid.filter(l => paying.userIds.includes(l.userId))}
        onClose={() => setPaying(null)} onDone={() => { setPaying(null); onChanged() }} flash={flash} />}
      {slipFor && <SlipModal payment={slipFor} onClose={() => setSlipFor(null)} onDone={() => { setSlipFor(null); onChanged() }} flash={flash} />}
      {undo && (
        <Modal title="Undo this payment" onClose={() => setUndo(null)} width={440}>
          <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>The {whole(undo.amount)} payment voucher {undo.voucher?.voucherNumber ?? ''} is reversed in Accounting and these {undo.count} people show as unpaid again.</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <Btn kind="secondary" onClick={() => setUndo(null)}>Cancel</Btn>
            <Btn color="#B91C1C" onClick={async () => {
              try { await del(`/payroll/payments/${undo.id}`); setUndo(null); onChanged(); flash('Payment undone.') } catch (e) { flash(errText(e), false) }
            }}>Undo payment</Btn>
          </div>
        </Modal>
      )}
    </div>
  )
}

const th = { padding: '8px 10px', background: P.gold, color: '#1A1A1A', fontSize: 11, fontWeight: 800, textAlign: 'center', whiteSpace: 'nowrap', position: 'sticky', top: 0 }
const td = { padding: '8px 10px', color: '#334155' }

function PayModal({ sheet, month, accounts, target, lines, onClose, onDone, flash }) {
  const [f, setF] = useState({ date: todayPk(), method: 'online_transfer', paymentAccountId: accounts[0]?.id ?? '', reference: '', note: '' })
  const [files, setFiles] = useState([])
  const [saving, setSaving] = useState(false)
  const set = (k) => (v) => setF(x => ({ ...x, [k]: v }))
  const total = lines.reduce((s, l) => s + l.net, 0)

  async function pay() {
    if (!f.paymentAccountId) return flash('Pick the account the money is paid from.', false)
    setSaving(true)
    try {
      const r = await post(`/payroll/runs/${month}/pay`, { ...target, ...f, reference: f.reference.trim() || null, note: f.note.trim() || null, attachments: attachments(files) })
      flash(`Paid ${r.count} ${r.count === 1 ? 'person' : 'people'}, ${whole(r.amount)}.`)
      onDone()
    } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }

  return (
    <Modal title={target.all ? `Pay everyone left for ${sheet.label}` : `Pay ${lines.length} ${lines.length === 1 ? 'person' : 'people'}`} onClose={onClose} width={560}>
      <div style={{ background: '#F0FAFB', border: '1px solid #BFE3E8', borderRadius: 12, padding: '12px 16px', marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: 13, color: '#0E5F6E', fontWeight: 700 }}>{lines.length} {lines.length === 1 ? 'person' : 'people'}{lines.length === 1 ? `: ${lines[0].name}` : ''}</span>
        <span style={{ fontSize: 22, fontWeight: 900, color: NAVY }}>{whole(total)}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Field label="Payment method"><Choice value={f.method} onChange={set('method')} options={PAY_METHODS} /></Field>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <Field label="Date"><DateInput value={f.date} onChange={e => set('date')(e.target.value)} style={{ ...inputCss }} /></Field>
          <Field label={f.method === 'cheque' ? 'Cheque number' : 'Reference'}>
            <input value={f.reference} onChange={e => set('reference')(e.target.value)} placeholder={f.method === 'cheque' ? '000123' : 'Transfer ID'} style={inputCss} maxLength={100} />
          </Field>
        </div>
        <Field label="Paid from">
          <StyledSelect value={f.paymentAccountId} onChange={set('paymentAccountId')} placeholder="Pick a bank or cash account"
            options={accounts.map(a => ({ value: a.id, label: `${a.accountCode}  ${a.accountName}` }))} />
        </Field>
        <Field label="Note (optional)"><input value={f.note} onChange={e => set('note')(e.target.value)} style={inputCss} maxLength={200} /></Field>
        <Field label="Payment slip"><AttachBox files={files} setFiles={setFiles} /></Field>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
        <Btn kind="secondary" onClick={onClose} disabled={saving}>Cancel</Btn>
        <Btn icon={ICON.pay} onClick={pay} disabled={saving}>{saving ? 'Paying…' : `Pay ${whole(total)}`}</Btn>
      </div>
    </Modal>
  )
}

function SlipModal({ payment, onClose, onDone, flash }) {
  const [files, setFiles] = useState([])
  const [saving, setSaving] = useState(false)
  return (
    <Modal title="Attach payment slip" onClose={onClose} width={480}>
      <AttachBox files={files} setFiles={setFiles} />
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
        <Btn kind="secondary" onClick={onClose} disabled={saving}>Cancel</Btn>
        <Btn disabled={saving || !files.length} onClick={async () => {
          setSaving(true)
          try { await post(`/payroll/payments/${payment.id}/attachments`, { attachments: attachments(files) }); flash('Slip attached.'); onDone() }
          catch (e) { flash(errText(e), false) } finally { setSaving(false) }
        }}>{saving ? 'Saving…' : 'Attach'}</Btn>
      </div>
    </Modal>
  )
}
