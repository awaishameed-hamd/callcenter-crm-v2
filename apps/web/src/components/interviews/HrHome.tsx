'use client'

// Interviews > Home: the front page. Photo banner with the section pills, shortcut tiles grouped by colour (the one place
// that books an interview or takes a walk-in), and today's interviews and who is waiting, all clickable.

import { useState } from 'react'
import { P } from '@/lib/palette'
import { BackButton } from '@/components/ui/PageChrome'
import DataTable from '@/components/ui/DataTable'
import { Hero } from '@/components/accounting/scenes'
import { Svg } from '@/components/sales/saleUi'
import { FONT, IC, LANES, lanesOf, Box, Empty, StatusPill, fmtTime, type Lane, type InterviewRow } from './shared'
import type { Dash } from './InterviewsDashboard'

export type HrScreen = 'home' | 'list' | 'dashboard' | 'forms'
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
]

const SHORTCUTS: [string, string, keyof typeof TONES, Go][] = [
  ['Schedule interview', IC.calendar, 'teal', { create: 'schedule' }], ['Walk-in', IC.walk, 'teal', { create: 'walkin' }],
  ['Today', IC.clock, 'teal', { lane: 'today' }], ['Waiting now', IC.user, 'teal', { lane: 'waiting' }],
  ['Upcoming', IC.calendar, 'navy', { lane: 'upcoming' }], ['No-shows', IC.x, 'navy', { lane: 'no_show' }], ['Cancelled', IC.x, 'navy', { lane: 'cancelled' }],
  ['To decide', IC.star, 'gold', { lane: 'decide' }], ['Selected', IC.check, 'gold', { lane: 'selected' }], ['Add to My Team', IC.plus, 'gold', { lane: 'to_add' }], ['On hold', IC.pause, 'gold', { lane: 'on_hold' }], ['Rejected', IC.x, 'gold', { lane: 'rejected' }],
  ['Dashboard', IC.chart, 'purple', { screen: 'dashboard' }], ['Interview form', IC.form, 'purple', { screen: 'forms' }], ['All interviews', IC.list, 'purple', { lane: 'all' }],
]

const daysSince = (d: string) => Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000)

/** A short list (today, waiting): one row per interview, See all opens the full list. */
function ListCard({ title, rows, empty, onAll, onOpen, last }: {
  title: string; rows: InterviewRow[] | null; empty: string; onAll: () => void; onOpen: (id: string) => void; last: { label: string; render: (r: InterviewRow) => React.ReactNode }
}) {
  return (
    <Box title={title} onAll={onAll}>
      {!rows?.length ? <Empty>{rows ? empty : 'Loading...'}</Empty> : (
        <DataTable<InterviewRow> rows={rows.slice(0, 8)} rowKey={r => r.id} onRowClick={r => onOpen(r.id)} containerStyle={{ borderRadius: 8 }}
          columns={[
            { key: 'n', label: '#', width: 40, resizable: false, render: (_, i) => i + 1 },
            { key: 'name', label: 'Candidate', width: 170, resizable: false, render: r => <b title={r.candidate.fullName}>{r.candidate.fullName}</b> },
            { key: 'position', label: 'Position', width: 150, resizable: false },
            { key: 'last', width: 150, align: 'center', resizable: false, ...last },
          ]} />
      )}
    </Box>
  )
}

export default function HrHome({ dash, today, waiting, go, onOpen }: {
  dash: Dash | null; today: InterviewRow[] | null; waiting: InterviewRow[] | null
  go: (g: Go) => void; onOpen: (id: string) => void
}) {
  const [hover, setHover] = useState<string | null>(null)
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
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', maxWidth: 680 }}>
          {SECTIONS.map(s => (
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

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: 12, alignItems: 'start' }}>
        <ListCard title="Today" rows={today} empty="No interviews today." onAll={() => go({ lane: 'today' })} onOpen={onOpen}
          last={{ label: 'Time', render: r => <>{fmtTime(r.scheduledAt ?? r.createdAt)} <StatusPill s={r.status} /></> }} />
        <ListCard title="Waiting now" rows={waiting} empty={`Nobody waiting. Candidates waiting over ${dash?.autoRejectDays ?? 15} days are rejected automatically.`} onAll={() => go({ lane: 'waiting' })} onOpen={onOpen}
          last={{ label: 'Waiting', render: r => { const d = daysSince(r.arrivedAt ?? r.createdAt); return <b style={{ color: d >= 10 ? '#DC2626' : '#B7791F' }}>{d} day{d === 1 ? '' : 's'}</b> } }} />
      </div>
    </div>
  )
}
