import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LocalDiskStorage } from './local-disk.storage';
import { StorageObjectNotFoundError } from './storage.provider';

describe('LocalDiskStorage', () => {
  let root: string;
  let store: LocalDiskStorage;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'pt-store-'));
    store = new LocalDiskStorage(root);
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('round-trips bytes with a derived content-type', async () => {
    const key = 'verification/1/x.png';
    await store.put(key, Buffer.from([1, 2, 3]), 'image/png');
    const got = await store.getObject(key);
    expect(got.body).toEqual(Buffer.from([1, 2, 3]));
    expect(got.contentType).toBe('image/png');
  });

  it('throws StorageObjectNotFoundError for a missing key', async () => {
    await expect(store.getObject('verification/1/missing.png')).rejects.toBeInstanceOf(
      StorageObjectNotFoundError,
    );
  });

  it('delete is idempotent and rejects path traversal', async () => {
    await expect(store.delete('verification/1/missing.png')).resolves.toBeUndefined();
    await expect(store.put('../evil.png', Buffer.from([0]), 'image/png')).rejects.toThrow();
  });
});
