#!/usr/bin/env bash
# Deploy paid-plan access gating, versioned terms, and Firestore read/write enforcement.
# Existing secrets, customer/subscription objects, plans and prices are untouched.
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT=selfcoach-b0622
SITE=https://selfcoach-b0622.web.app
command -v firebase >/dev/null || { echo "Official Firebase CLI required."; exit 1; }
DIR="$(mktemp -d)"
trap 'rm -rf "$DIR"' EXIT
node "$ROOT/scripts/prepare-live.cjs" "$DIR" access-update
check_health(){
 curl --retry 2 -fsS "$SITE/api/billing/health" | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{const d=JSON.parse(s);if(d.status!=="ok"||d.liveMode!==true||d.checkoutEnabled!==true)process.exit(1)})'
}
check_health
grep -q SELFCOACH_TERMS_PAID_PLAN_V2 "$DIR/public/legal.html"
grep -q SELFCOACH_PAID_PLAN_GATE_V2 "$DIR/public/index.html"
grep -Fq 'allow get: if owner(uid) && canEdit(uid);' "$DIR/firestore.rules"
grep -Fq '2026-12-25-v2' "$DIR/functions/index.js"
node --test "$ROOT"/tests/*.test.js
node "$ROOT/guest-audit.cjs" "$DIR/public/index.html"
(cd "$DIR/functions" && npm install --no-audit --no-fund)
cd "$DIR"
# Backend first (checkout remains enabled), then compatible website, then server read rules.
firebase deploy --only functions:selfcoach-live --project "$PROJECT"
check_health
firebase deploy --only hosting --project "$PROJECT"
curl --retry 2 -fsS "$SITE/?release=$(date +%s)" > "$DIR/verified-index.html"
grep -q SELFCOACH_PAID_PLAN_GATE_V2 "$DIR/verified-index.html"
curl --retry 2 -fsS "$SITE/legal.html?release=$(date +%s)" > "$DIR/verified-legal.html"
grep -q SELFCOACH_TERMS_PAID_PLAN_V2 "$DIR/verified-legal.html"
firebase deploy --only firestore:rules --project "$PROJECT"
check_health
echo "Aktualizace nasazena: plán uzamčen po vypršení přístupu; export pouze pro placený tarif."
echo "Produkční platby jsou stále aktivní a uložené účty/plány nebyly smazány."
