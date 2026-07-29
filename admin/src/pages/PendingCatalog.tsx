import { useState } from 'react'
import { api } from '../api'
import type { CatalogType } from '../api'
import { Empty, ErrorBanner, ListSkeleton, Pager, runAction, useAsync } from '../ui'

const PROMOTION_THRESHOLD = 2

export function PendingCatalog() {
  const [type, setType] = useState<CatalogType>('program')
  const [page, setPage] = useState(1)
  const { data, loading, error, reload } = useAsync(() => api.pendingCatalog(type, page), [type, page])

  const approve = async (id: string) => {
    if (await runAction(() => api.approveCatalog(type, id), 'Approved — now suggestable to everyone')) reload()
  }
  const reject = async (id: string) => {
    if (await runAction(() => api.rejectCatalog(type, id), 'Rejected')) reload()
  }

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Catalog</div>
        <h2>Pending programs & courses</h2>
        <p>
          User-submitted programs/courses that don't yet match anything in the catalog. They become suggestable to
          everyone once {PROMOTION_THRESHOLD} distinct users have submitted the same text, or once approved here.
        </p>
      </div>

      <div className="toolbar">
        <select className="select" value={type} onChange={(e) => { setType(e.target.value as CatalogType); setPage(1) }}>
          <option value="program">Programs</option>
          <option value="course">Courses</option>
        </select>
      </div>

      {loading ? <ListSkeleton /> :
        error ? <ErrorBanner message={error} onRetry={reload} /> :
        !data?.items.length ? <Empty title="Nothing pending" hint={`No ${type}s awaiting review.`} /> :
        <div className="list">
          {data.items.map((c) => (
            <div key={c.id} className="rec">
              <div className="rec-main">
                <div className="rec-top">
                  <span className="rec-title">{c.text}</span>
                  <span className="id">
                    {c.endorsementCount}/{PROMOTION_THRESHOLD} endorsements
                    {c.submittedBy ? ` · submitted by ${c.submittedBy}` : ''}
                  </span>
                </div>
              </div>
              <div className="rec-actions">
                <button className="btn sm danger" onClick={() => reject(c.id)}>Reject</button>
                <button className="btn sm primary" onClick={() => approve(c.id)}>Approve</button>
              </div>
            </div>
          ))}
        </div>}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  )
}
