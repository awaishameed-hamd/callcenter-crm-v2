'use client'

// The fields of the sale, line or profile form and everything that can be done to them, for the form builder of Settings
// (settings/FormBuilder) and the one in a popup on Sales Report and Profile (FormManagementTab).

import { useState, useEffect, useCallback, useMemo } from 'react'
import { apiGet, apiPost, apiPut, apiDelete, errMsg, errFields } from '@/lib/api'
import type { FormField } from '@/types'
import type { SetToast } from './shared'

export const toUpdate = (f: FormField, sortOrder: number) => ({
  fieldKey: f.fieldKey, label: f.label, fieldType: f.fieldType, placeholder: f.placeholder ?? null, isVisible: !!f.isVisible,
  isRequired: !!f.isVisible && f.isRequired, sortOrder, section: f.section ?? null, options: f.options ?? null,
  colSpan: f.colSpan ?? 'third', textareaRows: f.textareaRows ?? 3,
})

export function useFormFields(formType: string, setToast: SetToast) {
  const [fields, setFields]             = useState<FormField[]>([])
  const [sectionOrder, setSectionOrder] = useState<string[]>([])
  const [loading, setLoading]           = useState(true)
  const [saving, setSaving]             = useState(false)

  const loadFields = useCallback(async () => {
    setLoading(true)
    try {
      const data = await apiGet<FormField[]>('/crm/form-fields', { formType })
      setFields(data)
      const order: string[] = []
      data.forEach(f => { const s = f.section || 'General'; if (!order.includes(s)) order.push(s) })
      setSectionOrder(order)
    } catch {
      setToast({ type: 'error', message: 'Failed to load form fields.' })
    } finally { setLoading(false) }
  }, [formType, setToast])

  useEffect(() => { loadFields() }, [loadFields])

  const grouped = useMemo(() => {
    const map: Record<string, FormField[]> = {}
    sectionOrder.forEach(s => { map[s] = [] })
    fields.forEach(f => { const s = f.section || 'General'; (map[s] ??= []).push(f) })
    return map
  }, [fields, sectionOrder])

  const updateField = (fieldKey: string, changes: Partial<FormField>) =>
    setFields(fs => fs.map(f => f.fieldKey === fieldKey ? { ...f, ...changes } : f))

  const moveField = (sectionName: string, idx: number, dir: number) => {
    const sf = fields.filter(f => (f.section || 'General') === sectionName)
    const target = idx + dir
    if (target < 0 || target >= sf.length) return
    ;[sf[idx], sf[target]] = [sf[target], sf[idx]]
    const result: FormField[] = []
    sectionOrder.forEach(s => result.push(...(s === sectionName ? sf : fields.filter(f => (f.section || 'General') === s))))
    setFields(result)
  }

  const renameSection = (oldName: string, newName: string) => {
    if (!newName || newName === oldName) return
    if (sectionOrder.includes(newName)) { setToast({ type: 'error', message: `Section "${newName}" already exists.` }); return }
    setFields(fs => fs.map(f => (f.section || 'General') === oldName ? { ...f, section: newName } : f))
    setSectionOrder(o => o.map(s => s === oldName ? newName : s))
  }

  const moveSection = (idx: number, dir: number) => {
    const target = idx + dir
    if (target < 0 || target >= sectionOrder.length) return
    const next = [...sectionOrder]
    ;[next[idx], next[target]] = [next[target], next[idx]]
    setSectionOrder(next)
  }

  const deleteSection = (name: string) => {
    if (fields.some(f => (f.section || 'General') === name)) { setToast({ type: 'error', message: 'Move or delete all fields in this section first.' }); return }
    setSectionOrder(o => o.filter(s => s !== name))
  }

  /** Whether it was added */
  const addSection = (name: string) => {
    const n = name.trim()
    if (!n) return false
    if (sectionOrder.includes(n)) { setToast({ type: 'error', message: `Section "${n}" already exists.` }); return false }
    setSectionOrder(o => [...o, n])
    return true
  }

  const addField = async (data: Record<string, unknown>) => {
    try {
      const created = await apiPost<FormField>('/crm/form-fields', { ...data, formType })
      setFields(fs => [...fs, created])
      if (created.section && !sectionOrder.includes(created.section)) setSectionOrder(o => [...o, created.section!])
      setToast({ type: 'success', message: `Field "${created.label}" added.` })
      return created
    } catch (err) {
      setToast({ type: 'error', message: errFields(err).fieldKey?.[0] ?? errMsg(err, 'Failed to add field.') })
      throw err
    }
  }

  // Asked in the red delete popup; a failure shows inside it
  const deleteField = async (fieldKey: string) => {
    await apiDelete(`/crm/form-fields/${formType}/${fieldKey}`)
    setFields(fs => fs.filter(f => f.fieldKey !== fieldKey))
    setToast({ type: 'success', message: 'Field deleted.' })
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      const ordered: FormField[] = []
      sectionOrder.forEach(s => { if (grouped[s]) ordered.push(...grouped[s]) })
      await apiPut('/crm/form-fields', { formType, fields: ordered.map((f, i) => toUpdate(f, i + 1)) })
      setToast({ type: 'success', message: 'Form configuration saved!' })
      return true
    } catch (err) {
      setToast({ type: 'error', message: errMsg(err, 'Failed to save changes.') })
    } finally { setSaving(false) }
  }

  return { fields, setFields, sectionOrder, setSectionOrder, loading, saving, loadFields, grouped, updateField, moveField, renameSection, moveSection, deleteSection, addSection, addField, deleteField, handleSave }
}
