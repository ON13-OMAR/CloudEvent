# Screenshots - section 8 (security controls)

- `iam-probe.png` - output of `bash tests/security/st-11-iam.sh registration-api sqs:SendMessage,lambda:InvokeFunction` (S3/SES denied).
- `secrets-list.png` - `aws secretsmanager list-secrets` (names only) and a Lambda configuration showing secret NAMES in env vars, not values.
- `gitleaks.png` - `gitleaks detect` over the full history: no leaks.
- `s3-private.png` - anonymous GET of a banner object -> 403, presigned URL -> 200 (ST-12).
