'use client'

// Two-step sign-in (user, 2026-12-23): after the password, a 6 digit code from an authenticator app on the phone
// (Google Authenticator, Microsoft Authenticator). Turned on here by each person; Accounting Settings can require it
// for admins, directors and accountants, and then RequiredTwoStep below keeps them on their profile until it is on.

import { useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { apiPost, errMsg } from '@/lib/api'
import { DialogShell, DialogHead, dialogBtn } from '@/components/ui/DeleteConfirm'
import { roleBase } from '@/lib/roles'
import { loadBrand } from '@/lib/brand'

const NAVY = '#132E57', TEAL = '#1E8496'
const box: React.CSSProperties = { width: '100%', padding: '8px 11px', borderRadius: 8, border: `1px solid #CBD5E1`, fontSize: 14, color: NAVY, outline: 'none' }

export function TwoStepRow() {
  const { user, updateUser } = useAuth()
  const [step, setStep] = useState<null | 'setup' | 'off'>(null)
  const on = !!(user as any)?.totpEnabled
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, paddingTop: 12, borderTop: '1px solid #EEF2F6', flexWrap: 'wrap' }}>
      <div style={{ flex: 1, minWidth: 200 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: NAVY }}>Two-step sign-in</div>
        <div style={{ fontSize: 11.5, color: NAVY }}>{on ? 'On. Sign-in asks for a code from your authenticator app.' : 'Off. Turn it on so a stolen password alone cannot open your account.'}</div>
      </div>
      <span style={{ padding: '2px 10px', borderRadius: 20, fontSize: 11, fontWeight: 800, color: on ? '#166534' : NAVY, background: on ? '#DCFCE7' : '#E3E9F3' }}>{on ? 'On' : 'Off'}</span>
      <button type="button" onClick={() => setStep(on ? 'off' : 'setup')} style={on ? dialogBtn('#fff', '#B91C1C', '#FCA5A5') : dialogBtn(TEAL)}>{on ? 'Turn Off' : 'Turn On'}</button>
      {step === 'setup' && <SetupPopup onClose={() => setStep(null)} onDone={() => updateUser({ totpEnabled: true, twoFactorRequired: false } as any)} />}
      {step === 'off' && <OffPopup onClose={() => setStep(null)} onDone={() => { setStep(null); updateUser({ totpEnabled: false } as any) }} />}
    </div>
  )
}

function SetupPopup({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [s, setS] = useState<{ secret: string; qr: string } | null>(null)
  const [code, setCode] = useState(''), [codes, setCodes] = useState<string[] | null>(null)
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const start = async () => {
    setBusy(true); setErr('')
    try { setS(await apiPost('/profile/2fa/setup')) } catch (e) { setErr(errMsg(e)) } finally { setBusy(false) }
  }
  const enable = async () => {
    setBusy(true); setErr('')
    try { const r = await apiPost<{ codes: string[] }>('/profile/2fa/enable', { code }); setCodes(r.codes); onDone() } catch (e) { setErr(errMsg(e)) } finally { setBusy(false) }
  }
  const download = async () => {
    const { name } = await loadBrand()
    const blob = new Blob([`${name} recovery codes\nEach works once, in place of the app code.\n\n${codes!.join('\n')}\n`], { type: 'text/plain' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${name} recovery codes.txt`; a.click(); URL.revokeObjectURL(a.href)
  }
  return (
    <DialogShell width={520}>
      <DialogHead color={TEAL} eyebrow="TWO-STEP SIGN-IN" title={codes ? 'Keep Your Recovery Codes' : 'Turn On Two-step Sign-in'} sub="" onClose={onClose} />
      <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12, color: NAVY, fontSize: 13 }}>
        {codes ? (
          <>
            <p style={{ margin: 0 }}>Two-step sign-in is on. If the phone is lost, each of these codes signs you in once instead of the app. They are shown only now.</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6, padding: 12, borderRadius: 10, background: '#F5FAFB', border: `1px solid ${TEAL}40` }}>
              {codes.map(c => <code key={c} style={{ fontSize: 15, fontWeight: 700, letterSpacing: '0.08em', textAlign: 'center' }}>{c}</code>)}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" onClick={download} style={dialogBtn('#fff', TEAL, TEAL)}>Download Codes</button>
              <button type="button" onClick={onClose} style={dialogBtn(TEAL)}>Done</button>
            </div>
          </>
        ) : !s ? (
          <>
            <p style={{ margin: 0 }}>You need an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator. Install it first, then continue.</p>
            {err && <p style={{ margin: 0, color: '#B91C1C' }}>{err}</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, '#CBD5E1')}>Cancel</button>
              <button type="button" onClick={start} disabled={busy} style={dialogBtn(TEAL)}>{busy ? 'Starting…' : 'Continue'}</button>
            </div>
          </>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s.qr} alt="QR code for the authenticator app" width={160} height={160} style={{ borderRadius: 8, border: '1px solid #E3E9F3', flexShrink: 0 }} />
              <div>
                <p style={{ margin: '0 0 8px' }}>In the app, add an account and scan this code.</p>
                <p style={{ margin: 0, fontSize: 12 }}>No camera? Type this key instead:</p>
                <code style={{ display: 'block', marginTop: 4, fontSize: 13, fontWeight: 700, letterSpacing: '0.06em', wordBreak: 'break-all' }}>{s.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
              </div>
            </div>
            <div>
              <label htmlFor="ts-code" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: TEAL, marginBottom: 4 }}>Then enter the 6 digit code the app shows</label>
              <input id="ts-code" value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus
                onChange={e => setCode(e.target.value.replace(/\D/g, ''))} onKeyDown={e => e.key === 'Enter' && code.length === 6 && enable()}
                style={{ ...box, width: 160, fontSize: 20, letterSpacing: '0.3em', textAlign: 'center' }} />
            </div>
            {err && <p style={{ margin: 0, color: '#B91C1C' }}>{err}</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, '#CBD5E1')}>Cancel</button>
              <button type="button" onClick={enable} disabled={busy || code.length !== 6} style={{ ...dialogBtn(TEAL), opacity: busy || code.length !== 6 ? 0.6 : 1 }}>{busy ? 'Checking…' : 'Turn On'}</button>
            </div>
          </>
        )}
      </div>
    </DialogShell>
  )
}

function OffPopup({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [pw, setPw] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const off = async () => {
    setBusy(true); setErr('')
    try { await apiPost('/profile/2fa/disable', { password: pw }); onDone() } catch (e) { setErr(errMsg(e)) } finally { setBusy(false) }
  }
  return (
    <DialogShell width={440}>
      <DialogHead color="#B91C1C" eyebrow="TWO-STEP SIGN-IN" title="Turn Off Two-step Sign-in" sub="" onClose={onClose} />
      <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12, color: NAVY, fontSize: 13 }}>
        <p style={{ margin: 0 }}>Sign-in will ask for the password only. Your recovery codes stop working.</p>
        <div>
          <label htmlFor="ts-pw" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: TEAL, marginBottom: 4 }}>Your password</label>
          <input id="ts-pw" type="password" value={pw} autoComplete="current-password" onChange={e => setPw(e.target.value)} onKeyDown={e => e.key === 'Enter' && pw && off()} style={box} />
        </div>
        {err && <p style={{ margin: 0, color: '#B91C1C' }}>{err}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={dialogBtn('#fff', NAVY, '#CBD5E1')}>Cancel</button>
          <button type="button" onClick={off} disabled={busy || !pw} style={{ ...dialogBtn('#B91C1C'), opacity: busy || !pw ? 0.6 : 1 }}>{busy ? 'Turning off…' : 'Turn Off'}</button>
        </div>
      </div>
    </DialogShell>
  )
}

/** When Accounting Settings requires two-step sign-in and this person has not set it up: everything but the profile waits */
export function RequiredTwoStep() {
  const { user } = useAuth()
  const path = usePathname(), router = useRouter()
  if (!(user as any)?.twoFactorRequired || /\/profile\/?$/.test(path ?? '')) return null
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" style={{ background: 'rgba(19,46,87,0.55)', backdropFilter: 'blur(3px)' }}>
      <div style={{ background: '#fff', borderRadius: 16, maxWidth: 440, width: '100%', padding: 24, textAlign: 'center', color: NAVY, boxShadow: '0 30px 60px -20px rgba(19,46,87,0.45)' }}>
        <h2 style={{ margin: '0 0 8px', fontSize: 20, fontWeight: 800 }}>Set up two-step sign-in</h2>
        <p style={{ margin: '0 0 18px', fontSize: 13.5 }}>Your company requires it for admins, directors and accountants. It takes a minute with an authenticator app on your phone.</p>
        <button type="button" onClick={() => router.push(`${roleBase(user as any)}/profile`)} style={dialogBtn(TEAL)}>Set Up Now</button>
      </div>
    </div>
  )
}
