'use client'

import { useEffect, useState } from 'react'
import { fileHref } from '@/lib/storage'
import { P } from '@/lib/palette'
import type { InboxItem } from './inboxShared'

// The WhatsApp receipt beside an Accounting form (user, 2026-12-09): big enough to read, and a click
// opens it full size, closed with the X in its corner (or Esc, or a click outside).

const F = "'Aptos', sans-serif"
type Receipt = Pick<InboxItem, 'kind' | 'fileKey' | 'text'>

/** The WhatsApp receipt among a voucher's files (the worker stores it under accounting-inbox/), so an entry
 *  opened from the General Ledger shows the picture as it does from the WhatsApp screens (user, 2026-12-11). */
export const RECEIPT_PREFIX = 'accounting-inbox/'
export function receiptFrom(files: { filePath: string; mimeType?: string | null }[] = []): Receipt | null {
  const a = files.find(f => f.filePath.startsWith(RECEIPT_PREFIX))
  const kind = a?.mimeType?.startsWith('audio/') || /\.(ogg|mp3|m4a|wav|aac)$/i.test(a?.filePath ?? '') ? 'voice'
    : a?.mimeType === 'application/pdf' || /\.pdf$/i.test(a?.filePath ?? '') ? 'pdf' : 'image'
  return a ? { kind, fileKey: a.filePath, text: null } : null
}

export default function ReceiptThumb({ item, height = 240 }: { item: Receipt; height?: number }) {
  const [big, setBig] = useState(false)
  useEffect(() => {
    if (!big) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setBig(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [big])

  const src = item.fileKey ? fileHref(item.fileKey) : null
  if (item.kind === 'text' || !src) {
    return <div style={{ maxWidth: 380, maxHeight: height, overflow: 'auto', background: '#F1F5F9', borderRadius: 8, padding: 12, fontSize: 13, color: P.navy, whiteSpace: 'pre-wrap', fontFamily: F }}>{item.text}</div>
  }
  if (item.kind === 'voice') {   // a WhatsApp voice note: played here, with what the AI heard
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: 320, alignSelf: 'flex-start', background: '#F1F5F9', border: `1px solid ${P.border}`, borderRadius: 8, padding: 12, fontFamily: F }}>
        <span style={{ fontSize: 11, fontWeight: 800, color: P.navy, letterSpacing: '0.06em' }}>VOICE NOTE</span>
        <audio controls preload="metadata" src={src} style={{ width: '100%' }} />
        {item.text && <span style={{ fontSize: 12, color: '#334155', whiteSpace: 'pre-wrap', maxHeight: height - 90, overflow: 'auto' }}>Heard: {item.text}</span>}
      </div>
    )
  }
  const image = item.kind === 'image'
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 420 }}>
      <button type="button" onClick={() => setBig(true)} title="Open full size"
        style={{ height, padding: 0, border: `1px solid ${P.border}`, borderRadius: 8, background: '#F1F5F9', cursor: 'zoom-in', overflow: 'hidden', alignSelf: 'flex-start' }}>
        {image
          ? <img src={src} alt="Receipt" style={{ height: '100%', width: 'auto', maxWidth: 420, objectFit: 'contain', display: 'block' }} />
          : <span style={{ display: 'grid', placeItems: 'center', height: '100%', width: 180, fontSize: 13, fontWeight: 700, color: '#991B1B', fontFamily: F }}>PDF receipt, click to open</span>}
      </button>
      {item.text && <span style={{ fontSize: 11.5, color: '#475569', fontFamily: F }}>Caption: {item.text}</span>}

      {big && (
        <div onClick={() => setBig(false)} style={{ position: 'fixed', inset: 0, zIndex: 90, background: 'rgba(6,19,33,0.82)', display: 'grid', placeItems: 'center', padding: 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ position: 'relative' }}>
            {image
              ? <img src={src} alt="Receipt" style={{ maxWidth: '94vw', maxHeight: '90vh', display: 'block', borderRadius: 8, background: '#fff' }} />
              : <iframe src={src} title="Receipt PDF" style={{ width: '90vw', height: '90vh', border: 0, borderRadius: 8, background: '#fff' }} />}
            <button type="button" onClick={() => setBig(false)} aria-label="Close"
              style={{ position: 'absolute', top: -14, right: -14, width: 34, height: 34, borderRadius: '50%', border: 0, background: '#fff', color: '#0F172A', fontSize: 22, lineHeight: 1, fontWeight: 700, cursor: 'pointer', boxShadow: '0 2px 10px rgba(0,0,0,0.35)' }}>×</button>
          </div>
        </div>
      )}
    </div>
  )
}
