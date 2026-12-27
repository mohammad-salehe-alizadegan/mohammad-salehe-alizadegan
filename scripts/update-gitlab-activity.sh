#!/usr/bin/env bash
#
# Refreshes the GitLab heatmaps, yearly stats and per-project commit matrix in README.md.
#
# Prerequisites:
#   glab auth login --hostname "$GITLAB_HOST"
#   jq and node on the PATH
#
# Usage:
#   scripts/update-gitlab-activity.sh
#   GITLAB_HOST=gitlab.example.com GITLAB_USER=me GITLAB_AUTHOR=me@example.com scripts/update-gitlab-activity.sh
#
# Counting commits walks every project-year, so a full refresh takes a few minutes.
set -euo pipefail

GITLAB_HOST="${GITLAB_HOST:-gitlab.birad.ir}"
GITLAB_USER="${GITLAB_USER:-mohammad.sa}"
GITLAB_AUTHOR="${GITLAB_AUTHOR:-mohammad.sa@bugloos.com}"
FIRST_YEAR="${FIRST_YEAR:-2022}"
LAST_YEAR="${LAST_YEAR:-$(date +%Y)}"

# "Product:repo,repo,…" - commit counts are summed per product.
PRODUCTS=(
  "xSERV:xserv/xserv-web,xserv/xserv-api"
  "Medina:medina/medina-api,medina/medina-web"
  "SkiPlanner:skiplanner/skiplanner-api,skiplanner/skiplanner-web,skiplanner/skiplanner"
  "UrbanSofa:urbansofa/urbansofa-api,urbansofa/urbansofa-web,urbansofa/urbansofa,urbansofa/urbansofa-brain"
  "Armaiti:armaiti/armaiti-api,armaiti/armaiti-web,armaiti/armaiti-mobile,armaiti/armaiti-brain,armaiti/armaiti-design,armaiti/armaiti"
  "Complizy:complizy/complizy-api,complizy/complizy-web,complizy/complizy,complizy/complizy-magento-plugin"
  "Wira:chamaan/chamaan-api"
  "Seadeh:seadeh/seadeh-app"
  "CVInspe:cvinspe/cvinspe,cvinspe/cvinspe-brain"
)

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "Fetching GitLab events for $GITLAB_USER@$GITLAB_HOST ..." >&2
glab api --hostname "$GITLAB_HOST" --paginate "events?per_page=100" \
  | jq -s 'add // [] | unique_by(.id)' > "$work/events.json"

echo "Fetching authored merge requests ..." >&2
glab api --hostname "$GITLAB_HOST" --paginate "merge_requests?scope=created_by_me&state=all&per_page=100" \
  | jq -s 'add // [] | unique_by(.id)' > "$work/merge-requests.json"

echo "Fetching project list ..." >&2
glab api --hostname "$GITLAB_HOST" --paginate "projects?membership=true&per_page=100" \
  | jq -s 'add // []' > "$work/projects.json"

: > "$work/tasks.txt"
for entry in "${PRODUCTS[@]}"; do
  product="${entry%%:*}"
  IFS=',' read -r -a repos <<< "${entry#*:}"
  for repo in "${repos[@]}"; do
    created="$(jq -r --arg path "$repo" '.[] | select(.path_with_namespace == $path) | .created_at[:4]' "$work/projects.json")"
    from="${created:-$FIRST_YEAR}"
    for year in $(seq "$FIRST_YEAR" "$LAST_YEAR"); do
      if [ "$year" -ge "$from" ]; then
        printf '%s|%s|%s\n' "$product" "$repo" "$year" >> "$work/tasks.txt"
      fi
    done
  done
done

count_commits() {
  local out
  out="$(glab api --hostname "$GITLAB_HOST" --paginate \
    "projects/$(printf '%s' "$1" | sed 's|/|%2F|')/repository/commits?author=$(printf '%s' "$GITLAB_AUTHOR" | sed 's|@|%40|')&since=$2-01-01T00:00:00Z&until=$2-12-31T23:59:59Z&per_page=100" \
    2>/dev/null | jq -s 'add // [] | length' 2>/dev/null || true)"
  if ! printf '%s' "$out" | grep -qE '^[0-9]+$'; then
    printf 'warning: could not count commits for %s %s\n' "$1" "$2" >&2
    out=0
  fi
  printf '%s' "$out"
}

echo "Counting commits across $(wc -l < "$work/tasks.txt" | tr -d ' ') project-years ..." >&2
export GITLAB_HOST GITLAB_AUTHOR
export -f count_commits
xargs -P 4 -n 1 bash -c '
  IFS="|" read -r product repo year <<< "$1"
  printf "%s|%s|%s\n" "$product" "$year" "$(count_commits "$repo" "$year")"
' _ < "$work/tasks.txt" > "$work/commit-counts.txt"

jq -n --slurpfile events "$work/events.json" --slurpfile mrs "$work/merge-requests.json" \
  --rawfile commits "$work/commit-counts.txt" \
  --arg host "$GITLAB_HOST" --arg user "$GITLAB_USER" --arg author "$GITLAB_AUTHOR" '
  $events[0] as $e | $mrs[0] as $m |
  {
    host: $host,
    user: $user,
    author: $author,
    generatedAt: (now | todateiso8601),
    earliest: ($e | map(.created_at) | min),
    latest: ($e | map(.created_at) | max),
    total: ($e | length),
    daily: ($e | group_by(.created_at[:10]) | map({key: .[0].created_at[:10], value: length}) | from_entries),
    eventsByYear: ($e | group_by(.created_at[:4]) | map({
      year: (.[0].created_at[:4] | tonumber),
      events: length,
      activeDays: (map(.created_at[:10]) | unique | length),
      projects: (map(.project_id) | unique | length)
    })),
    mergeRequests: {
      total: ($m | length),
      merged: ($m | map(select(.merged_at != null)) | length),
      byYear: ($m | group_by(.created_at[:4]) | map({
        year: (.[0].created_at[:4] | tonumber),
        authored: length,
        merged: (map(select(.merged_at != null)) | length)
      }))
    },
    commitsByProduct: (
      $commits
      | split("\n") | map(select(length > 0) | split("|"))
      | group_by(.[0])
      | map({
          product: .[0][0],
          repos: (map(.[1]) | unique | length),
          years: (group_by(.[1]) | map({key: .[0][1], value: (map(.[2] | tonumber) | add)}) | from_entries),
          total: (map(.[2] | tonumber) | add)
        })
      | sort_by(-.total)
    )
  }' > "$work/stats.json"

if [ "$(jq '.total' "$work/stats.json")" -eq 0 ]; then
  echo "No GitLab events were returned; keeping the existing README numbers." >&2
  exit 1
fi

node "$root/scripts/render-activity.mjs" "$work/stats.json"
