import { useState } from 'react'
import { api } from '../api'
import { Empty, ErrorBanner, ListSkeleton, Modal, Pager, Pill, fmtDate, runAction, useAsync } from '../ui'

export function Verifications() {
  const [page, setPage] = useState(1)
  const { data, loading, error, reload } = useAsync(() => api.verifications(page), [page])
  const [reject, setReject] = useState<{ tutorId: string; name: string } | null>(null)

  const approve = async (tutorId: string) => {
    if (await runAction(() => api.approve(tutorId), 'Tutor approved — now discoverable')) reload()
  }

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Onboarding</div>
        <h2>Verification review</h2>
        <p>Approve a tutor’s result slip and live-photo ID to make their profile discoverable in search.</p>
      </div>

      {loading ? <ListSkeleton /> :
        error ? <ErrorBanner message={error} onRetry={reload} /> :
        !data?.items.length ? <Empty title="Queue is clear" hint="No tutors are awaiting verification." /> :
        <div className="list">
          {data.items.map((v) => (
            <div key={v.tutorId} className="rec">
              <div className="rec-main">
                <div className="rec-top">
                  <span className="rec-title">{v.name}</span>
                  <Pill value={v.verificationState} />
                  <span className="id">tutor #{v.tutorId}{v.email ? ` · ${v.email}` : ''}</span>
                </div>
                <div className="rec-fields">
                  {v.documents.length === 0 && <span className="muted">No documents submitted</span>}
                  {v.documents.map((d) => (
                    <span key={d.id}><b>{d.type.replace(/_/g, ' ')}</b><span className="mono" title={d.fileRef}>{d.fileRef.slice(0, 22)}{d.fileRef.length > 22 ? '…' : ''}</span> · {fmtDate(d.createdAt)}</span>
                  ))}
                </div>
              </div>
              <div className="rec-actions">
                <button className="btn sm danger" onClick={() => setReject({ tutorId: v.tutorId, name: v.name })}>Reject</button>
                <button className="btn sm primary" onClick={() => approve(v.tutorId)}>Approve</button>
              </div>
            </div>
          ))}
        </div>}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}

      {reject && <RejectDialog target={reject} onClose={() => setReject(null)} onDone={() => { setReject(null); reload() }} />}
    </>
  )
}

function RejectDialog({ target, onClose, onDone }: { target: { tutorId: string; name: string }; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    const ok = await runAction(() => api.reject(target.tutorId, reason), 'Verification rejected')
    setBusy(false)
    if (ok) onDone()
  }
  return (
    <Modal title={`Reject ${target.name}`} sub="The tutor stays hidden from search and can resubmit." onClose={onClose}>
      <div className="field">
        <label htmlFor="reason">Reason (optional)</label>
        <textarea id="reason" className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What needs fixing before resubmitting" />
      </div>
      <div className="modal-actions">
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn danger" onClick={submit} disabled={busy}>Reject</button>
      </div>
    </Modal>
  )
}
