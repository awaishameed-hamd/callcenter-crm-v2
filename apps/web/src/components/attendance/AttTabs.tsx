'use client'

// The navy tabs beside an attendance page's title (Attendance Approval's Attendance / Leave Approvals).
// The settings that lived in CRM Management are extra tabs here, for the admin only (user, 2026-12-14).

import { P } from '@/lib/palette'

export default function AttTabs<K extends string>({ tabs, value, onChange }: { tabs: { key: K; label: string }[]; value: K; onChange: (key: K) => void }) {
  if (tabs.length < 2) return null
  return (
    <div style={{ display: 'flex', gap: 2, background: P.navy + '15', borderRadius: 10, padding: 4 }}>
      {tabs.map(m => (
        <button key={m.key} type="button" onClick={() => onChange(m.key)}
          style={{
            padding: '5px 14px', borderRadius: 7, border: 'none', cursor: 'pointer',
            fontSize: 12, fontWeight: 700, fontFamily: '"Aptos", sans-serif',
            background: value === m.key ? P.navy : 'transparent',
            color: value === m.key ? '#fff' : P.navy,
            transition: 'all .15s',
          }}>
          {m.label}
        </button>
      ))}
    </div>
  )
}
