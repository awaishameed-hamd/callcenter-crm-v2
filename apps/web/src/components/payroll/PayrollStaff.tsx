// @ts-nocheck
'use client'

// One person's month, opened in place from a row of the sheet, as a pay slip (Slip is exported so staff
// profiles can show their own slips later). Beside it: the this-month-only changes (extra paid leaves, leave out),
// fines and bonuses, the payment and the late days.

import { useCallback, useEffect, useState } from 'react'
import { Panel, get, put, del, errText } from '@/components/accounting/arShared'
import { F, NAVY, TEAL, P, shortDate, amount, whole, EARN, DEDUCT, ICON, Icon, Btn, Chip, MiniTable, td, card, Toggle } from './payrollShared'

const RAJ = "'Rajdhani', sans-serif"

/** Rupees in words, Pakistani style (lakh, crore): 174500 = "One Lakh Seventy Four Thousand Five Hundred". */
export function inWords(n) {
  n = Math.round(Math.abs(Number(n) || 0))
  if (!n) return 'Zero'
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
  const two = (x) => (x < 20 ? a[x] : `${b[Math.floor(x / 10)]}${x % 10 ? ` ${a[x % 10]}` : ''}`)
  const three = (x) => [x >= 100 ? `${a[Math.floor(x / 100)]} Hundred` : '', two(x % 100)].filter(Boolean).join(' ')
  const parts = [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']]
  const out = []
  for (const [v, w] of parts) if (n >= v) { out.push(`${v === 10000000 ? inWords(Math.floor(n / v)) : two(Math.floor(n / v))} ${w}`); n %= v }
  if (n) out.push(three(n))
  return out.join(' ')
}

export function StaffView({ sheet, month, line: l, flash, onBack, onChanged, onAddEntry, onPay }) {
  const [entries, setEntries] = useState([])
  const [saving, setSaving] = useState(false)
  const loadEntries = useCallback(() => get('/payroll/entries', { month }).then(all => setEntries(all.filter(e => e.userId === l?.userId))).catch(() => {}), [month, l?.userId])
  useEffect(() => { loadEntries() }, [loadEntries])
  if (!l) return <Panel title="Not found" onClose={onBack} home={false}><p style={{ margin: 0, fontSize: 13 }}>This person is not on {sheet.label}.</p></Panel>

  const draft = sheet.status === 'draft'
  async function override(body) {
    setSaving(true)
    try { await put(`/payroll/runs/${month}/staff/${l.userId}`, body); await onChanged() } catch (e) { flash(errText(e), false) } finally { setSaving(false) }
  }
  async function removeEntry(id) {
    try { await del(`/payroll/entries/${id}`); loadEntries(); onChanged(); flash('Removed.') } catch (e) { flash(errText(e), false) }
  }

  return (
    <Panel title="Pay Slip" chip={`${l.name}, ${sheet.label}`} onClose={onBack} home={false}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
        <div style={{ flex: '999 1 660px', minWidth: 0, background: '#E9EDF2', borderRadius: 14, padding: 18, display: 'flex', justifyContent: 'center' }}>
          <Slip sheet={sheet} l={l} />
        </div>

        <div style={{ flex: '1 1 280px', display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          <div style={{ ...card, boxShadow: 'none', padding: 16 }}>
            <Title>Payment</Title>
            <Row k="Net payable" v={whole(l.net)} strong />
            <Row k="Paid" v={whole(l.paid)} />
            <Row k={l.balance < 0 ? 'Overpaid' : 'Balance'} v={whole(Math.abs(l.balance))} color={l.balance > 0 ? '#B45309' : l.balance < 0 ? '#B91C1C' : '#15803D'} strong />
            {l.balance > 0 && <Btn kind="teal" icon={ICON.cash} style={{ width: '100%', justifyContent: 'center', marginTop: 10 }} onClick={() => onPay(l.userId)}>Pay {whole(l.balance)}</Btn>}
          </div>

          {draft && (
            <div style={{ ...card, boxShadow: 'none', padding: 16 }}>
              <Title>This month only</Title>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: NAVY }}>Extra paid leaves<div style={{ fontSize: 11, color: '#94A3B8', fontWeight: 500 }}>On top of {sheet.settings.paidLeavesPerMonth} for everyone</div></div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Btn style={{ padding: '4px 12px' }} disabled={saving || !l.extraPaidLeaves} onClick={() => override({ extraPaidLeaves: l.extraPaidLeaves - 1 })}>−</Btn>
                  <span style={{ minWidth: 28, textAlign: 'center', fontSize: 17, fontWeight: 900, color: NAVY }}>{l.extraPaidLeaves}</span>
                  <Btn style={{ padding: '4px 12px' }} disabled={saving} onClick={() => override({ extraPaidLeaves: l.extraPaidLeaves + 1 })}>+</Btn>
                </div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5, fontWeight: 700, color: NAVY, cursor: 'pointer' }}>
                <Toggle checked={l.excluded} disabled={saving} onChange={v => override({ excluded: v })} />Leave out of this month's payroll
              </label>
            </div>
          )}

          <div style={{ ...card, boxShadow: 'none', padding: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <Title style={{ margin: 0 }}>Fines and bonuses</Title>
              {draft && <Btn icon={ICON.plus} style={{ padding: '5px 11px' }} onClick={() => onAddEntry(l.userId)}>Add</Btn>}
            </div>
            {entries.length === 0 && <div style={{ fontSize: 12.5, color: '#94A3B8' }}>None this month.</div>}
            {entries.map(e => (
              <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', fontSize: 12.5, borderTop: `1px solid ${P.border}80` }}>
                <Chip tone={e.item.kind === 'earning' ? EARN : DEDUCT}>{e.item.name}</Chip>
                <span style={{ flex: 1, color: '#64748B', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={e.note ?? ''}>{e.note ?? ''}</span>
                <span style={{ fontWeight: 800, color: NAVY }}>{amount(e.amount)}</span>
                {draft && <button onClick={() => removeEntry(e.id)} title="Remove" style={{ background: 'none', border: 'none', color: '#B91C1C', cursor: 'pointer', padding: 2 }}><Icon d={ICON.close} size={14} stroke={2.2} /></button>}
              </div>
            ))}
          </div>

          {l.lateList.length > 0 && (
            <div style={{ ...card, boxShadow: 'none', padding: 16 }}>
              <Title>Late days <span style={{ fontWeight: 600, color: '#94A3B8', fontSize: 11 }}>({sheet.settings.late.spareMinutes} min forgiven)</span></Title>
              <MiniTable heads={['Date', 'Minutes', 'Cut']}>
                {l.lateList.map(d => (
                  <tr key={d.date}>
                    <td style={td({ color: NAVY, fontWeight: 600 })}>{shortDate(d.date)}</td>
                    <td style={td({ textAlign: 'center', color: '#B45309', fontWeight: 700 })}>{d.minutes}</td>
                    <td style={td({ textAlign: 'right', color: '#B91C1C', fontWeight: 700 })}>{amount(d.dock)}</td>
                  </tr>
                ))}
              </MiniTable>
            </div>
          )}
        </div>
      </div>
    </Panel>
  )
}

const Title = ({ children, style = {} }) => <h4 style={{ margin: '0 0 8px', fontSize: 13.5, fontWeight: 800, color: NAVY, fontFamily: F, ...style }}>{children}</h4>
const Row = ({ k, v, color = NAVY, strong = false }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', fontSize: 13 }}>
    <span style={{ color: '#64748B', fontWeight: strong ? 700 : 500 }}>{k}</span><span style={{ color, fontWeight: strong ? 900 : 700 }}>{v}</span>
  </div>
)

// ── The slip ─────────────────────────────────────────────────────────────────

const OFFICE = 'Office# LGFS-2, 62A, Nadra Service Center, Rawalpindi'   // shortcut: fixed address from the old slip; move to settings if a branch opens
const INK = '#111827', SOFT = '#6B7280', LINE = '#E5E7EB', GREEN = '#15803D'

export function Slip({ sheet, l }) {
  const earn = sheet.columns.filter(c => c.kind === 'earning'), ded = sheet.columns.filter(c => c.kind === 'deduction')
  const earnings = [
    [`Basic for the month`, l.basicForMonth, l.paidDays < l.workingDays ? `${l.paidDays} of ${l.workingDays} days` : null],
    ['Punctuality', l.punctuality], ['Travelling allowance', l.travelling], ['Other allowance', l.other],
    ...earn.map(c => [c.name, l.items[c.id] ?? 0]),
  ]
  const deductions = [['Late coming', l.lateDock, l.lateMinutes ? `${l.lateMinutes} min late` : null], ...ded.map(c => [c.name, l.items[c.id] ?? 0])]
  const rows = Math.max(earnings.length, deductions.length)
  const mine = (sheet.payments ?? []).flatMap(p => {
    const me = p.people.find(x => x.userId === l.userId)
    return me ? [{ ...p, mine: Number(me.amount) }] : []
  })
  const paidFull = l.paid > 0 && l.balance <= 0
  const absent = l.absent + l.notEmployed

  const label = { fontSize: 11, color: SOFT, fontWeight: 500 }
  const KV = ({ k, v }) => (
    <div style={{ display: 'grid', gridTemplateColumns: '112px 12px 1fr', padding: '3.5px 0', alignItems: 'baseline' }}>
      <span style={label}>{k}</span><span style={label}>:</span>
      <span style={{ fontSize: 12.5, color: INK, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v || ''}</span>
    </div>
  )
  const head = { padding: '9px 14px', fontSize: 10.5, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#374151', background: '#F3F4F6', textAlign: 'center' }
  const cell = { padding: '8px 14px', fontSize: 12.5, color: INK, borderTop: `1px solid ${LINE}`, verticalAlign: 'top' }
  const money = { ...cell, textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }
  const Item = ({ r }) => r ? <>{r[0]}{r[2] && <div style={{ fontSize: 10.5, color: SOFT, marginTop: 1 }}>{r[2]}</div>}</> : null

  return (
    <div style={{ width: '100%', maxWidth: 794, background: '#fff', boxShadow: '0 10px 30px rgba(19,46,87,0.14)', borderRadius: 4, position: 'relative', overflow: 'hidden', fontFamily: F, color: INK }}>
      <div style={{ height: 5, background: `linear-gradient(90deg, ${NAVY}, ${TEAL})` }} />
      <div style={{ padding: '26px 34px 22px' }}>

        {/* Company and month */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, paddingBottom: 16, borderBottom: `1px solid ${LINE}` }}>
          <img src="/logo.png" alt="" style={{ height: 50, display: 'block' }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: RAJ, fontSize: 25, fontWeight: 700, color: NAVY, letterSpacing: '0.06em', lineHeight: 1 }}>META VOICE</div>
            <div style={{ fontSize: 11, color: SOFT, marginTop: 4 }}>{OFFICE}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 11, color: SOFT }}>Payslip for the month</div>
            <div style={{ fontSize: 19, fontWeight: 800, color: INK, marginTop: 2 }}>{sheet.label}</div>
            <div style={{ fontSize: 10.5, color: SOFT, marginTop: 2 }}>{shortDate(sheet.period.from)} to {shortDate(sheet.period.to)}</div>
          </div>
        </div>

        {/* Employee and net pay */}
        <div style={{ display: 'flex', gap: 22, padding: '18px 0', alignItems: 'stretch', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 300px', minWidth: 0 }}>
            <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '0.1em', color: SOFT, marginBottom: 6 }}>EMPLOYEE SUMMARY</div>
            <KV k="Employee name" v={l.name} />
            <KV k="Employee ID" v={l.userCode} />
            <KV k="Department" v={l.department} />
            <KV k="Designation" v={l.designation} />
            <KV k="Bank" v={l.bank} />
            <KV k="Account title" v={l.accountTitle} />
            <KV k="Account number" v={l.accountNo ?? l.iban} />
          </div>
          <div style={{ flex: '0 0 236px', border: `1px solid ${LINE}`, borderRadius: 12, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '16px 18px', background: '#F0FDF4', borderLeft: `4px solid #22C55E` }}>
              <div style={{ fontSize: 25, fontWeight: 900, color: INK, fontVariantNumeric: 'tabular-nums' }}>PKR {amount(l.net)}</div>
              <div style={{ fontSize: 11.5, color: SOFT, marginTop: 2 }}>Employee net pay</div>
            </div>
            <div style={{ padding: '10px 18px', borderTop: `1px dashed ${LINE}`, flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 5 }}>
              {[['Working days', l.workingDays], ['Paid days', l.paidDays], ['Absent days', absent]].map(([k, v]) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}><span style={{ color: SOFT }}>{k}</span><b>{v}</b></div>
              ))}
            </div>
          </div>
        </div>

        {/* Attendance */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', border: `1px solid ${LINE}`, borderRadius: 10, marginBottom: 16 }}>
          {[['Present', l.present + l.upcoming], ['Paid leave', l.paidLeave], ['Unpaid leave', l.leave - l.paidLeave], ['Absent', absent], ['Late days', l.lateDays], ['Late minutes', l.lateMinutes]].map(([k, v], i) => (
            <div key={k} style={{ textAlign: 'center', padding: '8px 4px', borderLeft: i ? `1px solid ${LINE}` : 'none' }}>
              <div style={{ fontSize: 15, fontWeight: 800, color: INK }}>{v}</div>
              <div style={{ fontSize: 10.5, color: SOFT }}>{k}</div>
            </div>
          ))}
        </div>

        {/* Earnings and deductions */}
        <div style={{ border: `1px solid ${LINE}`, borderRadius: 10, overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <colgroup><col /><col style={{ width: 118 }} /><col /><col style={{ width: 118 }} /></colgroup>
            <thead><tr>
              <th style={head}>Earnings</th><th style={head}>Amount</th>
              <th style={{ ...head, borderLeft: `1px solid ${LINE}` }}>Deductions</th><th style={head}>Amount</th>
            </tr></thead>
            <tbody>
              {Array.from({ length: rows }, (_, i) => (
                <tr key={i}>
                  <td style={cell}><Item r={earnings[i]} /></td>
                  <td style={money}>{earnings[i] ? amount(earnings[i][1]) : ''}</td>
                  <td style={{ ...cell, borderLeft: `1px solid ${LINE}` }}><Item r={deductions[i]} /></td>
                  <td style={money}>{deductions[i] ? amount(deductions[i][1]) : ''}</td>
                </tr>
              ))}
              <tr style={{ background: '#F9FAFB' }}>
                <td style={{ ...cell, fontWeight: 800 }}>Gross earnings</td>
                <td style={{ ...money, fontWeight: 900 }}>{amount(l.gross)}</td>
                <td style={{ ...cell, fontWeight: 800, borderLeft: `1px solid ${LINE}` }}>Total deductions</td>
                <td style={{ ...money, fontWeight: 900 }}>{amount(l.deductions)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Total */}
        <div style={{ display: 'flex', alignItems: 'stretch', marginTop: 16, border: '1px solid #BBF7D0', borderRadius: 10, overflow: 'hidden' }}>
          <div style={{ flex: 1, padding: '12px 16px', background: '#F0FDF4' }}>
            <div style={{ fontSize: 12.5, fontWeight: 800, letterSpacing: '0.06em', color: INK }}>TOTAL NET PAYABLE</div>
            <div style={{ fontSize: 11, color: SOFT, marginTop: 1 }}>Gross earnings less total deductions</div>
          </div>
          <div style={{ padding: '12px 22px', background: '#DCFCE7', display: 'flex', alignItems: 'center', fontSize: 20, fontWeight: 900, color: INK, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>PKR {amount(l.net)}</div>
        </div>
        <div style={{ textAlign: 'right', fontSize: 11.5, color: SOFT, marginTop: 7 }}>Amount in words: <b style={{ color: INK }}>Rupees {inWords(l.net)} only</b></div>

        {/* Payment */}
        <div style={{ marginTop: 16, paddingTop: 12, borderTop: `1px solid ${LINE}` }}>
          <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '0.1em', color: SOFT, marginBottom: 5 }}>PAYMENT</div>
          {mine.length === 0 && <div style={{ fontSize: 12, color: SOFT }}>Not paid yet.</div>}
          {mine.map(p => (
            <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12, padding: '2px 0' }}>
              <span>{shortDate(p.date)}, {p.methodLabel}{p.account ? ` from ${p.account}` : ''}{p.reference ? `, ref ${p.reference}` : ''}</span>
              <b style={{ whiteSpace: 'nowrap' }}>PKR {amount(p.mine)}</b>
            </div>
          ))}
          {l.paid > 0 && l.balance !== 0 && <div style={{ fontSize: 12, fontWeight: 700, color: l.balance > 0 ? '#B45309' : '#B91C1C', marginTop: 3 }}>{l.balance > 0 ? `Balance still to pay: PKR ${amount(l.balance)}` : `Paid PKR ${amount(-l.balance)} more than due`}</div>}
        </div>

        <div style={{ marginTop: 18, textAlign: 'center', fontSize: 10.5, color: '#9CA3AF' }}>This is a system generated payslip.</div>
      </div>

      {paidFull && <div aria-hidden style={{ position: 'absolute', right: 270, top: 118, transform: 'rotate(-12deg)', border: `2.5px solid ${GREEN}`, color: GREEN, borderRadius: 8, padding: '2px 14px', fontFamily: RAJ, fontSize: 26, fontWeight: 700, letterSpacing: '0.2em', opacity: 0.45 }}>PAID</div>}
    </div>
  )
}
