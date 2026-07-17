/** Persisted object storage behind a swappable driver (local disk in dev, S3 in prod). */
export interface StoredObject {
  body: Buffer;
  contentType: string;
}

export interface StorageProvider {
  /** Store bytes under an exact key. Overwrites if the key already exists. */
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Read an object. Throws StorageObjectNotFoundError if the key is absent. */
  getObject(key: string): Promise<StoredObject>;
  /** Best-effort delete. Never throws if the key is already gone. */
  delete(key: string): Promise<void>;
}

/** Thrown by getObject when the key does not exist, so callers can map it to a 404. */
export class StorageObjectNotFoundError extends Error {
  constructor(key: string) {
    super(`Storage object not found: ${key}`);
    this.name = 'StorageObjectNotFoundError';
  }
}

/** DI token for the selected StorageProvider (mirrors MOMO_GATEWAY). */
export const STORAGE_PROVIDER = Symbol('STORAGE_PROVIDER');
