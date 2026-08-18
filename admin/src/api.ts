// ── API client: token storage + transparent refresh on 401 ──────────────────

// Empty by default (dev: Vite proxies /api -> :3000; same-origin prod deploys where the
// static host itself proxies /api to the backend need nothing here either). Set
// VITE_API_BASE_URL only when the admin console is hosted on a different origin than the
// API and nothing in front of it rewrites /api — e.g. a Vercel/Netlify static deploy with
// no rewrite rule configured, pointed straight at the Railway API's own URL.
const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? ''
const apiUrl = (path: string) => `${API_BASE_URL}${path}`

const ACCESS = 'pt_staff_access'
const REFRESH = 'pt_staff_refresh'

export const tokens = {
  get access() {
    return localStorage.getItem(ACCESS)
  },
  get refresh() {
    return localStorage.getItem(REFRESH)
  },
  set(access: string, refresh: string) {
    localStorage.setItem(ACCESS, access)
    localStorage.setItem(REFRESH, refresh)
  },
  clear() {
    localStorage.removeItem(ACCESS)
    localStorage.removeItem(REFRESH)
  },
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn
}

let refreshing: Promise<boolean> | null = null
async function doRefresh(): Promise<boolean> {
  const rt = tokens.refresh
  if (!rt) return false
  try {
    const res = await fetch(apiUrl('/api/admin/auth/refresh'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: rt }),
    })
    if (!res.ok) return false
    const j = await res.json()
    tokens.set(j.accessToken, j.refreshToken)
    return true
  } catch {
    return false
  }
}
function tryRefresh(): Promise<boolean> {
  if (!refreshing) refreshing = doRefresh().finally(() => (refreshing = null))
  return refreshing
}

async function raw<T>(
  method: string,
  path: string,
  body?: unknown,
  withAuth = true,
  retry = true,
): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (withAuth && tokens.access) headers['Authorization'] = `Bearer ${tokens.access}`

  const res = await fetch(apiUrl(`/api${path}`), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (res.status === 401 && withAuth && retry && tokens.refresh) {
    if (await tryRefresh()) return raw<T>(method, path, body, withAuth, false)
    tokens.clear()
    onUnauthorized?.()
    throw new ApiError(401, 'Your session has expired. Sign in again.')
  }

  if (!res.ok) {
    let msg = res.statusText
    try {
      const j = await res.json()
      msg = Array.isArray(j.message) ? j.message.join(', ') : j.message || msg
    } catch {
      /* non-JSON error body */
    }
    if (res.status === 401 && withAuth) {
      tokens.clear()
      onUnauthorized?.()
    }
    throw new ApiError(res.status, msg)
  }

  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

function qs(params: Record<string, string | number | boolean | undefined>): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}

// ── Types ────────────────────────────────────────────────────────────────

export type StaffRole = 'moderator' | 'admin'
export interface Staff {
  id: string
  name: string
  email: string | null
  role: StaffRole
  isActive: boolean
  createdAt: string
}
export interface AuthResult {
  staff: Staff
  accessToken: string
  refreshToken: string
}
export interface Paged<T> {
  items: T[]
  page: number
  pageSize: number
  total: number
}
export interface Dashboard {
  users: number
  students: number
  tutors: number
  banned: number
  sessionsThisWeek: number
  openReports: number
  flaggedSessions: number
  paidSubscriptions: number
  subscriptionsByTier: Record<string, number>
  trialSubscriptions: number
  pendingVerifications: number
}
export interface UserRow {
  id: string
  name: string
  email: string | null
  phone: string
  isStudent: boolean
  isTutor: boolean
  isBanned: boolean
  createdAt: string
}
export interface UserDetail extends UserRow {
  strikeCount: number
  strikeWeight: number
  tutor: {
    verificationState: string
    subscriptionState: string
    noShowCount: number
    defaultRate: number | null
  } | null
}
export interface Party {
  id: string
  name: string
  /** Present on report rows so staff can contact either party (URGENT_BUGS item 10). */
  email?: string | null
}
/**
 * What the session looked like when the report was filed. Frozen server-side rather than
 * joined at read time: a meetup spot can be renamed, a rate renegotiated, an account
 * deleted, and staff reviewing a complaint weeks later need what was true then.
 */
export interface ReportSessionSnapshot {
  capturedAt: string
  reporter: { name: string; email: string | null }
  reported: { name: string; email: string | null }
  session: {
    course: string | null
    meetupLocation: string | null
    locationNote: string | null
    agreedRate: string | null
    agreedPeriod: string | null
    status: string
    lockedMinutes: number | null
    completedAt: string | null
  } | null
}
export interface ReportRow {
  id: string
  reporter: Party
  target: Party
  reportType: string
  /** Reporter-selected violation id, and its human label resolved server-side. */
  violationCategory: string | null
  violationLabel: string | null
  reason: string
  status: string
  sessionId: string | null
  sessionSnapshot: ReportSessionSnapshot | null
  createdAt: string
}
export interface FlaggedSession {
  id: string
  status: string
  staffFlagReason: string | null
  student: Party
  tutor: Party
  course: string
  disputeResolutionValue: number | null
  updatedAt: string
}
export interface VerificationDoc {
  id: string
  type: string
  fileRef: string
  status: string
  createdAt: string
}
export interface VerificationItem {
  tutorId: string
  name: string
  email: string | null
  verificationState: string
  documents: VerificationDoc[]
}
export type CatalogType = 'program' | 'course'
export interface CatalogItem {
  id: string
  text: string
  submittedBy: string | null
  endorsementCount: number
}
/** A tutor whose completed sessions students repeatedly never confirm payment for. A signal
 *  for staff to look at, not a finding — see the service doc for why it ranks on distinct
 *  students rather than raw session count. */
export interface UnacknowledgedRow {
  tutor: { id: string; name: string; email: string | null }
  distinctStudents: number
  sessionCount: number
  unpaidMinutes: number
  lastSessionAt: string
}
export interface SubscriptionRow {
  userId: string
  /** @deprecated same value as userId — subscribers are no longer all tutors. */
  tutorId: string
  isTutor: boolean
  name: string
  email: string | null
  status: string
  plan: string
  provider: string | null
  amount: number | null
  currency: string
  autoRenew: boolean
  renewalDate: string | null
  graceUntil: string | null
}
export interface GroupSessionRow {
  id: string
  tutor: { id: string; name: string }
  course: { id: string; code: string; title: string }
  title: string
  scheduledStartAt: string
  durationMinutes: number
  seatsTaken: number
  maxSeats: number
  status: string
}
export interface AuditRow {
  id: string
  staff: string
  action: string
  targetUser: string | null
  targetSession: string | null
  detail: unknown
  createdAt: string
}

// ── Endpoint helpers ───────────────────────────────────────────────────────

export const api = {
  login: (email: string, password: string) =>
    raw<AuthResult>('POST', '/admin/auth/login', { email, password }, false),
  logout: (refreshToken: string) =>
    raw<void>('POST', '/admin/auth/logout', { refreshToken }, false),
  me: () => raw<Staff>('GET', '/admin/auth/me'),

  dashboard: () => raw<Dashboard>('GET', '/admin/dashboard'),
  audit: (page: number) => raw<Paged<AuditRow>>('GET', `/admin/audit${qs({ page })}`),

  users: (p: { q?: string; role?: string; banned?: boolean; page: number }) =>
    raw<Paged<UserRow>>('GET', `/admin/users${qs(p)}`),
  user: (id: string) => raw<UserDetail>('GET', `/admin/users/${id}`),
  ban: (id: string, reason: string) => raw<unknown>('POST', `/admin/users/${id}/ban`, { reason }),
  unban: (id: string) => raw<unknown>('POST', `/admin/users/${id}/unban`, {}),

  unacknowledged: (p: { page: number; minStudents?: number }) =>
    raw<Paged<UnacknowledgedRow>>('GET', `/admin/signals/unacknowledged${qs(p)}`),
  reports: (p: { status?: string; page: number }) =>
    raw<Paged<ReportRow>>('GET', `/admin/reports${qs(p)}`),
  resolveReport: (id: string, note: string) =>
    raw<unknown>('POST', `/admin/reports/${id}/resolve`, { note }),
  strike: (id: string, weight: number) =>
    raw<unknown>('POST', `/admin/reports/${id}/strike`, { weight }),
  flagged: (page: number) =>
    raw<Paged<FlaggedSession>>('GET', `/admin/sessions/flagged${qs({ page })}`),
  forceResolve: (id: string, note: string) =>
    raw<unknown>('POST', `/admin/sessions/${id}/force-resolve`, { note }),

  verifications: (page: number) =>
    raw<Paged<VerificationItem>>('GET', `/admin/verifications${qs({ page })}`),
  approve: (tutorId: string) => raw<unknown>('POST', `/admin/verifications/${tutorId}/approve`, {}),
  reject: (tutorId: string, reason: string) =>
    raw<unknown>('POST', `/admin/verifications/${tutorId}/reject`, { reason }),

  pendingCatalog: (type: CatalogType, page: number) =>
    raw<Paged<CatalogItem>>('GET', `/admin/catalog/pending${qs({ type, page })}`),
  approveCatalog: (type: CatalogType, id: string) =>
    raw<unknown>('POST', `/admin/catalog/${type}/${id}/approve`, {}),
  rejectCatalog: (type: CatalogType, id: string) =>
    raw<unknown>('POST', `/admin/catalog/${type}/${id}/reject`, {}),

  subscriptions: (p: { status?: string; plan?: string; page: number }) =>
    raw<Paged<SubscriptionRow>>('GET', `/admin/subscriptions${qs(p)}`),
  setPlan: (userId: string, plan: string) =>
    raw<unknown>('POST', `/admin/subscriptions/${userId}/plan`, { plan }),
  comp: (tutorId: string, months: number) =>
    raw<unknown>('POST', `/admin/subscriptions/${tutorId}/comp`, { months }),
  cancelSub: (tutorId: string) =>
    raw<unknown>('POST', `/admin/subscriptions/${tutorId}/cancel`, {}),
  extendTrial: (tutorId: string, days: number) =>
    raw<unknown>('POST', `/admin/subscriptions/${tutorId}/extend-trial`, { days }),

  groupSessions: (page: number) =>
    raw<Paged<GroupSessionRow>>('GET', `/admin/group-sessions${qs({ page })}`),
}

/** Fetch a binary document (with token + one refresh retry) as a Blob. */
export async function getBlob(path: string, retry = true): Promise<Blob> {
  const headers: Record<string, string> = {}
  if (tokens.access) headers['Authorization'] = `Bearer ${tokens.access}`
  const res = await fetch(apiUrl(`/api${path}`), { headers })
  if (res.status === 401 && retry && tokens.refresh) {
    if (await tryRefresh()) return getBlob(path, false)
    tokens.clear()
    onUnauthorized?.()
    throw new ApiError(401, 'Your session has expired. Sign in again.')
  }
  if (!res.ok) throw new ApiError(res.status, res.statusText)
  return res.blob()
}
