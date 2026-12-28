#!/usr/bin/env bash
# One-time configuration of the Selfcoach Meta web dataset. No credentials in Git, command history or workflow.
set -euo pipefail
PROJECT=selfcoach-b0622
SECRET=SELFCOACH_META_CAPI_TOKEN
SA=526911539482-compute@developer.gserviceaccount.com
echo 'Setting retention policies for advertising records...'
for collection in marketingEvents marketingAttribution; do
  gcloud firestore fields ttls update expiresAt --collection-group="$collection" --enable-ttl --project="$PROJECT" --quiet
done
firebase functions:secrets:set "$SECRET" --project "$PROJECT"
gcloud secrets add-iam-policy-binding "$SECRET" --project="$PROJECT" --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor --condition=None --quiet
echo 'CAPI token stored; allow up to five minutes for IAM and secret cache. Verify actual delivery in Events Manager before starting ads.'
