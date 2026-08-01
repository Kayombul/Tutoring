import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as path from 'path';
import { STORAGE_PROVIDER, StorageProvider } from './storage.provider';
import { LocalDiskStorage } from './local-disk.storage';
import { S3Storage } from './s3.storage';
import { MessageAttachmentsService } from './message-attachments.service';

/** Picks the storage driver from env — `local` (default) or `s3`. */
export function createStorageProvider(config: ConfigService): StorageProvider {
  const driver = (
    config.get<string>('STORAGE_DRIVER') ?? 'local'
  ).toLowerCase();
  if (driver === 's3') {
    const req = (k: string): string => {
      const v = config.get<string>(k);
      if (!v) throw new Error(`Missing ${k} (required for STORAGE_DRIVER=s3)`);
      return v;
    };
    return new S3Storage({
      endpoint: config.get<string>('STORAGE_S3_ENDPOINT') || undefined,
      region: config.get<string>('STORAGE_S3_REGION') ?? 'auto',
      bucket: req('STORAGE_S3_BUCKET'),
      accessKeyId: req('STORAGE_S3_ACCESS_KEY_ID'),
      secretAccessKey: req('STORAGE_S3_SECRET_ACCESS_KEY'),
      forcePathStyle:
        (config.get<string>('STORAGE_S3_FORCE_PATH_STYLE') ?? 'false') ===
        'true',
    });
  }
  const dir = config.get<string>('STORAGE_LOCAL_DIR') ?? '../.dev/uploads';
  return new LocalDiskStorage(path.resolve(process.cwd(), dir));
}

@Module({
  providers: [
    {
      provide: STORAGE_PROVIDER,
      inject: [ConfigService],
      useFactory: createStorageProvider,
    },
    MessageAttachmentsService,
  ],
  exports: [STORAGE_PROVIDER, MessageAttachmentsService],
})
export class StorageModule {}
