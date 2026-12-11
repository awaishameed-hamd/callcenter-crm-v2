// @ts-nocheck
'use client'

import { useRef, useState } from 'react'
import { uploadFile, fileHref } from '@/lib/storage'
import { P } from '@/lib/palette'
import { F, labelStyle } from './arShared'

/**
 * Attachments on every Accounting entry screen (user, 2026-12-11). Files upload as soon as they are
 * picked; `files` ({ key, name, size, mimeType }) goes in the save as `attachments`. `saved`: what the
 * voucher already has, as links.
 */
export default function AttachBox({ files, setFiles, saved = [], style = null }) {
  const input = useRef(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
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
  const chip = { display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: 260, padding: '4px 10px', borderRadius: 20, background: '#F1F5F9', border: `1px solid ${P.border}`, fontSize: 11.5, color: P.navy, fontFamily: F }
  const name = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
  return (
    <div style={style}>
      <label style={labelStyle}>Attachments</label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        {saved.map(a => (
          <a key={a.id} href={fileHref(a.filePath, { name: a.originalName })} target="_blank" rel="noreferrer" style={{ ...chip, textDecoration: 'none' }} title={a.originalName}>
            <span style={name}>{a.originalName}</span>
          </a>
        ))}
        {files.map(f => (
          <span key={f.key} style={chip} title={f.name}>
            <span style={name}>{f.name}</span>
            <button type="button" onClick={() => setFiles(fs => fs.filter(x => x.key !== f.key))} aria-label={`Remove ${f.name}`}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8', fontSize: 14, lineHeight: 1, padding: 0 }}>×</button>
          </span>
        ))}
        <button type="button" disabled={busy} onClick={() => input.current?.click()}
          style={{ background: 'none', border: `1px dashed ${P.teal}`, color: P.teal, borderRadius: 8, padding: '4px 12px', fontSize: 12, fontWeight: 700, cursor: busy ? 'default' : 'pointer', fontFamily: F, opacity: busy ? 0.6 : 1 }}>
          {busy ? 'Uploading…' : '+ Attach files'}
        </button>
        <input ref={input} type="file" multiple hidden onChange={e => e.target.files?.length && pick(e.target.files)} />
      </div>
      {error && <p style={{ margin: '4px 0 0', fontSize: 11.5, color: '#B91C1C', fontWeight: 600 }}>{error}</p>}
    </div>
  )
}

/** The attachments as the save sends them. */
export const attachments = (files) => files.map(({ key, name, size, mimeType }) => ({ key, name, size, mimeType }))
