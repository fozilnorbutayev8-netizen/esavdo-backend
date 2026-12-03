import { describe, expect, it } from 'vitest';
import {
  parseObjectStorageConfig,
  type ObjectStorageEnvironment,
} from './storage.config.js';

const validEnvironment: ObjectStorageEnvironment = {
  OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:8333',
  OBJECT_STORAGE_REGION: 'us-east-1',
  OBJECT_STORAGE_BUCKET: 'private-assets',
  OBJECT_STORAGE_ACCESS_KEY: 'non-secret-test-access-key',
  OBJECT_STORAGE_SECRET_KEY: 'non-secret-test-secret-key',
  OBJECT_STORAGE_FORCE_PATH_STYLE: 'true',
};

describe('parseObjectStorageConfig', () => {
  it('parses a complete SeaweedFS S3 configuration', () => {
    expect(parseObjectStorageConfig(validEnvironment)).toEqual({
      endpoint: 'http://127.0.0.1:8333',
      region: 'us-east-1',
      bucket: 'private-assets',
      accessKeyId: 'non-secret-test-access-key',
      secretAccessKey: 'non-secret-test-secret-key',
      forcePathStyle: true,
    });
  });

  it('requires every storage setting', () => {
    for (const name of Object.keys(validEnvironment)) {
      const environment = { ...validEnvironment };
      delete environment[name];
      expect(() => parseObjectStorageConfig(environment)).toThrow(
        `${name} is required`,
      );
    }
  });

  it.each([
    'ftp://storage.example.test',
    'https://user:password@storage.example.test',
    'https://storage.example.test/bucket',
    'https://storage.example.test?token=value',
  ])('rejects unsafe or malformed endpoint %s', (endpoint) => {
    expect(() =>
      parseObjectStorageConfig({
        ...validEnvironment,
        OBJECT_STORAGE_ENDPOINT: endpoint,
      }),
    ).toThrow(/OBJECT_STORAGE_ENDPOINT/);
  });

  it.each([
    'https://storage.example.test',
    'http://localhost:8333',
    'http://127.0.0.1:8333',
    'http://[::1]:8333',
  ])('accepts a secure endpoint %s', (endpoint) => {
    expect(parseObjectStorageConfig({ ...validEnvironment, OBJECT_STORAGE_ENDPOINT: endpoint }).endpoint)
      .toBe(new URL(endpoint).origin);
  });

  it.each([
    'http://storage.example.test',
    'http://192.168.1.20:8333',
    'http://8.8.8.8:8333',
    'not a URL',
    'file:///tmp/storage',
  ])('rejects insecure or invalid endpoint %s', (endpoint) => {
    expect(() => parseObjectStorageConfig({ ...validEnvironment, OBJECT_STORAGE_ENDPOINT: endpoint }))
      .toThrow(/OBJECT_STORAGE_ENDPOINT/);
  });

  it('rejects invalid bucket and path-style values', () => {
    expect(() =>
      parseObjectStorageConfig({
        ...validEnvironment,
        OBJECT_STORAGE_BUCKET: 'Invalid_Bucket',
      }),
    ).toThrow(/OBJECT_STORAGE_BUCKET/);
    expect(() =>
      parseObjectStorageConfig({
        ...validEnvironment,
        OBJECT_STORAGE_FORCE_PATH_STYLE: 'yes',
      }),
    ).toThrow(/OBJECT_STORAGE_FORCE_PATH_STYLE/);
  });
});
