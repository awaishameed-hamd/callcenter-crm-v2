import { useState } from 'react'
import { errMsg } from '@/lib/api'

/** The Approvals "Permanently Delete Record" popup (user, 2026-12-11), for deleting or excluding WhatsApp entries. */
export default function ConfirmPermanent({ title, name, label, onConfirm, onClose, children }: {
  title: string; name: React.ReactNode; label: string; onConfirm: () => Promise<void>; onClose: () => void; children: React.ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function go() {
    setBusy(true); setError('')
    try { await onConfirm() } catch (e) { setError(errMsg(e, 'Could not do that.')) } finally { setBusy(false) }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4">
        <h3 className="text-base font-bold text-gray-800">{title}</h3>
        <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 space-y-1">
          <p className="text-sm font-semibold text-red-800">{name}</p>
        </div>
        {error && <p className="text-sm font-semibold text-red-700">{error}</p>}
        <p className="text-sm text-gray-600">{children}</p>
        <div className="flex justify-end gap-3 pt-1">
          <button onClick={onClose} disabled={busy} className="px-4 py-2 rounded-lg border border-gray-300 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors">Cancel</button>
          <button onClick={go} disabled={busy} className="px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-700 transition-colors disabled:opacity-60">{busy ? 'Working' : label}</button>
        </div>
      </div>
    </div>
  )
}
