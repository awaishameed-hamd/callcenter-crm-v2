// @ts-nocheck
'use client'

import { useEffect, useRef, useState } from 'react'
import { uploadFile, fileHref } from '@/lib/storage'
import { apiDelete } from '@/lib/api'
import { DeleteConfirm } from '@/components/ui/DeleteConfirm'
import { P } from '@/lib/palette'
import { F, labelStyle } from './arShared'

/**
 * Attachments on every Accounting entry screen (user, 2026-12-11), beside the receipt picture. Files come
 * from the file picker, dropped on the box, or pasted (Ctrl+V, Cmd+V on a Mac) anywhere on the screen, such
 * as a picture copied from WhatsApp; each uploads at once. `files` ({ key, name, size, mimeType }) goes in
 * the save as `attachments`. `saved`: what the voucher already has, as links. `disabled`: an entry not
 * being edited shows its files only. `voucherId`: while editing, a saved file can be removed (red popup).
 * Every file opens in a new tab, new ones too, to check it before saving (user, 2026-12-15).
 */
export default function AttachBox({ files, setFiles, saved = [], disabled = false, voucherId = null }) {
  const input = useRef(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [over, setOver] = useState(false)
  const [gone, setGone] = useState([]), [removing, setRemoving] = useState(null)
  const kept = saved.filter(a => !gone.includes(a.id))
  async function pick(list) {
    setBusy(true); setError('')
    try {
      for (const f of Array.from(list)) {
        const u = await uploadFile(f, 'accounting')
        setFiles(fs => [...fs, { key: u.url, name: u.fileName, size: u.size, mimeType: u.mimeType }])
      }
    } catch { setError('A file could not be uploaded (25 MB at most).') }
    finally { setBusy(false); if (input.current) input.current.value = '' }
  }
  // Paste: only when the clipboard holds files, so pasting text into a field works as before
  useEffect(() => {
    if (disabled) return
    // A form hidden under an entry the search bar opened takes nothing
    const onPaste = (e) => { const fs = e.clipboardData?.files; if (fs?.length && input.current?.parentElement?.offsetParent) { e.preventDefault(); pick(fs) } }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [disabled]) // eslint-disable-line

  const chip = { display: 'flex', alignItems: 'center', gap: 6, maxWidth: '100%', padding: '3px 10px', borderRadius: 20, background: '#fff', border: `1px solid ${P.border}`, fontSize: 11.5, color: P.navy, fontFamily: F }
  const name = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
  const drop = disabled ? {} : {
    onDragOver: (e) => { e.preventDefault(); setOver(true) },
    onDragLeave: () => setOver(false),
    onDrop: (e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files?.length) pick(e.dataTransfer.files) },
  }
  if (disabled && !kept.length) return null
  return (
    <div style={{ width: 260, flexShrink: 0 }}>
      <label style={labelStyle}>Attachments</label>
      <div {...drop} style={{ border: `1.5px dashed ${over ? P.teal : P.border}`, background: over ? `${P.teal}12` : '#F8FAFC', borderRadius: 10, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {kept.map(a => (
          <span key={a.id} style={chip} title={a.originalName}>
            <a href={fileHref(a.filePath, { name: a.originalName })} target="_blank" rel="noreferrer" style={{ ...name, flex: 1, color: P.navy, textDecoration: 'none' }}>{a.originalName}</a>
            {!disabled && voucherId && (
              <button type="button" onClick={() => setRemoving(a)} aria-label={`Remove ${a.originalName}`}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#DC2626', fontSize: 14, lineHeight: 1, padding: 0 }}>×</button>
            )}
          </span>
        ))}
        {files.map(f => (
          <span key={f.key} style={chip} title={f.name}>
            <a href={fileHref(f.key, { name: f.name })} target="_blank" rel="noreferrer" style={{ ...name, flex: 1, color: P.navy, textDecoration: 'none' }}>{f.name}</a>
            <button type="button" onClick={() => setFiles(fs => fs.filter(x => x.key !== f.key))} aria-label={`Remove ${f.name}`}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8', fontSize: 14, lineHeight: 1, padding: 0 }}>×</button>
          </span>
        ))}
        {!disabled && <>
          <button type="button" disabled={busy} onClick={() => input.current?.click()}
            style={{ background: '#fff', border: `1px dashed ${P.teal}`, color: P.teal, borderRadius: 8, padding: '5px 12px', fontSize: 12, fontWeight: 700, cursor: busy ? 'default' : 'pointer', fontFamily: F, opacity: busy ? 0.6 : 1 }}>
            {busy ? 'Uploading…' : 'Attach file'}
          </button>
          <input ref={input} type="file" multiple hidden onChange={e => e.target.files?.length && pick(e.target.files)} />
        </>}
      </div>
      {error && <p style={{ margin: '4px 0 0', fontSize: 11.5, color: '#B91C1C', fontWeight: 600 }}>{error}</p>}
      {removing && (
        <DeleteConfirm eyebrow="ACCOUNTING" title="Remove Attachment" name={removing.originalName} confirmLabel="Remove" onClose={() => setRemoving(null)}
          onConfirm={async () => { await apiDelete(`/accounting/vouchers/${voucherId}/attachments/${removing.id}`); setGone(g => [...g, removing.id]); setRemoving(null) }}>
          Remove <strong style={{ color: P.navy }}>{removing.originalName}</strong> from this entry? Attach the right file after it if needed.
        </DeleteConfirm>
      )}
    </div>
  )
}

/** The attachments as the save sends them. */
export const attachments = (files) => files.map(({ key, name, size, mimeType }) => ({ key, name, size, mimeType }))
