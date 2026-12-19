'use client'

// New Sale, Fronters: the sales fronters have sent that no verifier has taken yet, drawn as the Approvals list.

import { PageTitle } from '@/components/ui/PageChrome'
import { useLayout } from '@/components/layout/AppLayout'
import { stampTime } from '@/lib/format'
import { P } from '@/lib/palette'
import type { Customer } from '@/types'
import type { SaleViewer } from '@/hooks/useSaleViewers'
import { FONT, EyeIcon, VIEWED, VIEWED_BG, VIEWED_BORDER } from './saleUi'

export const FRONTED_COLOR = '#1565C0'

export default function FrontedList({ rows, selectedId, othersOn, onPick, onCollapse }: {
  rows: Customer[]; selectedId?: string; othersOn: (id: string) => SaleViewer[]; onPick: (c: Customer) => void; onCollapse: () => void
}) {
  const { sidebarCollapsed } = useLayout()
  return (
    <div style={{ width: 300, flexShrink: 0, display: 'flex', flexDirection: 'column', background: '#EDF0F3', borderRight: `1px solid ${P.border}` }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 52, flexShrink: 0, padding: sidebarCollapsed ? '0 14px 0 54px' : '0 14px', borderBottom: `1px solid ${P.border}` }}>
        <PageTitle size={18}>Fronters</PageTitle>
        <button type="button" onClick={onCollapse} title="Collapse list" style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: P.iconMuted, padding: 4, borderRadius: 6 }}>
          <svg width={14} height={14} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
        </button>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '8px 10px' }}>
        {rows.length === 0 && <div style={{ padding: 24, textAlign: 'center', color: P.textMuted, fontSize: 12 }}>No sales waiting.</div>}
        {rows.map((c, i) => {
          const isActive = selectedId === c.id, others = othersOn(c.id), taken = others.length > 0
          return (
            <button key={c.id} type="button" onClick={() => onPick(c)} title={taken ? `${others.map(o => o.fullName).join(', ')} ${others.length === 1 ? 'has' : 'have'} this sale open` : undefined}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '4px 6px', border: `1px solid ${isActive ? P.teal : taken ? VIEWED_BORDER : P.border}`, borderRadius: 8, cursor: 'pointer', marginBottom: 4, background: isActive ? '#E8EEF7' : taken ? VIEWED_BG : '#F8FAFC', fontFamily: FONT }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span style={{ flexShrink: 0, minWidth: 16, height: 16, padding: '0 3px', borderRadius: 5, background: '#A5D8DD', color: '#000', fontSize: 9, fontWeight: 900, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#000', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.firstName} {c.lastName}</span>
                <span title="Sent at (PKT)" style={{ fontSize: 10, fontWeight: 600, color: P.slate, flexShrink: 0 }}>{stampTime(c.submittedAtPak)}</span>
                <span title={c.fronter?.displayName} style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, color: '#fff', background: FRONTED_COLOR, flexShrink: 0, maxWidth: 92, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.fronter?.displayName}</span>
              </div>
              {taken && (
                <div style={{ marginTop: 3, marginLeft: 24, display: 'flex', alignItems: 'center', gap: 4, fontSize: 10.5, fontWeight: 700, color: VIEWED, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
                  <EyeIcon />{others.map(o => o.name).join(', ')} {others.length === 1 ? 'is' : 'are'} viewing
                </div>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
