import { useState } from 'react'
import { api, type ReportRow } from '../api'
import {
  Empty, ErrorBanner, ListSkeleton, Modal, Pager, Pill, fmtDateTime, runAction, useAsync,
} from '../ui'

/**
 * Everything a moderator needs to judge a report without opening four other screens
 * (URGENT_BUGS item 10): both parties with contact addresses, and — when the report is
 * tied to a session — where they met, what course it was, and how much was agreed.
 *
 * Values come from the report's frozen `sessionSnapshot`, not from the live session, so
 * this shows what was true when the complaint was made. Emails fall back to the live user
 * record for reports filed before snapshots existed.
 */
function ReportDetail({ row }: { row: ReportRow }) {
  const snap = row.sessionSnapshot
  const session = snap?.session
  const reporterEmail = snap?.reporter.email ?? row.reporter.email ?? null
  const reportedEmail = snap?.reported.email ?? row.target.email ?? null

  const money = session?.agreedRate
    ? `K${session.agreedRate}${session.agreedPeriod ? ` / ${session.agreedPeriod}` : ''}`
    : null
  const place = [session?.meetupLocation, session?.locationNote].filter(Boolean).join(' · ')

  return (
    <div className="rec-fields">
      <span><b>Filed</b>{fmtDateTime(row.createdAt)}</span>
      <span><b>Reporter</b>{row.reporter.name}{reporterEmail ? ` · ${reporterEmail}` : ''}</span>
      <span><b>Reported</b>{row.target.name}{reportedEmail ? ` · ${reportedEmail}` : ''}</span>
      {session && <>
        {session.course && <span><b>Course</b>{session.course}</span>}
        {place && <span><b>Met at</b>{place}</span>}
        {money && <span><b>Agreed</b>{money}</span>}
        {session.lockedMinutes != null && <span><b>Logged</b>{session.lockedMinutes} min</span>}
        <span><b>Session</b>{session.status}</span>
      </>}
      {/* Says so explicitly rather than just omitting the block — "no session detail" and
          "this report was not about a session" look identical otherwise. */}
      {!snap && <span className="muted">No session detail captured for this report.</span>}
    </div>
  )
}

type Dialog =
  | { kind: 'resolve' | 'strike'; reportId: string; label: string }
  | { kind: 'force'; sessionId: string; label: string }
  | null

export function Moderation() {
  const [status, setStatus] = useState('open')
  const [rPage, setRPage] = useState(1)
  const [fPage, setFPage] = useState(1)
  const reports = useAsync(() => api.reports({ status, page: rPage }), [status, rPage])
  const flagged = useAsync(() => api.flagged(fPage), [fPage])
  const [uPage, setUPage] = useState(1)
  const unacked = useAsync(() => api.unacknowledged({ page: uPage }), [uPage])
  const [dialog, setDialog] = useState<Dialog>(null)

  const refresh = () => { reports.reload(); flagged.reload() }

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Trust &amp; safety</div>
        <h2>Moderation queue</h2>
        <p>Work reports and auto-flagged sessions. Issuing weighted strikes can trigger an automatic ban at three.</p>
      </div>

      <div className="eyebrow section-label">Reports</div>
      <div className="toolbar">
        <select className="select" value={status} onChange={(e) => { setStatus(e.target.value); setRPage(1) }}>
          <option value="open">Open</option>
          <option value="reviewed">Reviewed</option>
          <option value="resolved">Resolved</option>
        </select>
      </div>
      {reports.loading ? <ListSkeleton /> :
        reports.error ? <ErrorBanner message={reports.error} onRetry={reports.reload} /> :
        !reports.data?.items.length ? <Empty title="No reports here" hint="Nothing in this status right now." /> :
        <div className="list">
          {reports.data.items.map((r) => (
            <div key={r.id} className="rec">
              <div className="rec-main">
                <div className="rec-top">
                  <span className="rec-title">{r.reporter.name} <span className="muted" style={{ fontWeight: 400 }}>reported</span> {r.target.name}</span>
                  {/* The reporter-picked violation leads, since it is the specific claim;
                      reportType is only the weighting bucket it falls into. */}
                  {r.violationLabel && <Pill value={r.violationLabel} />}
                  <Pill value={r.reportType} />
                  <Pill value={r.status} />
                  <span className="id">#{r.id}{r.sessionId ? ` · session ${r.sessionId}` : ' · no session'}</span>
                </div>
                <div className="rec-reason">{r.reason}</div>
                <ReportDetail row={r} />
              </div>
              {r.status === 'open' && (
                <div className="rec-actions">
                  <button className="btn sm" onClick={() => setDialog({ kind: 'strike', reportId: r.id, label: r.target.name })}>Issue strike</button>
                  <button className="btn sm primary" onClick={() => setDialog({ kind: 'resolve', reportId: r.id, label: `report #${r.id}` })}>Resolve</button>
                </div>
              )}
            </div>
          ))}
        </div>}
      {reports.data && <Pager page={reports.data.page} pageSize={reports.data.pageSize} total={reports.data.total} onPage={setRPage} />}

      <div className="eyebrow section-label" style={{ marginTop: 28 }}>Flagged sessions</div>
      {flagged.loading ? <ListSkeleton /> :
        flagged.error ? <ErrorBanner message={flagged.error} onRetry={flagged.reload} /> :
        !flagged.data?.items.length ? <Empty title="No flagged sessions" hint="Stalled and staff-flagged sessions surface here." /> :
        <div className="list">
          {flagged.data.items.map((s) => (
            <div key={s.id} className="rec">
              <div className="rec-main">
                <div className="rec-top">
                  <span className="rec-title">{s.student.name} <span className="muted" style={{ fontWeight: 400 }}>&amp;</span> {s.tutor.name}</span>
                  <Pill value={s.status} />
                  {s.staffFlagReason && <Pill value={s.staffFlagReason} />}
                  <span className="id">#{s.id}</span>
                </div>
                <div className="rec-fields">
                  <span><b>Course</b>{s.course}</span>
                  {s.disputeResolutionValue != null && <span><b>Locked</b><span className="mono">{s.disputeResolutionValue} min</span></span>}
                  <span><b>Updated</b>{fmtDateTime(s.updatedAt)}</span>
                </div>
              </div>
              <div className="rec-actions">
                <button className="btn sm primary" onClick={() => setDialog({ kind: 'force', sessionId: s.id, label: `session #${s.id}` })}>Force-resolve</button>
              </div>
            </div>
          ))}
        </div>}
      {flagged.data && <Pager page={flagged.data.page} pageSize={flagged.data.pageSize} total={flagged.data.total} onPage={setFPage} />}

      <div className="eyebrow section-label" style={{ marginTop: 28 }}>Unconfirmed payments</div>
      <p className="muted" style={{ fontSize: 12.5, marginTop: -4, marginBottom: 10 }}>
        Tutors whose finished sessions students repeatedly never confirm payment for. Payment
        happens off-platform, so this is the only trace a dissatisfied student leaves when they
        do not report or review. Ranked by how many <b>different</b> students — one person
        forgetting means nothing, several is a pattern worth a look.
      </p>
      {unacked.loading ? <ListSkeleton /> :
        unacked.error ? <ErrorBanner message={unacked.error} onRetry={unacked.reload} /> :
        !unacked.data?.items.length ? <Empty title="Nothing to look at" hint="No tutor has unconfirmed sessions from multiple students." /> :
        <div className="list">
          {unacked.data.items.map((u) => (
            <div key={u.tutor.id} className="rec">
              <div className="rec-main">
                <div className="rec-top">
                  <span className="rec-title">{u.tutor.name}</span>
                  <Pill value={`${u.distinctStudents} students`} />
                  <span className="id">#{u.tutor.id}</span>
                </div>
                <div className="rec-fields">
                  <span><b>Sessions</b><span className="mono">{u.sessionCount}</span></span>
                  <span><b>Unconfirmed time</b><span className="mono">{u.unpaidMinutes} min</span></span>
                  <span><b>Last</b>{fmtDateTime(u.lastSessionAt)}</span>
                  {u.tutor.email && <span><b>Email</b>{u.tutor.email}</span>}
                </div>
              </div>
            </div>
          ))}
        </div>}
      {unacked.data && <Pager page={unacked.data.page} pageSize={unacked.data.pageSize} total={unacked.data.total} onPage={setUPage} />}

      {dialog && <ModDialog dialog={dialog} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh() }} />}
    </>
  )
}

function ModDialog({ dialog, onClose, onDone }: { dialog: NonNullable<Dialog>; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('')
  const [weight, setWeight] = useState('1.0')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    setBusy(true)
    let ok = false
    if (dialog.kind === 'resolve') ok = await runAction(() => api.resolveReport(dialog.reportId, note), 'Report resolved')
    else if (dialog.kind === 'strike') ok = await runAction(() => api.strike(dialog.reportId, Number(weight)), 'Strike issued')
    else if (dialog.kind === 'force') ok = await runAction(() => api.forceResolve(dialog.sessionId, note), 'Session resolved')
    setBusy(false)
    if (ok) onDone()
  }

  const meta = {
    resolve: { title: 'Resolve report', sub: `Close ${dialog.label} without issuing a strike.` },
    strike: { title: 'Issue weighted strike', sub: `Applies to ${dialog.label}. Three weighted strikes auto-ban.` },
    force: { title: 'Force-resolve session', sub: `Close ${dialog.label} and clear its flag.` },
  }[dialog.kind]

  return (
    <Modal title={meta.title} sub={meta.sub} onClose={onClose}>
      {dialog.kind === 'strike' ? (
        <div className="field">
          <label htmlFor="w">Weight (0–5)</label>
          <input id="w" className="input" type="number" min="0" max="5" step="0.5" value={weight} onChange={(e) => setWeight(e.target.value)} />
        </div>
      ) : (
        <div className="field">
          <label htmlFor="note">Note (optional)</label>
          <textarea id="note" className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Context for the audit log" />
        </div>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{meta.title.split(' ')[0]}</button>
      </div>
    </Modal>
  )
}
