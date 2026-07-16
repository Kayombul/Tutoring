import { useState } from 'react'
import { api } from '../api'
import { Empty, ErrorBanner, ListSkeleton, Pager, fmtDateTime, useAsync } from '../ui'

export function Audit() {
  const [page, setPage] = useState(1)
  const { data, loading, error, reload } = useAsync(() => api.audit(page), [page])

  const summarize = (detail: unknown) => {
    if (!detail || typeof detail !== 'object') return ''
    return Object.entries(detail as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join(' · ')
  }

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Accountability</div>
        <h2>Audit log</h2>
        <p>Every state-changing staff action, most recent first.</p>
      </div>

      {loading ? <ListSkeleton /> :
        error ? <ErrorBanner message={error} onRetry={reload} /> :
        !data?.items.length ? <Empty title="No actions yet" hint="Staff actions will appear here as they happen." /> :
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>When</th><th>Staff</th><th>Action</th><th>Target</th><th>Detail</th></tr>
            </thead>
            <tbody>
              {data.items.map((a) => (
                <tr key={a.id}>
                  <td className="mono cell-sub">{fmtDateTime(a.createdAt)}</td>
                  <td className="cell-name">{a.staff}</td>
                  <td><span className="mono">{a.action}</span></td>
                  <td className="mono cell-sub">{a.targetUser ? `user ${a.targetUser}` : a.targetSession ? `session ${a.targetSession}` : '—'}</td>
                  <td className="cell-sub" style={{ whiteSpace: 'normal', maxWidth: 320 }}>{summarize(a.detail)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  )
}
