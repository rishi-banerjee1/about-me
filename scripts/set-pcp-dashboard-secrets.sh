#!/usr/bin/env bash
set -euo pipefail
set +x

worker="pcp-visibility-dashboard"
wrangler_version="4.149.0"
GITHUB_READ_TOKEN=""
CF_ANALYTICS_TOKEN=""
cleanup() { unset GITHUB_READ_TOKEN CF_ANALYTICS_TOKEN; }
trap cleanup EXIT HUP INT TERM

if [[ ! -t 0 ]]; then
  printf '%s\n' "Run this script directly in an interactive terminal so it can read tokens without echoing them." >&2
  exit 1
fi

printf '%s\n' "Enter the two read-only tokens when prompted. Input is hidden and not saved to files or shell history."
read -r -s -p "GitHub fine-grained token: " GITHUB_READ_TOKEN
printf '\n'
if [[ -z "$GITHUB_READ_TOKEN" ]]; then printf '%s\n' "GitHub token was empty; nothing was deployed or changed." >&2; exit 1; fi

read -r -s -p "Cloudflare Account Analytics Read token: " CF_ANALYTICS_TOKEN
printf '\n'
if [[ -z "$CF_ANALYTICS_TOKEN" ]]; then printf '%s\n' "Cloudflare token was empty; nothing was deployed or changed." >&2; exit 1; fi

if ! npx --yes "wrangler@${wrangler_version}" whoami >/dev/null 2>&1; then
  printf '%s\n' "Starting Cloudflare Wrangler sign-in in your browser. This authorizes deployment from this machine." >&2
  npx --yes "wrangler@${wrangler_version}" login
  npx --yes "wrangler@${wrangler_version}" whoami >/dev/null
fi

(cd "$(dirname "$0")/../workers/pcp-dashboard" && npx --yes "wrangler@${wrangler_version}" deploy)

if ! printf '%s' "$GITHUB_READ_TOKEN" | npx --yes "wrangler@${wrangler_version}" secret put GITHUB_READ_TOKEN --name "$worker"; then
  printf '%s\n' "GitHub secret upload failed. The token was not printed. Check Wrangler authentication and retry." >&2
  exit 1
fi
unset GITHUB_READ_TOKEN

if ! printf '%s' "$CF_ANALYTICS_TOKEN" | npx --yes "wrangler@${wrangler_version}" secret put CF_ANALYTICS_TOKEN --name "$worker"; then
  printf '%s\n' "Cloudflare secret upload failed. The token was not printed. GitHub secret may already be stored; retry this script." >&2
  exit 1
fi
unset CF_ANALYTICS_TOKEN
printf '%s\n' "Worker deployed and both credentials submitted as encrypted secrets."
