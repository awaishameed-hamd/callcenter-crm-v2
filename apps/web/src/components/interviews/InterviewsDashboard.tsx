'use client'

// Interviews > Dashboard: what became of the candidates of a period. Four figures, the outcome of every candidate, then
// by day, interviewer, source and position. Every figure opens exactly the interviews it counts.

import { useEffect, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { P } from '@/lib/palette'
import { apiGet, errMsg } from '@/lib/api'
import { useKept } from '@/lib/drill'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { useCompact } from '@/hooks/useMediaQuery'
import { FilterBar, FilterButton, FilterCount, CARD_FONT } from '@/components/ui/PageChrome'
import DataTable from '@/components/ui/DataTable'
import { Kpi } from '@/components/payroll/payrollShared'
import { FONT, RESULT, STATUS, Box, Empty, PeriodFilter, periodRange, type Period } from './shared'

export interface Group { id: string; name: string; total: number; selected: number }
export interface Dash {
  from: string; to: string; autoRejectDays: number
  today: number; waiting: number; upcoming: number; toDecide: number
  total: number; walkIns: number; held: number
  selected: number; inTeam: number; onHold: number; rejected: number; autoRejected: number; undecided: number
  arrived: number; scheduled: number; noShows: number; cancelled: number
  /** Arrival to HR's result, average; null when HR decided nobody in the period */
  decidedByHr: number; daysToDecide: number | null
  days: { date: string; candidates: number; held: number }[]
  byInterviewer: Group[]; bySource: Group[]; byPosition: Group[]
  /** HR's latest actions, whatever the period */
  recent: { id: string; type: string; note: string | null; createdAt: string; interview: { id: string; position: string; candidate: { fullName: string } } }[]
}
/** What a click on a figure opens in the list */
export interface Drill { view: string; result?: string; interviewerId?: string; search?: string; from?: string; to?: string }

const dm = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0)
const axis = { tick: { fill: P.textLabel, fontSize: 10 }, axisLine: false, tickLine: false }

function GroupTable({ rows, label, onRow }: { rows: Group[]; label: string; onRow?: (g: Group) => void }) {
  if (!rows.length) return <Empty>Nothing in this period.</Empty>
  return (
    <DataTable<Group> rows={rows} rowKey={r => r.id || 'none'} onRowClick={onRow && (r => r.id && onRow(r))} containerStyle={{ borderRadius: 8 }}
      columns={[
        { key: 'n', label: '#', width: 40, resizable: false, render: (_, i) => i + 1 },
        { key: 'name', label, width: 200, resizable: false, render: r => <b title={r.name}>{r.name}</b> },
        { key: 'total', label: 'Total', width: 70, align: 'center', resizable: false },
        { key: 'selected', label: 'Selected', width: 84, align: 'center', resizable: false },
        { key: 'rate', label: 'Rate', width: 64, align: 'center', resizable: false, render: r => `${pct(r.selected, r.total)}%` },
      ]} />
  )
}

type Piece = { d: Dash; onDrill: (d: Drill) => void }

/** What became of every candidate of the period: one bar, and a row for each outcome. */
export function Outcomes({ d, onDrill }: Piece) {
  const open = (view: string, result = '') => onDrill({ view, result, from: d.from, to: d.to })
  // What became of every candidate; together they make the total
  const outcomes = [
    ['Selected', d.selected, RESULT.SELECTED.color, () => open('completed', 'SELECTED')],
    ['On hold', d.onHold, RESULT.ON_HOLD.color, () => open('completed', 'ON_HOLD')],
    ['Rejected', d.rejected, RESULT.REJECTED.color, () => open('completed', 'REJECTED')],
    ['No result yet', d.undecided, RESULT.PENDING.color, () => open('completed', 'PENDING')],
    ['Waiting', d.arrived, `var(--iv-ARRIVED, ${P.gold})`, () => open('awaiting')],
    ['Booked', d.scheduled, STATUS.SCHEDULED.color, () => open('scheduled')],
    ['No-show', d.noShows, `var(--iv-NO_SHOW, ${P.brick})`, () => open('no_show')],
    ['Cancelled', d.cancelled, `var(--iv-CANCELLED, ${P.khaki})`, () => open('cancelled')],
  ] as [string, number, string, () => void][]
  if (!d.total) return <Empty>No candidates in this period.</Empty>
  return (
    <>
      <div style={{ display: 'flex', gap: 2, height: 16, borderRadius: 4, overflow: 'hidden', marginBottom: 8 }}>
        {outcomes.filter(o => o[1]).map(([name, n, color, go]) => <button key={name} type="button" onClick={go} title={`${name}: ${n}`} aria-label={`${name}: ${n}`} style={{ flex: n, minWidth: 4, border: 0, padding: 0, background: color, cursor: 'pointer' }} />)}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0 28px' }}>
        {outcomes.map(([name, n, color, go]) => (
          <button key={name} type="button" onClick={go} className="mv-pick" title="Open these interviews"
            style={{ display: 'flex', alignItems: 'center', gap: 8, height: 26, padding: '0 4px', border: 0, background: 'none', fontFamily: CARD_FONT, fontSize: 12.5, color: '#000', textAlign: 'left' }}>
            <span style={{ width: 9, height: 9, borderRadius: 2, background: color, flexShrink: 0 }} />
            <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap' }}>{name}</span>
            <b>{n}</b><span style={{ width: 38, textAlign: 'right' }}>{pct(n, d.total)}%</span>
          </button>
        ))}
      </div>
      {d.autoRejected > 0 && <p style={{ margin: '6px 4px 0', fontSize: 11.5, fontWeight: 600, color: '#B91C1C' }}>{d.autoRejected} of the {d.rejected} rejected got no result from HR in time, so the system rejected them.</p>}
    </>
  )
}

/** Days in one bar of the chart: a long period goes by week so the bars stay readable */
export const barStep = (d: Dash) => (d.days.length > 45 ? 7 : 1)
/** `fill`: as tall as the box leaves it, never under 210 */
export function DaysChart({ d, onDrill, fill }: Piece & { fill?: boolean }) {
  const step = barStep(d)
  const bars = d.days.flatMap((x, i, all) => {
    if (i % step) return []
    const w = all.slice(i, i + step), last = w[w.length - 1].date
    return [{ from: x.date, to: last, label: dm(x.date), full: step === 1 ? dm(x.date) : `${dm(x.date)} to ${dm(last)}`, candidates: w.reduce((s, v) => s + v.candidates, 0), held: w.reduce((s, v) => s + v.held, 0) }]
  })
  const openBar = (b: { payload?: { from: string; to: string } }) => b?.payload && onDrill({ view: 'all', from: b.payload.from, to: b.payload.to })
  const chart = (
    <ResponsiveContainer width="100%" height={fill ? '100%' : 210}>
      <BarChart data={bars} margin={{ top: 6, right: 8, left: -22, bottom: 0 }} barGap={2}>
        <CartesianGrid strokeDasharray="3 3" stroke={P.gridLine} vertical={false} />
        <XAxis dataKey="label" {...axis} minTickGap={14} />
        <YAxis {...axis} allowDecimals={false} />
        <Tooltip cursor={{ fill: '#F4F7FA' }} contentStyle={{ background: '#fff', border: `1px solid ${P.border}`, borderRadius: 6, fontSize: 11, color: P.navy }} labelStyle={{ fontWeight: 700 }}
          labelFormatter={(l, p) => (p?.[0]?.payload as { full?: string })?.full ?? String(l)} />
        <Legend wrapperStyle={{ fontSize: 11, paddingTop: 2 }} iconSize={8} formatter={v => <span style={{ color: '#000' }}>{v}</span>} />
        <Bar dataKey="candidates" name="Candidates" fill={P.navy} maxBarSize={18} radius={[3, 3, 0, 0]} cursor="pointer" onClick={openBar} />
        <Bar dataKey="held" name="Interviews held" fill={P.teal} maxBarSize={18} radius={[3, 3, 0, 0]} cursor="pointer" onClick={openBar} />
      </BarChart>
    </ResponsiveContainer>
  )
  return fill ? <div style={{ position: 'relative', flex: 1, minHeight: 210 }}><div style={{ position: 'absolute', inset: 0 }}>{chart}</div></div> : chart
}

export default function InterviewsDashboard({ onDrill, notify }: { onDrill: (d: Drill) => void; notify: (m: string, t?: 'success' | 'error') => void }) {
  const compact = useCompact()
  // Three months: a decision often comes weeks after the candidate did
  const [period, setPeriod] = useKept<Period>('dp', 'quarter')
  const [cf, setCf] = useKept('df', '')
  const [ct, setCt] = useKept('dt', '')
  const [d, setD] = useState<Dash | null>(null)
  const [base0, base1] = periodRange('quarter')
  const [from, to] = period === 'custom' ? [cf || base0, ct || base1] : periodRange(period)

  const load = () => apiGet<Dash>('/interviews/dashboard', { from, to }).then(setD).catch(e => notify(errMsg(e, 'Could not load the dashboard.'), 'error'))
  useEffect(() => { load() }, [from, to]) // eslint-disable-line react-hooks/exhaustive-deps
  useAutoRefresh(load)

  const open = (view: string, result = '') => onDrill({ view, result, from, to })

  const cols = (c: string): React.CSSProperties => ({ display: 'grid', gridTemplateColumns: compact ? 'minmax(0, 1fr)' : c, gap: 12, marginBottom: 12, alignItems: 'start' })

  return (
    <div style={{ fontFamily: FONT }}>
      <FilterBar>
        <PeriodFilter periods={['month', 'last', 'quarter', 'custom']} dim="quarter" value={period} from={from} to={to} onPick={setPeriod} onDates={(f, t) => { setCf(f); setCt(t); setPeriod('custom') }} />
        {period !== 'quarter' && <FilterButton onClick={() => setPeriod('quarter')}>Reset</FilterButton>}
        {d && <FilterCount>{d.total} candidate{d.total === 1 ? '' : 's'}</FilterCount>}
      </FilterBar>

      {d && <>
        <div style={{ ...cols('minmax(400px, 460px) minmax(0, 1fr)'), alignItems: 'stretch' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <Kpi label="Candidates" value={d.total} tone={[P.navy, '#E8EEF7']} note={`${d.walkIns} walk-in, ${d.total - d.walkIns} booked`} onClick={() => open('all')} />
            <Kpi label="Interviews held" value={d.held} tone={[P.teal, '#E0F2F4']} note={`${pct(d.held, d.total)}% of candidates`} onClick={() => open('completed')} />
            <Kpi label="Selected" value={d.selected} tone={['#15803D', '#DCF5E5']} note={`${pct(d.selected, d.held)}% of interviews held, ${d.inTeam} in My Team`} onClick={() => open('completed', 'SELECTED')} />
            <Kpi label="Days to decide" value={d.daysToDecide ?? 'None yet'} tone={['#B7791F', '#FBF0D6']} onClick={() => open('completed')}
              note={d.decidedByHr ? `${d.decidedByHr} decided by HR` : 'No result given by HR'} hint="Average days from the candidate's arrival to the result HR gave. Automatic rejections are not counted." />
          </div>
          <Box title="What became of them">
            <Outcomes d={d} onDrill={onDrill} />
          </Box>
        </div>

        <div style={cols('minmax(0, 1.5fr) minmax(0, 1fr)')}>
          <Box title={`Candidates by ${barStep(d) === 7 ? 'week' : 'day'}`}>
            <DaysChart d={d} onDrill={onDrill} />
          </Box>
          <Box title="By interviewer"><GroupTable rows={d.byInterviewer} label="Interviewer" onRow={g => onDrill({ view: 'completed', interviewerId: g.id, from, to })} /></Box>
        </div>

        <div style={cols('repeat(2, minmax(0, 1fr))')}>
          <Box title="Where candidates come from"><GroupTable rows={d.bySource} label="Source" /></Box>
          <Box title="Positions"><GroupTable rows={d.byPosition} label="Position" onRow={g => onDrill({ view: 'all', search: g.name, from, to })} /></Box>
        </div>
      </>}
    </div>
  )
}
