#!/usr/bin/env bash
# CI local: corre en este computador los mismos trabajos que .github/workflows (check, database, e2e, audit, mobile y
# el simulacro de recuperación) sobre la cabeza de un PR, y publica cada resultado en el commit como estado
# «ci-local/<trabajo>». Sirve cuando las máquinas de GitHub Actions no están disponibles.
#
#   scripts/ci-local.sh 147            # corre todo y publica los estados
#   CI_LOCAL_NO_STATUS=1 scripts/ci-local.sh 147   # solo corre, sin publicar
#
# Trabaja en una copia aparte (git worktree en /tmp) con dependencias propias: no toca la carpeta de trabajo.
# Las bases son contenedores postgres:17 desechables, con los mismos nombres y datos ficticios que el CI;
# database y recuperación necesitan 127.0.0.1:5432 libre (lo exigen sus guardas). Sin claves de correo, push ni IA.
set -uo pipefail

PR="${1:?Uso: scripts/ci-local.sh <número de PR>}"
REPO_ROOT="$(git rev-parse --show-toplevel)"
REPO="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
SHA="$(gh pr view "$PR" --json headRefOid --jq .headRefOid)"
WORK="${TMPDIR:-/tmp}/daybook-ci-local-$PR-${SHA:0:12}"
LOGS="$WORK/.ci-local-logs"
PG_IMAGE=postgres:17
declare -A RESULT

status() { # trabajo estado descripción
  [ -n "${CI_LOCAL_NO_STATUS:-}" ] && return 0
  gh api -X POST "repos/$REPO/statuses/$SHA" -f state="$2" -f context="ci-local/$1" -f description="$3" >/dev/null ||
    echo "No se pudo publicar el estado de $1" >&2
}

port_free() { ! ss -ltn "sport = :$1" | grep -q LISTEN; }

start_pg() { # nombre usuario contraseña base puerto
  docker rm -f "$1" >/dev/null 2>&1
  docker run -d --rm --name "$1" -e POSTGRES_USER="$2" -e POSTGRES_PASSWORD="$3" -e POSTGRES_DB="$4" \
    -p "127.0.0.1:$5:5432" "$PG_IMAGE" >/dev/null || return 1
  for _ in $(seq 1 60); do docker exec "$1" pg_isready -U "$2" -d "$4" >/dev/null 2>&1 && return 0; sleep 1; done
  return 1
}

cleanup() {
  for c in daybook-ci-local-db daybook-ci-local-e2e daybook-ci-local-recovery; do docker rm -f "$c" >/dev/null 2>&1; done
}
trap cleanup EXIT

run_job() { # nombre comando...
  local name="$1"
  shift
  echo "▶ $name"
  status "$name" pending "Corriendo en local"
  local started=$SECONDS
  if (cd "$WORK" && "$@") >"$LOGS/$name.log" 2>&1; then
    RESULT[$name]=success
    status "$name" success "OK en $((SECONDS - started)) s"
    echo "  ✔ $name ($((SECONDS - started)) s)"
  else
    RESULT[$name]=failure
    status "$name" failure "Falló; ver $LOGS/$name.log"
    echo "  ✖ $name — últimas líneas de $LOGS/$name.log:"
    tail -25 "$LOGS/$name.log" | sed 's/^/    /'
  fi
}

echo "PR #$PR · $SHA"
git -C "$REPO_ROOT" fetch -q origin "pull/$PR/head" || exit 1
git -C "$REPO_ROOT" worktree remove --force "$WORK" >/dev/null 2>&1
git -C "$REPO_ROOT" worktree add -q --detach "$WORK" "$SHA" || exit 1
mkdir -p "$LOGS"
echo "Copia en $WORK"

(cd "$WORK" && npm ci --no-audit --no-fund >"$LOGS/install.log" 2>&1) || {
  status install failure "npm ci falló"
  echo "npm ci falló: $LOGS/install.log"
  exit 1
}

job_check() {
  export NEXT_TELEMETRY_DISABLED=1 DAYBOOK_SITE_URL=http://127.0.0.1:5173 DAYBOOK_OWNER_EMAIL=owner@example.test
  export DATABASE_URL='postgresql://daybook_ci:unused@127.0.0.1:5432/daybook_ci?sslmode=disable'
  export BETTER_AUTH_SECRET=daybook-ci-placeholder-not-a-production-secret
  npm run format:check && npm run lint && npm run test:unit && npm run build:notification-pinger &&
    npm run typecheck && npm run build
}

job_database() {
  port_free 5432 || { echo '127.0.0.1:5432 está ocupado: el guardia de database lo exige.'; return 1; }
  start_pg daybook-ci-local-db daybook_db_ci daybook-ci-disposable-database daybook_db_ci 5432 || return 1
  export CI=true DAYBOOK_DATABASE_CI=1 NEXT_TELEMETRY_DISABLED=1 DAYBOOK_SITE_URL=http://127.0.0.1:5176
  export DATABASE_URL='postgresql://daybook_db_ci:daybook-ci-disposable-database@127.0.0.1:5432/daybook_db_ci?sslmode=disable'
  export BETTER_AUTH_SECRET=daybook-ci-fictitious-database-checks-only DAYBOOK_OWNER_EMAIL=owner@example.test
  local code=0
  npm run test:database:ci || code=$?
  docker rm -f daybook-ci-local-db >/dev/null 2>&1
  return $code
}

job_recovery() {
  port_free 5432 || { echo '127.0.0.1:5432 está ocupado: el simulacro lo exige.'; return 1; }
  start_pg daybook-ci-local-recovery daybook_backup_ci daybook-ci-disposable-database daybook_backup_ci 5432 || return 1
  export CI=true DAYBOOK_RECOVERY_CI=1 NEXT_TELEMETRY_DISABLED=1 DAYBOOK_SITE_URL=http://127.0.0.1:5175
  export DATABASE_URL='postgresql://daybook_backup_ci:daybook-ci-disposable-database@127.0.0.1:5432/daybook_backup_ci?sslmode=disable'
  export BETTER_AUTH_SECRET=daybook-ci-fictitious-recovery-only DAYBOOK_OWNER_EMAIL=owner@example.test
  local code=0
  npm run test:recovery:ci || code=$?
  docker rm -f daybook-ci-local-recovery >/dev/null 2>&1
  return $code
}

job_e2e() {
  # Puertos propios para no chocar con otras sesiones (la base e2e de otras pruebas suele usar 55433).
  local pg=55491 app=5191 fake=5198
  for p in $pg $app $fake; do port_free $p || { echo "Puerto $p ocupado."; return 1; }; done
  start_pg daybook-ci-local-e2e daybook_e2e daybook-e2e-disposable daybook_e2e $pg || return 1
  export CI=true NEXT_TELEMETRY_DISABLED=1 DAYBOOK_OWNER_EMAIL=owner@example.test
  export DAYBOOK_E2E_PORT=$app DAYBOOK_E2E_FAKE_ANTHROPIC_PORT=$fake DAYBOOK_SITE_URL=http://127.0.0.1:$app
  export DAYBOOK_E2E_DATABASE_URL="postgresql://daybook_e2e:daybook-e2e-disposable@127.0.0.1:$pg/daybook_e2e?sslmode=disable"
  export DATABASE_URL="$DAYBOOK_E2E_DATABASE_URL" BETTER_AUTH_SECRET=daybook-e2e-disposable-secret-not-for-production
  local code=0
  npm run build && npm run test:e2e || code=$?
  docker rm -f daybook-ci-local-e2e >/dev/null 2>&1
  return $code
}

job_audit() {
  # Igual que el CI: informativo (los avisos conocidos están en docs/QUALITY_PHASE_1.md).
  npm audit --omit=dev --audit-level=high || echo 'AVISO: npm audit reporta avisos altos (informativo, como en el CI).'
}

job_mobile() {
  cd mobile && export EXPO_NO_TELEMETRY=1 && npm ci --no-audit --no-fund && npm run lint && npm run typecheck &&
    npm test && npx expo export --platform android --output-dir dist
}

run_job check job_check
run_job audit job_audit
run_job database job_database
run_job recover-fictitious-workspace job_recovery
run_job e2e job_e2e
run_job mobile job_mobile

echo
failed=0
for job in check audit database recover-fictitious-workspace e2e mobile; do
  printf '%-30s %s\n' "$job" "${RESULT[$job]}"
  [ "${RESULT[$job]}" = success ] || failed=1
done
if [ $failed -eq 0 ]; then
  echo "Todo verde. Logs en $LOGS"
  git -C "$REPO_ROOT" worktree remove --force "$WORK" >/dev/null 2>&1
else
  echo "Hay trabajos en rojo. La copia y sus logs quedan en $WORK"
fi
exit $failed
