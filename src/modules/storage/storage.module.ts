import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { S3Client } from '@aws-sdk/client-s3';
import {
  parseObjectStorageConfig,
  type ObjectStorageConfig,
} from './storage.config.js';
import { createS3Client, S3CompatibleStorageService } from './s3-compatible-storage.service.js';
import { OBJECT_STORAGE } from './storage.interface.js';

export const OBJECT_STORAGE_CONFIG = Symbol('OBJECT_STORAGE_CONFIG');
export const S3_CLIENT = Symbol('S3_CLIENT');

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: OBJECT_STORAGE_CONFIG,
      inject: [ConfigService],
      useFactory: (config: ConfigService): ObjectStorageConfig =>
        parseObjectStorageConfig({
          OBJECT_STORAGE_ENDPOINT: config.get<string>('OBJECT_STORAGE_ENDPOINT'),
          OBJECT_STORAGE_REGION: config.get<string>('OBJECT_STORAGE_REGION'),
          OBJECT_STORAGE_BUCKET: config.get<string>('OBJECT_STORAGE_BUCKET'),
          OBJECT_STORAGE_ACCESS_KEY: config.get<string>('OBJECT_STORAGE_ACCESS_KEY'),
          OBJECT_STORAGE_SECRET_KEY: config.get<string>('OBJECT_STORAGE_SECRET_KEY'),
          OBJECT_STORAGE_FORCE_PATH_STYLE: config.get<string>(
            'OBJECT_STORAGE_FORCE_PATH_STYLE',
          ),
        }),
    },
    {
      provide: S3_CLIENT,
      inject: [OBJECT_STORAGE_CONFIG],
      useFactory: (config: ObjectStorageConfig) => createS3Client(config),
    },
    {
      provide: S3CompatibleStorageService,
      inject: [S3_CLIENT, OBJECT_STORAGE_CONFIG],
      useFactory: (client: S3Client, config: ObjectStorageConfig) =>
        new S3CompatibleStorageService(client, config),
    },
    {
      provide: OBJECT_STORAGE,
      useExisting: S3CompatibleStorageService,
    },
  ],
  exports: [OBJECT_STORAGE, S3CompatibleStorageService],
})
export class StorageModule {}
