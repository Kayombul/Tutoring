import { promises as fs } from 'fs';
import * as path from 'path';
import {
  StorageProvider,
  StoredObject,
  StorageObjectNotFoundError,
} from './storage.provider';
import { mimeForKey } from './mime';

/** Filesystem-backed storage for dev. Content-type is re-derived from the key extension. */
export class LocalDiskStorage implements StorageProvider {
  constructor(private readonly root: string) {}

  private resolve(key: string): string {
    if (key.includes('..')) throw new Error(`Illegal storage key: ${key}`);
    return path.join(this.root, key);
  }

  async put(key: string, body: Buffer, _contentType: string): Promise<void> {
    const full = this.resolve(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, body);
  }

  async getObject(key: string): Promise<StoredObject> {
    const full = this.resolve(key);
    try {
      const body = await fs.readFile(full);
      return { body, contentType: mimeForKey(key) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT')
        throw new StorageObjectNotFoundError(key);
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await fs.unlink(this.resolve(key));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
}
