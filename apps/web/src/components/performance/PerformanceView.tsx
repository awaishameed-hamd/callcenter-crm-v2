'use client'

// One agent's performance for a month (user, 2026-12-18): approved CPL against the target on their profile, for the
// day, week, month, 15 days or a custom range. The agent sees it as Performance; management opens it from the team list.

import { useCallback, useEffect, useState } from 'react'
import { XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ComposedChart, BarChart, Area, Bar, Line } from 'recharts'
import { apiGet, errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import { businessToday } from '@/lib/format'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import DateInput from '@/components/ui/DateInput'
import { PrimaryButton, SecondaryButton, CARD_LABEL, CARD_VALUE, CARD_NOTE } from '@/components/ui/PageChrome'
import { Modal, inputCls, labelStyle } from '@/components/admin/userFormUi'
import DataTable from '@/components/ui/DataTable'
import MoodCat from './MoodCat'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { ALL_APPROVED, ALL_REJECTED, SalesLink, salesUrl } from '@/lib/drill'

export const F = "'Aptos', sans-serif"
export type Status = 'EXCELLENT' | 'GOOD' | 'MODERATE' | 'POOR' | 'STARTED' | 'OFF' | 'NONE'
export interface Period {
  key: string; from: string; to: string; status: Status
  submitted: number; approved: number; pending: number; rejected: number; cpl: number; cpa: number
  achieved: number; target: number; workingDays: number; daysBegun: number; daysLeft: number
  due: number; pct: number   // what should be done by now, and how much of it is
}
export interface AgentRow {
  agent: { id: string; userCode: string; name: string; department: string | null; agentType: string | null }
  periods: Period[]
}
interface Detail extends AgentRow {
  cpaToCpl: number; weeks: Period[]
  days: Point[]; hours: Point[] | null   // hours: only when one day is on screen
}
/** A day or an hour on the charts; `over`: it has begun. */
interface Point { at: string; achieved: number; target: number; working: boolean; over: boolean }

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
/** 7.8 reads 7 to 8: nobody makes part of a sale (user, 2026-12-19). */
const about = (v: number) => (v > 1 && !Number.isInteger(v) ? `${Math.floor(v)} to ${Math.ceil(v)}` : `${Math.ceil(v)}`)
/** The words after the figure that is due; none when it is the whole target (a day, or a period that is over). */
const dueWord = (p: Period) => (!p.due || p.due === p.target ? '' : p.status === 'STARTED' ? ' due today' : ' due by now')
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

/**
 * The fill's colour moves with the performance (user, 2026-12-19): red far behind, through coral and amber, to lime on
 * pace and green when ahead. The stops are the statuses' own limits, so it always agrees with the chip.
 */
const TONES: [number, string][] = [[0, '#E5383B'], [0.4, '#FF6F61'], [0.7, '#FF9A3C'], [0.89, '#F7C325'], [0.9, '#8CC63F'], [1.1, '#12B39A']]
export function tone(p: Period): string {
  if (p.status === 'STARTED') return '#5B8DEF'   // not judged yet
  const pace = p.status === 'EXCELLENT' ? 1.1 : Math.min(1.1, p.pct / 100)
  const i = Math.max(1, TONES.findIndex(([at]) => at >= pace)), [a, from] = TONES[i - 1], [b, to] = TONES[i]
  return `color-mix(in srgb, ${to} ${Math.round(((pace - a) / (b - a)) * 100)}%, ${from})`
}
const toneTrack = (p: Period) => (p.target ? `color-mix(in srgb, ${tone(p)} 16%, #fff)` : '#E9EDF2')

export function Progress({ p, height = 7 }: { p: Period; height?: number }) {
  return (
    <div style={{ height, borderRadius: 99, background: toneTrack(p), overflow: 'hidden' }}>
      <div style={{ width: `${Math.min(100, p.pct)}%`, height: '100%', borderRadius: 99, background: tone(p), transition: 'width .4s, background .4s' }} />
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
const axis = { tick: { fill: P.textLabel, fontSize: 9 }, axisLine: false, tickLine: false }
const scale = { ...axis, allowDecimals: false, domain: [0, (max: number) => Math.max(4, Math.ceil(max / 4) * 4)] as [number, (max: number) => number] }
const tipBox = { background: '#fff', border: `1px solid ${P.border}`, borderRadius: 6, fontSize: 11, color: P.navy }
/** A point's name on hover: an hour as it is, a day as Mon, 14 Dec. */
const fullDay = (at: string) => (at.includes('-') ? day(at, { weekday: 'short', day: 'numeric', month: 'short' }) : at)
const tip = {
  contentStyle: tipBox,
  labelStyle: { color: P.textLabel, fontWeight: 600 },
  itemStyle: { color: P.slate },
  labelFormatter: (l: unknown) => fullDay(String(l)),
  formatter: (v: unknown) => num(Number(v)),
}

// A day's bar fills a pale track as tall as its target (user, 2026-12-19); the marks match the statuses' 70%
const BAR = { met: '#12B39A', close: '#FFB938', low: '#FF7A6B', today: '#5B8DEF', track: '#E6ECF3', ahead: '#F3F6F9' }
type BarPoint = Point & { top: number; fill: string }
function DayBar({ x = 0, y = 0, width = 0, height = 0, payload, numbers }: { x?: number; y?: number; width?: number; height?: number; payload?: BarPoint; numbers: boolean }) {
  if (!payload || !payload.top) return null
  const { achieved, target, top, fill, over } = payload, base = y + height, unit = height / top, r = Math.min(width / 2, 7)
  const done = Math.max(achieved * unit, 4)   // a day without sales still shows a dot
  return (
    <g>
      {target > 0 && <rect x={x} y={base - target * unit} width={width} height={target * unit} rx={r} fill={over ? BAR.track : BAR.ahead} />}
      {over && <rect x={x} y={base - done} width={width} height={done} rx={r} fill={fill} />}
      {over && target > 0 && achieved > target && <rect x={x} y={base - target * unit - 1} width={width} height={2} fill="#fff" />}
      {over && numbers && <text x={x + width / 2} y={y - 5} textAnchor="middle" fontSize={10} fontWeight={700} fill={P.navy}>{num(achieved)}</text>}
    </g>
  )
}
function BarTip({ active, payload }: { active?: boolean; payload?: { payload: BarPoint }[] }) {
  const b = active && payload?.[0]?.payload
  if (!b) return null
  return (
    <div style={{ ...tipBox, padding: '7px 10px', lineHeight: 1.6 }}>
      <div style={{ color: P.textLabel, fontWeight: 600 }}>{fullDay(b.at)}</div>
      {b.over && <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}><Dot color={b.fill} />Approved CPL <b>{num(b.achieved)}</b></div>}
      {b.target > 0 && <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}><Dot color={BAR.track} />Target <b>{num(b.target)}</b></div>}
    </div>
  )
}
const Dot = ({ color }: { color: string }) => <span style={{ width: 8, height: 8, borderRadius: 99, background: color, flexShrink: 0 }} />

function Ring({ p }: { p: Period }) {
  const r = 52, len = 2 * Math.PI * r, pct = p.pct, word = p.target && dueWord(p) ? `of${dueWord(p)}` : 'of target'
  return (
    <div style={{ position: 'relative', width: 132, height: 132, flexShrink: 0 }}>
      <svg viewBox="0 0 132 132" width={132} height={132} role="img" aria-label={`${pct}% ${word}`}>
        <circle cx={66} cy={66} r={r} fill="none" strokeWidth={12} style={{ stroke: toneTrack(p) }} />
        {pct > 0 && <circle cx={66} cy={66} r={r} fill="none" strokeWidth={12} strokeLinecap="round" strokeDasharray={`${len * Math.min(1, pct / 100)} ${len}`} transform="rotate(-90 66 66)" style={{ stroke: tone(p), transition: 'stroke-dasharray .6s' }} />}
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <span style={{ fontSize: 26, fontWeight: 700, color: P.navy, lineHeight: 1 }}>{pct}%</span>
        <span style={{ fontSize: 10.5, color: P.textMuted, marginTop: 3 }}>{word}</span>
      </div>
    </div>
  )
}

export const StatusNote = () => (
  <p style={{ margin: '10px 2px 0', fontSize: 11.5, color: P.textMuted, lineHeight: 1.6 }}>
    The percent and the status compare approved CPL with what is due by now, not with the full target. Nothing is judged before one full shift is over. Excellent: target met, or 110% and over. Good: 90% and over. Moderate: 70% and over. Poor: under 70%.
  </p>
)

export default function PerformanceView({ agentId, start, onBack }: { agentId?: string; start?: View; onBack?: () => void }) {
  const [view, setView] = useState<View>(start ?? { key: 'month' })
  const { user } = useAuth(), router = useRouter()
  // The sales behind a figure: this person's, submitted in these days, as the figures count them
  const sales = (from: string, to: string, status = '') => salesUrl(user, { dateFrom: from, dateTo: to, agentId: agentId ?? user?.id, status })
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
  const gap = m ? m.achieved - m.due : 0
  const left = m ? m.target - m.achieved : 0

  // The charts cover the chosen pill (user, 2026-12-19): its days, or the hours when it is one day
  const byHour = !!m && m.from === m.to, aimed = !!m && m.target > 0, stretch = !m ? '' : m.key === 'custom' ? span(m) : PILLS[m.key]
  const points = !d || !m ? [] : byHour ? d.hours ?? [] : d.days.filter(x => x.at >= m.from && x.at <= m.to)
  let total = 0, goal = 0
  const running = points.map(x => { total += x.achieved; goal += x.target; return { at: x.at, total: x.over ? total : null, goal } })
  const colour = (x: Point) => (byHour || !aimed || x.achieved >= x.target ? BAR.met : x.at === businessToday() ? BAR.today : x.achieved >= x.target * 0.7 ? BAR.close : BAR.low)
  const bars: BarPoint[] = points.filter(x => x.working || x.achieved > 0).map(x => ({ ...x, target: byHour ? 0 : x.target, top: Math.max(x.achieved, byHour ? 0 : x.target), fill: colour(x) }))
  const targets = bars.map(x => x.target).filter(Boolean), low = Math.min(...targets), high = Math.max(...targets)
  const tick = (v: unknown) => { const at = String(v); return byHour ? at : m?.key === 'week' ? day(at, { weekday: 'short', day: 'numeric' }) : m?.key === 'custom' ? day(at) : String(Number(at.slice(8))) }

  return (
    <div style={{ background: P.bgMain, minHeight: '100vh', padding: '0 18px 18px', boxSizing: 'border-box', fontFamily: F }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: 52, marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 26, color: P.teal, fontFamily: "'Faster One', cursive", textTransform: 'uppercase', letterSpacing: '0.01em', lineHeight: 1.15 }}>Performance</div>
          {onBack && d && <span style={{ fontSize: 14, color: P.slate }}><b style={{ color: P.navy }}>{d.agent.name}</b>{d.agent.department ? `, ${d.agent.department}` : ''}</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {onBack && <button type="button" onClick={onBack} style={{ padding: '8px 14px', borderRadius: 8, border: `1px solid ${P.border}`, background: '#fff', color: P.navy, fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: F }}>Back</button>}
          <PeriodPills view={view} onChange={setView} />
        </div>
      </div>

      {error && <div style={{ background: '#FEE2E2', border: '1px solid #FCA5A5', borderRadius: 6, padding: '8px 12px', fontSize: 12, color: '#991B1B', marginBottom: 10 }}>{error}</div>}
      {!d && !error && <div className="animate-pulse" style={{ height: 180, borderRadius: 8, background: '#fff' }} />}

      {d && m && <>
        <div className="grid grid-cols-1 lg:grid-cols-[1.7fr_1fr]" style={{ gap: 10, marginBottom: 10 }}>
          <div style={{ ...card, display: 'flex', alignItems: 'center', gap: 22, padding: '8px 20px', flexWrap: 'wrap' }}>
            {/* The mood follows the chosen pill: fine today can still be poor for the month */}
            <MoodCat p={m} />
            <Ring p={m} />
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}><StatusChip status={m.status} /><span style={{ fontSize: 12, color: P.textMuted }}>{PILLS[m.key]}, {span(m)}</span></div>
              <div style={{ marginTop: 8, fontSize: 30, fontWeight: 700, color: P.navy, lineHeight: 1.1 }}>
                {num(m.achieved)} <span style={{ fontSize: 15, fontWeight: 500, color: P.textMuted }}>{m.due ? `of ${num(m.due)} CPL${dueWord(m)}` : 'CPL'}</span>
              </div>
              <div style={{ marginTop: 8, fontSize: 13, color: P.slate, lineHeight: 1.7 }}>
                {m.status === 'NONE' ? (agentId ? 'No target for these days. Add it on their profile in My Team.' : 'Your target is not set for these days.')
                  : m.status === 'OFF' ? 'No working day here.'
                  : left <= 0 ? `Target met${left < 0 ? `, ${num(-left)} CPL over` : ''}.`
                  : m.daysLeft > 0 ? <>
                      <div>{m.status === 'STARTED' ? 'Just started. The status comes after the first full shift.'
                        : <><b style={{ color: STATUS[gap < 0 ? 'POOR' : 'EXCELLENT'].ink }}>{gap ? `${num(Math.abs(gap))} CPL ${gap < 0 ? 'behind' : 'ahead'}` : 'On pace'}</b>{gap ? ' of the pace' : ''}.</>}</div>
                      <div>Needs <b style={{ color: P.navy }}>{about(left / m.daysLeft)} CPL{m.daysLeft > 1 ? ' a day' : ''}</b> {m.daysLeft > 1 ? `for the ${m.daysLeft} working days left` : 'on the last day'} to reach {num(m.target)}.</div>
                    </>
                  : <>Finished <b style={{ color: STATUS.POOR.ink }}>{num(left)} CPL short</b> of the target.</>}
              </div>
              <div style={{ marginTop: 6, fontSize: 11.5, color: P.textMuted }}>
                {m.workingDays > 1 && `${m.daysBegun} of ${m.workingDays} working days so far. `}{m.target > 0 && `Full target ${num(m.target)} CPL. `}1 CPA counts as {num(d.cpaToCpl)} CPL{m.cpa ? `: ${m.cpl} CPL and ${m.cpa} CPA approved` : ''}.
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2" style={{ gap: 10 }}>
            {([['Submitted', m.submitted, P.navy, P.fillNavy, ''], ['Approved', m.approved, P.teal, P.fillTeal, ALL_APPROVED], ['Pending', m.pending, '#B27A08', P.fillGold, 'PENDING'], ['Rejected', m.rejected, P.brick, P.fillBrick, ALL_REJECTED]] as const).map(([label, value, ink, fill, status]) => (
              <Link key={label} href={sales(m.from, m.to, status)} title="Open these sales" style={{ display: 'block', background: fill, border: `1px solid ${ink}26`, borderRadius: 8, padding: 14, color: 'inherit', textDecoration: 'none' }}>
                <div style={CARD_LABEL}>{label}</div>
                <div style={{ ...CARD_VALUE, color: ink }}>{value}</div>
                <div style={CARD_NOTE}>{label === 'Submitted' ? (m.key === 'custom' ? span(m) : PILLS[m.key]) : `${m.submitted ? Math.round((value / m.submitted) * 100) : 0}% of submitted`}</div>
              </Link>
            ))}
          </div>
        </div>

        {cards.length > 0 && <div className="grid grid-cols-2 xl:grid-cols-4" style={{ gap: 10, marginBottom: 10 }}>
          {cards.map(p => (
            <div key={p.key} onClick={() => setView({ key: p.key })} title={`Show ${PILLS[p.key]}`} style={{ ...card, cursor: 'pointer' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 20, flexWrap: 'wrap' }}>
                <span style={cardTitle}>{PILLS[p.key]}</span><StatusChip status={p.status} />
              </div>
              <div style={{ margin: '10px 0 8px', fontSize: 22, fontWeight: 700, color: P.navy, lineHeight: 1 }}>
                {num(p.achieved)}{p.due > 0 && <span style={{ fontSize: 13, fontWeight: 500, color: P.textMuted }}> / {num(p.due)} CPL{dueWord(p)}</span>}
              </div>
              <Progress p={p} />
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 6, fontSize: 11, color: P.textMuted }}>
                <span>{span(p)}</span><b style={{ color: P.navy }}>{p.due ? `${p.pct}%` : ''}</b>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 2, fontSize: 11, color: P.textMuted }}>
                <span>{p.key === 'day' ? (p.workingDays ? "Today's shift" : 'Day off') : `${p.daysBegun} of ${p.workingDays} working days`}</span><span>{p.target ? `Full target ${num(p.target)}` : ''}</span>
              </div>
            </div>
          ))}
        </div>}

        <div className="grid grid-cols-1 lg:grid-cols-2" style={{ gap: 10, marginBottom: 10 }}>
          <div style={card}>
            <div style={{ ...cardTitle, marginBottom: 8 }}>Expected and Actual CPL, {stretch}</div>
            <ResponsiveContainer width="100%" height={200}>
              <ComposedChart data={running} margin={{ top: 6, right: 8, left: -22, bottom: 0 }} style={{ cursor: 'pointer' }}
                onClick={(s: any) => { const at = s?.activeLabel; if (at) router.push(sales(m.from, byHour ? m.to : String(at), ALL_APPROVED)) }}>
                <CartesianGrid strokeDasharray="3 3" stroke={P.gridLine} vertical={false} />
                <XAxis dataKey="at" tickFormatter={tick} {...axis} />
                <YAxis {...scale} />
                <Tooltip {...tip} />
                <Legend wrapperStyle={{ fontSize: 10, color: P.textLabel, paddingTop: 2 }} iconSize={8} />
                {/* No animation: while changing pills it kept showing the last period's shape */}
                <Area isAnimationActive={false} dataKey="total" name="Actual" stroke={P.teal} strokeWidth={3} fill={P.teal} fillOpacity={0.12} dot={points.filter(x => x.over).length === 1} activeDot={{ r: 4 }} />
                {aimed && <Line isAnimationActive={false} dataKey="goal" name="Expected" stroke={P.gold} strokeDasharray="5 4" strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} />}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div style={card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px 10px', marginBottom: 8, flexWrap: 'wrap' }}>
              <span style={cardTitle}>Approved CPL by {byHour ? 'Hour' : 'Day'}, {stretch}</span>
              {targets.length > 0 && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontSize: 11, color: P.textMuted, whiteSpace: 'nowrap' }}>
                {([['Met', BAR.met], ['Close', BAR.close], ['Low', BAR.low], ...(bars.some(b => b.fill === BAR.today) ? [['Today', BAR.today]] : [])]).map(([label, color]) => <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Dot color={color} />{label}</span>)}
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Dot color="#CBD5E1" />Daily target <b style={{ color: P.navy }}>{low === high ? low : `${low} to ${high}`}</b></span>
              </span>}
            </div>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={bars} margin={{ top: 16, right: 8, left: -22, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={P.gridLine} vertical={false} />
                <XAxis dataKey="at" tickFormatter={tick} {...axis} />
                <YAxis {...scale} />
                <Tooltip content={<BarTip />} cursor={{ fill: '#F4F7FA' }} />
                <Bar dataKey="top" maxBarSize={byHour || m.key === 'week' ? 34 : 18} isAnimationActive={false} shape={<DayBar numbers={bars.length <= 24} />} style={{ cursor: 'pointer' }}
                  onClick={(b: any) => { const at = byHour ? m.from : b?.payload?.at ?? b?.at; if (at) router.push(sales(at, at, ALL_APPROVED)) }} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <DataTable<Period> id="performance-weeks" rows={d.weeks} rowKey={w => w.key} minWidth={980} columns={[
          { key: 'n', label: '#', width: 44, resizable: false, render: (_, i) => i + 1 },
          { key: 'label', label: 'Week', width: 170, render: (w, i) => <><b style={{ color: P.navy }}>Week {i + 1}</b><span style={{ color: P.textMuted }}>, {span(w)}</span></> },
          { key: 'workingDays', label: 'Working Days', width: 110, align: 'center' },
          { key: 'target', label: 'Target CPL', width: 100, align: 'center', render: w => num(w.target) },
          { key: 'due', label: 'Due by Now', width: 100, align: 'center', render: w => num(w.due) },
          { key: 'submitted', label: 'Submitted', width: 95, align: 'center', render: w => <SalesLink n={w.submitted} href={sales(w.from, w.to)} /> },
          { key: 'approved', label: 'Approved', width: 95, align: 'center', render: w => <SalesLink n={w.approved} href={sales(w.from, w.to, ALL_APPROVED)} /> },
          { key: 'achieved', label: 'Approved CPL', width: 110, align: 'center', render: w => <b>{num(w.achieved)}</b> },
          { key: 'pct', label: 'Achieved', width: 90, align: 'center', render: w => (w.due ? `${w.pct}%` : '') },
          { key: 'status', label: 'Status', width: 110, align: 'center', render: w => (w.from > businessToday() ? '' : <StatusChip status={w.status} />) },
        ]} />
        <StatusNote />
      </>}
    </div>
  )
}
