// @ts-nocheck
'use client'

// One person's month, opened in place from a row of the sheet, as a proper pay slip (prints or saves as
// PDF from the browser's print). Beside it: the this-month-only changes (extra paid leaves, leave out),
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
    <Panel title="Pay Slip" chip={`${l.name}, ${sheet.label}`} onClose={onBack} home={false}
      right={<button onClick={() => window.print()} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: '#fff', fontWeight: 700, background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.3)', borderRadius: 8, padding: '4px 12px', fontSize: 12, fontFamily: F }}>
        <Icon d={ICON.download} size={14} />Print or save PDF
      </button>}>
      {/* Only the slip prints */}
      <style>{`@media print {
        body * { visibility: hidden !important; }
        #payslip, #payslip * { visibility: visible !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        #payslip { position: fixed; left: 0; top: 0; width: 100%; box-shadow: none !important; }
        @page { size: A4; margin: 10mm; }
      }`}</style>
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

// ── The slip itself ──────────────────────────────────────────────────────────

function Slip({ sheet, l }) {
  const earn = sheet.columns.filter(c => c.kind === 'earning'), ded = sheet.columns.filter(c => c.kind === 'deduction')
  const earnings = [['Basic salary', l.basicForMonth], ['Punctuality allowance', l.punctuality], ['Travelling allowance', l.travelling], ['Other allowance', l.other],
    ...earn.map(c => [c.name, l.items[c.id] ?? 0])].filter(([, v], i) => i === 0 || v)
  const deductions = [['Late coming', l.lateDock], ...ded.map(c => [c.name, l.items[c.id] ?? 0])].filter(([, v]) => v)
  const rows = Math.max(earnings.length, deductions.length, 4)
  const paid = l.paid > 0 && l.balance <= 0
  const facts = [
    ['Employee name', l.name], ['Employee ID', l.userCode],
    ['Designation', l.designation ?? ''], ['Campaign', l.department ?? ''],
    ['Pay period', `${shortDate(sheet.period.from)} to ${shortDate(sheet.period.to)}`], ['Paid days', `${l.paidDays} of ${l.workingDays}`],
    ['Bank', l.bank ?? ''], ['Account no', l.accountNo ?? l.iban ?? ''],
  ]
  const att = [['Working days', l.workingDays], ['Present', l.present + l.upcoming], ['Paid leave', l.paidLeave], ['Unpaid leave', l.leave - l.paidLeave], ['Absent', l.absent + l.notEmployed], ['Late days', l.lateDays]]
  const cell = { padding: '7px 14px', fontSize: 12.5, color: '#1F2937', borderBottom: '1px solid #EEF1F5' }

  return (
    <div id="payslip" style={{ width: '100%', maxWidth: 780, background: '#fff', borderRadius: 6, boxShadow: '0 10px 30px rgba(19,46,87,0.15)', overflow: 'hidden', position: 'relative', fontFamily: F, color: NAVY }}>
      <div style={{ height: 6, background: `linear-gradient(90deg, ${NAVY}, ${TEAL}, ${P.gold})` }} />

      {/* Letterhead */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '20px 28px 14px' }}>
        <img src="/logo.png" alt="Meta Voice" style={{ height: 44, display: 'block' }} />
        <div style={{ flex: 1 }}>
          <div style={{ fontFamily: RAJ, fontSize: 24, fontWeight: 700, letterSpacing: '0.08em', color: NAVY, lineHeight: 1 }}>META VOICE</div>
          <div style={{ fontSize: 11, color: '#64748B', marginTop: 3 }}>Salary slip</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontFamily: RAJ, fontSize: 13, fontWeight: 700, letterSpacing: '0.14em', color: TEAL, textTransform: 'uppercase' }}>Pay slip for</div>
          <div style={{ fontFamily: RAJ, fontSize: 22, fontWeight: 700, color: NAVY, lineHeight: 1.1 }}>{sheet.label}</div>
        </div>
      </div>

      {/* Employee */}
      <div style={{ margin: '0 28px', display: 'grid', gridTemplateColumns: '1fr 1fr', border: '1px solid #E6EAF0', borderRadius: 10, overflow: 'hidden' }}>
        {facts.map(([k, v], i) => (
          <div key={k} style={{ display: 'flex', gap: 10, padding: '8px 14px', background: Math.floor(i / 2) % 2 ? '#fff' : '#F7F9FB', borderLeft: i % 2 ? '1px solid #E6EAF0' : 'none' }}>
            <span style={{ width: 110, flexShrink: 0, fontSize: 11.5, color: '#64748B', fontWeight: 600 }}>{k}</span>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: NAVY, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v}</span>
          </div>
        ))}
      </div>

      {/* Attendance */}
      <div style={{ margin: '14px 28px 0', display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', border: '1px solid #E6EAF0', borderRadius: 10, overflow: 'hidden' }}>
        {att.map(([k, v], i) => (
          <div key={k} style={{ textAlign: 'center', padding: '8px 4px', borderLeft: i ? '1px solid #E6EAF0' : 'none' }}>
            <div style={{ fontSize: 17, fontWeight: 900, color: NAVY }}>{v}</div>
            <div style={{ fontSize: 10, color: '#64748B', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{k}</div>
          </div>
        ))}
      </div>

      {/* Earnings and deductions */}
      <div style={{ margin: '14px 28px 0', border: '1px solid #E6EAF0', borderRadius: 10, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: P.gold }}>
              {['Earnings', 'Amount (PKR)', 'Deductions', 'Amount (PKR)'].map((h, i) => (
                <th key={i} style={{ padding: '8px 14px', fontSize: 11, fontWeight: 800, letterSpacing: '0.07em', textTransform: 'uppercase', color: '#1a1a1a', textAlign: i % 2 ? 'right' : 'left', borderLeft: i === 2 ? '1px solid rgba(0,0,0,0.12)' : 'none' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, i) => (
              <tr key={i}>
                <td style={cell}>{earnings[i]?.[0] ?? ''}</td>
                <td style={{ ...cell, textAlign: 'right', fontWeight: 700 }}>{earnings[i] ? amount(earnings[i][1]) : ''}</td>
                <td style={{ ...cell, borderLeft: '1px solid #EEF1F5' }}>{deductions[i]?.[0] ?? ''}</td>
                <td style={{ ...cell, textAlign: 'right', fontWeight: 700, color: '#B91C1C' }}>{deductions[i] ? amount(deductions[i][1]) : ''}</td>
              </tr>
            ))}
            <tr style={{ background: '#F7F9FB' }}>
              <td style={{ ...cell, fontWeight: 800, color: NAVY, borderBottom: 'none' }}>Gross earnings</td>
              <td style={{ ...cell, textAlign: 'right', fontWeight: 900, color: '#15803D', borderBottom: 'none' }}>{amount(l.gross)}</td>
              <td style={{ ...cell, fontWeight: 800, color: NAVY, borderLeft: '1px solid #EEF1F5', borderBottom: 'none' }}>Total deductions</td>
              <td style={{ ...cell, textAlign: 'right', fontWeight: 900, color: '#B91C1C', borderBottom: 'none' }}>{amount(l.deductions)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Net pay */}
      <div style={{ margin: '14px 28px 0', borderRadius: 10, padding: '14px 18px', color: '#fff', background: `linear-gradient(135deg, ${TEAL} 0%, #0E5F6E 60%, ${NAVY} 100%)`, display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontFamily: RAJ, fontSize: 13, fontWeight: 700, letterSpacing: '0.14em', opacity: 0.9 }}>NET PAY</div>
          <div style={{ fontSize: 12, opacity: 0.9, marginTop: 2 }}>Rupees {inWords(l.net)} only</div>
        </div>
        <div style={{ fontSize: 28, fontWeight: 900, whiteSpace: 'nowrap' }}>PKR {amount(l.net)}</div>
      </div>

      {/* Footer */}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '14px 28px 18px', fontSize: 10.5, color: '#94A3B8' }}>
        <span>This is a computer generated slip and needs no signature.</span>
        <span>{l.paid > 0 ? (paid ? `Paid in full, ${whole(l.paid)}` : `Paid ${whole(l.paid)}, balance ${whole(l.balance)}`) : 'Not paid yet'}</span>
      </div>

      {paid && (
        <div aria-hidden style={{ position: 'absolute', right: 40, top: 150, transform: 'rotate(-14deg)', border: '3px solid #16A34A', color: '#16A34A', borderRadius: 10, padding: '4px 16px', fontFamily: RAJ, fontSize: 30, fontWeight: 700, letterSpacing: '0.18em', opacity: 0.55 }}>PAID</div>
      )}
      {l.excluded && (
        <div aria-hidden style={{ position: 'absolute', right: 40, top: 150, transform: 'rotate(-14deg)', border: '3px solid #94A3B8', color: '#94A3B8', borderRadius: 10, padding: '4px 16px', fontFamily: RAJ, fontSize: 24, fontWeight: 700, letterSpacing: '0.12em', opacity: 0.7 }}>LEFT OUT</div>
      )}
    </div>
  )
}
