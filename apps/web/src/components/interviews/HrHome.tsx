'use client'

// HR > Home (user, 2026-12-23): the front page of the HR module. Interviews is its first part; more HR sections
// (reports and the like) are added to SECTIONS and SHORTCUTS below. Photo banner with the section pills, shortcut
// tiles grouped by colour, this month's figures, and today's interviews and who is waiting, all clickable.

import { useState } from 'react'
import { P } from '@/lib/palette'
import { BackButton } from '@/components/ui/PageChrome'
import { Hero } from '@/components/accounting/scenes'
import { Svg } from '@/components/sales/saleUi'
import { FONT, IC, LANES, lanesOf, StatusPill, fmtTime, type Lane, type InterviewRow } from './shared'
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
  { label: 'HR Dashboard', tone: 'purple', go: { screen: 'dashboard' }, items: [] },
  { label: 'Interview Form', tone: 'brick', go: { screen: 'forms' }, items: [] },
]

const SHORTCUTS: [string, string, keyof typeof TONES, Go][] = [
  ['Schedule interview', IC.calendar, 'teal', { create: 'schedule' }], ['Walk-in', IC.walk, 'teal', { create: 'walkin' }],
  ['Today', IC.clock, 'teal', { lane: 'today' }], ['Waiting now', IC.user, 'teal', { lane: 'waiting' }],
  ['Upcoming', IC.calendar, 'navy', { lane: 'upcoming' }], ['No-shows', IC.x, 'navy', { lane: 'no_show' }], ['Cancelled', IC.x, 'navy', { lane: 'cancelled' }],
  ['To decide', IC.star, 'gold', { lane: 'decide' }], ['Selected', IC.check, 'gold', { lane: 'selected' }], ['On hold', IC.pause, 'gold', { lane: 'on_hold' }], ['Rejected', IC.x, 'gold', { lane: 'rejected' }],
  ['HR dashboard', IC.chart, 'purple', { screen: 'dashboard' }], ['Interview form', IC.form, 'purple', { screen: 'forms' }], ['All interviews', IC.list, 'purple', { lane: 'all' }],
]

const daysSince = (d: string) => Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000)

function Figure({ label, value, note, tone, onClick }: { label: string; value: React.ReactNode; note: string; tone: keyof typeof TONES; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      style={{ textAlign: 'left', background: TONES[tone][1], border: `1px solid ${TONES[tone][0]}40`, borderRadius: 10, padding: '12px 14px', fontFamily: FONT, minWidth: 0, cursor: 'pointer' }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: TONES[tone][0] }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color: P.navy, marginTop: 4, lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 11, fontWeight: 600, color: TONES[tone][0], marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{note}</div>
    </button>
  )
}

/** A short list card (today, waiting): one 33px row per interview, the head opens the full list. */
function ListCard({ title, tone, rows, empty, onAll, onOpen, right }: {
  title: string; tone: keyof typeof TONES; rows: InterviewRow[] | null; empty: string; onAll: () => void; onOpen: (id: string) => void; right: (r: InterviewRow) => React.ReactNode
}) {
  return (
    <section style={{ background: '#fff', border: `1px solid ${P.border}`, borderRadius: 12, overflow: 'hidden', minWidth: 0 }}>
      <button type="button" onClick={onAll} title="Open the full list"
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '0 14px', height: 38, border: 0, background: TONES[tone][0], color: '#fff', cursor: 'pointer', fontFamily: FONT }}>
        <span style={{ fontSize: 13, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase' }}>{title}</span>
        <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 700 }}>See all</span>
      </button>
      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontFamily: FONT }}>
        <tbody>
          {rows === null && <tr><td style={{ height: 66, textAlign: 'center', fontSize: 12.5, color: P.teal }}>Loading...</td></tr>}
          {rows?.length === 0 && <tr><td style={{ height: 66, textAlign: 'center', fontSize: 12.5, color: P.teal }}>{empty}</td></tr>}
          {rows?.slice(0, 8).map((r, i) => (
            <tr key={r.id} onClick={() => onOpen(r.id)} style={{ cursor: 'pointer', background: i % 2 ? '#F7FBFC' : '#fff' }}>
              <td style={{ width: 34, textAlign: 'center', fontSize: 12, color: P.teal, fontWeight: 700 }}>{i + 1}</td>
              <td style={{ fontSize: 12.5, fontWeight: 700, color: P.navy, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.candidate.fullName}</td>
              <td style={{ fontSize: 12.5, color: P.navy, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.position}</td>
              <td style={{ width: 130, textAlign: 'right', paddingRight: 12, whiteSpace: 'nowrap' }}>{right(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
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
  const summary = dash ? `${dash.today} interview${dash.today === 1 ? '' : 's'} today, ${dash.waiting} waiting and ${dash.toDecide} to decide.` : ' '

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

      {/* This month */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 12 }}>
        <Figure label="Booked this month" value={dash?.booked ?? ''} note={dash ? `${dash.walkIns} walk-in` : ''} tone="teal" onClick={() => go({ screen: 'dashboard' })} />
        <Figure label="Interviews held" value={dash?.held ?? ''} note="Completed this month" tone="navy" onClick={() => go({ lane: 'completed' })} />
        <Figure label="Selection rate" value={dash ? `${dash.selectionRate}%` : ''} note={dash ? `${dash.selected} selected` : ''} tone="gold" onClick={() => go({ lane: 'selected' })} />
        <Figure label="No-show rate" value={dash ? `${dash.noShowRate}%` : ''} note={dash ? `${dash.noShows} did not come` : ''} tone="brick" onClick={() => go({ lane: 'no_show' })} />
        <Figure label="Days to decide" value={dash?.daysToDecision ?? ''} note={dash ? `${dash.toDecide} waiting for a result` : ''} tone="purple" onClick={() => go({ lane: 'decide' })} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, alignItems: 'start' }}>
        <ListCard title="Today" tone="teal" rows={today} empty="No interviews today." onAll={() => go({ lane: 'today' })} onOpen={onOpen}
          right={r => <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ fontSize: 12, fontWeight: 700, color: P.navy }}>{fmtTime(r.scheduledAt ?? r.createdAt)}</span><StatusPill s={r.status} /></span>} />
        <ListCard title="Waiting now" tone="gold" rows={waiting} empty={`Nobody waiting. Candidates waiting over ${dash?.autoRejectDays ?? 15} days are rejected automatically.`} onAll={() => go({ lane: 'waiting' })} onOpen={onOpen}
          right={r => { const d = daysSince(r.arrivedAt ?? r.createdAt); return <span style={{ fontSize: 12, fontWeight: 700, color: d >= 10 ? '#DC2626' : '#B7791F' }}>Waiting {d} day{d === 1 ? '' : 's'}</span> }} />
      </div>
    </div>
  )
}
