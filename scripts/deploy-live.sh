#!/usr/bin/env bash
# Explicit stages: bootstrap -> register webhook and enable -> publish GitHub Pages -> rules.
# No live charge is created by this script. Only authorized Firebase administrator should run it.
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT=selfcoach-b0622
HEALTH="https://europe-west1-$PROJECT.cloudfunctions.net/billing/health"
MODE="${1:-bootstrap}"
[[ "$MODE" == bootstrap || "$MODE" == enable || "$MODE" == rules ]] || { echo "Usage: bash scripts/deploy-live.sh bootstrap|enable|rules"; exit 1; }
command -v firebase >/dev/null || { echo "Official Firebase CLI required; run firebase login first."; exit 1; }
command -v node >/dev/null || { echo "Node.js required."; exit 1; }
DIR="$(mktemp -d)"
trap 'rm -rf "$DIR"' EXIT
node "$ROOT/scripts/prepare-live.cjs" "$DIR" "$MODE"
cd "$DIR"
check_health(){
 local expected="$1"
 for i in {1..5}; do
   if curl -fsS "$HEALTH" | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{try{const d=JSON.parse(s);process.exit(d.status==="ok"&&d.liveMode===true&&String(d.checkoutEnabled)===process.argv[1]?0:1);}catch{process.exit(1)}})' "$expected"; then return 0; fi
   sleep 2
 done
 return 1
}
if [[ "$MODE" == rules ]]; then
 echo "Before restricting writes, verify the live web is already updated and checkout enabled."
 check_health true
 curl -fsS "https://selfcoach.github.io/?selfcoach_release_check=$(date +%s)" > live.html
 grep -q 'SELFCOACH_LIVE_BILLING_V1' live.html || { echo "Public frontend has not been published yet. Rules unchanged."; exit 1; }
 read -r -p "Confirm production site is tested, account data preserved, and backup is available. Apply paid access rules? Type YES: " OK
 [[ "$OK" == YES ]] || exit 1
 firebase deploy --only firestore:rules --project "$PROJECT"
 echo "Production Firestore subscription enforcement deployed."
 exit 0
fi
if [[ "$MODE" == bootstrap ]]; then
 echo "Deploy the LIVE backend with checkout DISABLED. No frontend or Firestore changes."
 read -r -p "Enter LIVE Stripe configuration for the authorized Selfcoach account? Type YES: " OK
 [[ "$OK" == YES ]] || exit 1
 echo "Paste the LIVE restricted Stripe API key directly at the Firebase secret prompt (never in chat)."
 firebase functions:secrets:set STRIPE_SECRET_KEY --project "$PROJECT"
 if firebase functions:secrets:get STRIPE_WEBHOOK_SECRET --project "$PROJECT" >/dev/null 2>&1; then
   echo "Existing webhook secret retained."
 else
   read -r -p "First setup only: create a secure temporary webhook signing value? Type YES: " OK
   [[ "$OK" == YES ]] || exit 1
   node -e 'process.stdout.write("whsec_"+require("crypto").randomBytes(32).toString("hex"))' > bootstrap-secret
   firebase functions:secrets:set STRIPE_WEBHOOK_SECRET --data-file bootstrap-secret --project "$PROJECT"
   rm -f bootstrap-secret
 fi
else
 check_health false
 echo "Register a validated LIVE Stripe webhook using the actual function URL from bootstrap."
 echo "The signed webhook is REQUIRED. Enter its real signing secret only after verifying the endpoint and configured events."
 read -r -p "Confirm the webhook is configured, seller details and customer terms are complete, and you authorize real subscriptions. Type YES: " OK
 [[ "$OK" == YES ]] || exit 1
 firebase functions:secrets:set STRIPE_WEBHOOK_SECRET --project "$PROJECT"
fi
(cd functions && npm install --no-audit --no-fund)
firebase deploy --only functions:selfcoach-live --project "$PROJECT"
if [[ "$MODE" == bootstrap ]]; then
 check_health false
 echo "LIVE backend deployed, checkout is OFF."
 echo "Webhook destination (check actual CLI URL): https://europe-west1-$PROJECT.cloudfunctions.net/billing/webhook"
 echo "Next: configure the live Stripe webhook, then rerun the script with enable."
else
 check_health true
 echo "LIVE server is ready; checkout is ON. Now publish the tested frontend from subscription-web to main."
 echo "After publishing and verifying continuity: bash scripts/deploy-live.sh rules"
fi
