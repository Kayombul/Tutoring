import { randomUUID } from 'crypto';
import { doc_type } from '../generated/prisma/client';

const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

/** Which mimetypes are accepted for a given document type. Result slips also allow PDF. */
export function allowedMimes(type: doc_type): Set<string> {
  const base = new Set<string>(IMAGE_MIMES);
  if (type === doc_type.result_slip) base.add('application/pdf');
  return base;
}

/** File extension for a mimetype (no dot). Throws for unsupported mimetypes. */
export function extForMime(mime: string): string {
  const ext = MIME_TO_EXT[mime];
  if (!ext) throw new Error(`No extension mapping for mimetype: ${mime}`);
  return ext;
}

/** Best-effort mimetype from a storage key's extension; octet-stream fallback. */
export function mimeForKey(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase() ?? '';
  return EXT_TO_MIME[ext] ?? 'application/octet-stream';
}

/** Server-generated key. Never derived from a client filename. */
export function keyFor(tutorId: string, type: doc_type, mime: string): string {
  return `verification/${tutorId}/${randomUUID()}.${extForMime(mime)}`;
}
