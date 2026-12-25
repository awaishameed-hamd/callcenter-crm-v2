'use client'

// My Profile › Pay slips (user, 2026-12-17): the person's own months, newest first, five in view and the rest a scroll
// away. A month shows once its payroll is published (the server decides).
// A row opens the slip, the same one the payroll sheet prints, to download as a PDF.

import { useEffect, useMemo, useRef, useState } from 'react'
import { apiGet, errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import PillSelect from '@/components/ui/PillSelect'
import { Modal } from '@/components/admin/userFormUi'
import { Slip, printSlip } from '@/components/payroll/PayrollStaff'
import { amount } from '@/components/payroll/payrollShared'

type Item = { id: string; date: string; month: string; label: string; type: string; earning: boolean; amount: number; note: string | null }
const GIFT = 'M21 11.25v8.25a1.5 1.5 0 0 1-1.5 1.5H5.25a1.5 1.5 0 0 1-1.5-1.5v-8.25M12 4.875A2.625 2.625 0 1 0 9.375 7.5H12m0-2.625V7.5m0-2.625A2.625 2.625 0 1 1 14.625 7.5H12m0 0V21m-8.625-9.75h18c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125h-18c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125Z'
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`

/** Everything added to or taken off the person's salary, one list, six rows in view and the rest a scroll away. */
function PayItems({ Card, th, td, money }: { Card: (p: CardProps) => React.ReactElement; th: React.CSSProperties; td: React.CSSProperties; money: React.CSSProperties }) {
  const [rows, setRows] = useState<Item[] | null>(null)
  useEffect(() => { apiGet<Item[]>('/payroll/mine/entries').then(setRows).catch(() => setRows([])) }, [])
  return (
    <Card title="Bonuses, Fines, Advances & Arrears" icon={GIFT} style={{ marginTop: 16 }}>
      {rows === null ? <div style={{ fontSize: 13, color: P.textMuted }}>Loading…</div>
        : rows.length === 0 ? <div style={{ fontSize: 13, color: P.textMuted }}>Nothing added to or taken off your salary yet.</div>
        : (
          <div style={{ maxHeight: ROW_H * 6 + 38, overflowY: 'auto', border: '1px solid #EEF2F6', borderRadius: 12 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>{['#', 'Date', 'Type', 'Salary Month', 'Amount'].map((h, i) => <th key={i} style={th}>{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id} title={r.note ?? undefined}>
                    <td style={{ ...td, color: '#94A3B8', width: 44 }}>{i + 1}</td>
                    <td style={td}>{dmy(r.date)}</td>
                    <td style={{ ...td, textAlign: 'left', fontWeight: 700, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.type}</td>
                    <td style={td}>{r.label}</td>
                    <td style={{ ...money, fontWeight: 800, color: r.earning ? '#15803D' : '#B91C1C' }}>{r.earning ? '+' : '-'}{amount(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </Card>
  )
}

type Row = { month: string; label: string; basic: number; present: number; absent: number; gross: number; net: number; paid: number; balance: number }
type CardProps = { title: string; sub?: string; icon: string; right?: React.ReactNode; children: React.ReactNode; style?: React.CSSProperties }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DOC = 'M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z'
const ROW_H = 33   // the one row height every table has (user, 2026-12-23)

export default function MyPayslips({ Card }: { Card: (p: CardProps) => React.ReactElement }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [year, setYear] = useState('')
  const [month, setMonth] = useState('')
  const [open, setOpen] = useState<{ sheet: any; line: any } | null>(null)
  const [err, setErr] = useState('')
  const slipRef = useRef<HTMLDivElement>(null)

  useEffect(() => { apiGet<Row[]>('/payroll/mine').then(setRows).catch(() => setRows([])) }, [])

  const years = useMemo(() => [...new Set((rows ?? []).map(r => r.month.slice(0, 4)))], [rows])
  const shown = (rows ?? []).filter(r => (!year || r.month.startsWith(year)) && (!month || r.month.slice(5) === month))

  async function view(r: Row) {
    setErr('')
    try { setOpen(await apiGet(`/payroll/mine/${r.month}`)) } catch (e) { setErr(errMsg(e)) }
  }

  const th: React.CSSProperties = { padding: '10px 12px', fontSize: 10.5, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#64748B', background: '#F3F6F9', textAlign: 'center', position: 'sticky', top: 0, zIndex: 1, whiteSpace: 'nowrap' }
  const td: React.CSSProperties = { padding: '0 12px', height: ROW_H, fontSize: 13, color: P.navy, borderTop: '1px solid #EEF2F6', textAlign: 'center', whiteSpace: 'nowrap' }
  const money: React.CSSProperties = { ...td, textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }

  const filters = (rows?.length ?? 0) > 0 && (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <PillSelect label="Month" value={month} onChange={setMonth} minWidth={130} options={[{ value: '', label: 'All' }, ...MONTHS.map((m, i) => ({ value: String(i + 1).padStart(2, '0'), label: m }))]} />
      <PillSelect label="Year" value={year} onChange={setYear} minWidth={110} align="right" options={[{ value: '', label: 'All' }, ...years.map(y => ({ value: y, label: y }))]} />
    </div>
  )

  return (
    <>
      <Card title="Pay slips" icon={DOC} right={filters} style={{ marginTop: 16 }}>
        {rows === null ? <div style={{ fontSize: 13, color: P.textMuted }}>Loading…</div>
          : rows.length === 0 ? <div style={{ fontSize: 13, color: P.textMuted }}>No pay slips yet.</div>
          : (
            // Five rows in view, the rest a scroll away
            <div style={{ maxHeight: ROW_H * 5 + 38, overflowY: 'auto', border: '1px solid #EEF2F6', borderRadius: 12 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>{['#', 'Month', 'Basic Salary', 'Present', 'Absent', 'Gross Salary', 'Net Salary'].map((h, i) => <th key={i} style={th}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {shown.length === 0 && <tr><td colSpan={7} style={{ ...td, color: P.textMuted }}>No pay slip for that month.</td></tr>}
                  {shown.map((r, i) => (
                    <tr key={r.month} onClick={() => view(r)} style={{ cursor: 'pointer' }} title="Open the pay slip"
                      onMouseEnter={e => { e.currentTarget.style.background = '#F7FAFC' }} onMouseLeave={e => { e.currentTarget.style.background = '' }}>
                      <td style={{ ...td, color: '#94A3B8', width: 44 }}>{i + 1}</td>
                      <td style={{ ...td, textAlign: 'left', fontWeight: 700 }}>{r.label}</td>
                      <td style={money}>{amount(r.basic)}</td>
                      <td style={td}>{r.present}</td>
                      <td style={{ ...td, color: r.absent ? '#B91C1C' : P.navy }}>{r.absent}</td>
                      <td style={money}>{amount(r.gross)}</td>
                      <td style={{ ...money, fontWeight: 800, color: '#0E5F6E' }}>{amount(r.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        {err && <div role="alert" style={{ marginTop: 10, fontSize: 12.5, color: '#B91C1C', fontWeight: 600 }}>{err}</div>}
      </Card>

      <PayItems Card={Card} th={th} td={td} money={money} />

      {open && (
        <Modal eyebrow="PROFILE" title="Pay Slip" sub={open.sheet.label} width={880} onClose={() => setOpen(null)}>
          <div style={{ padding: '16px 24px 24px' }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
              <button type="button" onClick={() => printSlip(slipRef.current, `Payslip ${open.line.name} ${open.sheet.label}`)}
                style={{ padding: '9px 18px', borderRadius: 10, border: 0, background: `linear-gradient(135deg, ${P.teal} 0%, #0E5F6E 100%)`, color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
                Download PDF
              </button>
            </div>
            <div ref={slipRef} style={{ background: '#E9EDF2', borderRadius: 14, padding: 18, display: 'flex', justifyContent: 'center' }}>
              <Slip sheet={open.sheet} l={open.line} />
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
