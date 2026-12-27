#!/usr/bin/env bash
#
# Refreshes the GitLab contribution heatmaps and stats block in README.md.
#
# Prerequisites:
#   glab auth login --hostname "$GITLAB_HOST"
#   jq and node on the PATH
#
# Usage:
#   scripts/update-gitlab-activity.sh
#   GITLAB_HOST=gitlab.example.com GITLAB_USER=me scripts/update-gitlab-activity.sh
set -euo pipefail

GITLAB_HOST="${GITLAB_HOST:-gitlab.birad.ir}"
GITLAB_USER="${GITLAB_USER:-mohammad.sa}"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "Fetching GitLab events for $GITLAB_USER@$GITLAB_HOST ..." >&2
glab api --hostname "$GITLAB_HOST" --paginate "events?per_page=100" \
  | jq -s 'add // [] | unique_by(.id)' > "$work/events.json"

echo "Fetching authored merge requests ..." >&2
glab api --hostname "$GITLAB_HOST" --paginate "merge_requests?scope=created_by_me&state=all&per_page=100" \
  | jq -s 'add // [] | unique_by(.id)' > "$work/merge-requests.json"

jq -n --slurpfile events "$work/events.json" --slurpfile mrs "$work/merge-requests.json" \
  --arg host "$GITLAB_HOST" --arg user "$GITLAB_USER" '
  $events[0] as $e | $mrs[0] as $m |
  {
    host: $host,
    user: $user,
    generatedAt: (now | todateiso8601),
    earliest: ($e | map(.created_at) | min),
    latest: ($e | map(.created_at) | max),
    total: ($e | length),
    daily: ($e | group_by(.created_at[:10]) | map({key: .[0].created_at[:10], value: length}) | from_entries),
    eventsByYear: ($e | group_by(.created_at[:4]) | map({
      year: (.[0].created_at[:4] | tonumber),
      events: length,
      activeDays: (map(.created_at[:10]) | unique | length),
      projects: (map(.project_id) | unique | length),
      commits: (map(select(.action_name == "pushed to" or .action_name == "pushed new") | .push_data.commit_count // 0) | add // 0),
      reviews: ((map(select(.action_name == "approved" and .target_type == "MergeRequest")) | length)
        + (map(select(.action_name == "commented on" and .target_type == "DiffNote")) | length))
    })),
    mergeRequests: {
      total: ($m | length),
      merged: ($m | map(select(.merged_at != null)) | length),
      byYear: ($m | group_by(.created_at[:4]) | map({
        year: (.[0].created_at[:4] | tonumber),
        authored: length,
        merged: (map(select(.merged_at != null)) | length)
      }))
    }
  }' > "$work/stats.json"

if [ "$(jq '.total' "$work/stats.json")" -eq 0 ]; then
  echo "No GitLab events were returned; keeping the existing README numbers." >&2
  exit 1
fi

node "$root/scripts/render-activity.mjs" "$work/stats.json"
