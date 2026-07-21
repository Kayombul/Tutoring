import { useState } from 'react'
import { api } from '../api'
import { Empty, ErrorBanner, ListSkeleton, Pager, Pill, fmtDateTime, useAsync } from '../ui'

export function GroupSessions() {
  const [page, setPage] = useState(1)
  const { data, loading, error, reload } = useAsync(() => api.groupSessions(page), [page])

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Group Sessions</div>
        <h2>Group tutoring sessions</h2>
        <p>Read-only visibility into every scheduled group session (V1 has no moderation actions here).</p>
      </div>

      {loading ? <ListSkeleton /> :
        error ? <ErrorBanner message={error} onRetry={reload} /> :
        !data?.items.length ? <Empty title="No group sessions" hint="None have been created yet." /> :
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Tutor</th><th>Course</th><th>Title</th><th>Scheduled</th><th className="num">Seats</th><th>Status</th></tr>
            </thead>
            <tbody>
              {data.items.map((gs) => (
                <tr key={gs.id}>
                  <td><div className="cell-name">{gs.tutor.name}</div></td>
                  <td><span className="mono">{gs.course.code}</span></td>
                  <td>{gs.title}</td>
                  <td className="mono cell-sub">{fmtDateTime(gs.scheduledStartAt)}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{gs.seatsTaken}/{gs.maxSeats}</td>
                  <td><Pill value={gs.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      }
      {data && <Pager page={page} pageSize={20} total={data.total} onPage={setPage} />}
    </>
  )
}
