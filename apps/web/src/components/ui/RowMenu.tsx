'use client'

// Row actions on right-click (user, 2026-12-17): lists keep no Edit, Delete or Deactivate buttons on the row;
// a right-click on the row opens them here. Portalled to the body so it sits above any popup it is opened from.

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { P } from '@/lib/palette'

export type RowAction = { label: string; onClick: () => void; tone?: 'danger' | 'warn' | 'ok'; disabled?: boolean; title?: string } | null | false
type At<T> = { x: number; y: number; row: T }

/** The open menu's place and row; `open` goes on the row's onContextMenu. */
export function useRowMenu<T>() {
  const [menu, setMenu] = useState<At<T> | null>(null)
  const open = (e: React.MouseEvent, row: T) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, row }) }
  return { menu, open, close: () => setMenu(null) }
}

const TONE = { danger: '#DC2626', warn: '#D97706', ok: '#16A34A' }
export const ROW_HINT = 'Right-click for actions'

export function RowMenu({ at, actions, onClose }: { at: { x: number; y: number }; actions: RowAction[]; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    window.addEventListener('scroll', onClose, true)
    return () => { window.removeEventListener('keydown', k); window.removeEventListener('scroll', onClose, true) }
  }, [onClose])
  const list = actions.filter((a): a is Exclude<RowAction, null | false> => !!a)
  if (!list.length) return null
  // Kept on screen near the right and bottom edges
  const left = Math.min(at.x, window.innerWidth - 196), top = Math.min(at.y, window.innerHeight - list.length * 36 - 16)
  return createPortal(
    <>
      <div style={{ position: 'fixed', inset: 0, zIndex: 3000 }} onClick={onClose} onContextMenu={e => { e.preventDefault(); onClose() }} />
      <div role="menu" style={{ position: 'fixed', left, top, zIndex: 3001, minWidth: 180, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 10, boxShadow: '0 12px 32px rgba(15,23,42,0.18)', padding: 4, fontFamily: "'Aptos', sans-serif" }}>
        {list.map((a, i) => (
          <button key={i} type="button" role="menuitem" disabled={a.disabled} title={a.title}
            onClick={() => { onClose(); a.onClick() }}
            onMouseEnter={e => { if (!a.disabled) e.currentTarget.style.background = a.tone === 'danger' ? '#FEF2F2' : '#F1F5F9' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
            style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', border: 0, borderRadius: 7, background: 'transparent', fontSize: 13, fontWeight: 700, fontFamily: 'inherit',
              color: a.disabled ? '#CBD5E1' : a.tone ? TONE[a.tone] : P.navy, cursor: a.disabled ? 'not-allowed' : 'pointer' }}>
            {a.label}
          </button>
        ))}
      </div>
    </>,
    document.body,
  )
}
