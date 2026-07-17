import { ConfigService } from '@nestjs/config';
import { createStorageProvider } from './storage.module';
import { LocalDiskStorage } from './local-disk.storage';
import { S3Storage } from './s3.storage';

const cfgOf = (map: Record<string, string>): ConfigService =>
  ({ get: (k: string) => map[k] }) as unknown as ConfigService;

describe('createStorageProvider', () => {
  it('defaults to LocalDiskStorage', () => {
    expect(createStorageProvider(cfgOf({}))).toBeInstanceOf(LocalDiskStorage);
  });

  it('builds S3Storage when STORAGE_DRIVER=s3', () => {
    const provider = createStorageProvider(
      cfgOf({
        STORAGE_DRIVER: 's3',
        STORAGE_S3_REGION: 'auto',
        STORAGE_S3_BUCKET: 'b',
        STORAGE_S3_ACCESS_KEY_ID: 'k',
        STORAGE_S3_SECRET_ACCESS_KEY: 's',
      }),
    );
    expect(provider).toBeInstanceOf(S3Storage);
  });

  it('throws when s3 config is incomplete', () => {
    expect(() => createStorageProvider(cfgOf({ STORAGE_DRIVER: 's3' }))).toThrow(/STORAGE_S3_BUCKET/);
  });
});
