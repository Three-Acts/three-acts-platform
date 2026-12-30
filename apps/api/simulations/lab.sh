#!/usr/bin/env bash
# Starts and stops a disposable copy of the hosted platform on this machine:
# PostgreSQL, the real PostgREST, three API processes behind one address, and
# stand-ins for Vercel, email and payment providers. Nothing leaves the machine.
#
#   POSTGREST=/path/to/postgrest bash simulations/lab.sh start|stop|status
set -euo pipefail
cd "$(dirname "$0")/.."
export LAB_DIR="${LAB_DIR:-/tmp/three-acts-lab}"
PG_BIN="${PG_BIN:-$(dirname "$(ls /usr/lib/postgresql/*/bin/initdb | tail -1)")}"
POSTGREST="${POSTGREST:-postgrest}"
as_pg() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
sql() { psql -X -q -h "$LAB_DIR/pg-socket" -U lab_admin -v ON_ERROR_STOP=1 postgres "$@"; }

stop() {
  for file in "$LAB_DIR"/*.pid; do
    [ -e "$file" ] || continue
    kill "$(cat "$file")" 2>/dev/null || true
    rm -f "$file"
  done
  if [ -e "$LAB_DIR/pg/postmaster.pid" ]; then as_pg "$PG_BIN/pg_ctl" -D "$LAB_DIR/pg" -m fast -w stop >/dev/null; fi
}

start() {
  mkdir -p "$LAB_DIR/pg-socket" "$LAB_DIR/files" "$LAB_DIR/log"
  if [ "$(id -u)" = 0 ]; then mkdir -p "$LAB_DIR/pg"; chown postgres "$LAB_DIR/pg" "$LAB_DIR/pg-socket"; chmod 711 "$LAB_DIR"; fi
  local fresh=0
  if [ ! -s "$LAB_DIR/pg/PG_VERSION" ]; then
    fresh=1
    as_pg "$PG_BIN/initdb" -D "$LAB_DIR/pg" -U lab_admin --auth=trust --no-locale --encoding=UTF8 >/dev/null
  fi
  as_pg "$PG_BIN/pg_ctl" -D "$LAB_DIR/pg" -l "$LAB_DIR/pg/server.log" -w -o "-c listen_addresses='' -c unix_socket_directories=$LAB_DIR/pg-socket -c max_connections=60" start >/dev/null
  if [ "$fresh" = 1 ]; then
    # Roles and the 8 second limit are the ones a Supabase project has.
    sql <<'SQL'
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create role authenticator login noinherit; grant anon, authenticated, service_role to authenticator;
alter role authenticator set statement_timeout = '8s';
SQL
    export PGOPTIONS='-c client_min_messages=warning'
    sql -f schema/agency/agency-documents.sql
    sql -f schema/migrations/20261212091000_request_limits.sql
    sql -c 'grant select, insert, update on public.agency_documents to service_role'
    for file in schema/shared/0*.sql; do sql -f "$file" >/dev/null; done
    unset PGOPTIONS
  fi
  cat > "$LAB_DIR/postgrest.conf" <<CONF
db-uri = "postgres://authenticator@/postgres?host=$LAB_DIR/pg-socket"
db-schemas = "public"
db-anon-role = "anon"
db-pool = 20
jwt-secret = "local-lab-jwt-secret-of-at-least-32-characters"
server-host = "127.0.0.1"
server-port = 5310
CONF
  "$POSTGREST" "$LAB_DIR/postgrest.conf" >"$LAB_DIR/log/postgrest.log" 2>&1 & echo $! >"$LAB_DIR/postgrest.pid"
  for n in 1 2 3; do
    LAB_INSTANCE=$n PORT=530$n node --import tsx simulations/api.ts >>"$LAB_DIR/log/api-$n.log" 2>&1 & echo $! >"$LAB_DIR/api-$n.pid"
  done
  node simulations/websites.mjs >>"$LAB_DIR/log/websites.log" 2>&1 & echo $! >"$LAB_DIR/websites.pid"
  node simulations/gateway.mjs >>"$LAB_DIR/log/gateway.log" 2>&1 & echo $! >"$LAB_DIR/gateway.pid"
  for _ in $(seq 60); do
    if curl -sf --noproxy 127.0.0.1 http://127.0.0.1:5300/api/platform-health >/dev/null && curl -sf --noproxy 127.0.0.1 http://127.0.0.1:5303/api/platform-health >/dev/null && [ "$(curl -s --noproxy 127.0.0.1 -o /dev/null -w '%{http_code}' http://127.0.0.1:5310/agency_documents)" = 401 ]; then echo "Lab ready on http://127.0.0.1:5300"; return; fi
    sleep 0.5
  done
  echo "The lab did not start. See $LAB_DIR/log" >&2; return 1
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  restart) stop; start ;;
  status) curl -s --noproxy 127.0.0.1 http://127.0.0.1:5300/api/platform-health ;;
  *) echo "Usage: lab.sh start|stop|restart|status" >&2; exit 2 ;;
esac
