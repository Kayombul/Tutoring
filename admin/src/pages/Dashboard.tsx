import { useNavigate } from 'react-router-dom'
import { api } from '../api'
import { ErrorBanner, Icon, ListSkeleton, useAsync } from '../ui'

export function Dashboard() {
  const nav = useNavigate()
  const { data, loading, error, reload } = useAsync(() => api.dashboard(), [])

  if (loading) return <><PageHead /><ListSkeleton rows={2} /></>
  if (error || !data) return <><PageHead /><ErrorBanner message={error ?? 'Failed to load'} onRetry={reload} /></>

  const queues = [
    { label: 'Open reports', num: data.openReports, to: '/moderation', hot: data.openReports > 0 },
    { label: 'Flagged sessions', num: data.flaggedSessions, to: '/moderation', hot: data.flaggedSessions > 0 },
    { label: 'Pending verifications', num: data.pendingVerifications, to: '/verifications', hot: data.pendingVerifications > 0 },
  ]
  const vitals = [
    { label: 'Users', num: data.users },
    { label: 'Students', num: data.students },
    { label: 'Tutors', num: data.tutors },
    { label: 'Banned', num: data.banned },
    { label: 'Sessions / 7d', num: data.sessionsThisWeek },
    { label: 'Active subs', num: data.paidSubscriptions },
    { label: 'On trial', num: data.trialSubscriptions },
    // Broken out by tier: one "active subs" number silently mixes K10 students with K99
    // tutors, so it stopped answering the question anyone actually asks of it.
    { label: 'Student+', num: data.subscriptionsByTier?.student_plus ?? 0 },
    { label: 'Tutor Standard', num: data.subscriptionsByTier?.tutor_standard ?? 0 },
    { label: 'Tutor Pro', num: data.subscriptionsByTier?.tutor_pro ?? 0 },
  ]

  return (
    <>
      <PageHead />
      <div className="eyebrow section-label">Needs attention</div>
      <div className="tiles">
        {queues.map((q) => (
          <button key={q.label} className={`tile attn ${q.hot ? 'hot' : 'clear'}`} onClick={() => nav(q.to)}>
            <span className="tile-label"><span className={`dot ${q.hot ? 'danger' : 'ok'}`} />{q.label}</span>
            <span className="tile-num">{q.num}</span>
            <span className="tile-foot">{q.num === 0 ? 'All clear' : 'Open the queue →'}</span>
          </button>
        ))}
      </div>

      <div className="eyebrow section-label">Marketplace</div>
      <div className="card vitals">
        {vitals.map((v) => (
          <div key={v.label} className="vital">
            <div className="v-num mono">{v.num}</div>
            <div className="v-label">{v.label}</div>
          </div>
        ))}
      </div>
    </>
  )
}

function PageHead() {
  return (
    <div className="page-head">
      <div className="eyebrow">Overview</div>
      <div className="head-row">
        <h2>Operations dashboard</h2>
        <button className="btn ghost sm" onClick={() => location.reload()}><Icon name="audit" /> Refresh</button>
      </div>
      <p>Queue depths and marketplace vitals. Attention tiles turn red while work is waiting.</p>
    </div>
  )
}
