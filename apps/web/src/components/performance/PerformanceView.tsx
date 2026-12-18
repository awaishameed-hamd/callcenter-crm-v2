'use client'

// One agent's performance for a month (user, 2026-12-18): approved CPL against the target on their profile, for the
// day, week, month, 15 days or a custom range. The agent sees it as Performance; management opens it from Employee Performance.

import { useCallback, useEffect, useState } from 'react'
import { XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ComposedChart, Area, Bar, Cell, Line } from 'recharts'
import { apiGet, errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import { businessToday } from '@/lib/format'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import DateInput from '@/components/ui/DateInput'
import { PrimaryButton, SecondaryButton } from '@/components/ui/PageChrome'
import { Modal, inputCls, labelStyle } from '@/components/admin/userFormUi'
import DataTable from '@/components/ui/DataTable'
import Penguin, { MOOD } from './Penguin'

export const F = "'Aptos', sans-serif"
export type Status = 'EXCELLENT' | 'GOOD' | 'MODERATE' | 'POOR' | 'STARTED' | 'OFF' | 'NONE'
export interface Period {
  key: string; from: string; to: string; status: Status
  submitted: number; approved: number; pending: number; rejected: number; cpl: number; cpa: number
  achieved: number; target: number; expected: number; workingDays: number; daysLeft: number
}
export interface AgentRow {
  agent: { id: string; userCode: string; name: string; department: string | null; agentType: string | null }
  periods: Period[]
}
interface Detail extends AgentRow {
  cpaToCpl: number; weeks: Period[]
  days: { date: string; achieved: number; target: number | null; total: number | null; goal: number }[]
}

export const STATUS: Record<Status, { label: string; ink: string; fill: string }> = {
  EXCELLENT: { label: 'Excellent',   ink: '#15803D', fill: '#DCFCE7' },
  GOOD:      { label: 'Good',        ink: '#0E6A79', fill: '#DDF1F4' },
  MODERATE:  { label: 'Moderate',    ink: '#B45309', fill: '#FEF3C7' },
  POOR:      { label: 'Poor',        ink: '#B91C1C', fill: '#FEE2E2' },
  STARTED:   { label: 'In progress', ink: '#475569', fill: '#EEF2F6' },
  OFF:       { label: 'Day off',     ink: '#64748B', fill: '#F1F5F9' },
  NONE:      { label: 'No target',   ink: '#64748B', fill: '#F1F5F9' },
}
export const num = (v: number) => (Math.round(v * 10) / 10).toLocaleString('en-US')
export const pctOf = (p: Period) => (p.target ? Math.round((p.achieved / p.target) * 100) : 0)
const day = (s: string, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' })
const span = (p: { from: string; to: string }) => (p.from === p.to ? day(p.from) : `${day(p.from)} to ${day(p.to)}`)

/** What is on screen: one of the pills, with dates when it is Custom. */
export interface View { key: string; from?: string; to?: string }
const PILLS: Record<string, string> = { day: 'Today', week: 'This Week', month: 'This Month', half: '15 Days', custom: 'Custom' }
/** The chosen period; while a new choice loads, the one already here. */
export const periodOf = (periods: Period[], view: View) => periods.find(p => p.key === view.key) ?? periods.find(p => p.key === 'month') ?? periods[0]
export const rangeOf = (v: View) => (v.key === 'custom' ? { from: v.from, to: v.to } : {})

export function StatusChip({ status }: { status: Status }) {
  const s = STATUS[status]
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 9px', borderRadius: 99, background: s.fill, color: s.ink, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap' }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor' }} />{s.label}
    </span>
  )
}

export function Progress({ p, height = 7 }: { p: Period; height?: number }) {
  return (
    <div style={{ height, borderRadius: 99, background: '#E9EDF2', overflow: 'hidden' }}>
      <div style={{ width: `${Math.min(100, pctOf(p))}%`, height: '100%', borderRadius: 99, background: STATUS[p.status].ink, transition: 'width .4s' }} />
    </div>
  )
}

/** The Sales Dashboard's period pills; Custom asks for the two dates first. */
export function PeriodPills({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  const [pick, setPick] = useState<{ from: string; to: string } | null>(null)
  const today = businessToday()
  return (
    <>
      <div style={{ display: 'flex', gap: 2, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, padding: 3, flexWrap: 'wrap' }}>
        {Object.entries(PILLS).map(([key, label]) => {
          const on = key === view.key
          return (
            <button key={key} type="button" onClick={() => (key === 'custom' ? setPick({ from: view.from ?? '', to: view.to ?? '' }) : onChange({ ...view, key }))}
              style={{ background: on ? P.navy : 'transparent', color: on ? '#fff' : P.slate, border: 'none', padding: '5px 13px', borderRadius: 6, fontSize: 11, fontWeight: on ? 600 : 400, cursor: 'pointer', whiteSpace: 'nowrap', transition: 'all 0.15s', fontFamily: F }}>
              {label}{key === 'custom' && on && view.from && view.to && <span style={{ marginLeft: 5, fontSize: 9, opacity: 0.85 }}>({span({ from: view.from, to: view.to })})</span>}
            </button>
          )
        })}
      </div>
      {pick && (
        <Modal title="Custom Dates" width={420} onClose={() => setPick(null)}>
          <form onSubmit={e => { e.preventDefault(); onChange({ key: 'custom', ...pick }); setPick(null) }} style={{ padding: '20px 28px' }}>
            <div className="grid grid-cols-2 gap-4">
              <div><label style={labelStyle}>From Date</label><DateInput required value={pick.from} max={pick.to || today} onChange={e => setPick({ ...pick, from: e.target.value })} className={inputCls} /></div>
              <div><label style={labelStyle}>To Date</label><DateInput required value={pick.to} min={pick.from || undefined} max={today} onChange={e => setPick({ ...pick, to: e.target.value })} className={inputCls} /></div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
              <SecondaryButton onClick={() => setPick(null)}>Cancel</SecondaryButton>
              <PrimaryButton type="submit" disabled={!pick.from || !pick.to}>Apply</PrimaryButton>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}

const card: React.CSSProperties = { background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, padding: '12px 14px', minWidth: 0 }
const cardTitle: React.CSSProperties = { color: P.navy, fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', fontFamily: F }
const MET = '#2E9E6B', BELOW = P.gold   // a day's bar: target reached or not
const axis = { tick: { fill: P.textLabel, fontSize: 9 }, axisLine: false, tickLine: false }
const tip = {
  contentStyle: { background: '#fff', border: `1px solid ${P.border}`, borderRadius: 6, fontSize: 11, color: P.navy },
  labelStyle: { color: P.textLabel, fontWeight: 600 },
  itemStyle: { color: P.slate },
  labelFormatter: (l: unknown) => day(String(l), { weekday: 'short', day: 'numeric', month: 'short' }),
  formatter: (v: unknown) => num(Number(v)),
}

function Ring({ p }: { p: Period }) {
  const r = 52, len = 2 * Math.PI * r, pct = pctOf(p)
  return (
    <div style={{ position: 'relative', width: 132, height: 132, flexShrink: 0 }}>
      <svg viewBox="0 0 132 132" width={132} height={132} role="img" aria-label={`${pct}% of the target`}>
        <circle cx={66} cy={66} r={r} fill="none" stroke="#E9EDF2" strokeWidth={12} />
        {pct > 0 && <circle cx={66} cy={66} r={r} fill="none" stroke={STATUS[p.status].ink} strokeWidth={12} strokeLinecap="round" strokeDasharray={`${len * Math.min(1, pct / 100)} ${len}`} transform="rotate(-90 66 66)" style={{ transition: 'stroke-dasharray .6s' }} />}
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <span style={{ fontSize: 26, fontWeight: 700, color: P.navy, lineHeight: 1 }}>{pct}%</span>
        <span style={{ fontSize: 10.5, color: P.textMuted, marginTop: 3 }}>of target</span>
      </div>
    </div>
  )
}

export const StatusNote = () => (
  <p style={{ margin: '10px 2px 0', fontSize: 11.5, color: P.textMuted, lineHeight: 1.6 }}>
    Status compares approved CPL with what should be done by now. Excellent: target met, or 110% and over. Good: 90% and over. Moderate: 70% and over. Poor: under 70%.
  </p>
)

export default function PerformanceView({ agentId, start, onBack }: { agentId?: string; start?: View; onBack?: () => void }) {
  const [view, setView] = useState<View>(start ?? { key: 'month' })
  const { from, to } = rangeOf(view)
  const [d, setD] = useState<Detail | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => apiGet<Detail>(`/performance/${agentId ?? 'me'}`, { from, to })
    .then(x => { setD(x); setError('') })
    .catch(e => setError(errMsg(e, 'Could not load the performance.'))), [agentId, from, to])
  useEffect(() => { load() }, [load])
  useAutoRefresh(load, { sales: true })

  const m = d && periodOf(d.periods, view)
  const cards = d?.periods.filter(p => p.key !== 'custom') ?? []
  const stretch = cards.length ? 'This Month' : m ? span(m) : ''   // what the charts and the weekly table cover
  const wholeMonth = d?.periods.find(p => p.key === 'month') ?? m
  const gap = m ? m.achieved - m.expected : 0
  const left = m ? m.target - m.achieved : 0
  const tick = (v: unknown) => (cards.length ? String(Number(String(v).slice(8))) : day(String(v)))
  const aimed = !!wholeMonth && wholeMonth.target > 0
  const line = { stroke: P.gold, strokeWidth: 2, strokeDasharray: '5 4' }

  return (
    <div style={{ background: P.bgMain, minHeight: '100vh', padding: '0 18px 18px', boxSizing: 'border-box', fontFamily: F }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: 52, marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {onBack && <button type="button" onClick={onBack} style={{ padding: '6px 14px', borderRadius: 8, border: `1px solid ${P.border}`, background: '#fff', color: P.navy, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: F }}>Back</button>}
          <div style={{ fontSize: 29, color: P.teal, fontFamily: "'Faster One', cursive", textTransform: 'uppercase', letterSpacing: '0.01em', lineHeight: 1.15 }}>Performance</div>
          {onBack && d && <span style={{ fontSize: 14, color: P.slate }}><b style={{ color: P.navy }}>{d.agent.name}</b>, {d.agent.userCode}{d.agent.department ? `, ${d.agent.department}` : ''}</span>}
        </div>
        <PeriodPills view={view} onChange={setView} />
      </div>

      {error && <div style={{ background: '#FEE2E2', border: '1px solid #FCA5A5', borderRadius: 6, padding: '8px 12px', fontSize: 12, color: '#991B1B', marginBottom: 10 }}>{error}</div>}
      {!d && !error && <div className="animate-pulse" style={{ height: 180, borderRadius: 8, background: '#fff' }} />}

      {d && m && <>
        <div className="grid grid-cols-1 lg:grid-cols-[1.7fr_1fr]" style={{ gap: 10, marginBottom: 10 }}>
          <div style={{ ...card, display: 'flex', alignItems: 'center', gap: 22, padding: '16px 20px', flexWrap: 'wrap' }}>
            {/* The mood follows the chosen pill: fine today can still be poor for the month */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, alignSelf: 'stretch', justifyContent: 'center', padding: '10px 18px', borderRadius: 8, background: STATUS[m.status].fill }}>
              <Penguin status={m.status} size={118} />
              <span style={{ fontSize: 14, fontWeight: 700, color: STATUS[m.status].ink, whiteSpace: 'nowrap' }}>{MOOD[m.status]}</span>
            </div>
            <Ring p={m} />
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}><StatusChip status={m.status} /><span style={{ fontSize: 12, color: P.textMuted }}>{PILLS[m.key]}, {span(m)}</span></div>
              <div style={{ marginTop: 8, fontSize: 30, fontWeight: 700, color: P.navy, lineHeight: 1.1 }}>
                {num(m.achieved)} <span style={{ fontSize: 15, fontWeight: 500, color: P.textMuted }}>{m.target ? `of ${num(m.target)} CPL` : 'CPL'}</span>
              </div>
              <div style={{ marginTop: 8, fontSize: 13, color: P.slate, lineHeight: 1.7 }}>
                {m.status === 'NONE' ? (agentId ? 'No target for these days. Add it on their profile in My Team.' : 'Your target is not set for these days.')
                  : m.status === 'OFF' ? 'No working day here.'
                  : left <= 0 ? `Target met${num(-left) !== '0' ? `, ${num(-left)} CPL over` : ''}.`
                  : m.daysLeft > 0 ? <>
                      <div><b style={{ color: STATUS[gap < 0 ? 'POOR' : 'EXCELLENT'].ink }}>{num(Math.abs(gap))} CPL {gap < 0 ? 'behind' : 'ahead'}</b>, should be at {num(m.expected)} by now.</div>
                      <div>Needs <b style={{ color: P.navy }}>{num(left / m.daysLeft)} CPL{m.daysLeft > 1 ? ' a day' : ''}</b> {m.daysLeft > 1 ? `for the ${m.daysLeft} working days left` : 'today'}.</div>
                    </>
                  : <>Finished <b style={{ color: STATUS.POOR.ink }}>{num(left)} CPL short</b> of the target.</>}
              </div>
              <div style={{ marginTop: 6, fontSize: 11.5, color: P.textMuted }}>
                {m.workingDays} working day{m.workingDays === 1 ? '' : 's'}. 1 CPA counts as {num(d.cpaToCpl)} CPL{m.cpa ? `: ${m.cpl} CPL and ${m.cpa} CPA approved` : ''}.
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2" style={{ gap: 10 }}>
            {([['Submitted', m.submitted, P.navy, P.fillNavy], ['Approved', m.approved, P.teal, P.fillTeal], ['Pending', m.pending, '#B27A08', P.fillGold], ['Rejected', m.rejected, P.brick, P.fillBrick]] as const).map(([label, value, ink, fill]) => (
              <div key={label} style={{ background: fill, border: `1px solid ${ink}26`, borderRadius: 8, padding: '12px 14px' }}>
                <div style={{ fontSize: 9.5, color: P.slate, letterSpacing: '0.03em', fontWeight: 300, textTransform: 'uppercase', fontFamily: "'Ethnocentric Rg', sans-serif" }}>{label}</div>
                <div style={{ fontSize: 24, fontWeight: 700, color: ink, marginTop: 8, lineHeight: 1 }}>{value}</div>
                <div style={{ fontSize: 10.5, color: P.textMuted, marginTop: 5 }}>{label === 'Submitted' ? (m.key === 'custom' ? span(m) : PILLS[m.key]) : `${m.submitted ? Math.round((value / m.submitted) * 100) : 0}% of submitted`}</div>
              </div>
            ))}
          </div>
        </div>

        {cards.length > 0 && <div className="grid grid-cols-2 xl:grid-cols-4" style={{ gap: 10, marginBottom: 10 }}>
          {cards.map(p => (
            <div key={p.key} style={card}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 20, flexWrap: 'wrap' }}>
                <span style={cardTitle}>{PILLS[p.key]}</span><StatusChip status={p.status} />
              </div>
              <div style={{ margin: '10px 0 8px', fontSize: 22, fontWeight: 700, color: P.navy, lineHeight: 1 }}>
                {num(p.achieved)}{p.target > 0 && <span style={{ fontSize: 13, fontWeight: 500, color: P.textMuted }}> / {num(p.target)} CPL</span>}
              </div>
              <Progress p={p} />
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 6, fontSize: 11, color: P.textMuted }}>
                <span>{span(p)}</span><span>{p.target ? `${pctOf(p)}%` : ''}</span>
              </div>
            </div>
          ))}
        </div>}

        <div className="grid grid-cols-1 lg:grid-cols-2" style={{ gap: 10, marginBottom: 10 }}>
          <div style={card}>
            <div style={{ ...cardTitle, marginBottom: 8 }}>Expected and Actual CPL, {stretch}</div>
            <ResponsiveContainer width="100%" height={200}>
              <ComposedChart data={d.days} margin={{ top: 6, right: 8, left: -22, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={P.gridLine} vertical={false} />
                <XAxis dataKey="date" tickFormatter={tick} {...axis} />
                <YAxis {...axis} />
                <Tooltip {...tip} />
                <Legend wrapperStyle={{ fontSize: 10, color: P.textLabel, paddingTop: 2 }} iconSize={8} />
                <Area dataKey="total" name="Actual" stroke={P.teal} strokeWidth={3} fill={P.teal} fillOpacity={0.12} dot={false} activeDot={{ r: 4 }} />
                {aimed && <Line dataKey="goal" name="Expected" {...line} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} />}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div style={card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
              <span style={cardTitle}>Approved CPL by Day, {stretch}</span>
              {aimed && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontSize: 11, color: P.textMuted, whiteSpace: 'nowrap' }}>{([['Met', MET], ['Below', BELOW]] as const).map(([label, color]) => <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><span style={{ width: 8, height: 8, borderRadius: 2, background: color }} />{label}</span>)}<span>Daily target <b style={{ color: P.navy }}>{num(wholeMonth!.target / wholeMonth!.workingDays)}</b></span></span>}
            </div>
            <ResponsiveContainer width="100%" height={200}>
              <ComposedChart data={d.days} margin={{ top: 6, right: 8, left: -22, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={P.gridLine} vertical={false} />
                <XAxis dataKey="date" tickFormatter={tick} {...axis} />
                <YAxis {...axis} />
                <Tooltip {...tip} cursor={{ fill: '#F4F7FA' }} />
                <Bar dataKey="achieved" name="Approved CPL" maxBarSize={16} radius={[3, 3, 0, 0]}>
                  {d.days.map(x => <Cell key={x.date} fill={!aimed ? P.navy : x.achieved >= (x.target ?? 0) ? MET : BELOW} />)}
                </Bar>
                {aimed && <Line dataKey="target" name="Daily target" stroke={P.navy} strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={false} connectNulls />}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <DataTable<Period> id="performance-weeks" rows={d.weeks} rowKey={w => w.key} minWidth={900} columns={[
          { key: 'n', label: '#', width: 44, resizable: false, render: (_, i) => i + 1 },
          { key: 'label', label: 'Week', width: 170, render: (w, i) => <><b style={{ color: P.navy }}>Week {i + 1}</b><span style={{ color: P.textMuted }}>, {span(w)}</span></> },
          { key: 'workingDays', label: 'Working Days', width: 110, align: 'center' },
          { key: 'target', label: 'Target CPL', width: 100, align: 'center', render: w => num(w.target) },
          { key: 'submitted', label: 'Submitted', width: 95, align: 'center' },
          { key: 'approved', label: 'Approved', width: 95, align: 'center' },
          { key: 'achieved', label: 'Approved CPL', width: 110, align: 'center', render: w => <b>{num(w.achieved)}</b> },
          { key: 'pct', label: 'Achieved', width: 90, align: 'center', render: w => (w.target ? `${pctOf(w)}%` : '') },
          { key: 'status', label: 'Status', width: 110, align: 'center', render: w => (w.from > businessToday() ? '' : <StatusChip status={w.status} />) },
        ]} />
        <StatusNote />
      </>}
    </div>
  )
}
