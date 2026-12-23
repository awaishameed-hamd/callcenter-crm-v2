// @ts-nocheck
'use client'

// Asset tags (user, 2026-12-23): a small label per fixed asset with a QR code, its code and where it sits, printed
// 12 to an A4 page to cut out and stick on. The QR opens the asset's page on this site after a sign-in.

import { useState } from 'react'
import { DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { P } from './shared'
import { post, errText, F } from './arShared'

const NAVY = P.navyGr, TEAL = P.tealGr
// A4 portrait, 2 across and 6 down: each tag 92 x 42 mm with a 32 mm QR, a usual label size
const COLS = 2, ROWS = 6, W = 92, H = 42, GX = 6, GY = 4
const X0 = (210 - COLS * W - (COLS - 1) * GX) / 2, Y0 = (297 - ROWS * H - (ROWS - 1) * GY) / 2

/** Downloads the tags of these assets as a PDF; the API skips what cannot be tagged */
export async function printTags(ids) {
  const { companyName, rows } = await post('/accounting/fixed-assets/tags', { ids, origin: window.location.origin })
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const fit = (t, w) => {
    if (!t || doc.getTextWidth(t) <= w) return t ?? ''
    while (t.length > 1 && doc.getTextWidth(`${t}...`) > w) t = t.slice(0, -1)
    return `${t.trimEnd()}...`
  }
  rows.forEach((r, i) => {
    const slot = i % (COLS * ROWS)
    if (i && !slot) doc.addPage()
    const x = X0 + (slot % COLS) * (W + GX), y = Y0 + Math.floor(slot / COLS) * (H + GY)
    const tx = x + 41, tw = W - 41 - 4
    doc.setDrawColor(19, 46, 87); doc.setLineWidth(0.25); doc.roundedRect(x, y, W, H, 3, 3)
    doc.addImage(r.qr, 'PNG', x + 5, y + 5, 32, 32)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(30, 132, 150)
    doc.text(fit(companyName.toUpperCase(), tw), tx, y + 9)
    doc.setFontSize(17); doc.setTextColor(19, 46, 87)
    doc.text(fit(r.code, tw), tx, y + 19)
    doc.setFontSize(9.5)
    doc.text(fit(r.location ?? '', tw), tx, y + 27)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8)
    doc.text(fit(r.office ?? '', tw), tx, y + 32)
    doc.setFontSize(6.5); doc.setTextColor(30, 132, 150)
    doc.text('Scan to view this asset', tx, y + 37.5)
  })
  doc.save(rows.length === 1 ? `Asset Tag ${rows[0].code}.pdf` : 'Asset Tags.pdf')
}

const th = { padding: '0 8px', height: 33, fontSize: 11, fontWeight: 700, color: '#fff', background: NAVY, textAlign: 'center', whiteSpace: 'nowrap' }
const td = { padding: '0 8px', height: 33, fontSize: 12.5, color: NAVY, borderBottom: `1px solid ${P.border}`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 0 }

/** Pick which of the listed assets to print: all of them start ticked, so filter the register first for one class or room */
export function TagPicker({ rows, where, onClose }) {
  const list = rows.filter(r => r.taggable && r.status !== 'disposed')
  const [sel, setSel] = useState(() => new Set(list.map(r => r.id)))
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const all = list.length > 0 && sel.size === list.length
  const toggle = (id) => setSel(s => { const x = new Set(s); x.has(id) ? x.delete(id) : x.add(id); return x })
  async function go() {
    setBusy(true); setErr('')
    try { await printTags(list.filter(r => sel.has(r.id)).map(r => r.id)); onClose() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const pages = Math.ceil(sel.size / (COLS * ROWS))
  return (
    <DialogShell width={620}>
      <DialogHead color={TEAL} eyebrow="FIXED ASSETS" title="Print Tags" sub={`${COLS * ROWS} tags to an A4 page`} onClose={onClose} />
      <div style={{ padding: 18, overflowY: 'auto', fontFamily: F }}>
        {list.length ? (
          <div style={{ border: `1px solid ${P.border}`, borderRadius: 10, overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
              <thead><tr>
                <th style={{ ...th, width: 40 }}><input type="checkbox" checked={all} onChange={() => setSel(all ? new Set() : new Set(list.map(r => r.id)))} style={{ accentColor: TEAL, cursor: 'pointer' }} /></th>
                <th style={{ ...th, width: 44 }}>#</th>
                <th style={{ ...th, width: 96 }}>Code</th>
                <th style={th}>Asset</th>
                <th style={{ ...th, width: 170 }}>Location</th>
              </tr></thead>
              <tbody>
                {list.map((r, i) => (
                  <tr key={r.id} onClick={() => toggle(r.id)} style={{ cursor: 'pointer' }}>
                    <td style={{ ...td, textAlign: 'center' }}><input type="checkbox" checked={sel.has(r.id)} readOnly style={{ accentColor: TEAL, cursor: 'pointer' }} /></td>
                    <td style={{ ...td, textAlign: 'center' }}>{i + 1}</td>
                    <td style={td}>{r.code}</td>
                    <td style={td} title={r.name}>{r.name}</td>
                    <td style={td} title={where(r)}>{where(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p style={{ fontSize: 12.5, color: NAVY, margin: 0 }}>Nothing in this list can be tagged. Land, buildings, unfinished work and disposed assets have no tags.</p>
        )}
        <p style={{ fontSize: 11.5, color: TEAL, margin: '10px 0 0' }}>To print one class or one room, filter the register first. A moved asset keeps its QR; print a new tag to show the new location.</p>
        {err && <p style={{ color: '#DC2626', fontSize: 12.5, margin: '10px 0 0' }}>{err}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, P.border)}>Cancel</button>
          <button type="button" onClick={go} disabled={busy || !sel.size} style={{ ...dialogBtn(TEAL), opacity: busy || !sel.size ? 0.6 : 1 }}>
            {busy ? 'Making…' : `Print ${sel.size} Tag${sel.size === 1 ? '' : 's'}${pages > 1 ? `, ${pages} pages` : ''}`}
          </button>
        </div>
      </div>
    </DialogShell>
  )
}
