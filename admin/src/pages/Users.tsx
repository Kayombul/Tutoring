import { useEffect, useState } from 'react'
import { api, type UserDetail, type UserRow } from '../api'
import { useAuth } from '../auth'
import {
  Empty, ErrorBanner, Icon, ListSkeleton, Modal, Pager, Pill, Spinner, fmtDate, money, runAction, useAsync,
} from '../ui'

export function Users() {
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [role, setRole] = useState('')
  const [banned, setBanned] = useState('')
  const [page, setPage] = useState(1)
  const [openId, setOpenId] = useState<string | null>(null)

  // debounce the search box
  useEffect(() => {
    const t = setTimeout(() => { setTerm(q); setPage(1) }, 350)
    return () => clearTimeout(t)
  }, [q])

  const { data, loading, error, reload } = useAsync(
    () => api.users({ q: term || undefined, role: role || undefined, banned: banned ? banned === 'true' : undefined, page }),
    [term, role, banned, page],
  )

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Accounts</div>
        <h2>Users</h2>
        <p>Search accounts, review strike history, and ban or reinstate.</p>
      </div>

      <div className="toolbar">
        <div className="search row" style={{ position: 'relative' }}>
          <Icon name="search" className="nav-ic" style={{ position: 'absolute', left: 11, color: 'var(--ink-3)' }} />
          <input className="input" style={{ paddingLeft: 34 }} placeholder="Search name or email"
            value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="select" value={role} onChange={(e) => { setRole(e.target.value); setPage(1) }}>
          <option value="">All roles</option>
          <option value="student">Students</option>
          <option value="tutor">Tutors</option>
        </select>
        <select className="select" value={banned} onChange={(e) => { setBanned(e.target.value); setPage(1) }}>
          <option value="">Any status</option>
          <option value="false">Active</option>
          <option value="true">Banned</option>
        </select>
      </div>

      {loading ? <ListSkeleton /> :
        error ? <ErrorBanner message={error} onRetry={reload} /> :
        !data?.items.length ? <Empty title="No users found" hint="Try a different search or filter." /> :
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Name</th><th>Roles</th><th>Status</th><th>Joined</th></tr>
            </thead>
            <tbody>
              {data.items.map((u: UserRow) => (
                <tr key={u.id} className="clickable" onClick={() => setOpenId(u.id)}>
                  <td>
                    <div className="cell-name">{u.name}</div>
                    <div className="cell-sub">{u.email}</div>
                  </td>
                  <td>
                    {u.isStudent && <span className="tag-mini">Student</span>}
                    {u.isTutor && <span className="tag-mini t">Tutor</span>}
                  </td>
                  <td>{u.isBanned ? <Pill value="banned" /> : <Pill value="active" />}</td>
                  <td className="mono cell-sub">{fmtDate(u.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}

      {openId && <UserDetailModal id={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </>
  )
}

function UserDetailModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { isAdmin } = useAuth()
  const { data, loading, error, reload } = useAsync<UserDetail>(() => api.user(id), [id])
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true)
    const ok = await runAction(fn, msg)
    setBusy(false)
    if (ok) { reload(); onChanged() }
  }

  return (
    <Modal title={data?.name ?? 'User'} sub={data?.email ?? undefined} onClose={onClose}>
      {loading ? <div style={{ padding: 20, display: 'grid', placeItems: 'center' }}><Spinner /></div> :
        error || !data ? <ErrorBanner message={error ?? 'Not found'} onRetry={reload} /> :
        <>
          <div className="row" style={{ gap: 8, marginBottom: 12 }}>
            {data.isStudent && <span className="tag-mini">Student</span>}
            {data.isTutor && <span className="tag-mini t">Tutor</span>}
            {data.isBanned ? <Pill value="banned" /> : <Pill value="active" />}
          </div>
          <dl className="detail-grid">
            <dt>User ID</dt><dd className="mono">{data.id}</dd>
            <dt>Phone</dt><dd className="mono">{data.phone}</dd>
            <dt>Strikes</dt><dd><span className="mono">{data.strikeCount}</span> · weight <span className="mono">{data.strikeWeight.toFixed(2)}</span></dd>
            {data.tutor && <>
              <dt>Verification</dt><dd><Pill value={data.tutor.verificationState} /></dd>
              <dt>Subscription</dt><dd><Pill value={data.tutor.subscriptionState} /></dd>
              <dt>No-shows</dt><dd className="mono">{data.tutor.noShowCount}</dd>
              <dt>Rate</dt><dd className="mono">{money(data.tutor.defaultRate, 'ZMW')}</dd>
            </>}
            <dt>Joined</dt><dd className="mono">{fmtDate(data.createdAt)}</dd>
          </dl>

          {isAdmin ? (
            data.isBanned ? (
              <div className="modal-actions">
                <button className="btn" onClick={onClose} disabled={busy}>Close</button>
                <button className="btn primary" disabled={busy} onClick={() => act(() => api.unban(id), 'User reinstated')}>Reinstate</button>
              </div>
            ) : (
              <>
                <div className="field">
                  <label htmlFor="ban-reason">Ban reason (optional)</label>
                  <input id="ban-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for the audit log" />
                </div>
                <div className="modal-actions">
                  <button className="btn" onClick={onClose} disabled={busy}>Close</button>
                  <button className="btn danger" disabled={busy} onClick={() => act(() => api.ban(id, reason), 'User banned')}>Ban account</button>
                </div>
              </>
            )
          ) : (
            <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>Ban actions require an admin role.</p>
          )}
        </>}
    </Modal>
  )
}
