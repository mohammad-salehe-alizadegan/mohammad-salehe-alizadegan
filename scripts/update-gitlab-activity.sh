#!/usr/bin/env bash
#
# Refreshes the GitLab contribution heatmap and stats block in README.md.
#
# Prerequisites:
#   glab auth login --hostname "$GITLAB_HOST"
#   jq and node on the PATH
#
# Usage:
#   scripts/update-gitlab-activity.sh
#   GITLAB_HOST=gitlab.example.com GITLAB_USER=me DAYS=365 scripts/update-gitlab-activity.sh
set -euo pipefail

GITLAB_HOST="${GITLAB_HOST:-gitlab.birad.ir}"
GITLAB_USER="${GITLAB_USER:-mohammad.sa}"
DAYS="${DAYS:-365}"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

after="$(node -e 'const d = new Date(); d.setUTCDate(d.getUTCDate() - Number(process.argv[1]) + 1); console.log(d.toISOString().slice(0, 10));' "$DAYS")"
echo "Fetching GitLab events for $GITLAB_USER@$GITLAB_HOST since $after ..." >&2

glab api --hostname "$GITLAB_HOST" --paginate "events?after=$after&per_page=100" \
  | jq -s 'add // [] | unique_by(.id)' > "$work/events.json"

echo "Fetching merge request totals ..." >&2
glab api --hostname "$GITLAB_HOST" --paginate "merge_requests?scope=created_by_me&state=all&created_after=${after}T00:00:00Z&per_page=100" \
  | jq -s 'add // [] | unique_by(.id) | {authored: length, merged: ([.[] | select(.merged_at != null)] | length)}' > "$work/merge-requests.json"

jq -s --slurpfile mergeRequests "$work/merge-requests.json" \
  --arg host "$GITLAB_HOST" --arg user "$GITLAB_USER" --argjson days "$DAYS" '
  .[0] as $events | $mergeRequests[0] as $mergeRequests |
  {
    host: $host,
    user: $user,
    days: $days,
    generatedAt: (now | todateiso8601),
    total: ($events | length),
    activeDays: ($events | map(.created_at[:10]) | unique | length),
    earliest: ($events | map(.created_at) | min),
    latest: ($events | map(.created_at) | max),
    projects: ($events | map(.project_id) | unique | length),
    commits: ($events | map(select(.action_name == "pushed to" or .action_name == "pushed new") | .push_data.commit_count // 0) | add // 0),
    branches: ($events | map(select(.action_name == "pushed new")) | length),
    reviews: (($events | map(select(.action_name == "approved" and .target_type == "MergeRequest")) | length)
      + ($events | map(select(.action_name == "commented on" and .target_type == "DiffNote")) | length)),
    mergeRequests: $mergeRequests,
    daily: ($events | group_by(.created_at[:10]) | map({key: .[0].created_at[:10], value: length}) | from_entries)
  }' "$work/events.json" > "$work/stats.json"

if [ "$(jq '.total' "$work/stats.json")" -eq 0 ]; then
  echo "No GitLab events were returned; keeping the existing README numbers." >&2
  exit 1
fi

node "$root/scripts/render-activity.mjs" "$work/stats.json"
