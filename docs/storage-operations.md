# Object storage operations

The backend keeps a single AWS SDK S3 adapter for SeaweedFS and other
S3-compatible providers. The adapter requires these environment variables:

- `OBJECT_STORAGE_ENDPOINT`: HTTP(S) origin of the S3 API, without a path.
- `OBJECT_STORAGE_REGION`: signing region; use `us-east-1` for local SeaweedFS.
- `OBJECT_STORAGE_BUCKET`: existing private bucket name.
- `OBJECT_STORAGE_ACCESS_KEY`: application access key.
- `OBJECT_STORAGE_SECRET_KEY`: matching application secret.
- `OBJECT_STORAGE_FORCE_PATH_STYLE`: set to `true` for local SeaweedFS.

All settings are required and validated during application startup. The adapter
does not make buckets or objects public. Presigned upload URLs expire after
five minutes by default and callers may request at most fifteen minutes.
Product image upload intents return an authenticated backend `PUT` URL rather
than a direct S3 URL. The backend reads the request as a bounded stream, rejects
the body as soon as it exceeds 10 MiB, then checks actual length, the intent's
SHA-256, MIME type and image signature before writing any object to S3. The
client must send the bearer token and the declared image `Content-Type`. This
avoids relying on JavaScript to set the browser-controlled `Content-Length`.
The generic storage adapter still supports optional exact-length presigned PUTs;
that mechanism is not the Product Images upload path.

The configured bucket must remain private in every environment. During each
deployment, verify that anonymous reads are denied. Do not configure a public
ACL or an anonymous-read bucket policy; application access must use the
configured S3 identity or a short-lived presigned URL.

## Local SeaweedFS

`infrastructure/database/docker-compose.yml` uses the SeaweedFS 4.56
`large_disk_full` release image pinned by its multi-platform digest and starts
a single-node `weed mini` instance.
Set `OBJECT_STORAGE_ACCESS_KEY`, `OBJECT_STORAGE_SECRET_KEY`, and
`OBJECT_STORAGE_BUCKET` in the process environment before starting Compose;
Compose rejects missing values. On initial setup these are passed to SeaweedFS as
`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `S3_BUCKET`. SeaweedFS uses
these values to create its initial `mini` identity and the configured bucket.
The initialized identity is persisted with the SeaweedFS data volume; rotating
credentials requires updating that identity as well as the environment.
Leaving out access credentials disables S3 authentication, so do not remove
them. Keep their values in a secret manager or environment and out of source
control. Do not reuse the local bootstrap identity as a production credential;
create a least-privilege identity for production.

For local backend use, configure:

```text
OBJECT_STORAGE_ENDPOINT=http://127.0.0.1:8333
OBJECT_STORAGE_REGION=us-east-1
OBJECT_STORAGE_BUCKET=<your-private-bucket-name>
OBJECT_STORAGE_ACCESS_KEY=<your-local-access-key>
OBJECT_STORAGE_SECRET_KEY=<your-local-secret>
OBJECT_STORAGE_FORCE_PATH_STYLE=true
```

Compose binds the S3 port only to loopback and persists SeaweedFS data in the
separate `esavdo_seaweedfs_data` volume. The old `esavdo_minio_data` volume is
left untouched. A browser on another device cannot reach a loopback endpoint;
before using browser-generated presigned URLs remotely, configure a
client-reachable HTTPS endpoint/reverse proxy and set the backend endpoint to
that address.

## Other S3-compatible providers

For Amazon S3 or another provider, set its S3 endpoint, signing region, private
bucket, and application credentials. Set path-style addressing according to
the provider's requirements. The same adapter and private-bucket behavior are
used; no provider-specific backend code is required.
