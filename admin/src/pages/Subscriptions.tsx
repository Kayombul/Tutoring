import { useState } from 'react'
import { api, type SubscriptionRow } from '../api'
import { useAuth } from '../auth'
import { Empty, ErrorBanner, ListSkeleton, Modal, Pager, Pill, fmtDate, money, runAction, useAsync } from '../ui'

type Dialog = { kind: 'comp' | 'extend'; row: SubscriptionRow } | null

export function Subscriptions() {
  const { isAdmin } = useAuth()
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const { data, loading, error, reload } = useAsync(() => api.subscriptions({ status: status || undefined, page }), [status, page])
  const [dialog, setDialog] = useState<Dialog>(null)

  const cancel = async (row: SubscriptionRow) => {
    if (await runAction(() => api.cancelSub(row.tutorId), `Cancelled ${row.name}’s subscription`)) reload()
  }

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Billing</div>
        <h2>Subscriptions</h2>
        <p>Tutor plans and mobile-money status. Comp or extend to keep a tutor listed without a charge.</p>
      </div>

      <div className="toolbar">
        <select className="select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }}>
          {['', 'trial', 'active', 'grace', 'expired', 'cancelled'].map((s) => (
            <option key={s} value={s}>{s ? s[0].toUpperCase() + s.slice(1) : 'All statuses'}</option>
          ))}
        </select>
      </div>

      {loading ? <ListSkeleton /> :
        error ? <ErrorBanner message={error} onRetry={reload} /> :
        !data?.items.length ? <Empty title="No subscriptions" hint="No tutors match this status." /> :
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Tutor</th><th>Status</th><th>Provider</th><th className="num">Amount</th><th>Renews</th><th>Auto</th>{isAdmin && <th></th>}</tr>
            </thead>
            <tbody>
              {data.items.map((s) => (
                <tr key={s.tutorId}>
                  <td><div className="cell-name">{s.name}</div><div className="cell-sub">tutor #{s.tutorId}</div></td>
                  <td><Pill value={s.status} /></td>
                  <td>{s.provider ? <span className="mono">{s.provider}</span> : <span className="muted">not set</span>}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{money(s.amount, s.currency)}</td>
                  <td className="mono cell-sub">{fmtDate(s.renewalDate)}{s.graceUntil ? ` · grace ${fmtDate(s.graceUntil)}` : ''}</td>
                  <td>{s.autoRenew ? <span className="tag-mini t">On</span> : <span className="tag-mini">Off</span>}</td>
                  {isAdmin && (
                    <td>
                      <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                        {s.status === 'trial' && <button className="btn sm" onClick={() => setDialog({ kind: 'extend', row: s })}>Extend</button>}
                        <button className="btn sm" onClick={() => setDialog({ kind: 'comp', row: s })}>Comp</button>
                        {s.status !== 'cancelled' && <button className="btn sm danger" onClick={() => cancel(s)}>Cancel</button>}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      {!isAdmin && <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>Comp, extend, and cancel require an admin role.</p>}

      {dialog && <SubDialog dialog={dialog} onClose={() => setDialog(null)} onDone={() => { setDialog(null); reload() }} />}
    </>
  )
}

function SubDialog({ dialog, onClose, onDone }: { dialog: NonNullable<Dialog>; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState(dialog.kind === 'comp' ? '1' : '14')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    const ok = dialog.kind === 'comp'
      ? await runAction(() => api.comp(dialog.row.tutorId, Number(value)), `Comped ${value} month(s)`)
      : await runAction(() => api.extendTrial(dialog.row.tutorId, Number(value)), `Trial extended ${value} day(s)`)
    setBusy(false)
    if (ok) onDone()
  }
  const isComp = dialog.kind === 'comp'
  return (
    <Modal title={isComp ? 'Comp subscription' : 'Extend trial'}
      sub={`${dialog.row.name} — ${isComp ? 'mark active with no charge' : 'push the trial end date out'}.`} onClose={onClose}>
      <div className="field">
        <label htmlFor="val">{isComp ? 'Months (1–24)' : 'Days (1–365)'}</label>
        <input id="val" className="input" type="number" min="1" max={isComp ? 24 : 365} value={value} onChange={(e) => setValue(e.target.value)} />
      </div>
      <div className="modal-actions">
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{isComp ? 'Comp' : 'Extend'}</button>
      </div>
    </Modal>
  )
}
