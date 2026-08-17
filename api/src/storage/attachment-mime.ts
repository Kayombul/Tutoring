/**
 * What the attachment system is *capable* of storing, independent of who is allowed to.
 *
 * This lives in its own file rather than inside MessageAttachmentsService because both that
 * service and EntitlementsService need it, and having either import the other would be a
 * circular import — the tier table needs the superset, and the upload path needs the tier.
 */

export const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  // PowerPoint was missing entirely (URGENT_BUGS item 7). A .ppt/.pptx was rejected at
  // upload with "Unsupported file type", which is why it read as "can be neither viewed
  // nor downloaded" — it could never be sent in the first place.
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
};

/** Every MIME type the system can store — a ceiling, not a permission. Entitlements select a
 *  subset of this per tier, so adding a type above cannot leave the tier table behind. */
export const ATTACHMENT_MIME_SUPERSET: readonly string[] = Object.keys(MIME_TO_EXT);

/**
 * The largest file any tier may store. Distinct from a tier's own cap on purpose: a file over
 * this is simply too big for PeerTute and no upgrade would help, so it earns a plain 400. A
 * file under this but over the caller's tier cap is a 403 with an upgrade path — the caller
 * can do something about that one.
 */
export const SYSTEM_MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
