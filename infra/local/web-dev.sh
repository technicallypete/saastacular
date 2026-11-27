#!/usr/bin/env bash
# Opt-in signed-in web hot-reload preview (OS006; docs/foundation/GETTING-STARTED.md "Web hot reload"). Development
# only: never part of a default, check, release or CI command. Usage, from anywhere:
#   COMPOSE_PROJECT_NAME=<preview> WEB_DEV_HTTPS_PORT=<port> infra/local/web-dev.sh <command> [args]
# Commands:
#   up [args]          build and start the preview, then follow its Compose Watch (up --build --watch)
#   migrate            apply the migrations to the preview's database
#   seed               load the sign-in data (infra/identity/mcp-seed.sql) into the preview's database
#   capture [PATH] DIR sign in as a seeded test user in a browser inside the preview's network and save a
#                      screenshot of https://org-a.localhost:<port>PATH (default /account) to DIR
#   down               stop the preview and remove its containers, volumes, networks and locally built images
#   verify             list anything of the preview that remains; exit 1 if anything does
#   config [args]      render the preview's configuration (docker compose config)
#   compose ARGS       any other docker compose command on the preview's files, for example `compose ps`
#
# Every command refuses, before it runs any docker command, when COMPOSE_PROJECT_NAME is missing from the command line
# or names the default project from .env: Compose would otherwise take .env's name and act on the default stack, and
# `down` would delete its data. The preview's project is then passed with -p, which takes precedence over .env and the
# environment. The overlay itself (infra/compose/identity-dev.yml) also refuses to load without WEB_DEV_PROJECT, which
# only this script sets. Requires bash, coreutils, awk, sed, grep and Docker with Compose 2.25 or later.
# Seeded passwords and the emulator's API key are never printed, passed as arguments or written to a file.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
me="web-dev"
die() { echo "$me: $*" >&2; exit 2; }

usage() { sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2; exit 2; }

[[ $# -ge 1 ]] || usage
cmd="$1"; shift
case "$cmd" in up | migrate | seed | capture | down | verify | config | compose) ;; *) usage ;; esac

# --- Guards: no docker command runs before these pass. -------------------------------------------------------------
name="${COMPOSE_PROJECT_NAME-}"
port="${WEB_DEV_HTTPS_PORT-}"
[[ -f "$root/.env" ]] || die ".env not found in $root (see docs/foundation/GETTING-STARTED.md)"
default="$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$root/.env" | tail -n 1 | tr -d "\"'\r")"
[[ -n "$default" ]] || die "cannot determine the default project: .env has no COMPOSE_PROJECT_NAME"
[[ -n "$name" ]] || die "set COMPOSE_PROJECT_NAME=<preview project> on the command line; .env names the default project ($default)"
[[ "$name" =~ ^[a-z0-9][a-z0-9_-]{0,62}$ ]] || die "COMPOSE_PROJECT_NAME must be 1-63 lowercase letters, digits, '-' or '_', starting with a letter or digit"
[[ "$name" != "$default" ]] || die "COMPOSE_PROJECT_NAME=$name is the default project from .env; choose a preview project name"
if ! [[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] || (( port > 65535 )); then die "set WEB_DEV_HTTPS_PORT to a free loopback port (1-65535)"; fi
(( port != 3000 )) || die "WEB_DEV_HTTPS_PORT=3000 is the web server's own port inside the preview; choose another"

version="$(docker compose version --short 2>/dev/null || true)"
version="${version#v}"
[[ "$version" =~ ^([0-9]+)\.([0-9]+) ]] || die "Docker Compose is required (docker compose version failed)"
(( BASH_REMATCH[1] > 2 || (BASH_REMATCH[1] == 2 && BASH_REMATCH[2] >= 25) )) || die "Compose 2.25 or later is required (found $version)"

# A project of that name that is not a preview (its containers were not created with the overlay) is never touched.
foreign="$(docker ps -a --filter "label=com.docker.compose.project=$name" \
  --format '{{.Names}} {{.Label "com.docker.compose.project.config_files"}}' | grep -v 'identity-dev\.yml' || true)"
[[ -z "$foreign" ]] || die "project $name has containers that are not a web preview; choose another name"$'\n'"$foreign"

export COMPOSE_PROJECT_NAME="$name" WEB_DEV_PROJECT="$name" WEB_DEV_HTTPS_PORT="$port"
cd "$root"
files=(-f infra/compose/local.yml -f infra/compose/identity.yml -f infra/compose/identity-dev.yml)
compose() { docker compose -p "$name" --env-file .env "$@"; }

# --- Commands. -----------------------------------------------------------------------------------------------------
seed() {
  local issuer db users email id who org_a org_b org_c
  local -A sub=()
  issuer="$(compose "${files[@]}" config --format yaml | sed -n 's/^ *IDENTITY_WORKOS_ISSUER: *//p' | head -n 1 | tr -d "\"'")"
  [[ -n "$issuer" ]] || die "the configured issuer is unavailable"
  # The run's users file (with the emulator's API key) goes from the proxy's read-only identity mount to node in the
  # web container over a pipe; only emails and user IDs come back. (The single quotes keep the JavaScript literal.)
  # shellcheck disable=SC2016
  users="$(compose "${files[@]}" exec -T proxy cat /identity/browser/users.json |
    compose "${files[@]}" exec -T web node -e '
      let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", async () => {
        const key = JSON.parse(s).emulator_api_key;
        const r = await fetch("http://emulator:4100/user_management/users?limit=100", { headers: { authorization: `Bearer ${key}` } });
        if (!r.ok) { console.error(`emulator users: HTTP ${r.status}`); process.exit(1); }
        for (const u of (await r.json()).data ?? []) console.log(`${u.email}\t${u.id}`);
      });')"
  while IFS=$'\t' read -r email id; do
    [[ "$id" =~ ^user_[A-Za-z0-9]{1,64}$ ]] || continue
    case "$email" in
      alice@identity.test | bob@identity.test | carol@identity.test | dave@identity.test | frank@identity.test) sub[${email%@*}]="$id" ;;
      canary-*@identity.test) sub[hostile]="$id" ;;
    esac
  done <<<"$users"
  for who in alice bob carol dave frank hostile; do
    [[ -n "${sub[$who]:-}" ]] || die "the emulator user ID of $who is unavailable"
  done
  org() { awk -F'\t' -v h="$1" '$1 == h {print $2}' infra/identity/mcp-hosts.tsv; }
  org_a="$(org org-a.localhost:543)"; org_b="$(org org-b.localhost:543)"; org_c="$(org org-c.localhost:543)"
  db="$(sed -n 's/^DATABASE_NAME=//p' .env | tail -n 1 | tr -d "\"'\r")"
  compose "${files[@]}" exec -T postgres psql -X -q -v ON_ERROR_STOP=1 -U postgres -d "$db" -v issuer="$issuer" \
    -v alice="${sub[alice]}" -v bob="${sub[bob]}" -v carol="${sub[carol]}" -v dave="${sub[dave]}" -v frank="${sub[frank]}" \
    -v hostile="${sub[hostile]}" -v org_a="$org_a" -v org_b="$org_b" -v org_c="$org_c" -f - <infra/identity/mcp-seed.sql
  echo "$me: seeded $name"
}

capture() {
  local path="/account" dir
  [[ $# -ge 1 && $# -le 2 ]] || die "usage: capture [PATH] DIR"
  [[ $# -eq 2 ]] && { path="$1"; shift; }
  [[ "$path" =~ ^/[A-Za-z0-9._~/?=\&%-]*$ ]] || die "PATH must be a path on the preview, such as /account"
  dir="$1"; mkdir -p "$dir"; dir="$(cd "$dir" && pwd -P)"
  # The pinned browser-test runner (infra/compose/browser.yml) in web's network namespace, with the run's identity
  # volume read-only; one new Chromium profile per run, trusting only this stack's leaf key.
  compose "${files[@]}" -f infra/compose/browser.yml --profile browser run --rm --build --no-deps \
    -u "$(id -u):$(id -g)" -e HOME=/tmp -e WEB_DEV_HTTPS_PORT -e WEB_DEV_PROJECT -e CAPTURE_PATH="$path" \
    -v identity-run:/identity:ro -v "$root/infra/local/web-dev-capture.mjs:/web-dev/capture.mjs:ro" -v "$dir:/out" \
    web-browser node /web-dev/capture.mjs
}

remaining() {
  docker ps -a --filter "label=com.docker.compose.project=$name" --format 'container {{.Names}}'
  docker volume ls --filter "label=com.docker.compose.project=$name" --format 'volume {{.Name}}'
  docker network ls --filter "label=com.docker.compose.project=$name" --format 'network {{.Name}}'
  docker image ls --filter "reference=$name-*" --format 'image {{.Repository}}:{{.Tag}}'
  docker image ls --filter "label=web-dev.project=$name" --format 'image {{.Repository}}:{{.Tag}} {{.ID}}'
}

case "$cmd" in
  up) compose "${files[@]}" up --build --watch "$@" ;;
  migrate) compose "${files[@]}" -f infra/compose/migrate.yml run --rm --build --no-deps migrate up ;;
  seed) seed ;;
  capture) capture "$@" ;;
  down)
    compose "${files[@]}" -f infra/compose/migrate.yml -f infra/compose/browser.yml --profile migrate --profile browser \
      down -v --rmi local --remove-orphans
    left="$(remaining | sort -u)"
    [[ -z "$left" ]] || { echo "$me: still present:"$'\n'"$left" >&2; exit 1; }
    echo "$me: $name removed; no container, volume, network or image of it remains" ;;
  verify)
    left="$(remaining | sort -u)"
    [[ -z "$left" ]] || { echo "$left"; exit 1; }
    echo "$me: nothing of $name remains" ;;
  config) compose "${files[@]}" config "$@" ;;
  compose) compose "${files[@]}" "$@" ;;
esac
