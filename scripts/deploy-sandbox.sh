#!/usr/bin/env bash
# Run only under an authenticated Firebase CLI session owned by the project administrator.
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT=selfcoach-b0622
SITE="${SELFCOACH_SANDBOX_SITE:-selfcoach-b0622-stripe-test}"
command -v firebase >/dev/null || { echo "Install the official Firebase CLI and run firebase login first."; exit 1; }
command -v node >/dev/null || { echo "Node.js is required."; exit 1; }
echo "Only the isolated billingSandbox function and dedicated Hosting site will be deployed."
echo "Project: $PROJECT | Site: $SITE | Production Firestore rules, plans and hosting are not deployed."
read -r -p "Verified Firebase tester email (one or comma-separated): " TESTERS
DIR="$(mktemp -d)"
trap 'rm -rf "$DIR"' EXIT
node "$ROOT/scripts/prepare-sandbox.cjs" "$DIR" "$SITE" "$TESTERS"
cd "$DIR"
firebase hosting:sites:list --project "$PROJECT" --json > sites.json
if ! node -e 'const d=JSON.parse(require("fs").readFileSync("sites.json","utf8"));const site=process.argv[1];const entries=Array.isArray(d.result)?d.result:d.result?.sites;if(!Array.isArray(entries))process.exit(2);process.exit(entries.some(x=>x.name?.split("/").pop()===site||x.site===site||x.siteId===site)?0:1)' "$SITE"; then
  read -r -p "Dedicated Hosting site not found. Create $SITE? [yes/no] " OK
  [[ "$OK" == yes ]] || exit 1
  firebase hosting:sites:create "$SITE" --project "$PROJECT"
fi
rm -f sites.json
echo "Enter a Stripe SANDBOX restricted API key at the secure Firebase prompt (never in chat)."
firebase functions:secrets:set SELFCOACH_SANDBOX_STRIPE_KEY --project "$PROJECT"
# A random bootstrap secret allows initial deployment, but authentic Stripe webhook deliveries are rejected
# until the real signing secret is set. Never replace an existing signing secret with the bootstrap value.
if firebase functions:secrets:get SELFCOACH_SANDBOX_WEBHOOK_SECRET --project "$PROJECT" >/dev/null 2>&1; then
  echo "Existing sandbox webhook secret retained."
else
  read -r -p "No accessible webhook secret found. For a first deployment only, create a temporary random signing secret? [yes/no] " OK
  [[ "$OK" == yes ]] || exit 1
  node -e 'process.stdout.write("whsec_"+require("crypto").randomBytes(32).toString("hex"))' > bootstrap-secret
  chmod 600 bootstrap-secret
  firebase functions:secrets:set SELFCOACH_SANDBOX_WEBHOOK_SECRET --data-file bootstrap-secret --project "$PROJECT"
  rm -f bootstrap-secret
fi
(cd functions && npm install --no-audit --no-fund)
firebase deploy --only functions:selfcoach-sandbox --project "$PROJECT"
firebase deploy --only hosting:selfcoach-sandbox --project "$PROJECT"
echo ""
echo "Test site: https://$SITE.web.app"
echo "Webhook: https://europe-west1-$PROJECT.cloudfunctions.net/billingSandbox/webhook"
echo "Now create the Stripe SANDBOX webhook using the actual function URL printed above. Select the events in README-subscriptions.md."
echo "Copy the signing secret to the secure prompt. This is required for the end-to-end subscription test."
read -r -p "Set the real sandbox webhook signing secret now? [yes/no] " OK
if [[ "$OK" == yes ]]; then
  firebase functions:secrets:set SELFCOACH_SANDBOX_WEBHOOK_SECRET --project "$PROJECT"
  firebase deploy --only functions:selfcoach-sandbox --project "$PROJECT"
  echo "Webhook configured. Verify delivery through the Stripe Dashboard before enabling any production payments."
else
  echo "Sandbox site may be available, but webhook verification is not complete."
fi
