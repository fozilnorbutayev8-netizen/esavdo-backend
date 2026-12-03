export interface ObjectStorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export type ObjectStorageEnvironment = Record<string, string | undefined>;

export function parseObjectStorageConfig(
  environment: ObjectStorageEnvironment,
): ObjectStorageConfig {
  const endpoint = required(environment, 'OBJECT_STORAGE_ENDPOINT');
  let parsedEndpoint: URL;
  try {
    parsedEndpoint = new URL(endpoint);
  } catch {
    throw new Error('OBJECT_STORAGE_ENDPOINT must be a valid HTTP(S) URL');
  }

  const authority = endpoint.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i)?.[1];
  const rawHostname = authority?.startsWith('[')
    ? authority.slice(0, authority.indexOf(']') + 1).toLowerCase()
    : authority?.split(':', 1)[0]?.toLowerCase();
  if (
    !['http:', 'https:'].includes(parsedEndpoint.protocol) ||
    parsedEndpoint.username ||
    parsedEndpoint.password ||
    parsedEndpoint.search ||
    parsedEndpoint.hash ||
    parsedEndpoint.pathname !== '/'
  ) {
    throw new Error(
      'OBJECT_STORAGE_ENDPOINT must be an HTTP(S) origin without credentials, path, query, or fragment',
    );
  }
  if (
    parsedEndpoint.protocol === 'http:' &&
    !['localhost', '127.0.0.1', '[::1]'].includes(rawHostname ?? '')
  ) {
    throw new Error('OBJECT_STORAGE_ENDPOINT must use HTTPS unless it targets an explicit loopback host');
  }

  const region = required(environment, 'OBJECT_STORAGE_REGION');
  const bucket = required(environment, 'OBJECT_STORAGE_BUCKET');
  if (
    bucket.length > 63 ||
    !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(bucket) ||
    bucket.includes('..') ||
    bucket.split('.').some((part) => part.length === 0)
  ) {
    throw new Error('OBJECT_STORAGE_BUCKET must be a valid bucket name');
  }

  const pathStyleValue = required(environment, 'OBJECT_STORAGE_FORCE_PATH_STYLE');
  if (pathStyleValue !== 'true' && pathStyleValue !== 'false') {
    throw new Error(
      'OBJECT_STORAGE_FORCE_PATH_STYLE must be either "true" or "false"',
    );
  }

  return {
    endpoint: parsedEndpoint.origin,
    region,
    bucket,
    accessKeyId: required(environment, 'OBJECT_STORAGE_ACCESS_KEY'),
    secretAccessKey: required(environment, 'OBJECT_STORAGE_SECRET_KEY'),
    forcePathStyle: pathStyleValue === 'true',
  };
}

function required(environment: ObjectStorageEnvironment, name: string): string {
  const value = environment[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}
