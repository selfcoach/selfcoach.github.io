#!/usr/bin/env bash
# Explicit stages: bootstrap -> register webhook -> hosting (checkout OFF) -> enable -> rules.
# No live charge is created by this script.
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT=selfcoach-b0622
SITE=https://selfcoach-b0622.web.app
HEALTH="https://europe-west1-$PROJECT.cloudfunctions.net/billing/health"
MODE="${1:-bootstrap}"
[[ "$MODE" == bootstrap || "$MODE" == hosting || "$MODE" == enable || "$MODE" == rules ]] || { echo "Usage: bash scripts/deploy-live.sh bootstrap|hosting|enable|rules"; exit 1; }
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
check_site(){
 local check="?selfcoach_release_check=$(date +%s)"
 curl -fsS "$SITE/$check" > live.html
 grep -q 'SELFCOACH_LIVE_BILLING_V1' live.html
 curl -fsS "$SITE/legal.html$check" | grep -q 'SELFCOACH_PUBLIC_TERMS_V1'
 curl -fsS "$SITE/api/billing/health" | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{try{const d=JSON.parse(s);process.exit(d.status==="ok"&&d.liveMode===true?0:1);}catch{process.exit(1)}})'
}
if [[ "$MODE" == rules ]]; then
 echo "Before restricting writes, verify the live web is already updated and checkout enabled."
 check_health true
 check_site
 read -r -p "Confirm production site is tested, account data preserved, backup is available. Apply paid access rules? Type YES: " OK
 [[ "$OK" == YES ]] || exit 1
 firebase deploy --only firestore:rules --project "$PROJECT"
 echo "Production Firestore subscription enforcement deployed."
 exit 0
fi
if [[ "$MODE" == bootstrap ]]; then
 echo "Deploy the LIVE backend with checkout DISABLED. No frontend or Firestore changes."
 read -r -p "Enter LIVE Stripe configuration for the authorized Selfcoach account? Type YES: " OK
 [[ "$OK" == YES ]] || exit 1
 firebase functions:secrets:set STRIPE_SECRET_KEY --project "$PROJECT"
 if ! firebase functions:secrets:get STRIPE_WEBHOOK_SECRET --project "$PROJECT" >/dev/null 2>&1; then
   read -r -p "First setup only: create a secure temporary webhook signing value? Type YES: " OK
   [[ "$OK" == YES ]] || exit 1
   node -e 'process.stdout.write("whsec_"+require("crypto").randomBytes(32).toString("hex"))' > bootstrap-secret
   firebase functions:secrets:set STRIPE_WEBHOOK_SECRET --data-file bootstrap-secret --project "$PROJECT"
   rm -f bootstrap-secret
 fi
else
 check_health false
 firebase functions:secrets:get STRIPE_SECRET_KEY --project "$PROJECT" >/dev/null
 firebase functions:secrets:get STRIPE_WEBHOOK_SECRET --project "$PROJECT" >/dev/null
 node "$ROOT/scripts/check-live-stripe.cjs"
 if [[ "$MODE" == enable ]]; then
   check_site
   read -r -p "Confirm verified live webhook, public seller details and approved terms/privacy, and authorize real subscriptions. Type YES: " OK
   [[ "$OK" == YES ]] || exit 1
 else
   read -r -p "Publish approved public legal info and the Firebase site with checkout OFF? Type YES: " OK
   [[ "$OK" == YES ]] || exit 1
 fi
fi
(cd functions && npm install --no-audit --no-fund)
firebase deploy --only functions:selfcoach-live --project "$PROJECT"
if [[ "$MODE" == hosting ]]; then
 check_health false
 firebase deploy --only hosting --project "$PROJECT"
 check_site
 echo "Firebase website published: $SITE; checkout remains OFF."
 echo "Test existing sign-in, saved plan, mobile and authorized domains before enable."
elif [[ "$MODE" == bootstrap ]]; then
 check_health false
 echo "LIVE backend deployed, checkout is OFF."
 echo "Webhook destination: https://europe-west1-$PROJECT.cloudfunctions.net/billing/webhook"
else
 check_health true
 check_site
 echo "LIVE server is ready; checkout is ON. Website: $SITE"
 echo "After verifying account continuity, run: bash scripts/deploy-live.sh rules"
fi
