'use client'

// My Team > Add from Interviews: the selected candidates who are not in My Team yet. A click fills the new profile form
// from the candidate, and saving it links the profile to the interview.

import { useEffect, useState } from 'react'
import { apiGet, errMsg } from '@/lib/api'
import DataTable from '@/components/ui/DataTable'
import { Modal, ModalHead, ErrorBox, fmtDate, type InterviewRow } from './shared'

export default function SelectedPicker({ onPick, onClose }: { onPick: (interviewId: string) => void; onClose: () => void }) {
  const [page, setPage] = useState<{ data: InterviewRow[]; total: number } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { apiGet<{ data: InterviewRow[]; total: number }>('/interviews', { view: 'to_add' }).then(setPage).catch(e => setError(errMsg(e, 'Could not load the candidates.'))) }, [])
  const rows = page?.data ?? []
  return (
    <Modal width={760} onClose={onClose}>
      <ModalHead title="Add from Interviews" sub="Selected candidates who are not in My Team yet" onClose={onClose} />
      <div style={{ padding: 14, overflowY: 'auto' }}>
        <ErrorBox text={error} />
        <DataTable<InterviewRow> rows={rows} loading={!page && !error} rowKey={r => r.id} onRowClick={r => onPick(r.id)} containerStyle={{ borderRadius: 8 }}
          emptyText="Nobody is waiting. Give a candidate the result Selected in Interviews first."
          columns={[
            { key: 'n', label: '#', width: 40, resizable: false, render: (_, i) => i + 1 },
            { key: 'name', label: 'Candidate', width: 200, resizable: false, render: r => <b title={r.candidate.fullName}>{r.candidate.fullName}</b> },
            { key: 'phone', label: 'Phone', width: 120, resizable: false, render: r => r.candidate.phone },
            { key: 'position', label: 'Position', width: 190, resizable: false },
            { key: 'selected', label: 'Selected On', width: 120, resizable: false, render: r => fmtDate(r.completedAt) },
          ]} />
        {page && page.total > rows.length && <p style={{ margin: '10px 2px 0', fontSize: 12 }}>The latest {rows.length} of {page.total}. The rest are in Interviews, Decisions, Not in My Team yet.</p>}
      </div>
    </Modal>
  )
}
