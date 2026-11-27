# Getting started

Everything runs in containers. Host prerequisites: Git, Docker Engine or Docker Desktop with Compose 2.24 or later (with WSL integration on Windows), and a POSIX shell. No host Go, Python, Node, PostgreSQL, Redis or object-store server is needed.

Product, domain and database identity come from `.env` (see `.env.example`). Nothing in source code or these documents depends on their values; changing `PRODUCT_NAME` or `PLATFORM_BASE_DOMAIN` and restarting renames or re-domains the stack without a rebuild.

## 1. Configure

```sh
cp .env.example .env
```

Fill in every empty secret in `.env` with a locally generated **hexadecimal** value of at least 16 characters, for example `head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'`. Hex keeps secrets URL-safe (the MinIO init job passes its root credential in a URL). Never commit `.env`.

Database role passwords and `DATABASE_NAME` take effect only when the PostgreSQL volume is first initialized. If you change them later, recreate the volume with `down -v` (this deletes local data), otherwise core readiness reports `postgres` as unavailable.

## 2. Start

The commands below are executed verbatim by the validation harness. Run them from the repository root.

<!-- archetype:start -->
```sh
docker compose --env-file .env -f infra/compose/local.yml up -d --build --wait
```

Host ports bind to `BIND_ADDRESS` (loopback by default): web `WEB_PORT`, core `CORE_PORT`, intelligence `INTELLIGENCE_PORT`, PostgreSQL `POSTGRES_PORT`, Redis `REDIS_PORT`, MinIO API `MINIO_API_PORT` and console `MINIO_CONSOLE_PORT`. Containers reach each other by service name on conventional internal ports.

- Liveness: `GET /healthz` (core), `GET /api/health` (web), `GET /healthz` (intelligence).
- Readiness: `GET /readyz` (core: PostgreSQL, Redis and the object store gate readiness; intelligence is reported but never gates it), `GET /api/ready` (web: requires core).

## 3. Check

Formatting, vet, unit tests, lint, type checks and secret scanning, all in containers and without network access:

<!-- archetype:check -->
```sh
docker compose --env-file .env -f infra/compose/local.yml --profile checks run --rm --build core-check
docker compose --env-file .env -f infra/compose/local.yml --profile checks run --rm --build web-check
docker compose --env-file .env -f infra/compose/local.yml --profile checks run --rm --build intelligence-check
docker compose --env-file .env -f infra/compose/local.yml --profile checks run --rm secret-scan
```

## 4. Stop

<!-- archetype:stop -->
```sh
docker compose --env-file .env -f infra/compose/local.yml down
```

`down` keeps the PostgreSQL and MinIO volumes. To destroy all local data as well, add `-v`. Redis is ephemeral by design and starts empty every time.

To remove everything the stack built as well (images and volumes): `docker compose --env-file .env -f infra/compose/local.yml down -v --rmi local`.

## Verify health

`up --wait` exits 0 only when every long-running service is healthy; the one-shot `minio-init` job correctly ends as "Exited (0)". To inspect readiness without host tools:

```sh
docker run --rm --network "container:$(docker compose --env-file .env -f infra/compose/local.yml ps -q core)" busybox:1.37.0 wget -qO- http://127.0.0.1:8180/readyz
```

Every dependency should report `ok`. On first use the start command downloads images and compiles MinIO from source, which takes several minutes; later starts reuse the build cache.

## Continuous integration

The checks need a complete `.env` because Compose resolves every required value. In CI, create `.env` from `.env.example` with freshly generated throwaway secrets (never real ones), then run the `check` block.

## Web hot reload (opt-in, signed-in)

This is a development preview of `web/` that keeps you signed in while you edit. It is never part of a default, check, release or CI command. It needs the prerequisites above: Compose 2.24 or later, which provides `--watch` and the overlay's `!reset` and `!override` tags. Each preview is its own isolated stack: the local and identity files, unchanged, plus `infra/compose/identity-dev.yml`. Core accepts one browser-facing port per stack, so each preview needs its own stack. Give each one a Compose project name that no running stack uses (not the default project) and a free loopback port. Put `COMPOSE_PROJECT_NAME` on every command, as shown below. `.env` already holds the default project's name, so leaving it out targets the default stack, and `down -v` would then delete that stack's data.

```sh
# Preview A, from checkout A's repository root, with an existing .env
COMPOSE_PROJECT_NAME=webdev-a WEB_DEV_HTTPS_PORT=1543 docker compose --env-file .env \
  -f infra/compose/local.yml -f infra/compose/identity.yml -f infra/compose/identity-dev.yml up --build --watch
# Preview B, from checkout B, once A's build has finished: COMPOSE_PROJECT_NAME=webdev-b WEB_DEV_HTTPS_PORT=2543, same command
# Stop one preview and remove everything it owns (same variables and files)
COMPOSE_PROJECT_NAME=webdev-a WEB_DEV_HTTPS_PORT=1543 docker compose --env-file .env \
  -f infra/compose/local.yml -f infra/compose/identity.yml -f infra/compose/identity-dev.yml down -v --rmi local
```

- **What runs.** Web runs `next dev` (Dockerfile target `dev`). The stack publishes only its TLS proxy, on `127.0.0.1:<WEB_DEV_HTTPS_PORT>`. Every other host port is removed, so two previews never collide. The proxy uses the development copy `infra/identity/proxy-dev.conf`. It differs from `proxy.conf` only by the route for the Next.js Fast Refresh WebSocket (`/_next/hmr` in Next 16).
- **What syncs and when to rebuild.** One Compose Watch rule copies `web/` into the container, one way, with no bind mount. It does not copy the UI kit source (`web/src`), `package.json`, the lockfile, dependencies or tests. After changing any of those, stop the preview and run the same `up --build --watch` again. Run one image build at a time, so start the second preview only after the first has built.
- **Sign-in data.** Each stack has its own database and emulator, so seed each one:
  - Migrations: run `run --rm --build --no-deps migrate up` with the same variables and three files, plus `-f infra/compose/migrate.yml`.
  - Seed: apply `infra/identity/mcp-seed.sql` with the psql variables its header lists. The user IDs come from the emulator's API.
  - Keep the emulator's API key and the seeded passwords out of notes and evidence.
- **Browser.** The sign-in redirect goes to the emulator, which is reachable only inside the stack's network. Drive the preview from a browser attached to that network, as the identity browser tests do. Pin or trust that stack's own per-run CA, which you can copy out with `cp identity-setup:/identity/ca.pem <file>`. Use a separate browser profile or context for each preview. The tenant pages are `https://org-a.localhost:<port>/`, and screenshots come from that browser.
- **Stopping.** `down` without `-v` stops the preview but keeps its per-run CA, sessions and data. `down -v --rmi local` removes them and the preview's locally built images. If you migrated, add `-f infra/compose/migrate.yml --profile migrate` to `down`. Then confirm that no container, volume, network or image of that project remains.

## Development notes

- Core hot reload is a later foundation step: add Compose `develop.watch` rules or bind mounts for `core/` with container-owned dependency directories. Never require host runtimes for it.
- Database roles: `infra/postgres/init/10-roles.sh` creates `<db>_owner` (NOLOGIN), `<db>_migrator`, `<db>_runtime` and `<db>_retention` on first initialization. Core connects as `<db>_runtime`, which is never a superuser, never has BYPASSRLS and never owns tables.
- Object storage: local MinIO is built from the final upstream source release (`infra/docker/minio.Dockerfile`) because upstream no longer publishes maintained images. It is for local development only; see `docs/foundation/VENDORS.md`.
- Next steps: `docs/foundation/FOLLOW-UP.md` lists the foundation stages that remain to be implemented.
