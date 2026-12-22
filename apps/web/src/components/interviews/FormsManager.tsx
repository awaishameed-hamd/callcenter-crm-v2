'use client'

// HR's interview forms: one per role (Medicare, Final Expense, Auto, Manager...) and walk-in
// versions. HR adds, removes, reorders and edits questions; a form already used on interviews is
// turned off rather than deleted, and the interviews keep the questions they were asked.

import { useEffect, useState } from 'react'
import { P } from '@/lib/palette'
import { apiDelete, apiPost, apiPut, errMsg } from '@/lib/api'
import StyledSelect from '@/components/ui/StyledSelect'
import { Field, Svg } from '@/components/sales/saleUi'
import { FONT, SLATE, IC, QTYPE_LABEL, Btn, Segmented, ErrorBox, Pill, SectionTag, type FormFull, type Kind, type QType, type Question } from './shared'

// Attendance Report card with its slate header band
const card: React.CSSProperties = { background: '#fff', borderRadius: 12, border: `1px solid ${P.border}`, boxShadow: '0 2px 12px rgba(0,0,0,0.06)', display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }
const bandStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', background: SLATE, flexShrink: 0, minHeight: 40, boxSizing: 'border-box' }
const bandTitle: React.CSSProperties = { margin: 0, fontFamily: FONT, fontSize: 13, fontWeight: 800, color: '#fff', letterSpacing: '0.06em', textTransform: 'uppercase', whiteSpace: 'nowrap' }
const bandPill: React.CSSProperties = { fontSize: 11, padding: '2px 8px', borderRadius: 9999, background: 'rgba(255,255,255,0.18)', color: '#fff', fontWeight: 700, fontFamily: FONT, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 260 }

const cls = 'w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[13px] text-gray-800 placeholder-gray-400 outline-none transition focus:bg-white focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20'

type Draft = { id: string | null; name: string; kind: Kind; description: string; isActive: boolean; questions: (Question & { optionsText?: string })[] }
const blank = (): Draft => ({ id: null, name: '', kind: 'SCHEDULED', description: '', isActive: true, questions: [{ id: '', label: '', type: 'text' }] })
const toDraft = (f: FormFull): Draft => ({ id: f.id, name: f.name, kind: f.kind, description: f.description ?? '', isActive: f.isActive, questions: f.questions.map(q => ({ ...q, optionsText: (q.options ?? []).join(', ') })) })

export default function FormsManager({ forms, reload, notify }: { forms: FormFull[]; reload: () => Promise<unknown>; notify: (m: string, t?: 'success' | 'error') => void }) {
  // The list first; a form opens full width
  const [selId, setSelId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [ctx, setCtx] = useState<{ x: number; y: number; f: FormFull } | null>(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const open = (f: FormFull | null, discard = false) => {
    if (dirty && !discard && !confirm('Discard the changes to this form?')) return
    setSelId(f?.id ?? null); setDraft(f ? toDraft(f) : blank()); setDirty(false); setError('')
  }
  const back = () => { if (dirty && !confirm('Discard the changes to this form?')) return; setSelId(null); setDraft(null); setDirty(false); setError('') }
  const edit = (patch: Partial<Draft>) => { setDraft(d => d && { ...d, ...patch }); setDirty(true) }
  const editQ = (i: number, patch: Partial<Draft['questions'][number]>) => edit({ questions: draft!.questions.map((q, j) => j === i ? { ...q, ...patch } : q) })
  const moveQ = (i: number, by: number) => { const qs = [...draft!.questions]; const [q] = qs.splice(i, 1); qs.splice(i + by, 0, q); edit({ questions: qs }) }

  async function save() {
    if (!draft) return
    setBusy(true); setError('')
    try {
      const body = { name: draft.name, kind: draft.kind, description: draft.description, isActive: draft.isActive,
        questions: draft.questions.map(({ optionsText, ...q }) => ({ ...q, id: q.id || undefined, options: q.type === 'choice' ? (optionsText ?? '').split(',').map(s => s.trim()).filter(Boolean) : undefined })) }
      const saved = draft.id ? await apiPut<FormFull>(`/interview-forms/${draft.id}`, body) : await apiPost<FormFull>('/interview-forms', body)
      await reload()
      setSelId(saved.id); setDraft(toDraft({ ...saved, used: forms.find(f => f.id === saved.id)?.used ?? 0 })); setDirty(false)
      notify('Form saved')
    } catch (e) { setError(errMsg(e, 'Could not save the form.')) }
    finally { setBusy(false) }
  }

  async function duplicate(id: string) {
    setBusy(true)
    try { const f = await apiPost<FormFull>(`/interview-forms/${id}/duplicate`); await reload(); setSelId(f.id); setDraft(toDraft({ ...f, used: 0 })); setDirty(false); notify('Copy created') }
    catch (e) { notify(errMsg(e, 'Could not copy the form.'), 'error') }
    finally { setBusy(false) }
  }

  async function remove() {
    if (!draft?.id) return
    const used = forms.find(f => f.id === draft.id)?.used ?? 0
    if (!confirm(used ? `This form is on ${used} interview${used > 1 ? 's' : ''}, so it will be turned off (kept for the record). Continue?` : `Delete "${draft.name}"?`)) return
    setBusy(true)
    try {
      const r = await apiDelete<{ message: string }>(`/interview-forms/${draft.id}`)
      await reload(); notify(r.message)
      if (!used) { setSelId(null); setDraft(null) } else { setDraft(d => d && { ...d, isActive: false }) }
      setDirty(false)
    } catch (e) { notify(errMsg(e, 'Could not remove the form.'), 'error') }
    finally { setBusy(false) }
  }

  const thS: React.CSSProperties = { textAlign: 'center', background: P.gold, color: P.navy, fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', padding: '7px 10px' }
  const tdS: React.CSSProperties = { fontSize: 12.5, color: P.navy, padding: '0 10px', borderBottom: `1px solid ${P.border}`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }

  if (!draft) return (
    <div style={card}>
      <div style={bandStyle}>
        <h3 style={bandTitle}>Interview Forms</h3>
        <span style={bandPill}>{forms.length}</span>
        <span style={{ marginLeft: 12, fontSize: 12, color: '#CFE3F0' }}>The same form serves walk-in and scheduled interviews. Right-click a form to duplicate it.</span>
        <div style={{ marginLeft: 'auto' }}><Btn small tone="light" icon={IC.plus} onClick={() => open(null)}>New Form</Btn></div>
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', fontFamily: FONT }}>
        <thead><tr>
          <th style={{ ...thS, width: 44 }}>#</th><th style={{ ...thS, textAlign: 'left' }}>Form</th><th style={{ ...thS, textAlign: 'left' }}>Who it is for</th>
          <th style={{ ...thS, width: 100 }}>Questions</th><th style={{ ...thS, width: 110 }}>Interviews</th><th style={{ ...thS, width: 100 }}>Status</th>
        </tr></thead>
        <tbody>
          {forms.length === 0 && <tr><td colSpan={6} style={{ ...tdS, textAlign: 'center', height: 60, color: P.teal }}>No forms yet. Click New Form to make the first one.</td></tr>}
          {forms.map((x, i) => (
            <tr key={x.id} onClick={() => open(x)} onContextMenu={e => { e.preventDefault(); setCtx({ x: e.clientX, y: e.clientY, f: x }) }}
              title="Click to open, right-click to duplicate" style={{ cursor: 'pointer', background: i % 2 ? '#F7FBFC' : '#fff', opacity: x.isActive ? 1 : 0.6 }}>
              <td style={{ ...tdS, textAlign: 'center', color: P.teal, fontWeight: 700 }}>{i + 1}</td>
              <td style={{ ...tdS, fontWeight: 700 }}>{x.name}</td>
              <td style={tdS}>{x.description ?? ''}</td>
              <td style={{ ...tdS, textAlign: 'center' }}>{x.questions.length}</td>
              <td style={{ ...tdS, textAlign: 'center' }}>{x.used}</td>
              <td style={{ ...tdS, textAlign: 'center' }}><Pill bg={x.isActive ? '#D1FAE5' : '#FBE7DA'} text={x.isActive ? '#065F46' : '#8A3A10'}>{x.isActive ? 'In use' : 'Turned off'}</Pill></td>
            </tr>
          ))}
        </tbody>
      </table>
      {ctx && <>
        <div style={{ position: 'fixed', inset: 0, zIndex: 1200 }} onClick={() => setCtx(null)} onContextMenu={e => { e.preventDefault(); setCtx(null) }} />
        <div style={{ position: 'fixed', left: ctx.x, top: ctx.y, zIndex: 1201, background: '#fff', border: `1px solid ${P.border}`, borderRadius: 8, boxShadow: '0 10px 30px rgba(0,0,0,0.15)', padding: 4, minWidth: 160, fontFamily: FONT }}>
          {([['Open', () => open(ctx.f)], ['Duplicate', () => duplicate(ctx.f.id)]] as [string, () => void][]).map(([label, act]) => (
            <button key={label} type="button" onClick={() => { setCtx(null); act() }}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '7px 12px', border: 0, background: 'transparent', borderRadius: 6, fontSize: 12.5, fontWeight: 700, color: P.navy, cursor: 'pointer', fontFamily: FONT }}
              onMouseEnter={e => (e.currentTarget.style.background = P.fillTeal)} onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>{label}</button>
          ))}
        </div>
      </>}
    </div>
  )

  return (
    <div style={{ ...card, minHeight: 460 }}>
          <div style={bandStyle}>
            <h3 style={bandTitle}>{draft.id ? 'Edit Form' : 'New Form'}</h3>
            {draft.id && <span style={bandPill}>{draft.name}</span>}
            {draft.id && !draft.isActive && <Pill bg="#FBE7DA" text="#8A3A10">Turned off</Pill>}
            <span style={{ flex: 1 }} />
            {draft.id && <Btn small tone="danger" icon={IC.trash} onClick={remove} disabled={busy}>{(forms.find(f => f.id === draft.id)?.used ?? 0) ? 'Turn Off' : 'Delete'}</Btn>}
            <Btn small tone="light" onClick={back}>All Forms</Btn>
          </div>
          <div style={{ padding: '12px 18px', borderBottom: `1px solid ${P.border}`, flexShrink: 0 }}>
            <ErrorBox text={error} />
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1.6fr) auto', gap: 14, alignItems: 'end' }}>
              <Field label="Form name" required><input className={cls} value={draft.name} onChange={e => edit({ name: e.target.value })} placeholder="e.g. Medicare Agent" /></Field>
              <Field label="Description"><input className={cls} value={draft.description} onChange={e => edit({ description: e.target.value })} placeholder="Who this form is for" /></Field>
              <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 700, color: P.navy, cursor: 'pointer', paddingBottom: 7, whiteSpace: 'nowrap' }}>
                <input type="checkbox" checked={draft.isActive} onChange={e => edit({ isActive: e.target.checked })} style={{ accentColor: P.teal, width: 15, height: 15 }} /> In use
              </label>
            </div>
          </div>

          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 18px' }}>
            {/* Gold column header, as every CRM table */}
            <div style={{ display: 'grid', gridTemplateColumns: '28px minmax(0, 1fr) 170px 86px 88px', gap: 10, padding: '7px 10px', marginBottom: 6, borderRadius: 6, background: P.gold, fontFamily: FONT, fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: '#1a1a1a' }}>
              <span style={{ textAlign: 'center' }}>#</span><span>Question</span><span>Answer type</span><span>Required</span><span />
            </div>
            {draft.questions.map((q, i) => (
              <div key={i} style={{ padding: '7px 10px', marginBottom: 5, borderRadius: 8, border: '1.5px solid #D7E6EA', background: i % 2 ? '#F7FBFC' : '#fff' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '28px minmax(0, 1fr) 170px 86px 88px', gap: 10, alignItems: 'center' }}>
                  <span style={{ fontSize: 13, fontWeight: 800, color: P.teal, textAlign: 'center' }}>{i + 1}</span>
                  <input className={cls} value={q.label} onChange={e => editQ(i, { label: e.target.value })} placeholder="Type the question" />
                  <StyledSelect value={q.type} onChange={v => editQ(i, { type: v as QType })} options={(Object.keys(QTYPE_LABEL) as QType[]).map(t => ({ value: t, label: QTYPE_LABEL[t] }))} />
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, color: P.navy, cursor: 'pointer' }}>
                    <input type="checkbox" checked={!!q.required} onChange={e => editQ(i, { required: e.target.checked })} style={{ accentColor: P.teal, width: 15, height: 15 }} /> Yes
                  </label>
                  <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                    {[[IC.up, -1, i === 0], [IC.down, 1, i === draft.questions.length - 1]].map(([icon, by, off], k) => (
                      <button key={k} type="button" disabled={off as boolean} onClick={() => moveQ(i, by as number)} title={by === -1 ? 'Move up' : 'Move down'}
                        style={{ width: 26, height: 26, borderRadius: 7, border: `1px solid ${P.border}`, background: '#fff', color: P.navy, cursor: off ? 'default' : 'pointer', opacity: off ? 0.3 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <Svg d={icon as string} size={12} />
                      </button>
                    ))}
                    <button type="button" title="Remove question" disabled={draft.questions.length === 1} onClick={() => edit({ questions: draft.questions.filter((_, j) => j !== i) })}
                      style={{ width: 26, height: 26, borderRadius: 7, border: '1px solid #FCA5A5', background: '#fff', color: '#DC2626', cursor: draft.questions.length === 1 ? 'default' : 'pointer', opacity: draft.questions.length === 1 ? 0.3 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Svg d={IC.trash} size={12} />
                    </button>
                  </div>
                </div>
                {q.type === 'choice' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '28px minmax(0, 1fr)', gap: 10, marginTop: 6 }}>
                    <span />
                    <input className={cls} value={q.optionsText ?? ''} onChange={e => editQ(i, { optionsText: e.target.value })} placeholder="Options, separated by commas: e.g. Excellent, Good, Average, Weak" />
                  </div>
                )}
              </div>
            ))}
            <button type="button" onClick={() => edit({ questions: [...draft.questions, { id: '', label: '', type: 'text' }] })}
              style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px', borderRadius: 8, border: `1.5px dashed ${P.teal}88`, background: P.fillTeal, color: P.teal, fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: FONT }}>
              <Svg d={IC.plus} size={14} /> Add Question
            </button>
          </div>

          <footer style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 18px', borderTop: `1px solid ${P.border}`, background: '#FAFBFC', flexShrink: 0 }}>
            <span style={{ flex: 1, fontSize: 12.5, color: P.teal }}>
              {dirty ? 'Unsaved changes' : (forms.find(f => f.id === draft.id)?.used ?? 0) ? 'Interviews already done keep the questions they were asked.' : `${draft.questions.length} question${draft.questions.length === 1 ? '' : 's'}`}
            </span>
            {dirty && <Btn onClick={() => open(forms.find(f => f.id === draft.id) ?? null, true)}>Discard</Btn>}
            <Btn tone="primary" icon={IC.check} onClick={save} disabled={busy || !dirty}>{busy ? 'Saving...' : 'Save Form'}</Btn>
          </footer>
    </div>
  )
}
