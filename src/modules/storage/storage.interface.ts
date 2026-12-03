export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

export class StoredObjectRejectedError extends Error {
  constructor() {
    super('Stored object does not meet the requested size constraints');
    this.name = 'StoredObjectRejectedError';
  }
}

export interface PresignedUploadRequest {
  key: string;
  contentType: string;
  /** Base64-encoded SHA-256 of the exact bytes the client will upload. */
  checksumSha256: string;
  /** When provided, the PUT signature requires this exact Content-Length. */
  contentLength?: number;
  expiresInSeconds?: number;
}

export interface ObjectStorage {
  /**
   * The client must PUT the exact bytes described by `checksumSha256` and send
   * matching `content-type` and `x-amz-checksum-sha256` headers.
   */
  createPresignedUploadUrl(request: PresignedUploadRequest): Promise<string>;
  uploadObject(request: {
    key: string;
    body: Uint8Array;
    contentType: string;
    checksumSha256: string;
  }): Promise<void>;
  createPresignedDownloadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  readObject(key: string, maxBytes: number): Promise<{ body: Uint8Array; contentType: string | null }>;
  deleteObject(key: string): Promise<void>;
}
