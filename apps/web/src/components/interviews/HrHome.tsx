'use client'

// Interviews > Home: the front page. Photo banner with the section pills, shortcut tiles grouped by colour (the one place
// that books an interview or takes a walk-in), then two columns of boxes as on Accounting's Home (user, 2026-12-25):
// interviews, who is waiting, candidates by week, what became of them, positions, sources, latest actions. A box has its own
// dates in its heading. The columns fill up without gaps, and no table in them scrolls sideways.

import { useEffect, useState } from 'react'
import { P } from '@/lib/palette'
import { apiGet, errMsg } from '@/lib/api'
import { useKept } from '@/lib/drill'
import { useAuth } from '@/contexts/AuthContext'
import { useAutoRefresh } from '@/hooks/useAutoRefresh'
import { BackButton } from '@/components/ui/PageChrome'
import DataTable, { type Column } from '@/components/ui/DataTable'
import { Hero } from '@/components/accounting/scenes'
import { Svg } from '@/components/sales/saleUi'
import { FONT, IC, LANES, lanesOf, Box, Empty, StatusPill, PeriodFilter, periodRange, fmtDay, fmtTime, relTime, type Lane, type Period, type InterviewRow } from './shared'
import { DaysChart, Outcomes, barStep, type Dash, type Drill, type Group } from './InterviewsDashboard'
import { EVENT } from './InterviewDrawer'

export type HrScreen = 'home' | 'list' | 'dashboard' | 'forms' | 'settings'
type Go = { lane?: Lane; screen?: HrScreen; create?: 'schedule' | 'walkin' }

// Palette tones: [ink, fill]
const TONES = { teal: [P.teal, '#E0F2F4'], navy: [P.navy, '#E3E9F3'], gold: ['#B7791F', '#FBF0D6'], purple: ['#7B2D8E', '#F1E4F5'], brick: [P.brick, '#FBE7DA'] } as const

// The section pills on the banner; a pill with lanes opens them on hover
const SECTIONS: { label: string; tone: keyof typeof TONES; go: Go; items: { label: string; go: Go }[] }[] = [
  { label: "Today's Desk", tone: 'teal', go: { lane: 'today' }, items: lanesOf('desk').map(l => ({ label: LANES[l].label, go: { lane: l } })) },
  { label: 'Scheduled', tone: 'navy', go: { lane: 'upcoming' }, items: lanesOf('scheduled').map(l => ({ label: LANES[l].label, go: { lane: l } })) },
  { label: 'Decisions', tone: 'gold', go: { lane: 'decide' }, items: lanesOf('decisions').map(l => ({ label: LANES[l].label, go: { lane: l } })) },
  { label: 'Dashboard', tone: 'purple', go: { screen: 'dashboard' }, items: [] },
  { label: 'Interview Form', tone: 'brick', go: { screen: 'forms' }, items: [] },
  { label: 'Settings', tone: 'navy', go: { screen: 'settings' }, items: [] },   // Admin only, last as on Payroll
]

const SHORTCUTS: [string, string, keyof typeof TONES, Go][] = [
  ['Schedule interview', IC.calendar, 'teal', { create: 'schedule' }], ['Walk-in', IC.walk, 'teal', { create: 'walkin' }],
  ['Today', IC.clock, 'teal', { lane: 'today' }], ['Waiting now', IC.user, 'teal', { lane: 'waiting' }],
  ['Upcoming', IC.calendar, 'navy', { lane: 'upcoming' }], ['No-shows', IC.x, 'navy', { lane: 'no_show' }], ['Cancelled', IC.x, 'navy', { lane: 'cancelled' }],
  ['To decide', IC.star, 'gold', { lane: 'decide' }], ['Selected', IC.check, 'gold', { lane: 'selected' }], ['Add to My Team', IC.plus, 'gold', { lane: 'to_add' }], ['On hold', IC.pause, 'gold', { lane: 'on_hold' }], ['Rejected', IC.x, 'gold', { lane: 'rejected' }],
  ['Dashboard', IC.chart, 'purple', { screen: 'dashboard' }], ['Interview form', IC.form, 'purple', { screen: 'forms' }], ['All interviews', IC.list, 'purple', { lane: 'all' }],
]

/** The dates of one box, kept in the address under its own letter, with the filter for its heading. `ahead`: a week or month to its last day. */
function useDates(k: string, start: Period, periods: Period[], ahead = false) {
  const [period, setPeriod] = useKept<Period>(`${k}p`, start)
  const [cf, setCf] = useKept(`${k}f`, '')
  const [ct, setCt] = useKept(`${k}t`, '')
  const [from, to] = period === 'custom' ? [cf, ct] : periodRange(period, ahead)
  const filter = <PeriodFilter periods={periods} dim="all" value={period} from={from} to={to} onPick={p => { if (p === 'custom') { setCf(from); setCt(to) } setPeriod(p) }} onFrom={setCf} onTo={setCt} />
  return { period, from, to, filter, key: `${from}|${to}` }
}
const PAST: Period[] = ['today', 'week', 'month', 'last', 'quarter', 'custom']
const COLUMN: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }
const TIGHT = { padding: '6px 8px' }
const daysSince = (d: string) => Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000)

interface List { data: InterviewRow[]; total: number }
const NONE: Partial<Record<Period, string>> = { today: 'No interviews today.', week: 'No interviews this week.', month: 'No interviews this month.' }

/** A short list (interviews, waiting): one row per interview, See all opens the full list. */
function ListCard({ title, action, rows, empty, onAll, onOpen, last }: {
  title: string; action?: React.ReactNode; rows: InterviewRow[] | null; empty: string; onAll: () => void; onOpen: (id: string) => void; last: Column<InterviewRow>[]
}) {
  return (
    <Box title={title} action={action} onAll={onAll}>
      {!rows?.length ? <Empty>{rows ? empty : 'Loading...'}</Empty> : (
        <DataTable<InterviewRow> rows={rows.slice(0, 8)} rowKey={r => r.id} onRowClick={r => onOpen(r.id)} containerStyle={{ borderRadius: 8 }}
          columns={[
            { key: 'n', label: '#', width: 32, resizable: false, render: (_, i) => i + 1 },
            { key: 'name', label: 'Candidate', width: 108, resizable: false, cellStyle: TIGHT, render: r => <b title={r.candidate.fullName}>{r.candidate.fullName}</b> },
            { key: 'position', label: 'Position', width: 96, resizable: false, cellStyle: TIGHT },
            ...last,
          ]} />
      )}
    </Box>
  )
}

/** Where candidates come from, positions: one bar a name, the longest first. */
function Bars({ rows, color, onRow }: { rows: Group[]; color: string; onRow?: (g: Group) => void }) {
  if (!rows.length) return <Empty>No candidates in this period.</Empty>
  return rows.slice(0, 6).map(r => (
    <div key={r.id || 'none'} onClick={onRow && r.id ? () => onRow(r) : undefined} title={r.name} style={{ marginBottom: 7, fontSize: 12, color: P.navy, cursor: onRow && r.id ? 'pointer' : 'default' }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 2, whiteSpace: 'nowrap' }}>
        <span style={{ flex: 1, minWidth: 0, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.name}</span>
        {r.selected > 0 && <span style={{ color: '#15803D', fontWeight: 600 }}>{r.selected} selected</span>}
        <span><b>{r.total}</b> candidate{r.total === 1 ? '' : 's'}</span>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: P.fillTeal }}><div style={{ width: `${(r.total / rows[0].total) * 100}%`, height: '100%', borderRadius: 3, background: color }} /></div>
    </div>
  ))
}

export default function HrHome({ go, onOpen, onDrill, notify }: {
  go: (g: Go) => void; onOpen: (id: string) => void; onDrill: (d: Drill) => void; notify: (m: string, t?: 'success' | 'error') => void
}) {
  const { user } = useAuth()
  const [hover, setHover] = useState<string | null>(null)
  const [dashes, setDashes] = useState<Record<string, Dash>>({})   // by dates: boxes on the same dates share one
  const [waiting, setWaiting] = useState<InterviewRow[] | null>(null)
  const [list, setList] = useState<List | null>(null)
  const shown = useDates('h', 'week', ['today', 'week', 'month', 'custom'], true), { from, to } = shown
  const byWeek = useDates('c', 'quarter', PAST), fate = useDates('o', 'quarter', PAST), roles = useDates('n', 'quarter', PAST), sources = useDates('s', 'quarter', PAST)
  const keys = [...new Set([byWeek, fate, roles, sources].map(x => x.key))]
  const dash = dashes[byWeek.key] ?? Object.values(dashes)[0]   // today's counts and the latest actions are the same in all
  const loadList = async () => {
    // Still booked first, soonest on top; then the others, the latest first
    const [booked, all] = await Promise.all([apiGet<List>('/interviews', { view: 'scheduled', from, to }), apiGet<List>('/interviews', { view: 'all', from, to })])
    setList({ data: [...booked.data, ...all.data.filter(r => r.status !== 'SCHEDULED')], total: all.total })
  }
  const loadDash = async (which: string[]) => {
    const got = await Promise.all(which.map(k => apiGet<Dash>('/interviews/dashboard', { from: k.split('|')[0], to: k.split('|')[1] })))
    setDashes(d => ({ ...d, ...Object.fromEntries(which.map((k, i) => [k, got[i]])) }))
  }
  const loadWaiting = async () => {
    const w = await apiGet<List>('/interviews', { view: 'awaiting' })
    setWaiting([...w.data].sort((a, b) => new Date(a.arrivedAt ?? a.createdAt).getTime() - new Date(b.arrivedAt ?? b.createdAt).getTime()))
  }
  const failed = (e: unknown) => notify(errMsg(e, 'Could not load interviews.'), 'error')
  useEffect(() => { loadList().catch(failed) }, [from, to]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadWaiting().catch(failed) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadDash(keys.filter(k => !dashes[k])).catch(failed) }, [keys.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  useAutoRefresh(() => Promise.all([loadList(), loadWaiting(), loadDash(keys)]))
  /** What a box shows for its dates */
  const of = (x: { key: string }, show: (d: Dash) => React.ReactNode) => (dashes[x.key] ? show(dashes[x.key]) : <Empty>Loading...</Empty>)
  const now = new Date()
  // A line for the time of day (morning 5 to 12, afternoon to 17, evening to 21, then night); the pair alternates by date
  const hr = now.getHours(), slot = hr >= 5 && hr < 12 ? 0 : hr >= 12 && hr < 17 ? 1 : hr >= 17 && hr < 21 ? 2 : 3
  const greeting = [
    ["Good morning! Fresh CVs, fresh faces. Let's find today's best hire.", "Good morning! Coffee first, then let's meet the people who will grow this floor."],
    ['Good afternoon! Keep the line moving, nobody should wait long for an answer.', "Good afternoon! A quick cup of chai, then let's clear the candidates waiting for a decision."],
    ["Good evening! Let's give every candidate seen today a result before we close.", "Good evening! Wrap up today's interviews and line up tomorrow's."],
    ['Working late? Here is the whole desk at a glance, so you can call it a night soon.', "Still up? Tomorrow's interviews are lined up below."],
  ][slot][now.getDate() % 2]
  const summary = dash ? `${dash.today} interview${dash.today === 1 ? '' : 's'} today, ${dash.upcoming} still to come, ${dash.waiting} waiting and ${dash.toDecide} to decide.` : ' '

  return (
    <div className="px-6 pt-4 pb-6" style={{ fontFamily: FONT, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Hero scene="interviews" height={210}>
        <div style={{ display: 'flex', alignItems: 'center', minHeight: 52 }}>
          <h1 style={{ margin: 0, fontFamily: "'Faster One', cursive", fontSize: 26, fontWeight: 400, textTransform: 'uppercase', color: P.teal, lineHeight: 1.15 }}>Interviews</h1>
          <span style={{ marginLeft: 'auto' }}><BackButton clear /></span>
        </div>
        <p style={{ margin: '0', fontSize: 12, fontWeight: 600, color: P.teal }}>{now.toLocaleDateString('en-PK', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
        <p style={{ margin: '6px 0 2px', fontSize: 13.5, fontWeight: 600, color: P.navy }}>{greeting}</p>
        <p style={{ margin: '0 0 16px', fontSize: 12.5, fontWeight: 700, color: P.teal }}>{summary}</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', maxWidth: 780 }}>
          {SECTIONS.filter(s => s.go.screen !== 'settings' || user?.role === 'ADMIN').map(s => (
            <div key={s.label} style={{ position: 'relative', paddingBottom: 8 }} onMouseEnter={() => setHover(s.label)} onMouseLeave={() => setHover(null)}>
              <button type="button" onClick={() => go(s.go)}
                style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 9999, border: 0, background: TONES[s.tone][0], color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: FONT, boxShadow: '0 1px 4px rgba(0,0,0,0.18)' }}>
                {s.label}
                {s.items.length > 0 && <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2} style={{ width: 10, height: 10, opacity: 0.8 }}><path strokeLinecap="round" strokeLinejoin="round" d="M2 4l4 4 4-4" /></svg>}
              </button>
              {hover === s.label && s.items.length > 0 && (
                <div style={{ position: 'absolute', top: '100%', left: '50%', transform: 'translateX(-50%)', zIndex: 50, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 12, boxShadow: '0 12px 30px rgba(0,0,0,0.15)', overflow: 'hidden', minWidth: 170 }}>
                  {s.items.map((it, i) => (
                    <button key={it.label} type="button" onClick={() => { setHover(null); go(it.go) }}
                      style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 16px', border: 0, borderTop: i ? `1px solid ${P.border}` : 0, background: '#fff', fontSize: 12, fontWeight: 700, color: P.navy, cursor: 'pointer', fontFamily: FONT }}
                      onMouseEnter={e => (e.currentTarget.style.background = P.fillTeal)} onMouseLeave={e => (e.currentTarget.style.background = '#fff')}>{it.label}</button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </Hero>

      {/* Shortcuts, grouped by colour: the desk, scheduled, decisions, insight */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: '14px 8px', padding: '2px 0 4px' }}>
        {SHORTCUTS.map(([label, icon, tone, g]) => (
          <button key={label} type="button" onClick={() => go(g)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: 2, fontFamily: FONT }}>
            <span style={{ width: 50, height: 50, borderRadius: 16, background: '#fff', color: TONES[tone][0], display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 2px 8px rgba(19,46,87,0.08)' }}>
              <span style={{ width: 36, height: 36, borderRadius: 11, background: TONES[tone][1], display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Svg d={icon} size={18} /></span>
            </span>
            <span style={{ fontSize: 11, fontWeight: 700, color: P.navy, textAlign: 'center', lineHeight: 1.2 }}>{label}</span>
          </button>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 500px), 1fr))', gap: 12 }}>
        <div style={COLUMN}>
          <ListCard title={`Interviews${list?.total ? `: ${list.total}` : ''}`} rows={list?.data ?? null} empty={NONE[shown.period] ?? 'No interviews on these dates.'} onAll={() => onDrill({ view: 'all', from, to })} onOpen={onOpen}
            action={shown.filter}
            last={[
              { key: 'when', label: 'Date and Time', width: 146, resizable: false, cellStyle: TIGHT, render: r => `${fmtDay(r.scheduledAt ?? r.createdAt)}, ${fmtTime(r.scheduledAt ?? r.createdAt)}` },
              { key: 'status', label: 'Status', width: 88, align: 'center', resizable: false, cellStyle: TIGHT, render: r => <StatusPill s={r.status} /> },
            ]} />
          <Box grow title={`Candidates by ${dashes[byWeek.key] && barStep(dashes[byWeek.key]) === 1 ? 'day' : 'week'}`} action={byWeek.filter} onAll={() => go({ screen: 'dashboard' })}>{of(byWeek, d => <DaysChart fill d={d} onDrill={onDrill} />)}</Box>
          <Box title="Positions" action={roles.filter}>{of(roles, d => <Bars rows={d.byPosition} color={P.gold} onRow={g => onDrill({ view: 'all', search: g.name, from: d.from, to: d.to })} />)}</Box>
        </div>
        <div style={COLUMN}>
          <ListCard title="Waiting now" rows={waiting} empty={`Nobody waiting.${dash?.autoRejectDays ? ` Candidates waiting over ${dash.autoRejectDays} days are rejected automatically.` : ''}`} onAll={() => go({ lane: 'waiting' })} onOpen={onOpen}
            last={[{ key: 'wait', label: 'Waiting', width: 100, align: 'center', resizable: false, render: r => { const d = daysSince(r.arrivedAt ?? r.createdAt); return <b style={{ color: d >= 10 ? '#DC2626' : '#B7791F' }}>{d} day{d === 1 ? '' : 's'}</b> } }]} />
          <Box title="What became of them" action={fate.filter} onAll={() => go({ screen: 'dashboard' })}>{of(fate, d => <Outcomes d={d} onDrill={onDrill} />)}</Box>
          <Box title="Where candidates come from" action={sources.filter}>{of(sources, d => <Bars rows={d.bySource} color={P.teal} />)}</Box>
          <Box grow title="Recent activity">
          {!dash ? <Empty>Loading...</Empty> : !dash.recent.length ? <Empty>Nothing done yet. Schedule an interview or take a walk-in to start.</Empty> : dash.recent.map((e, i) => {
            const ev = EVENT[e.type] ?? EVENT.NOTE, what = e.type === 'COMPLETED' && e.note ? e.note : ev.label
            return (
              <div key={e.id} onClick={() => onOpen(e.interview.id)} title={[e.interview.candidate.fullName, e.interview.position, ev.label, e.note].filter(Boolean).join(', ')}
                style={{ display: 'flex', alignItems: 'center', gap: 8, height: 26, borderTop: i ? `1px solid ${P.border}60` : 0, fontSize: 12, color: P.navy, whiteSpace: 'nowrap', cursor: 'pointer' }}>
                <span style={{ display: 'flex', color: ev.color, flexShrink: 0 }}><Svg d={ev.icon} size={14} /></span>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}><b>{e.interview.candidate.fullName}</b>, {what}</span>
                <span style={{ color: P.teal, fontSize: 11.5 }}>{relTime(e.createdAt)}</span>
              </div>
            )
          })}
          </Box>
        </div>
      </div>
    </div>
  )
}
