#!/usr/bin/env bash
set -euo pipefail

# Hardened bridge for a trusted Gemini/Antigravity runtime.
# Required: gh authenticated with Actions: write + repository read access.
# Usage: ./scripts/ci/dispatch-antigravity-executor.sh <PR_NUMBER>

pr_number="${1:-}"
repo="${GITHUB_REPOSITORY:-}"
workflow=".github/workflows/antigravity-autonomous-coding.yml"
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

test -n "$pr_number"
if [ -z "$repo" ]; then
  repo="$(gh repo view --json nameWithOwner --jq '.nameWithOwner')"
fi

report_file="$(mktemp)"
trap 'rm -f "$report_file"' EXIT

node "$script_dir/validate-antigravity-pr.mjs" \
  --repo "$repo" \
  --pr "$pr_number" \
  --report "$report_file"

head_ref="$(jq -r '.headRefName' "$report_file")"
head_sha="$(jq -r '.headRefOid' "$report_file")"
base_ref="$(jq -r '.baseRefName' "$report_file")"
[[ "$head_sha" =~ ^[0-9a-f]{40}$ ]]

case "$head_ref" in
  antigravity/*|fix/p0-*|fix/ci-gemini-trust-p0-branches-current-main|codex/production-readiness-idempotency-race|chore/github-hosted-gemini-runtime|fix/production-shift-screen-boundary|feat/inventory-production-write-boundary)
    ;;
  *)
    echo "Refusing dispatch for untrusted branch: $head_ref" >&2
    exit 1
    ;;
esac

# workflow_dispatch is resolved from the default branch. The workflow itself
# performs the final PR/HEAD trust check before any execution.
gh workflow run "$workflow" --repo "$repo" --ref main \
  -f pr_number="$pr_number" \
  -f expected_head_sha="$head_sha"

echo "DISPATCH_REQUESTED=true"
echo "PR=$pr_number"
echo "BASE_REF=$base_ref"
echo "HEAD_SHA=$head_sha"
echo "WORKFLOW=$workflow"
