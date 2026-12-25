#!/usr/bin/env bash
# One-time, interactive: no credentials in Git, command history or workflow.
set -euo pipefail
PROJECT=selfcoach-b0622
SECRET=SELFCOACH_GMAIL_APP_PASSWORD
SA=526911539482-compute@developer.gserviceaccount.com
echo 'V Google účtu vlastikdesign@gmail.com vytvoř heslo aplikace: https://myaccount.google.com/apppasswords'
echo 'Heslo vlož pouze do následujícího skrytého terminálového dialogu.'
read -rsp 'Heslo aplikace Gmail: ' PASS
echo
PASS="${PASS//[[:space:]]/}"
if [[ ! "$PASS" =~ ^[a-zA-Z0-9]{16}$ ]]; then unset PASS; echo 'Očekáváno 16znakové heslo aplikace.' >&2; exit 1; fi
if ! gcloud secrets describe "$SECRET" --project="$PROJECT" >/dev/null 2>&1; then
 gcloud secrets create "$SECRET" --project="$PROJECT" --replication-policy=automatic
fi
printf '%s' "$PASS" | gcloud secrets versions add "$SECRET" --project="$PROJECT" --data-file=-
unset PASS
gcloud secrets add-iam-policy-binding "$SECRET" --project="$PROJECT" --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor --condition=None --quiet
echo 'Gmail nastaven pro serverové potvrzování odstoupení. Žádné nové nasazení není potřeba. Funkční doručení je nutné ještě otestovat.'
