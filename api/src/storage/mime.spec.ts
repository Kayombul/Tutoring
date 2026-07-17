import { allowedMimes, extForMime, mimeForKey, keyFor } from './mime';
import { doc_type } from '../generated/prisma/client';

describe('mime helpers', () => {
  it('allows PDF only for result slips', () => {
    expect(allowedMimes(doc_type.result_slip).has('application/pdf')).toBe(true);
    expect(allowedMimes(doc_type.live_photo).has('application/pdf')).toBe(false);
    expect(allowedMimes(doc_type.live_photo).has('image/png')).toBe(true);
  });

  it('maps mimetypes to extensions and back from keys', () => {
    expect(extForMime('image/jpeg')).toBe('jpg');
    expect(mimeForKey('verification/1/abc.png')).toBe('image/png');
    expect(mimeForKey('verification/1/abc.pdf')).toBe('application/pdf');
    expect(mimeForKey('verification/1/abc.xyz')).toBe('application/octet-stream');
  });

  it('builds a namespaced, extension-correct key', () => {
    const key = keyFor('42', doc_type.result_slip, 'application/pdf');
    expect(key).toMatch(/^verification\/42\/[0-9a-f-]{36}\.pdf$/);
  });
});
