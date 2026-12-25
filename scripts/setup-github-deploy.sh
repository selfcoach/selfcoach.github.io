#!/usr/bin/env bash
# One-time authorization. Uses short-lived OIDC, no service-account keys.
set -euo pipefail
PROJECT=selfcoach-b0622
NUMBER=526911539482
POOL=selfcoach-github-ci
PROVIDER=github
SA="selfcoach-ci-deployer@$PROJECT.iam.gserviceaccount.com"
MEMBER="serviceAccount:$SA"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
command -v gcloud >/dev/null || { echo "Spusť v autorizovaném Google Cloud Shellu."; exit 1; }
[[ "$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')" == "$NUMBER" ]] || { echo "Nesprávný projekt."; exit 1; }
echo "Propojuji pouze selfcoach/selfcoach.github.io, větev subscription-web, s projektem $PROJECT."
echo "Nevytvářím dlouhodobý klíč a neměním Stripe, existující účty ani platební údaje."
gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com cloudresourcemanager.googleapis.com --project "$PROJECT"
if ! gcloud iam service-accounts describe "$SA" --project "$PROJECT" >/dev/null 2>&1; then
 gcloud iam service-accounts create selfcoach-ci-deployer --display-name="Selfcoach production GitHub deployer" --project "$PROJECT"
fi
# Minimum deployment roles for the already provisioned Hosting, Functions and Firestore.
# No Owner, Editor, datastore data access or Secret Manager Secret Accessor for CI.
for role in roles/firebasehosting.admin roles/firebaserules.admin roles/datastore.indexAdmin roles/cloudfunctions.developer roles/serviceusage.serviceUsageConsumer roles/serviceusage.apiKeysViewer roles/run.viewer roles/artifactregistry.reader roles/cloudbuild.builds.viewer; do
 gcloud projects add-iam-policy-binding "$PROJECT" --member="$MEMBER" --role="$role" --condition=None --quiet >/dev/null
done
# Firebase CLI checks the App Engine default SA; Functions gen2 currently uses Compute default SA.
for target in "$NUMBER-compute@developer.gserviceaccount.com" "$PROJECT@appspot.gserviceaccount.com"; do
 if gcloud iam service-accounts describe "$target" --project "$PROJECT" >/dev/null 2>&1; then
  gcloud iam service-accounts add-iam-policy-binding "$target" --project "$PROJECT" --member="$MEMBER" --role=roles/iam.serviceAccountUser --condition=None --quiet >/dev/null
 fi
done
# Metadata/version checks only, no access to the actual Stripe or webhook secret.
for secret in STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET; do
 gcloud secrets add-iam-policy-binding "$secret" --project "$PROJECT" --member="$MEMBER" --role=roles/secretmanager.viewer --condition=None --quiet >/dev/null
done
if ! gcloud iam workload-identity-pools describe "$POOL" --location=global --project "$PROJECT" >/dev/null 2>&1; then
 gcloud iam workload-identity-pools create "$POOL" --project "$PROJECT" --location=global --display-name="Selfcoach GitHub deployment"
fi
# A dedicated pool must not contain any other identity provider.
existing="$(gcloud iam workload-identity-pools providers list --project "$PROJECT" --location=global --workload-identity-pool="$POOL" --format='value(name.basename())')"
if [[ -n "$existing" && "$existing" != "$PROVIDER" ]]; then echo "Neočekávaný poskytovatel identity v poolu. Zastavuji."; exit 1; fi
MAPPING='google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.repository_owner_id=assertion.repository_owner_id'
CONDITION="assertion.repository_id=='1505832413' && assertion.repository_owner_id=='371916506' && assertion.ref=='refs/heads/subscription-web' && assertion.event_name=='push' && assertion.workflow_ref=='selfcoach/selfcoach.github.io/.github/workflows/firebase-production.yml@refs/heads/subscription-web'"
if gcloud iam workload-identity-pools providers describe "$PROVIDER" --project "$PROJECT" --location=global --workload-identity-pool="$POOL" >/dev/null 2>&1; then
 gcloud iam workload-identity-pools providers update-oidc "$PROVIDER" --project "$PROJECT" --location=global --workload-identity-pool="$POOL" --issuer-uri="https://token.actions.githubusercontent.com" --attribute-mapping="$MAPPING" --attribute-condition="$CONDITION"
else
 gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --project "$PROJECT" --location=global --workload-identity-pool="$POOL" --display-name="Selfcoach GitHub Actions" --issuer-uri="https://token.actions.githubusercontent.com" --attribute-mapping="$MAPPING" --attribute-condition="$CONDITION"
fi
gcloud iam service-accounts add-iam-policy-binding "$SA" --project "$PROJECT" --role=roles/iam.workloadIdentityUser --member="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository_id/1505832413" --condition=None --quiet >/dev/null
echo "AUTOMATICKÉ NASAZOVÁNÍ AUTORIZOVÁNO."
echo "GitHub Actions může používat krátkodobé přihlášení. Počkej několik minut na propagaci oprávnění."
echo "Další push do subscription-web spustí automatický deploy včetně dosud nenasazené aktualizace."
