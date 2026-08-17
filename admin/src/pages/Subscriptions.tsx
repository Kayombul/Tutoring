import { useState } from 'react'
import { api, type SubscriptionRow } from '../api'
import { useAuth } from '../auth'
import { Empty, ErrorBanner, ListSkeleton, Modal, Pager, Pill, fmtDate, money, runAction, useAsync } from '../ui'

type Dialog = { kind: 'comp' | 'extend' | 'plan'; row: SubscriptionRow } | null

/** Human labels for the plan_tier enum, so the console never shows a raw database value. */
const PLAN_LABELS: Record<string, string> = {
  free: 'Free',
  student_plus: 'Student+',
  tutor_standard: 'Tutor Standard',
  tutor_pro: 'Tutor Pro',
}

export function Subscriptions() {
  const { isAdmin } = useAuth()
  const [status, setStatus] = useState('')
  const [plan, setPlan] = useState('')
  const [page, setPage] = useState(1)
  const { data, loading, error, reload } = useAsync(
    () => api.subscriptions({ status: status || undefined, plan: plan || undefined, page }),
    [status, plan, page],
  )
  const [dialog, setDialog] = useState<Dialog>(null)

  const cancel = async (row: SubscriptionRow) => {
    if (await runAction(() => api.cancelSub(row.userId), `Cancelled ${row.name}’s subscription`)) reload()
  }

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Billing</div>
        <h2>Subscriptions</h2>
        <p>Student and tutor plans, and mobile-money status. Comp or extend to keep someone on a plan without a charge.</p>
      </div>

      <div className="toolbar">
        <select className="select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }}>
          {['', 'trial', 'active', 'grace', 'expired', 'cancelled'].map((s) => (
            <option key={s} value={s}>{s ? s[0].toUpperCase() + s.slice(1) : 'All statuses'}</option>
          ))}
        </select>
        <select className="select" value={plan} onChange={(e) => { setPlan(e.target.value); setPage(1) }}>
          {['', 'free', 'student_plus', 'tutor_standard', 'tutor_pro'].map((p) => (
            <option key={p} value={p}>{p ? PLAN_LABELS[p] : 'All plans'}</option>
          ))}
        </select>
      </div>

      {loading ? <ListSkeleton /> :
        error ? <ErrorBanner message={error} onRetry={reload} /> :
        !data?.items.length ? <Empty title="No subscriptions" hint="Nobody matches this filter." /> :
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Account</th><th>Plan</th><th>Status</th><th>Provider</th><th className="num">Amount</th><th>Renews</th><th>Auto</th>{isAdmin && <th></th>}</tr>
            </thead>
            <tbody>
              {data.items.map((s) => (
                <tr key={s.userId}>
                  <td>
                    <div className="cell-name">{s.name}</div>
                    {/* Role, not "tutor #": students hold subscriptions now, so labelling
                        every row as a tutor would be wrong half the time. */}
                    <div className="cell-sub">{s.isTutor ? 'tutor' : 'student'} #{s.userId}</div>
                  </td>
                  <td><span className="tag-mini">{PLAN_LABELS[s.plan] ?? s.plan}</span></td>
                  <td><Pill value={s.status} /></td>
                  <td>{s.provider ? <span className="mono">{s.provider}</span> : <span className="muted">not set</span>}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{money(s.amount, s.currency)}</td>
                  <td className="mono cell-sub">{fmtDate(s.renewalDate)}{s.graceUntil ? ` · grace ${fmtDate(s.graceUntil)}` : ''}</td>
                  <td>{s.autoRenew ? <span className="tag-mini t">On</span> : <span className="tag-mini">Off</span>}</td>
                  {isAdmin && (
                    <td>
                      <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                        {s.status === 'trial' && <button className="btn sm" onClick={() => setDialog({ kind: 'extend', row: s })}>Extend</button>}
                        <button className="btn sm" onClick={() => setDialog({ kind: 'plan', row: s })}>Plan</button>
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
  // Which tiers this account can legally hold. The server enforces the same rule; offering
  // only the valid ones here means staff never get a 400 they could not have predicted.
  const planChoices = dialog.row.isTutor
    ? ['tutor_standard', 'tutor_pro', 'free']
    : ['student_plus', 'free']
  const [value, setValue] = useState(
    dialog.kind === 'comp' ? '1' : dialog.kind === 'plan' ? dialog.row.plan : '14',
  )
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    const ok = dialog.kind === 'comp'
      ? await runAction(() => api.comp(dialog.row.userId, Number(value)), `Comped ${value} month(s)`)
      : dialog.kind === 'plan'
        ? await runAction(() => api.setPlan(dialog.row.userId, value), `Moved to ${PLAN_LABELS[value] ?? value}`)
        : await runAction(() => api.extendTrial(dialog.row.userId, Number(value)), `Trial extended ${value} day(s)`)
    setBusy(false)
    if (ok) onDone()
  }

  if (dialog.kind === 'plan') {
    return (
      <Modal title="Change plan"
        sub={`${dialog.row.name} — currently ${PLAN_LABELS[dialog.row.plan] ?? dialog.row.plan}. This changes what they can do immediately.`}
        onClose={onClose}>
        <div className="field">
          <label htmlFor="plan">Plan</label>
          <select id="plan" className="select" value={value} onChange={(e) => setValue(e.target.value)}>
            {planChoices.map((p) => <option key={p} value={p}>{PLAN_LABELS[p] ?? p}</option>)}
          </select>
        </div>
        <div className="modal-actions">
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn primary" onClick={submit} disabled={busy}>Change plan</button>
        </div>
      </Modal>
    )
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
