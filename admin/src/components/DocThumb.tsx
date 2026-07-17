import { useEffect, useState } from 'react'
import { getBlob } from '../api'

/** Fetches a verification document by id and renders it (image inline, PDF as a link). */
export function DocThumb({ id, type }: { id: string; type: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [isPdf, setIsPdf] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let objectUrl: string | null = null
    let active = true
    getBlob(`/admin/verification-documents/${id}/content`)
      .then((blob) => {
        if (!active) return
        objectUrl = URL.createObjectURL(blob)
        setIsPdf(blob.type === 'application/pdf')
        setUrl(objectUrl)
      })
      .catch((e) => active && setError(e instanceof Error ? e.message : 'Failed to load'))
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [id])

  const label = type.replace(/_/g, ' ')
  if (error) return <span className="muted">{label}: {error}</span>
  if (!url) return <span className="muted">{label}: loading…</span>
  if (isPdf) return <a href={url} target="_blank" rel="noreferrer">{label} (open PDF)</a>
  return (
    <a href={url} target="_blank" rel="noreferrer" title={label}>
      <img src={url} alt={label} style={{ height: 96, borderRadius: 8, border: '1px solid var(--line)' }} />
    </a>
  )
}
