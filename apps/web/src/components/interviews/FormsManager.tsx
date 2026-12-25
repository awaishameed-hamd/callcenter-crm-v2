'use client'

// HR's interview forms: one per role (Medicare, Final Expense, Auto, Manager...) and walk-in
// versions. HR adds, removes, reorders and edits questions; a form already used on interviews is
// turned off rather than deleted, and the interviews keep the questions they were asked.

import { useState } from 'react'
import { P } from '@/lib/palette'
import { apiDelete, apiPost, apiPut, errMsg } from '@/lib/api'
import StyledSelect from '@/components/ui/StyledSelect'
import { Field, Svg } from '@/components/sales/saleUi'
import DataTable from '@/components/ui/DataTable'
import { RowMenu, useRowMenu } from '@/components/ui/RowMenu'
import { PrimaryButton, PlusIcon } from '@/components/ui/PageChrome'
import { FONT, IC, QTYPE_LABEL, Btn, ErrorBox, Panel, Pill, ScreenHead, inputCls, type FormFull, type Kind, type QType, type Question } from './shared'

type Draft = { id: string | null; name: string; kind: Kind; description: string; isActive: boolean; questions: (Question & { optionsText?: string })[] }
const blank = (): Draft => ({ id: null, name: '', kind: 'SCHEDULED', description: '', isActive: true, questions: [{ id: '', label: '', type: 'text' }] })
const toDraft = (f: FormFull): Draft => ({ id: f.id, name: f.name, kind: f.kind, description: f.description ?? '', isActive: f.isActive, questions: f.questions.map(q => ({ ...q, optionsText: (q.options ?? []).join(', ') })) })

export default function FormsManager({ forms, reload, notify, onBack }: { forms: FormFull[]; reload: () => Promise<unknown>; onBack: () => void; notify: (m: string, t?: 'success' | 'error') => void }) {
  // The list first; a form opens full width
  const [draft, setDraft] = useState<Draft | null>(null)
  const menu = useRowMenu<FormFull>()
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const open = (f: FormFull | null, discard = false) => {
    if (dirty && !discard && !confirm('Discard the changes to this form?')) return
    setDraft(f ? toDraft(f) : blank()); setDirty(false); setError('')
  }
  const back = () => { if (dirty && !confirm('Discard the changes to this form?')) return; setDraft(null); setDirty(false); setError('') }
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
      setDraft(toDraft({ ...saved, used: forms.find(f => f.id === saved.id)?.used ?? 0 })); setDirty(false)
      notify('Form saved')
    } catch (e) { setError(errMsg(e, 'Could not save the form.')) }
    finally { setBusy(false) }
  }

  async function duplicate(id: string) {
    setBusy(true)
    try { const f = await apiPost<FormFull>(`/interview-forms/${id}/duplicate`); await reload(); setDraft(toDraft({ ...f, used: 0 })); setDirty(false); notify('Copy created') }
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
      setDraft(d => (used && d ? { ...d, isActive: false } : null))
      setDirty(false)
    } catch (e) { notify(errMsg(e, 'Could not remove the form.'), 'error') }
    finally { setBusy(false) }
  }

  if (!draft) return (
    <>
      <ScreenHead title="Interview Form" sub="One form for walk-in and scheduled interviews" onBack={onBack} actions={<PrimaryButton onClick={() => open(null)}><PlusIcon /> New Form</PrimaryButton>} />
      <DataTable<FormFull> id="interview-forms" rows={forms} rowKey={x => x.id} onRowClick={x => open(x)} onRowContextMenu={(e, x) => menu.open(e, x)}
        emptyText="No forms yet. Click New Form to make the first one." rowStyle={x => (x.isActive ? undefined : { opacity: 0.6 })}
        columns={[
          { key: 'n', label: '#', width: 44, resizable: false, render: (_, i) => i + 1 },
          { key: 'name', label: 'Form', width: 240, render: x => <b>{x.name}</b> },
          { key: 'description', label: 'Who It Is For', width: 420, render: x => x.description ?? '' },
          { key: 'questions', label: 'Questions', width: 100, align: 'center', render: x => x.questions.length },
          { key: 'used', label: 'Interviews', width: 100, align: 'center' },
          { key: 'isActive', label: 'Status', width: 110, align: 'center', render: x => <Pill bg={x.isActive ? '#D1FAE5' : '#FBE7DA'} text={x.isActive ? '#065F46' : '#8A3A10'}>{x.isActive ? 'In use' : 'Turned off'}</Pill> },
        ]} />
      {menu.menu && <RowMenu at={menu.menu} onClose={menu.close} actions={[{ label: 'Open', onClick: () => open(menu.menu!.row) }, { label: 'Duplicate', onClick: () => duplicate(menu.menu!.row.id) }]} />}
    </>
  )

  return (
    <>
          <ScreenHead title={draft.id ? 'Edit Form' : 'New Form'} sub={draft.id ? `${draft.name}${draft.isActive ? '' : ', turned off'}` : undefined} onBack={back}
            actions={<>
              {draft.id && <Btn tone="danger" icon={IC.trash} onClick={remove} disabled={busy}>{(forms.find(f => f.id === draft.id)?.used ?? 0) ? 'Turn Off' : 'Delete'}</Btn>}
              {dirty && <Btn onClick={() => open(forms.find(f => f.id === draft.id) ?? null, true)}>Discard</Btn>}
              <Btn tone="primary" icon={IC.check} onClick={save} disabled={busy || !dirty}>{busy ? 'Saving...' : 'Save Form'}</Btn>
            </>} />
          <ErrorBox text={error} />
          <div style={{ marginBottom: 12 }}><Panel title="Form" icon={IC.form}>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1.6fr) auto', gap: 14, alignItems: 'end' }}>
              <Field label="Form name" required><input className={inputCls} value={draft.name} onChange={e => edit({ name: e.target.value })} placeholder="e.g. Medicare Agent" /></Field>
              <Field label="Who it is for"><input className={inputCls} value={draft.description} onChange={e => edit({ description: e.target.value })} placeholder="Shown in the list of forms" /></Field>
              <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 700, color: P.navy, cursor: 'pointer', paddingBottom: 11, whiteSpace: 'nowrap' }}>
                <input type="checkbox" checked={draft.isActive} onChange={e => edit({ isActive: e.target.checked })} style={{ accentColor: P.teal, width: 15, height: 15 }} /> In use
              </label>
            </div>
          </Panel></div>

          <Panel title="Questions" icon={IC.list} badge={draft.questions.length}>
            {(forms.find(f => f.id === draft.id)?.used ?? 0) > 0 && <p style={{ margin: '0 0 10px', fontSize: 12.5, color: P.teal }}>Interviews already done keep the questions they were asked.</p>}
            <div style={{ display: 'grid', gridTemplateColumns: '28px minmax(0, 1fr) 170px 86px 88px', gap: 10, padding: '7px 10px', marginBottom: 6, borderRadius: 6, background: P.gold, fontFamily: FONT, fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: '#1a1a1a' }}>
              <span style={{ textAlign: 'center' }}>#</span><span>Question</span><span>Answer type</span><span>Required</span><span />
            </div>
            {draft.questions.map((q, i) => (
              <div key={i} style={{ padding: '5px 10px', marginBottom: 5, borderRadius: 8, border: '1.5px solid #D7E6EA', background: '#fff' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '28px minmax(0, 1fr) 170px 86px 88px', gap: 10, alignItems: 'center' }}>
                  <span style={{ fontSize: 13, fontWeight: 800, color: P.teal, textAlign: 'center' }}>{i + 1}</span>
                  <input className={inputCls} value={q.label} onChange={e => editQ(i, { label: e.target.value })} placeholder="Type the question" />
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
                    <input className={inputCls} value={q.optionsText ?? ''} onChange={e => editQ(i, { optionsText: e.target.value })} placeholder="Options, separated by commas: e.g. Excellent, Good, Average, Weak" />
                  </div>
                )}
              </div>
            ))}
            <button type="button" onClick={() => edit({ questions: [...draft.questions, { id: '', label: '', type: 'text' }] })}
              style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px', borderRadius: 8, border: `1.5px dashed ${P.teal}88`, background: P.fillTeal, color: P.teal, fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: FONT }}>
              <Svg d={IC.plus} size={14} /> Add Question
            </button>
          </Panel>
    </>
  )
}
