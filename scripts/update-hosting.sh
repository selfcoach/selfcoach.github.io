#!/usr/bin/env bash
# Publish only the website to Firebase Hosting. The live backend and rules are untouched.
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT=selfcoach-b0622
SITE=https://selfcoach-b0622.web.app
command -v firebase >/dev/null || { echo "Official Firebase CLI required."; exit 1; }
DIR="$(mktemp -d)"
trap 'rm -rf "$DIR"' EXIT
node "$ROOT/scripts/prepare-live.cjs" "$DIR" hosting-update
check_health(){
 curl --retry 2 -fsS "$SITE/api/billing/health" | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{const d=JSON.parse(s);if(d.status!=="ok"||d.liveMode!==true||d.checkoutEnabled!==true)process.exit(1)})'
}
check_health
grep -q SELFCOACH_LEGAL_SECTIONS_V2 "$DIR/public/legal.html"
grep -q 'id="legal-nav"' "$DIR/public/index.html"
cd "$DIR"
firebase deploy --only hosting --project "$PROJECT"
curl --retry 2 -fsS "$SITE/legal.html?release=$(date +%s)" > "$DIR/verified-legal.html"
grep -q SELFCOACH_LEGAL_SECTIONS_V2 "$DIR/verified-legal.html"
curl --retry 2 -fsS "$SITE/?release=$(date +%s)" > "$DIR/verified-index.html"
grep -q 'id="legal-nav"' "$DIR/verified-index.html"
check_health
echo "Právní informace zveřejněny: $SITE/legal.html"
echo "Produkční platby jsou stále aktivní; funkce, pravidla a účty nebyly změněny."
