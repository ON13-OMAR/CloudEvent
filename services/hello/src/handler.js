const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');

// The SDK picks up AWS_ENDPOINT_URL / AWS_REGION from the Lambda environment (Floci).
const s3 = new S3Client({ forcePathStyle: true });
const secrets = new SecretsManagerClient({});

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

/**
 * Phase 0 proof: reads a secret, writes to S3 and calls an external URL.
 * The secret VALUE is never returned or logged - only its length.
 */
exports.handler = async () => {
  const result = { secret: null, s3: null, external: null };
  try {
    const sec = await secrets.send(
      new GetSecretValueCommand({ SecretId: process.env.HELLO_SECRET_NAME }),
    );
    result.secret = { ok: true, length: (sec.SecretString || '').length };

    const key = `hello/${Date.now()}.txt`;
    await s3.send(
      new PutObjectCommand({ Bucket: process.env.HELLO_BUCKET, Key: key, Body: 'hello floci' }),
    );
    result.s3 = { ok: true, key };

    const res = await fetch(process.env.EXTERNAL_URL, { signal: AbortSignal.timeout(5000) });
    result.external = { ok: res.ok, status: res.status };
    return json(200, result);
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: err.message, name: err.name }));
    return json(502, { ...result, error: err.name });
  }
};
