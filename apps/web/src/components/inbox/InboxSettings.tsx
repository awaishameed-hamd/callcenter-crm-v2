'use client'

import { useCallback, useEffect, useState } from 'react'
import api, { apiGet, apiPost, apiPut, errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import type { InboxSettings as Settings, WaState, Words } from './inboxShared'

// WhatsApp Inbox settings: link the spare WhatsApp (QR scan), choose which chats and groups are read
// (and which may ask questions about the books), the free AI keys, and the replies switch.

const F = "'Aptos', sans-serif"
const input: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: `1px solid ${P.border}`, fontSize: 13, fontFamily: F, color: P.navy, outline: 'none' }
const label: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: '#64748B', marginBottom: 4 }
const section: React.CSSProperties = { border: `1px solid ${P.border}`, borderRadius: 12, padding: 16, marginBottom: 14 }
const h: React.CSSProperties = { margin: '0 0 10px', fontSize: 14, fontWeight: 800, color: P.navy }
const btn = (bg: string, fg = '#fff', border = 'none'): React.CSSProperties => ({ padding: '7px 14px', borderRadius: 8, border, background: bg, color: fg, fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: F })

function Toggle({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={() => !disabled && onChange(!on)} disabled={disabled} aria-pressed={on}
      style={{ width: 38, height: 21, borderRadius: 20, border: 0, padding: 2, cursor: disabled ? 'not-allowed' : 'pointer', background: on ? P.teal : '#CBD5E1', opacity: disabled ? 0.45 : 1, transition: 'background .15s' }}>
      <span style={{ display: 'block', width: 17, height: 17, borderRadius: '50%', background: '#fff', transform: `translateX(${on ? 17 : 0}px)`, transition: 'transform .15s' }} />
    </button>
  )
}

export default function InboxSettings({ onClose, notify }: { onClose: () => void; notify: (m: string, type?: 'success' | 'error') => void }) {
  const [wa, setWa] = useState<WaState | null>(null)
  const [st, setSt] = useState<Settings | null>(null)
  const [gemini, setGemini] = useState('')
  const [groq, setGroq] = useState('')
  const [words, setWords] = useState<Words | null>(null)   // the first words, as being edited
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [q, setQ] = useState('')

  const load = useCallback(async () => {
    const [w, s] = await Promise.all([apiGet<WaState>('/inbox/whatsapp'), apiGet<Settings>('/inbox/settings')])
    setWa(w); setSt(s)
  }, [])
  useEffect(() => { load().catch(() => notify('Could not load settings.', 'error')) }, [load]) // eslint-disable-line react-hooks/exhaustive-deps
  // While linking, follow the QR code and status every 2 seconds
  useEffect(() => {
    if (!wa || !(wa.status === 'qr' || wa.status === 'connecting')) return
    const t = setInterval(() => apiGet<WaState>('/inbox/whatsapp').then(setWa).catch(() => {}), 2000)
    return () => clearInterval(t)
  }, [wa?.status]) // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<WaState>) => { setBusy(true); try { setWa(await fn()) } catch (e) { notify(errMsg(e), 'error') } finally { setBusy(false) } }
  const chat = (id: string, body: object) => act(async () => (await api.patch(`/inbox/whatsapp/chats/${id}`, body)).data.data)

  async function saveKeys() {
    setBusy(true)
    try {
      setSt(await apiPut<Settings>('/inbox/settings', { ...(gemini ? { geminiKey: gemini } : {}), ...(groq ? { groqKey: groq } : {}) }))
      setGemini(''); setGroq(''); notify('AI keys saved.')
    } catch (e) { notify(errMsg(e), 'error') } finally { setBusy(false) }
  }
  const clearKey = async (field: 'geminiKey' | 'groqKey') => setSt(await apiPut<Settings>('/inbox/settings', { [field]: '' }))
  async function saveWords() {
    if (!words) return
    setBusy(true)
    try { setSt(await apiPut<Settings>('/inbox/settings', { words })); setWords(null); notify('First words saved.') }
    catch (e) { notify(errMsg(e), 'error') } finally { setBusy(false) }
  }
  const W = st?.words ?? { entry: 'Meta', question: 'Ask', action: 'Task' }

  const linked = wa?.chats.filter(c => c.linked).length ?? 0
  // Fetch the groups and the saved contacts again without a new QR link; the list reloads when they are in
  const refreshBtn = (
    <button disabled={busy || wa?.status !== 'connected'} title={wa?.status === 'connected' ? 'Fetch the groups and saved contacts again' : 'Connect WhatsApp first'}
      onClick={async () => {
        await act(() => apiPost('/inbox/whatsapp/refresh'))
        notify('Refreshing the chat list. It updates in a few seconds.')
        setTimeout(() => apiGet<WaState>('/inbox/whatsapp').then(setWa).catch(() => {}), 8000)
        setTimeout(() => apiGet<WaState>('/inbox/whatsapp').then(setWa).catch(() => {}), 25000)
      }}
      style={{ ...btn('#fff', P.navy, `1px solid ${P.border}`), whiteSpace: 'nowrap', opacity: busy || wa?.status !== 'connected' ? 0.5 : 1 }}>Refresh list</button>
  )

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: F }}>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'rgba(6,19,33,0.45)' }} />
      <div style={{ position: 'relative', width: 'min(860px, 100%)', maxHeight: '92vh', overflow: 'auto', background: '#fff', borderRadius: 16, boxShadow: '0 12px 40px rgba(0,0,0,0.2)' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '14px 20px', borderBottom: `1px solid ${P.border}`, position: 'sticky', top: 0, background: '#fff', zIndex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: P.navy, flex: 1 }}>WhatsApp Inbox settings</h2>
          <button onClick={onClose} style={btn('#fff', '#475569', `1px solid ${P.border}`)}>Close</button>
        </div>

        <div style={{ padding: 20 }}>
          {!wa ? <div style={{ color: P.textMuted, fontSize: 13 }}>Loading…</div> : <>
            {/* 1. The WhatsApp link */}
            <div style={section}>
              <h3 style={h}>1. Link the spare WhatsApp</h3>
              {!wa.running && (
                <div style={{ background: '#FEE2E2', color: '#991B1B', borderRadius: 8, padding: '8px 12px', fontSize: 13, marginBottom: 10 }}>
                  The WhatsApp service is not running on the server, so nothing can be linked or read right now.
                </div>
              )}
              {wa.error && <div style={{ background: '#FEF3C7', color: '#92400E', borderRadius: 8, padding: '8px 12px', fontSize: 13, marginBottom: 10 }}>{wa.error}</div>}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13, fontWeight: 700, padding: '4px 10px', borderRadius: 20,
                  background: wa.status === 'connected' ? '#DCFCE7' : wa.status === 'off' ? '#F1F5F9' : '#FEF3C7',
                  color: wa.status === 'connected' ? '#166534' : wa.status === 'off' ? '#475569' : '#92400E' }}>
                  {wa.status === 'connected' ? `Connected${wa.phone ? `: +${wa.phone}` : ''}` : wa.status === 'qr' ? 'Waiting for the QR scan' : wa.status === 'connecting' ? 'Connecting…' : 'Not connected'}
                </span>
                <span style={{ flex: 1 }} />
                {wa.status === 'off' && <button disabled={busy} onClick={() => act(() => apiPost('/inbox/whatsapp/connect'))} style={btn(P.teal)}>Connect</button>}
                {wa.status !== 'off' && <button disabled={busy} onClick={() => act(() => apiPost('/inbox/whatsapp/pause'))} style={btn('#fff', '#475569', `1px solid ${P.border}`)}>Pause</button>}
                {(wa.status === 'connected' || wa.phone) && <button disabled={busy} onClick={() => { if (confirm('Unlink this WhatsApp from Metavoice? You will need to scan the QR again to link it.')) act(() => apiPost('/inbox/whatsapp/logout')) }} style={btn('#fff', '#DC2626', `1px solid ${P.border}`)}>Unlink</button>}
              </div>
              {wa.status === 'qr' && wa.qr && (
                <div style={{ display: 'flex', gap: 18, alignItems: 'center', marginTop: 14, flexWrap: 'wrap' }}>
                  <img src={wa.qr} alt="WhatsApp QR code" style={{ width: 220, height: 220, borderRadius: 8, border: `1px solid ${P.border}` }} />
                  <ol style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: '#334155', lineHeight: 1.8 }}>
                    <li>Open WhatsApp on the <b>spare</b> phone.</li>
                    <li>Tap <b>⋮</b> (or Settings) › <b>Linked devices</b> › <b>Link a device</b>.</li>
                    <li>Point the phone at this code.</li>
                  </ol>
                </div>
              )}
            </div>

            {/* 2. Which chats */}
            <div style={section}>
              <h3 style={h}>2. Choose the chats and groups to read <span style={{ fontWeight: 600, color: P.textMuted }}>({linked} linked)</span></h3>
              <p style={{ margin: '0 0 10px', fontSize: 12.5, color: '#475569', lineHeight: 1.6 }}>
                Only linked chats are read; everything else is ignored and never saved. In a linked chat a picture, PDF, message or voice note becomes an entry only when it starts with <b>{W.entry}</b> (for a picture or PDF, its caption; for a voice note, the first word said). Forgot it? Reply to it with <b>{W.entry}</b>. <b>Skip</b> never makes an entry.
                &quot;Can ask questions&quot; lets that chat ask, starting with <b>{W.question}</b>, for example <i>{W.question} balance of Ahsan</i> or <i>{W.question} VoIP ledger for January</i>.
              </p>

              {/* Linked chats only; others are found by searching */}
              {linked === 0 ? (
                <div style={{ fontSize: 13, color: P.textMuted, padding: '6px 0 10px' }}>No chat is linked yet. Use Add a chat to find one.</div>
              ) : (
                <div style={{ borderRadius: 10, overflow: 'hidden', border: `1px solid ${P.border}`, marginBottom: 10 }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ background: '#F2AC18' }}>
                        {['Chat', 'Type', 'Linked', 'Can ask questions'].map(x => <th key={x} style={{ padding: '7px 10px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', textAlign: 'center' }}>{x}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {wa.chats.filter(c => c.linked).map(c => (
                        <tr key={c.id} style={{ borderTop: `1px solid ${P.border}` }}>
                          <td style={{ padding: '7px 10px', fontSize: 13, fontWeight: 600, color: P.navy }}>{c.name}</td>
                          <td style={{ padding: '7px 10px', fontSize: 12, textAlign: 'center', color: '#475569' }}>{c.isGroup ? 'Group' : 'Chat'}</td>
                          <td style={{ padding: '7px 10px', textAlign: 'center' }}><Toggle on={c.linked} disabled={busy} onChange={v => chat(c.id, { linked: v })} /></td>
                          <td style={{ padding: '7px 10px', textAlign: 'center' }}><Toggle on={c.answers} disabled={busy} onChange={v => chat(c.id, { answers: v })} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {!adding ? (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => setAdding(true)} style={btn(P.teal)}>+ Add a chat</button>
                  {refreshBtn}
                </div>
              ) : (
                <div style={{ border: `1px dashed ${P.border}`, borderRadius: 10, padding: 12 }}>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search a chat or group by name or number, for example Meta Voice or Yasin" style={input} />
                    {refreshBtn}
                    <button onClick={() => { setAdding(false); setQ('') }} style={btn('#fff', '#475569', `1px solid ${P.border}`)}>Done</button>
                  </div>
                  {q.trim() && (() => {
                    const term = q.trim().toLowerCase(), digits = q.replace(/\D/g, '')
                    const found = wa.chats.filter(c => !c.linked && (c.name.toLowerCase().includes(term) || (digits.length >= 3 && c.name.replace(/\D/g, '').includes(digits)))).slice(0, 12)
                    return (
                      <div style={{ marginTop: 8 }}>
                        {found.map(c => (
                          <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 4px', borderTop: `1px solid ${P.border}` }}>
                            <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: P.navy }}>{c.name}</span>
                            <span style={{ fontSize: 12, color: '#475569', width: 60, textAlign: 'center' }}>{c.isGroup ? 'Group' : 'Chat'}</span>
                            <button disabled={busy} onClick={() => chat(c.id, { linked: true }).then(() => setQ(''))} style={btn(P.teal)}>Link</button>
                          </div>
                        ))}
                        {found.length === 0 && <div style={{ fontSize: 12.5, color: P.textMuted, padding: '6px 4px' }}>No chat matches. {digits.length >= 8 ? '' : 'For a person, you can type their number with the country code.'}</div>}
                        {digits.length >= 8 && digits.length === q.replace(/[\s+()-]/g, '').length && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 4px', borderTop: `1px solid ${P.border}` }}>
                            <span style={{ flex: 1, fontSize: 13, color: '#475569' }}>Link the number <b style={{ color: P.navy }}>+{digits.replace(/^00/, '')}</b></span>
                            <button disabled={busy} onClick={() => act(() => apiPost('/inbox/whatsapp/chats', { phone: digits })).then(() => setQ(''))} style={btn(P.teal)}>Link</button>
                          </div>
                        )}
                      </div>
                    )
                  })()}
                  <p style={{ margin: '8px 0 0', fontSize: 11.5, color: P.textMuted }}>
                    Groups and saved contacts come from the spare WhatsApp. Missing one? Press Refresh list. A number that is not saved in the spare phone: type it to link it.
                  </p>
                </div>
              )}
            </div>

            {/* 3. Free AI keys */}
            {st && (
              <div style={section}>
                <h3 style={h}>3. Free AI keys</h3>
                <p style={{ margin: '0 0 10px', fontSize: 12.5, color: '#475569', lineHeight: 1.6 }}>
                  Both are free, with no card. <b>Gemini</b> reads receipts first. Get a key at <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" style={{ color: P.teal }}>aistudio.google.com/apikey</a>.
                  <b> Groq</b> is the optional backup when Gemini&apos;s free limit is used up (pictures and messages, not PDFs). Get a key at <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer" style={{ color: P.teal }}>console.groq.com/keys</a>.
                  On the free tiers the providers may read what is sent. Without a key, receipts wait to be filled in by hand.
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  {([['Gemini key', 'geminiKey', gemini, setGemini], ['Groq key (backup)', 'groqKey', groq, setGroq]] as const).map(([lbl, field, val, setVal]) => (
                    <div key={field}>
                      <span style={label}>{lbl}</span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input type="password" autoComplete="off" value={val} onChange={e => setVal(e.target.value)} placeholder={st[field] ? `Saved ${st[field]}` : 'Paste the key'} style={input} />
                        {st[field] && <button onClick={() => clearKey(field)} title="Remove this key" style={btn('#fff', '#DC2626', `1px solid ${P.border}`)}>Remove</button>}
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                  <button disabled={busy || (!gemini && !groq)} onClick={saveKeys} style={{ ...btn(P.teal), opacity: busy || (!gemini && !groq) ? 0.5 : 1 }}>Save keys</button>
                </div>
              </div>
            )}

            {/* 4. First words (user, 2026-12-15): what a message starts with says what it is */}
            {st && (() => {
              const w = words ?? st.words
              const rows = [['entry', 'Entry', 'records a transaction', 'record food expense 1000 from cash'], ['question', 'Question', 'is only answered, never an entry', 'balance of Ahsan'],
                ['action', 'Command', 'does something in the CRM; only from the linked WhatsApp itself', 'approve today\'s attendance']] as const
              return (
                <div style={section}>
                  <h3 style={h}>4. First words</h3>
                  <p style={{ margin: '0 0 10px', fontSize: 12.5, color: '#475569', lineHeight: 1.6 }}>
                    A message (or a voice note&apos;s first spoken word, or a picture&apos;s caption) is read only when it starts with one of these, and the word says what it is. Messages without one are ignored.
                  </p>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
                    {rows.map(([k, lbl, what, eg]) => (
                      <div key={k}>
                        <span style={label}>{lbl}</span>
                        <input value={w[k]} maxLength={20} onChange={e => setWords({ ...w, [k]: e.target.value.replace(/\s/g, '') })} style={input} />
                        <div style={{ fontSize: 11.5, color: P.textMuted, marginTop: 4 }}>{what}, e.g. <i>{w[k] || lbl} {eg}</i></div>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
                    {words && <button disabled={busy} onClick={() => setWords(null)} style={btn('#fff', P.navy, `1px solid ${P.border}`)}>Cancel</button>}
                    <button disabled={busy || !words} onClick={saveWords} style={{ ...btn(P.teal), opacity: busy || !words ? 0.5 : 1 }}>Save words</button>
                  </div>
                </div>
              )
            })()}

            {/* 5. Replies */}
            {st && (
              <div style={{ ...section, display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <h3 style={{ ...h, margin: 0 }}>5. Reply in WhatsApp</h3>
                  <div style={{ fontSize: 12.5, color: '#475569' }}>A short &quot;✓ Received …&quot; when an entry is read. Answers to questions are always sent.</div>
                </div>
                <Toggle on={st.replies} disabled={busy} onChange={async v => setSt(await apiPut<Settings>('/inbox/settings', { replies: v }))} />
              </div>
            )}
          </>}
        </div>
      </div>
    </div>
  )
}
