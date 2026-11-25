#!/usr/bin/env bash
# S3 buckets (idempotent):
#  - cloudevents-banners : PRIVATE (all public access blocked), SSE-S3, CORS for browser presigned POST
#  - cloudevents-frontend: static website (public read of site files only)
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh

ensure_bucket() {
  awsl s3api head-bucket --bucket "$1" >/dev/null 2>&1 || awsl s3api create-bucket --bucket "$1" >/dev/null
}

# ---- banner bucket (private)
ensure_bucket "$BANNER_BUCKET"
awsl s3api put-public-access-block --bucket "$BANNER_BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
awsl s3api put-bucket-encryption --bucket "$BANNER_BUCKET" --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'

cors_file="$STATE_DIR/banner-cors.json"
jq -n --arg origins "$CORS_ORIGINS" '{CORSRules:[{
    AllowedOrigins: ($origins | split(",")),
    AllowedMethods: ["GET","POST","PUT"],
    AllowedHeaders: ["*"],
    ExposeHeaders: ["ETag"],
    MaxAgeSeconds: 600 }]}' > "$cors_file"
awsl s3api put-bucket-cors --bucket "$BANNER_BUCKET" --cors-configuration "file://${cors_file}"
echo "bucket ${BANNER_BUCKET}: private, encrypted, CORS set"

# ---- frontend website bucket
ensure_bucket "$FRONTEND_BUCKET"
awsl s3api put-bucket-website --bucket "$FRONTEND_BUCKET" \
  --website-configuration '{"IndexDocument":{"Suffix":"index.html"},"ErrorDocument":{"Key":"index.html"}}'
# Floci applies a default Block Public Access to new buckets; the public SITE bucket must not have it
# (the banner bucket keeps all four settings). The bucket only ever holds the public, secret-free build.
awsl s3api delete-public-access-block --bucket "$FRONTEND_BUCKET" >/dev/null 2>&1 || true
policy_file="$STATE_DIR/frontend-policy.json"
jq -n --arg b "$FRONTEND_BUCKET" '{Version:"2012-10-17",Statement:[{
    Sid:"PublicReadSiteFiles", Effect:"Allow", Principal:"*", Action:"s3:GetObject",
    Resource:("arn:aws:s3:::"+$b+"/*") }]}' > "$policy_file"
awsl s3api put-bucket-policy --bucket "$FRONTEND_BUCKET" --policy "file://${policy_file}" \
  || echo "warn: could not set public-read policy on ${FRONTEND_BUCKET}"
echo "bucket ${FRONTEND_BUCKET}: website enabled"
