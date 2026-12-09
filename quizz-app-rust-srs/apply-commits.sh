#!/usr/bin/env bash
# Apply the quizz-app commits in patches/ to a quizz-app checkout, one commit per patch,
# with your own git identity.
#
#   apply-commits.sh [path/to/quizz-app]
#
# Without a path it uses the repo you are in. Untracked files (such as this folder) are ignored.
# Made on top of commit 03ffc23 ("update").
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="${1:-$(git rev-parse --show-toplevel 2> /dev/null || echo .)}"

die() {
  # Purpose: print an error and stop
  echo "error: $*" >&2
  exit 1
}

check_repo() {
  # Purpose: refuse to run outside a clean quizz-app checkout
  git -C "$REPO" rev-parse --git-dir > /dev/null 2>&1 || die "$REPO is not a git repository"
  [ -f "$REPO/srs/schema/question.yml" ] || die "$REPO does not look like quizz-app"
  [ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ] || die "$REPO has uncommitted changes to tracked files; commit or stash them first"
}

apply_patch() {
  # Purpose: apply one patch to the index and commit it with its message
  local patch="$1" msg="${1%.patch}.msg"
  echo "== $(head -1 "$msg")"
  if git -C "$REPO" log --format=%s | grep -Fxq "$(head -1 "$msg")"; then
    echo "already committed; skipping"
    return
  fi
  if ! git -C "$REPO" apply --3way --index "$patch"; then
    die "$(basename "$patch") did not apply cleanly. Resolve the conflicts, then run:
  git -C $REPO add -A && git -C $REPO commit -F $msg
and apply the remaining patches by hand (git apply --3way --index <patch>; git commit -F <msg>)."
  fi
  git -C "$REPO" commit -q -F "$msg"
}

check_repo
for patch in "$HERE"/patches/*.patch; do
  apply_patch "$patch"
done
echo
git -C "$REPO" log --oneline -5
