'use client'

// Announcements (user, 2026-12-23): managers and above (HR, accountant, QA, floor, directors, admin; never IT) send a
// notification to one person, a group (Final Expense verifiers, Medicare fronters, managers only...) or everyone.
// The groups are worked out here into people; the server checks the sender and who can get it.

import { useEffect, useMemo, useState } from 'react'
import { apiGet, apiPost, errMsg } from '@/lib/api'
import { P } from '@/lib/palette'
import { DEPARTMENTS, AGENT_TYPES, MANAGER_TYPES } from '@crm/shared'
import { PageShell, PageHeader, PILL_BOX, pillBtn, PrimaryButton } from '@/components/ui/PageChrome'
import StyledSelect from '@/components/ui/StyledSelect'
import Toast from '@/components/ui/Toast'
import { staffRole } from '@/lib/roles'

type Person = { id: string; name: string; role: string; department: string | null; agentType: string | null; managerType: string | null }

const ROLES: [string, string, string[]][] = [['lead', 'Directors and admin', ['ADMIN', 'DIRECTOR']], ['MANAGER', 'Managers', ['MANAGER']], ['AGENT', 'Agents', ['AGENT']], ['IT', 'IT Team', ['IT']]]
const SHOW_NAMES = 14

const card: React.CSSProperties = { background: '#fff', border: `1px solid ${P.border}`, borderRadius: 14, padding: '14px 18px', boxShadow: '0 1px 6px rgba(19,46,87,0.05)' }
const section: React.CSSProperties = { fontSize: 11, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#64748B', margin: '0 0 10px' }
const label: React.CSSProperties = { width: 120, flexShrink: 0, fontSize: 12.5, fontWeight: 700, color: P.navy }
const input: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid #DCE2EA', borderRadius: 8, padding: '8px 12px', fontSize: 13.5, color: P.navy, fontFamily: 'inherit', outline: 'none' }

/** On/off chips; none on means everyone in that row. */
function Chips({ options, on, set, allLabel }: { options: [string, string][]; on: Set<string>; set: (s: Set<string>) => void; allLabel?: string }) {
  const flip = (k: string) => { const n = new Set(on); n.has(k) ? n.delete(k) : n.add(k); set(n) }
  const chip = (active: boolean): React.CSSProperties => ({
    padding: '5px 12px', borderRadius: 40, fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
    border: `1px solid ${active ? P.teal : '#DCE2EA'}`, background: active ? P.teal : '#fff', color: active ? '#fff' : P.slate,
  })
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {allLabel && <button type="button" onClick={() => set(new Set())} style={chip(on.size === 0)}>{allLabel}</button>}
      {options.map(([k, l]) => <button key={k} type="button" onClick={() => flip(k)} style={chip(on.has(k))}>{l}</button>)}
    </div>
  )
}

export default function AnnouncePage() {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [mode, setMode] = useState<'group' | 'people'>('group')
  const [roles, setRoles] = useState(new Set(['lead', 'MANAGER', 'AGENT']))   // IT only when ticked
  const [depts, setDepts] = useState(new Set<string>())
  const [agentTypes, setAgentTypes] = useState(new Set<string>())
  const [mgrTypes, setMgrTypes] = useState(new Set<string>())
  const [picked, setPicked] = useState<string[]>([])
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)

  useEffect(() => { apiGet<Person[]>('/notifications/broadcast/people').then(setPeople).catch(e => { setPeople([]); setError(errMsg(e)) }) }, [])

  const to = useMemo(() => {
    if (!people) return []
    if (mode === 'people') return people.filter(p => picked.includes(p.id))
    const roleOn = (r: string) => ROLES.some(([k, , rs]) => roles.has(k) && rs.includes(r))
    return people.filter(p => roleOn(p.role)
      && (!depts.size || depts.has(p.department ?? ''))
      && (p.role !== 'AGENT' || !agentTypes.size || agentTypes.has(p.agentType ?? ''))
      && (p.role !== 'MANAGER' || !mgrTypes.size || mgrTypes.has(p.managerType ?? '')))
  }, [people, mode, picked, roles, depts, agentTypes, mgrTypes])

  async function send() {
    setError('')
    if (!to.length) { setError('Choose who gets it.'); return }
    if (!title.trim() || !body.trim()) { setError('Write a title and a message.'); return }
    setSending(true)
    try {
      const data = await apiPost<{ sent: number }>('/notifications/broadcast', { title: title.trim(), body: body.trim(), userIds: to.map(p => p.id) })
      setToast({ message: `Sent to ${data.sent} ${data.sent === 1 ? 'person' : 'people'}.`, type: 'success' })
      setTitle(''); setBody('')
    } catch (e) { setError(errMsg(e)) } finally { setSending(false) }
  }

  const row = (name: string, el: React.ReactNode) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '7px 0', borderTop: '1px solid #F1F5F9' }}><span style={label}>{name}</span><div style={{ flex: 1, minWidth: 0 }}>{el}</div></div>
  )
  const free = (people ?? []).filter(p => !picked.includes(p.id))

  return (
    <PageShell>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      <PageHeader title="Announcement" />

      <div style={{ display: 'grid', gap: 14, maxWidth: 1000 }}>
        <section style={card}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <p style={{ ...section, margin: 0 }}>1. Who gets it</p>
            <span style={PILL_BOX}>
              <button type="button" onClick={() => setMode('group')} style={pillBtn(mode === 'group')}>A group</button>
              <button type="button" onClick={() => setMode('people')} style={pillBtn(mode === 'people')}>Pick people</button>
            </span>
          </div>

          {mode === 'group' ? (
            <>
              {row('Who', <Chips options={ROLES.map(([k, l]) => [k, l])} on={roles} set={setRoles} />)}
              {row('Campaign', <Chips options={DEPARTMENTS.map(d => [d, d])} on={depts} set={setDepts} allLabel="All campaigns" />)}
              {roles.has('AGENT') && row('Agent type', <Chips options={AGENT_TYPES.map(t => [t, t])} on={agentTypes} set={setAgentTypes} allLabel="All agents" />)}
              {roles.has('MANAGER') && row('Manager type', <Chips options={MANAGER_TYPES.map(t => [t, t])} on={mgrTypes} set={setMgrTypes} allLabel="All managers" />)}
            </>
          ) : (
            <>
              {row('Add a person', (
                <div style={{ maxWidth: 380 }}>
                  <StyledSelect value="" onChange={id => id && setPicked(p => [...p, id])} placeholder={people ? 'Choose a person' : 'Loading…'}
                    options={free.map(p => ({ value: p.id, label: p.name, code: staffRole(p.role, p.agentType ?? p.managerType) }))} />
                </div>
              ))}
            </>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 10, paddingTop: 10, borderTop: '1px solid #F1F5F9', fontSize: 12.5, color: P.slate }}>
            <b style={{ color: P.navy, marginRight: 4 }}>{people === null ? 'Loading…' : `Reaches ${to.length} ${to.length === 1 ? 'person' : 'people'}`}</b>
            {to.slice(0, SHOW_NAMES).map(p => (
              <span key={p.id} style={{ padding: '3px 10px', borderRadius: 40, background: '#F1F5F9', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {p.name}
                {mode === 'people' && <button type="button" onClick={() => setPicked(ps => ps.filter(x => x !== p.id))} aria-label={`Remove ${p.name}`}
                  style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer', color: '#94A3B8', fontSize: 14, lineHeight: 1 }}>×</button>}
              </span>
            ))}
            {to.length > SHOW_NAMES && <span>and {to.length - SHOW_NAMES} more</span>}
          </div>
        </section>

        <section style={card}>
          <p style={section}>2. Message</p>
          <div style={{ display: 'grid', gap: 10 }}>
            <input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="Title, e.g. Bonus today" style={input} />
            <textarea value={body} onChange={e => setBody(e.target.value)} maxLength={1000} rows={4} placeholder="e.g. 15 sales today gets a 1,000 bonus." style={{ ...input, resize: 'vertical' }} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 }}>
            <PrimaryButton onClick={send} disabled={sending || !to.length}>{sending ? 'Sending…' : `Send to ${to.length} ${to.length === 1 ? 'person' : 'people'}`}</PrimaryButton>
            {error && <span role="alert" style={{ fontSize: 12.5, color: '#B91C1C', fontWeight: 600 }}>{error}</span>}
          </div>
        </section>
      </div>
    </PageShell>
  )
}
