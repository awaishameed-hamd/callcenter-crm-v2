// The performance mascot (user's own cat pictures, 2026-12-18): one look at the cat says how the chosen period is going.
// The user's own five carry the everyday moods; smashed, nosales, shift, asleep and notarget, made from the same cat, are for special cases.

import type { Period } from './PerformanceView'

const MOOD = {
  smashed:   { text: 'Champion',             ink: '#9A4A1E', fill: '#FFF1CC', happy: true },
  crushing:  { text: 'Crushing it',          ink: '#9A4A1E', fill: '#FCEECF', happy: true },
  ontrack:   { text: 'On track',             ink: '#1B5E45', fill: '#E3F4EC', happy: true },
  attention: { text: 'Needs attention',      ink: '#5B2A86', fill: '#E7E3F8', happy: false },
  risk:      { text: 'At risk',              ink: '#B93A2B', fill: '#FFEBCC', happy: false },
  behind:    { text: 'Falling behind',       ink: '#A83244', fill: '#FFE1E2', happy: false },
  nosales:   { text: 'Nothing approved yet', ink: '#3E5878', fill: '#E4EBF5', happy: false },
  shift:     { text: 'Shift is on',          ink: '#0E6A79', fill: '#DDF1F4', happy: true },
  asleep:    { text: 'Day off',              ink: '#4B5BB5', fill: '#E6EAFB', happy: false },
  notarget:  { text: 'No target yet',        ink: '#475569', fill: '#EEF2F6', happy: false },
}

function moodOf(p: Period): keyof typeof MOOD {
  switch (p.status) {
    case 'NONE':      return 'notarget'
    case 'OFF':       return 'asleep'
    case 'STARTED':   return 'shift'
    case 'EXCELLENT': return p.achieved >= p.target * 1.5 ? 'smashed' : 'crushing'
    case 'GOOD':      return 'ontrack'
    case 'MODERATE':  return 'attention'
    case 'POOR':      return !p.achieved ? 'nosales' : p.achieved >= p.expected / 2 ? 'risk' : 'behind'
  }
}

export default function MoodCat({ p }: { p: Period }) {
  const key = moodOf(p), m = MOOD[key]
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, alignSelf: 'stretch', justifyContent: 'center', width: 178, boxSizing: 'border-box', padding: '8px 10px 10px', borderRadius: 8, background: m.fill, transition: 'background .3s' }}>
      <style>{`
        @keyframes mvHop { 0%, 100% { transform: translateY(0) } 50% { transform: translateY(-5px) } }
        @keyframes mvIn { from { transform: scale(.9) } }
        .mv-cat { animation: mvIn .3s ease-out } .mv-cat.happy { animation: mvIn .3s ease-out, mvHop 1.4s .3s ease-in-out infinite }
        @media (prefers-reduced-motion: reduce) { .mv-cat, .mv-cat.happy { animation: none } }
      `}</style>
      <img key={key} src={`/performance/${key}.webp`} alt="" width={140} height={157} className={`mv-cat${m.happy ? ' happy' : ''}`} style={{ display: 'block' }} />
      <span style={{ fontSize: 14, fontWeight: 700, color: m.ink, whiteSpace: 'nowrap' }}>{key === 'crushing' && p.achieved >= p.target ? 'Target smashed' : m.text}</span>
    </div>
  )
}
