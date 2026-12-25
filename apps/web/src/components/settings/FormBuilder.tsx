'use client'

// Line Form, Sale Form and Profile Form under Settings (user, 2026-12-26): the form drawn the way people fill it in, and beside
// it the settings of the field that is picked. Nothing opens in a popup but the red delete question.

import { useState } from 'react'
import type { FormField } from '@/types'
import { P } from '@/lib/palette'
import StyledSelect from '@/components/ui/StyledSelect'
import { DeleteConfirm } from '@/components/ui/DeleteConfirm'
import { PopField, PopCheck, popBtn, popInput, popLink, popNote } from '@/components/ui/Ribbon'
import { HEAD, HEAD_INK } from '@/components/sales/saleUi'
import { FIELD_TYPES, WIDTH_OPTS, NO_PLACEHOLDER, Spinner, type SetToast } from '@/components/crm/shared'
import { useFormFields } from '@/components/crm/useFormFields'

const F = "'Aptos', sans-serif", LINE = '#D3E1E6', RED = '#B91C1C'
const SPAN: Record<string, number> = { full: 6, two_thirds: 4, half: 3, third: 2 }
const card: React.CSSProperties = { background: '#fff', border: `1px solid ${LINE}`, borderRadius: 8, boxShadow: '0 1px 4px rgba(19,46,87,0.10)', minWidth: 0 }
const step = (off: boolean, color: string): React.CSSProperties => ({ border: 0, background: 'none', padding: '0 3px', fontSize: 10, color, opacity: off ? 0.25 : 1, cursor: off ? 'default' : 'pointer' })

/** Where the choices of a dropdown come from when they are not its own */
const from = (f: FormField) => f.optionsFromVerticals ? 'Verticals' : ['client_id', 'did_code'].includes(f.fieldKey) ? 'DIDs' : ''

/** What stands in the empty box of a field on the form */
const inBox = (f: FormField) => !f.isVisible ? 'Hidden' : f.fieldType === 'select' ? from(f) ? `From ${from(f)}` : `${f.options?.length ?? 0} choices`
  : f.fieldType === 'date' ? 'dd/mm/yyyy' : f.fieldType === 'amount_usd' ? '$ 0.00' : f.fieldType === 'amount_pkr' ? 'Rs 0.00' : f.placeholder ?? ''

/** The key a new field is kept under, made from its label */
function keyOf(label: string, taken: string[]) {
  const k = label.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '').replace(/^_+|_+$/g, '').slice(0, 50), base = /^[a-z]/.test(k) ? k : `field_${k}`.replace(/_$/, '')
  for (let n = 1; ; n++) { const key = n === 1 ? base : `${base}_${n}`; if (!taken.includes(key)) return key }
}

export default function FormBuilder({ formType, formLabel, setToast }: { formType: string; formLabel: string; setToast: SetToast }) {
  const form = useFormFields(formType, setToast), { fields, sectionOrder: sections, grouped } = form
  const [pick, setPick] = useState(''), [draft, setDraft] = useState<FormField | null>(null)   // the field picked, or the new one being filled in
  const [edited, setEdited] = useState(false), [removing, setRemoving] = useState<FormField | null>(null)
  const [section, setSection] = useState<string | null>(null), [busy, setBusy] = useState(false)
  if (form.loading) return <Spinner />

  const cur = draft ?? fields.find(f => f.fieldKey === pick) ?? sections.flatMap(s => grouped[s] ?? [])[0]
  const touch = (fn: () => void) => { fn(); setEdited(true) }
  const change = (c: Partial<FormField>) => (draft ? setDraft({ ...draft, ...c }) : touch(() => form.updateField(cur.fieldKey, c)))
  const setType = (t: string) => t && t !== cur.fieldType && change({ fieldType: t, colSpan: t === 'textarea' ? 'full' : cur.colSpan === 'full' ? 'third' : cur.colSpan,
    options: t === 'select' ? cur.options ?? [] : null, ...(NO_PLACEHOLDER.includes(t) ? { placeholder: null } : {}) })
  const wrong = (f: FormField) => !f.label.trim() ? 'A field has no label.' : f.fieldType === 'select' && !from(f) && !f.options?.some(o => o.trim()) ? `Add at least one choice to ${f.label}.` : ''
  const startNew = (s: string) => setDraft({ fieldKey: '', label: '', fieldType: 'text', placeholder: null, section: s, colSpan: 'third', textareaRows: 3, isVisible: true, isRequired: false, options: null, sortOrder: 9999, isCore: false })

  async function save() {
    const bad = fields.find(f => wrong(f))
    if (bad) { setPick(bad.fieldKey); return setToast({ type: 'error', message: wrong(bad) }) }
    if (await form.handleSave()) setEdited(false)
  }
  async function add() {
    if (!draft) return
    const why = wrong(draft)
    if (why) return setToast({ type: 'error', message: why })
    setBusy(true)
    try { const made = await form.addField({ ...draft, label: draft.label.trim(), fieldKey: keyOf(draft.label, fields.map(f => f.fieldKey)) }); setPick(made.fieldKey); setDraft(null) }
    catch { /* said by a toast */ } finally { setBusy(false) }
  }
  function addSection() { if (section !== null && form.addSection(section)) setSection(null) }

  const peers = grouped[cur?.section || 'General'] ?? [], at = peers.findIndex(f => f.fieldKey === cur?.fieldKey)
  const head = formType === 'sale' ? { background: HEAD, color: HEAD_INK } : { background: '#fff', color: P.teal }   // the sale boxes wear their own colour
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start', fontFamily: F }}>
      <div style={{ flex: '1 1 520px', minWidth: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(400px, 100%), 1fr))', gap: 12, alignItems: 'start' }}>
        {sections.map((s, n) => (
          <section key={s} aria-label={s} style={card}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, height: 30, padding: '0 8px 0 6px', borderBottom: `1px solid ${LINE}`, borderRadius: '7px 7px 0 0', ...head }}>
              <SectionName name={s} onRename={to => touch(() => form.renameSection(s, to))} />
              <button type="button" aria-label={`Move ${s} up`} title="Move up" disabled={n === 0} onClick={() => touch(() => form.moveSection(n, -1))} style={step(n === 0, head.color)}>▲</button>
              <button type="button" aria-label={`Move ${s} down`} title="Move down" disabled={n === sections.length - 1} onClick={() => touch(() => form.moveSection(n, 1))} style={step(n === sections.length - 1, head.color)}>▼</button>
              {grouped[s]?.length ? null : <button type="button" onClick={() => form.deleteSection(s)} style={{ ...popLink(RED), marginLeft: 4 }}>Remove</button>}
              <button type="button" onClick={() => startNew(s)} style={{ ...popLink(head.color), marginLeft: 6, whiteSpace: 'nowrap' }}>+ Field</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 4, padding: 6 }}>
              {(grouped[s] ?? []).map(f => {
                const on = !draft && f.fieldKey === cur?.fieldKey
                return (
                  <button key={f.fieldKey} type="button" aria-pressed={on} title={f.label} onClick={() => { setDraft(null); setPick(f.fieldKey) }} className={on ? undefined : 'hover:bg-[#F0F8F9]'}
                    style={{ gridColumn: `span ${SPAN[f.colSpan] ?? 2}`, minWidth: 0, padding: '3px 5px 5px', border: `1px solid ${on ? P.teal : 'transparent'}`, borderRadius: 6, background: on ? '#E5F3F5' : undefined, textAlign: 'left', cursor: 'pointer', fontFamily: F, opacity: f.isVisible ? 1 : 0.55 }}>
                    <span className="block truncate" style={{ fontSize: 11, fontWeight: 700, color: P.navy }}>{f.label}{f.isRequired && f.isVisible && <span style={{ color: RED }}> *</span>}</span>
                    <span className="block truncate" style={{ height: f.fieldType === 'textarea' ? 40 : 22, marginTop: 2, padding: '0 6px', border: `1px ${f.isVisible ? 'solid' : 'dashed'} ${LINE}`, borderRadius: 4, background: '#fff', fontSize: 11, lineHeight: '20px', color: P.teal }}>{inBox(f)}</span>
                  </button>
                )
              })}
              {!grouped[s]?.length && <p style={{ ...popNote, gridColumn: 'span 6', padding: '4px 5px' }}>No fields yet. A section without one is not kept.</p>}
            </div>
          </section>
        ))}
        {section === null
          ? <button type="button" onClick={() => setSection('')} style={{ height: 30, border: `1px dashed ${P.teal}`, borderRadius: 8, background: 'none', color: P.teal, fontFamily: F, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>+ Section</button>
          : <div style={{ display: 'flex', gap: 6 }}>
              <input autoFocus value={section} onChange={e => setSection(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addSection(); if (e.key === 'Escape') setSection(null) }} placeholder="Name of the section" aria-label="Name of the section" maxLength={100} style={popInput} />
              <button type="button" onClick={addSection} style={popBtn(P.teal)}>Add</button><button type="button" onClick={() => setSection(null)} style={popBtn('#fff', P.navy, LINE)}>Cancel</button>
            </div>}
      </div>

      {cur && (
        <aside aria-label="Field settings" style={{ ...card, flex: '0 1 300px', minWidth: 260, position: 'sticky', top: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, padding: '10px 12px 12px' }}>
            <h3 className="truncate" style={{ margin: 0, font: 'var(--title-side)', textTransform: 'uppercase', color: P.teal }}>{draft ? 'New Field' : cur.label || 'Field'}</h3>
            <PopField label="Label"><input key={draft ? 'new' : cur.fieldKey} autoFocus={!!draft} value={cur.label} maxLength={100} onChange={e => change({ label: e.target.value })} style={popInput} /></PopField>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
              <PopField label="Type"><StyledSelect compact value={cur.fieldType} onChange={setType} options={FIELD_TYPES} /></PopField>
              <PopField label="Section"><StyledSelect compact value={cur.section || 'General'} onChange={v => v && change({ section: v })} options={sections.map(s => ({ value: s, label: s }))} /></PopField>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <div style={{ flex: 1 }}><PopField label="Width">
                <div role="group" aria-label="Width" style={{ display: 'flex', border: `1px solid ${LINE}`, borderRadius: 5, overflow: 'hidden' }}>
                  {[...WIDTH_OPTS].reverse().map((w, i) => { const on = (cur.colSpan || 'third') === w.value; return <button key={w.value} type="button" aria-pressed={on} onClick={() => change({ colSpan: w.value })} style={{ flex: 1, height: 25, border: 0, borderLeft: i ? `1px solid ${LINE}` : 0, background: on ? P.teal : '#fff', color: on ? '#fff' : P.navy, fontFamily: F, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>{w.value === 'full' ? 'Full' : w.label}</button> })}
                </div></PopField></div>
              {cur.fieldType === 'textarea' && <div style={{ width: 60 }}><PopField label="Rows"><input inputMode="numeric" value={cur.textareaRows || ''} onChange={e => change({ textareaRows: Math.min(20, Number(e.target.value.replace(/\D/g, ''))) })} style={{ ...popInput, textAlign: 'center' }} /></PopField></div>}
            </div>
            {!NO_PLACEHOLDER.includes(cur.fieldType) && <PopField label="Hint in the empty box"><input value={cur.placeholder ?? ''} maxLength={255} onChange={e => change({ placeholder: e.target.value })} style={popInput} /></PopField>}
            <div style={{ display: 'flex', gap: 18 }}>
              <PopCheck on={!!cur.isVisible} disabled={cur.isCore} onChange={v => change({ isVisible: v, ...(v ? {} : { isRequired: false }) })}>On the form</PopCheck>
              <PopCheck on={cur.isRequired} disabled={!cur.isVisible} onChange={v => change({ isRequired: v })}>Must be filled in</PopCheck>
            </div>
            {cur.fieldType === 'select' && (from(cur) ? <p style={popNote}>Its choices are kept under Clients, {from(cur)}.</p>
              : <PopField label="Choices"><Choices key={draft ? 'new' : cur.fieldKey} list={cur.options ?? []} onChange={options => change({ options })} /></PopField>)}
            {!draft && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button type="button" disabled={at <= 0} onClick={() => touch(() => form.moveField(cur.section || 'General', at, -1))} style={{ ...popBtn('#fff', P.teal, LINE), padding: '0 9px', opacity: at <= 0 ? 0.4 : 1 }}>◀ Earlier</button>
                <button type="button" disabled={at === peers.length - 1} onClick={() => touch(() => form.moveField(cur.section || 'General', at, 1))} style={{ ...popBtn('#fff', P.teal, LINE), padding: '0 9px', opacity: at === peers.length - 1 ? 0.4 : 1 }}>Later ▶</button>
                {!cur.isCore && <button type="button" onClick={() => setRemoving(cur)} style={{ ...popLink(RED), marginLeft: 'auto' }}>Delete</button>}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 7, padding: '8px 12px 10px', borderTop: `1px solid ${LINE}` }}>
            {draft ? <>
              <button type="button" onClick={() => setDraft(null)} style={popBtn('#fff', P.navy, LINE)}>Cancel</button>
              <button type="button" onClick={add} disabled={busy} style={{ ...popBtn(P.teal), opacity: busy ? 0.55 : 1 }}>{busy ? 'Adding…' : 'Add Field'}</button>
            </> : <>
              <button type="button" onClick={() => { setEdited(false); form.loadFields() }} disabled={!edited || form.saving} style={{ ...popBtn('#fff', P.navy, LINE), opacity: edited ? 1 : 0.5 }}>Undo</button>
              <button type="button" onClick={save} disabled={!edited || form.saving} style={{ ...popBtn(P.teal), opacity: edited && !form.saving ? 1 : 0.5 }}>{form.saving ? 'Saving…' : 'Save Changes'}</button>
            </>}
          </div>
        </aside>
      )}

      {removing && (
        <DeleteConfirm eyebrow={formLabel.toUpperCase()} title="Delete Field" name={removing.label} confirmLabel="Delete" onClose={() => setRemoving(null)}
          onConfirm={async () => { await form.deleteField(removing.fieldKey); setRemoving(null) }}>
          This removes the field from the {formLabel}. This cannot be undone.
        </DeleteConfirm>
      )}
    </div>
  )
}

/** The heading of a section, reworded where it stands: kept on Enter or when left */
function SectionName({ name, onRename }: { name: string; onRename: (to: string) => void }) {
  const [v, setV] = useState(name)
  return <input value={v} aria-label={`Name of the section ${name}`} title="Click to rename" maxLength={100} onChange={e => setV(e.target.value)} className="rounded border border-transparent bg-transparent hover:border-[#8CC7D0] focus:border-[#1E8496] focus:bg-white focus:outline-none"
    onBlur={() => { const to = v.trim(); setV(name); if (to && to !== name) onRename(to) }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setV(name) }}
    style={{ flex: 1, minWidth: 0, height: 22, padding: '0 5px', font: 'var(--card-label)', fontSize: 12.5, letterSpacing: '0.03em', textTransform: 'uppercase', color: 'inherit' }} />
}

function Choices({ list, onChange }: { list: string[]; onChange: (list: string[]) => void }) {
  const [add, setAdd] = useState('')
  const move = (i: number, to: number) => { const l = [...list]; l.splice(to, 0, ...l.splice(i, 1)); onChange(l) }
  const addOne = () => { const t = add.trim(); if (t && !list.includes(t)) onChange([...list, t]); setAdd('') }
  return (
    <>
      <div style={{ maxHeight: 216, overflowY: 'auto', border: list.length ? `1px solid ${LINE}` : 0, borderRadius: 5, marginBottom: 5 }}>
        {list.map((o, i) => (
          <div key={i} className="focus-within:bg-[#F0F8F9]" style={{ display: 'flex', alignItems: 'center', height: 27, padding: '0 5px', borderTop: i ? `1px solid ${LINE}` : 0 }}>
            <input value={o} aria-label={`Choice ${i + 1}`} onChange={e => onChange(list.map((x, j) => (j === i ? e.target.value : x)))} style={{ flex: 1, minWidth: 0, height: 24, border: 0, outline: 'none', background: 'transparent', fontFamily: F, fontSize: 12.5, color: P.navy }} />
            <button type="button" aria-label={`Move ${o} up`} disabled={i === 0} onClick={() => move(i, i - 1)} style={step(i === 0, P.teal)}>▲</button>
            <button type="button" aria-label={`Move ${o} down`} disabled={i === list.length - 1} onClick={() => move(i, i + 1)} style={step(i === list.length - 1, P.teal)}>▼</button>
            <button type="button" aria-label={`Remove ${o}`} title="Remove" onClick={() => onChange(list.filter((_, j) => j !== i))} style={{ width: 20, border: 0, background: 'none', color: RED, fontSize: 15, lineHeight: 1, cursor: 'pointer' }}>×</button>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6 }}>
        <input value={add} onChange={e => setAdd(e.target.value)} onKeyDown={e => e.key === 'Enter' && addOne()} placeholder="Add a choice" aria-label="Add a choice" style={popInput} />
        <button type="button" onClick={addOne} disabled={!add.trim()} style={{ ...popBtn('#fff', P.teal, P.teal), height: 27, opacity: add.trim() ? 1 : 0.5 }}>Add</button>
      </div>
    </>
  )
}
