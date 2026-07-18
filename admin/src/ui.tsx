import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { getThemeMode, setThemeMode, type ThemeMode } from './theme'

// ── Icons (inline, stroke = currentColor) ───────────────────────────────────
const PATHS: Record<string, ReactNode> = {
  dashboard: <><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>,
  flag: <><path d="M5 21V4M5 4c3-1.6 6 1.6 9 0v9c-3 1.6-6-1.6-9 0" /></>,
  verify: <><path d="m9 12 2 2 4-4" /><path d="M12 3 4 6v5c0 5 3.5 8 8 10 4.5-2 8-5 8-10V6l-8-3Z" /></>,
  users: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 20a5.5 5.5 0 0 1 11 0" /><path d="M16 5.5a3 3 0 0 1 0 5.5M17 20a5.5 5.5 0 0 0-3-4.9" /></>,
  card: <><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M2.5 9.5h19" /></>,
  audit: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 4v4h4" /><path d="M12 8v4l3 2" /></>,
  logout: <><path d="M15 12H4M4 12l4-4M4 12l4 4" /><path d="M10 4h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-8" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m21 21-4.5-4.5" /></>,
  menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
  inbox: <><path d="M3 13h5l1.5 2.5h5L21 13" /><path d="M4 13 6 5h12l2 8v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6Z" /></>,
  chevron: <><path d="m9 6 6 6-6 6" /></>,
  sun: <><circle cx="12" cy="12" r="4.5" /><path d="M12 2.5v2.5M12 19v2.5M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2.5 12h2.5M19 12h2.5M4.2 19.8 6 18M18 6l1.8-1.8" /></>,
  moon: <><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z" /></>,
  monitor: <><rect x="3" y="4.5" width="18" height="12" rx="1.5" /><path d="M8 20h8M12 16.5V20" /></>,
}
export function Icon({ name, className, style }: { name: string; className?: string; style?: CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" width="1em" height="1em" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {PATHS[name]}
    </svg>
  )
}

export function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>(getThemeMode())
  const options: { value: ThemeMode; icon: string; label: string }[] = [
    { value: 'light', icon: 'sun', label: 'Light' },
    { value: 'system', icon: 'monitor', label: 'System' },
    { value: 'dark', icon: 'moon', label: 'Dark' },
  ]
  return (
    <div className="theme-toggle" role="group" aria-label="Theme">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={`theme-toggle-btn ${mode === o.value ? 'active' : ''}`}
          title={o.label}
          aria-label={o.label}
          onClick={() => { setThemeMode(o.value); setMode(o.value) }}
        >
          <Icon name={o.icon} />
        </button>
      ))}
    </div>
  )
}

// ── Status pill: the shared severity language ───────────────────────────────
const TONE: Record<string, 'ok' | 'warn' | 'danger' | 'neutral'> = {
  approved: 'ok', active: 'ok', successful: 'ok', closed: 'ok', resolved: 'ok', reviewed: 'ok',
  pending: 'warn', grace: 'warn', trial: 'warn', requested: 'warn', disputed: 'warn', open: 'warn',
  banned: 'danger', expired: 'danger', rejected: 'danger', failed: 'danger', cancelled: 'danger',
  staff_flagged: 'danger', stalled: 'danger', no_show: 'danger', misconduct: 'danger', past_due: 'danger',
  unverified: 'neutral', completed: 'neutral', confirmed: 'neutral', in_progress: 'neutral', declined: 'neutral', other: 'neutral',
}
export const tone = (v: string) => TONE[v] ?? 'neutral'
export function Pill({ value }: { value: string | null | undefined }) {
  if (!value) return <span className="muted">—</span>
  return <span className={`pill ${tone(value)}`}>{value.replace(/_/g, ' ')}</span>
}

// ── Data fetching hook ──────────────────────────────────────────────────────
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ loading: boolean; data?: T; error?: string }>({ loading: true })
  const fnRef = useRef(fn)
  fnRef.current = fn
  const reload = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: undefined }))
    fnRef.current()
      .then((data) => setState({ loading: false, data }))
      .catch((e: Error) => setState({ loading: false, error: e.message }))
  }, [])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reload, deps)
  return { ...state, reload }
}

// ── Toasts (module singleton) ───────────────────────────────────────────────
type ToastT = { id: number; kind: 'ok' | 'err'; msg: string }
let counter = 0
const subs = new Set<(t: ToastT[]) => void>()
let list: ToastT[] = []
const flush = () => subs.forEach((f) => f(list))
export function toast(msg: string, kind: 'ok' | 'err' = 'ok') {
  const t = { id: ++counter, kind, msg }
  list = [...list, t]
  flush()
  setTimeout(() => {
    list = list.filter((x) => x.id !== t.id)
    flush()
  }, 3400)
}
export function ToastHost() {
  const [l, setL] = useState<ToastT[]>(list)
  useEffect(() => {
    subs.add(setL)
    return () => void subs.delete(setL)
  }, [])
  return (
    <div className="toasts" role="status" aria-live="polite">
      {l.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}
    </div>
  )
}

// ── Feedback primitives ─────────────────────────────────────────────────────
export function Spinner() {
  return <span className="spinner" />
}
export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="error-banner row wrap">
      <span className="grow">{message}</span>
      {onRetry && <button className="btn sm" onClick={onRetry}>Retry</button>}
    </div>
  )
}
export function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="empty card">
      <Icon name="inbox" className="ic" />
      <b>{title}</b>
      {hint && <span>{hint}</span>}
    </div>
  )
}
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return <div className="list">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" />)}</div>
}
export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (pages <= 1) return null
  return (
    <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14, gap: 12 }}>
      <span className="muted" style={{ fontSize: 12.5 }}>Page <span className="mono">{page}</span> of <span className="mono">{pages}</span> · <span className="mono">{total}</span> total</span>
      <button className="btn sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</button>
      <button className="btn sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  )
}

// ── Modal ───────────────────────────────────────────────────────────────────
export function Modal({ title, sub, children, onClose }: { title: string; sub?: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        {sub && <p className="modal-sub">{sub}</p>}
        {children}
      </div>
    </div>
  )
}

// ── Action runner: await + toast success/error, report outcome ──────────────
export async function runAction(fn: () => Promise<unknown>, okMsg: string): Promise<boolean> {
  try {
    await fn()
    toast(okMsg, 'ok')
    return true
  } catch (e) {
    toast((e as Error).message, 'err')
    return false
  }
}

// ── Small helpers ───────────────────────────────────────────────────────────
export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]?.toUpperCase()).join('') || '?'
export const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: '2-digit' }) : '—'
export const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' })
export const money = (amount: number | null, currency: string) =>
  amount == null ? '—' : `${currency === 'ZMW' ? 'K' : ''}${amount.toFixed(2)}`
