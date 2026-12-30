#!/usr/bin/env bash
# Runs ON THE SERVER, installed in /root/deploy-wosch/divulgador-pesca/, outside the repository, so a merge cannot replace it.
# It is the only command the GitHub key can run. It always publishes main; changes here need a new install by hand.
set -euo pipefail
PROJECT=/root/projects/divulgador-pesca
BASE=/root/deploy-wosch/divulgador-pesca
exec 9>"$BASE/lock"
flock -w 1200 9 || { echo "Another deploy is still running."; exit 1; }

export GIT_SSH_COMMAND="ssh -i $BASE/github_read -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$BASE/known_hosts_github"
cd "$BASE/repo"
git fetch --quiet origin main
git checkout --quiet --force --detach origin/main
git clean -fdxq
echo "Publishing $(git log -1 --format='%h %s')"

healthy() {
  for _ in $(seq 1 45); do
    curl -fsS -m 3 -o /dev/null http://127.0.0.1:8095/ 2>/dev/null && return 0
    sleep 2
  done
  return 1
}

npm test >"$BASE/tests.txt" 2>&1 || { grep -E '^not ok|error:' "$BASE/tests.txt"; echo "Tests failed. The current version stays."; exit 1; }

# .env and dados/ are never touched. The panel finishes the message being sent before it stops (up to 110 s).
copy() { rsync -a --delete --exclude .git --exclude .github --exclude .env --exclude /dados --exclude /node_modules "$1/" "$2/"; }
restart() { pm2 restart divulgador-pesca --kill-timeout 110000 >/dev/null && sleep 2 && healthy; }
copy "$PROJECT" "$BASE/previous"
copy "$BASE/repo" "$PROJECT"
if restart; then
  rsync -r --chown=root:root --chmod=D755,F644 --exclude 'logo.*' "$PROJECT/apresentacao/" /var/www/afiliado.woschsoftware.com/
  echo "Published."
  exit 0
fi
echo "The new version did not answer. Restoring the previous one."
copy "$BASE/previous" "$PROJECT"
restart && echo "Previous version restored." || echo "WARNING: the previous version did not answer either."
exit 1
