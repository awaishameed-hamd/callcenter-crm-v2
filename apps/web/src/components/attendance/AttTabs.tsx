'use client'

// The tabs beside an attendance page's title (Attendance Approval's Attendance / Leave Approvals).
// The settings that lived in CRM Management are extra tabs here, for the admin only (user, 2026-12-14).

import { HeadPills } from '@/components/ui/PageChrome'

export default function AttTabs<K extends string>({ tabs, value, onChange }: { tabs: { key: K; label: string }[]; value: K; onChange: (key: K) => void }) {
  if (tabs.length < 2) return null
  return <HeadPills value={value} onChange={onChange} options={tabs.map(m => [m.key, m.label] as const)} />
}
