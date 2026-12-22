'use client'

// HR > Interviews > Dashboard (user, 2026-12-23): how the HR desk is doing over a period. Booked and held interviews,
// selection and no-show rates, days to a decision, held by day, by interviewer, where candidates come from and positions.
// Every figure opens the list behind it.

import { useEffect, useState } from 'react'
import { P } from '@/lib/palette'
import { apiGet, errMsg } from '@/lib/api'
import { FilterBar, FilterSep, FilterPills, FilterDate, CARD_LABEL, CARD_VALUE, CARD_NOTE } from '@/components/ui/PageChrome'
import { FONT, RESULT, Panel, todayPkt } from './shared'

export interface Dash {
  from: string; to: string; autoRejectDays: number
  today: number; waiting: number; upcoming: number; toDecide: number; onHoldNow: number
  booked: number; walkIns: number; held: number; selected: number; rejected: number; onHold: number; undecided: number
  noShows: number; selectionRate: number; noShowRate: number; daysToDecision: number
  days: { date: string; booked: number; held: number; selected: number }[]
  byInterviewer: { id: string; name: string; total: number; selected: number }[]
  bySource: { name: string; total: number; selected: number }[]
  byPosition: { name: string; total: number; selected: number }[]
}
/** What a click on a figure opens in the list */
export interface Drill { view: string; result?: string; interviewerId?: string; search?: string; from?: string; to?: string }

type Period = 'month' | 'last' | 'quarter' | 'custom'
const ymd = (d: Date) => d.toISOString().slice(0, 10)
function range(p: Period): [string, string] {
  const t = todayPkt(), [y, m] = t.split('-').map(Number)
  if (p === 'last') return [ymd(new Date(Date.UTC(y, m - 2, 1))), ymd(new Date(Date.UTC(y, m - 1, 0)))]
  if (p === 'quarter') return [ymd(new Date(Date.UTC(y, m - 3, 1))), t]
  return [`${t.slice(0, 7)}-01`, t]
}

function Card({ label, value, note, color, onClick }: { label: string; value: React.ReactNode; note?: string; color: string; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick}
      style={{ textAlign: 'left', background: '#fff', border: `1px solid ${P.border}`, borderRadius: 10, padding: '12px 14px', fontFamily: FONT, minWidth: 0, cursor: onClick ? 'pointer' : 'default', boxShadow: '0 2px 10px rgba(19,46,87,0.05)' }}>
      <div style={{ ...CARD_LABEL }}>{label}</div>
      <div style={{ ...CARD_VALUE, color }}>{value}</div>
      {note && <div style={{ ...CARD_NOTE, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{note}</div>}
    </button>
  )
}

const th: React.CSSProperties = { textAlign: 'center', fontSize: 11, fontWeight: 700, color: P.teal, textTransform: 'uppercase', letterSpacing: '0.05em', padding: '6px 8px', borderBottom: `1px solid ${P.border}` }
const td: React.CSSProperties = { fontSize: 12.5, color: P.navy, padding: '0 8px', borderBottom: '1px solid #E5F3F5', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }

function Table({ rows, nameLabel, onRow }: { rows: { name: string; total: number; selected: number }[]; nameLabel: string; onRow?: (i: number) => void }) {
  if (!rows.length) return <div style={{ padding: '18px 4px', fontSize: 12.5, color: P.teal, textAlign: 'center' }}>Nothing in this period.</div>
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontFamily: FONT }}>
      <thead><tr><th style={{ ...th, width: 34 }}>#</th><th style={{ ...th, textAlign: 'left' }}>{nameLabel}</th><th style={{ ...th, width: 70 }}>Total</th><th style={{ ...th, width: 76 }}>Selected</th><th style={{ ...th, width: 64 }}>Rate</th></tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.name + i} onClick={onRow ? () => onRow(i) : undefined} style={{ cursor: onRow ? 'pointer' : 'default' }} title={onRow ? 'Open these interviews' : undefined}>
            <td style={{ ...td, textAlign: 'center', color: P.teal }}>{i + 1}</td>
            <td style={{ ...td, fontWeight: 700 }}>{r.name}</td>
            <td style={{ ...td, textAlign: 'center' }}>{r.total}</td>
            <td style={{ ...td, textAlign: 'center', color: '#16A34A', fontWeight: 700 }}>{r.selected}</td>
            <td style={{ ...td, textAlign: 'center' }}>{r.total ? Math.round((r.selected / r.total) * 100) : 0}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default function InterviewsDashboard({ onDrill, notify }: { onDrill: (d: Drill) => void; notify: (m: string, t?: 'success' | 'error') => void }) {
  const [period, setPeriod] = useState<Period>('month')
  const [[from, to], setRange] = useState<[string, string]>(() => range('month'))
  const [d, setD] = useState<Dash | null>(null)

  useEffect(() => {
    apiGet<Dash>('/interviews/dashboard', { from, to }).then(setD).catch(e => notify(errMsg(e, 'Could not load the dashboard.'), 'error'))
  }, [from, to, notify])

  const pick = (p: Period) => { setPeriod(p); if (p !== 'custom') setRange(range(p)) }
  const inPeriod = { from, to }
  const max = Math.max(1, ...(d?.days ?? []).map(x => x.held))
  const decided = d ? d.selected + d.rejected + d.onHold + d.undecided : 0

  return (
    <div style={{ fontFamily: FONT }}>
      <FilterBar>
        <FilterPills value={period} onChange={pick} options={[['month', 'This month'], ['last', 'Last month'], ['quarter', 'Last 3 months'], ['custom', 'Dates']]} />
        <FilterSep />
        <FilterDate value={from} onChange={v => { setPeriod('custom'); setRange([v || range('month')[0], to]) }} title="From" />
        <FilterDate value={to} onChange={v => { setPeriod('custom'); setRange([from, v || todayPkt()]) }} title="To" />
      </FilterBar>

      {/* Now, then the period */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, minmax(0, 1fr))', gap: 10, marginBottom: 12 }}>
        <Card label="Today" value={d?.today ?? ''} color={P.navy} note="Booked or walked in today" onClick={() => onDrill({ view: 'today' })} />
        <Card label="Waiting now" value={d?.waiting ?? ''} color="#D97706" note={d ? `Rejected after ${d.autoRejectDays} days` : ''} onClick={() => onDrill({ view: 'awaiting' })} />
        <Card label="Upcoming" value={d?.upcoming ?? ''} color={P.teal} note="Scheduled, still to come" onClick={() => onDrill({ view: 'upcoming' })} />
        <Card label="Booked" value={d?.booked ?? ''} color={P.navy} note={d ? `${d.walkIns} walk-in` : ''} onClick={() => onDrill({ view: 'all', ...inPeriod })} />
        <Card label="Interviews held" value={d?.held ?? ''} color={P.navy} note="Completed in the period" onClick={() => onDrill({ view: 'completed', ...inPeriod })} />
        <Card label="Selected" value={d ? `${d.selectionRate}%` : ''} color="#16A34A" note={d ? `${d.selected} of ${d.selected + d.rejected + d.onHold} decided` : ''} onClick={() => onDrill({ view: 'completed', result: 'SELECTED', ...inPeriod })} />
        <Card label="No-shows" value={d ? `${d.noShowRate}%` : ''} color="#DC2626" note={d ? `${d.noShows} did not come` : ''} onClick={() => onDrill({ view: 'no_show', ...inPeriod })} />
        <Card label="Days to decide" value={d?.daysToDecision ?? ''} color={P.purple} note="Booked to result, average" />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr)', gap: 12, marginBottom: 12, alignItems: 'start' }}>
        <Panel title="Interviews held by day">
          {!d ? <div style={{ height: 150 }} /> : (
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 150, paddingTop: 8 }}>
              {d.days.map(x => (
                <div key={x.date} title={`${x.date}: ${x.held} held, ${x.selected} selected, ${x.booked} booked`}
                  onClick={x.held ? () => onDrill({ view: 'completed', from: x.date, to: x.date }) : undefined}
                  style={{ flex: 1, minWidth: 0, height: '100%', display: 'flex', alignItems: 'flex-end', cursor: x.held ? 'pointer' : 'default' }}>
                  <div style={{ width: '100%', height: `${(x.held / max) * 100}%`, minHeight: x.held ? 3 : 0, background: P.teal, borderRadius: '4px 4px 0 0' }} />
                </div>
              ))}
            </div>
          )}
          {d && d.days.length > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: P.teal, marginTop: 4 }}><span>{d.days[0].date}</span><span>{d.days[d.days.length - 1].date}</span></div>}
        </Panel>
        <Panel title="Results of interviews held">
          {d && (['SELECTED', 'ON_HOLD', 'REJECTED', 'PENDING'] as const).map(k => {
            const n = k === 'SELECTED' ? d.selected : k === 'ON_HOLD' ? d.onHold : k === 'REJECTED' ? d.rejected : d.undecided
            return (
              <div key={k} onClick={() => onDrill({ view: 'completed', result: k, ...inPeriod })} title="Open these interviews"
                style={{ display: 'grid', gridTemplateColumns: '96px minmax(0, 1fr) 40px', alignItems: 'center', gap: 8, height: 33, cursor: 'pointer' }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: P.navy }}>{RESULT[k].label}</span>
                <span style={{ height: 8, background: '#E5F3F5', borderRadius: 4, overflow: 'hidden' }}><span style={{ display: 'block', height: 8, width: `${decided ? (n / decided) * 100 : 0}%`, background: RESULT[k].color, borderRadius: 4 }} /></span>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: P.navy, textAlign: 'right' }}>{n}</span>
              </div>
            )
          })}
        </Panel>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12, alignItems: 'start' }}>
        <Panel title="By interviewer">
          <Table rows={d?.byInterviewer ?? []} nameLabel="Interviewer" onRow={i => d!.byInterviewer[i].id && onDrill({ view: 'completed', interviewerId: d!.byInterviewer[i].id, ...inPeriod })} />
        </Panel>
        <Panel title="Where candidates come from">
          <Table rows={d?.bySource ?? []} nameLabel="Source" />
        </Panel>
        <Panel title="Positions">
          <Table rows={d?.byPosition ?? []} nameLabel="Position" onRow={i => onDrill({ view: 'all', search: d!.byPosition[i].name, ...inPeriod })} />
        </Panel>
      </div>
    </div>
  )
}
