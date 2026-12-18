'use client'

// The CRM's dialog frame and its delete confirmation: the red popup first made for deleting a sale.
// Every delete in the CRM uses DeleteConfirm (user, 2026-12-14).

import { useState } from 'react'
import { errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import { FONT, BEBAS, CRISP, RAJDHANI, ETHNO, withAlpha } from '@/components/sales/saleUi'

export const dialogBtn = (bg: string, color = '#fff', border?: string): React.CSSProperties => ({
  padding: '6px 13px', borderRadius: 8, border: border ? `1px solid ${border}` : 0, background: bg, color, cursor: 'pointer', whiteSpace: 'nowrap',
  fontFamily: RAJDHANI, fontSize: 12.5, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase',
})
const RED_BTN = 'linear-gradient(135deg, #DC2626 0%, #B91C1C 100%)'
const GREEN_BTN = 'linear-gradient(135deg, #16A34A 0%, #15803D 100%)'

/** Slim header whose colour fades out to the right, as the Approvals dialogs. */
export function DialogHead({ color, eyebrow, title, sub, onClose, right }: { color: string; eyebrow: string; title: string; sub: string; onClose: () => void; right?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', padding: '11px 20px', color: '#fff', flexShrink: 0,
      background: `linear-gradient(90deg, ${color} 0%, ${color} 30%, ${withAlpha(color, 0.78)} 55%, ${withAlpha(color, 0.45)} 78%, ${withAlpha(color, 0.18)} 100%)` }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ margin: 0, fontFamily: ETHNO, fontWeight: 300, fontSize: 10, letterSpacing: '0.05em', opacity: 0.9 }}>{eyebrow}</p>
        <p style={{ margin: '3px 0 0', display: 'flex', alignItems: 'baseline', gap: 10, minWidth: 0 }}>
          <span style={{ fontFamily: BEBAS, ...CRISP, fontSize: 22, letterSpacing: '0.05em', lineHeight: 1.05 }}>{title}</span>
          <span style={{ fontSize: 12, opacity: 0.9, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sub}</span>
        </p>
      </div>
      {right && <div style={{ flexShrink: 0, marginRight: 12 }}>{right}</div>}
      <button type="button" onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: P.navy, fontSize: 20, fontWeight: 700, lineHeight: 1 }}>×</button>
    </div>
  )
}

export function DialogShell({ width, children }: { width: number; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45" style={{ backdropFilter: 'blur(2px)' }}>
      <div style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: width, maxHeight: 'calc(100vh - 32px)', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 30px 60px -20px rgba(19,46,87,0.45)', fontFamily: FONT }}>
        {children}
      </div>
    </div>
  )
}

/** Red delete confirmation. onConfirm does the delete and closes it; its error shows in the popup. `green` is the same popup for an approval. */
export function DeleteConfirm({ eyebrow, title, name, confirmLabel, onConfirm, onClose, children, green = false, busyLabel = 'Deleting', disabled = false }: {
  eyebrow: string; title: string; name: string; confirmLabel: string; green?: boolean; busyLabel?: string; disabled?: boolean
  onConfirm: () => Promise<void>; onClose: () => void; children: React.ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function go() {
    setBusy(true); setError('')
    try { await onConfirm() }
    catch (e) { setError(errMsg(e, 'It did not go through. Try again.')) }
    finally { setBusy(false) }
  }
  return (
    <DialogShell width={440}>
      <DialogHead color={green ? '#15803D' : '#DC2626'} eyebrow={eyebrow} title={title} sub={name} onClose={onClose} />
      <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {error && <div style={{ padding: '9px 12px', borderRadius: 8, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', fontSize: 12.5, fontWeight: 600 }}>{error}</div>}
        <div style={{ fontSize: 13, color: P.slate, lineHeight: 1.55 }}>{children}</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', P.navy, P.border)}>Cancel</button>
          <button type="button" onClick={go} disabled={busy || disabled} style={{ ...dialogBtn(green ? GREEN_BTN : RED_BTN), opacity: busy || disabled ? 0.6 : 1 }}>{busy ? busyLabel : confirmLabel}</button>
        </div>
      </div>
    </DialogShell>
  )
}
