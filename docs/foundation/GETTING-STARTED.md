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

This is a development preview of `web/` that keeps you signed in while you edit. It is never part of a default, check, release or CI command. It needs Compose 2.25 or later (for `--watch` and the overlay's `!reset` and `!override` tags); the entry point checks this. Each preview is its own isolated stack: the local and identity files, unchanged, plus `infra/compose/identity-dev.yml`. Core accepts one browser-facing port per stack, so each preview needs its own stack, with a Compose project name that no running stack uses and a free loopback port.

Always use the entry point `infra/local/web-dev.sh`. `.env` already names the default project, and Compose would take that name whenever the project is left out, so a direct `docker compose` command could act on the default stack, and `down -v` would delete its data. The entry point refuses, before it runs any docker command, when `COMPOSE_PROJECT_NAME` is missing or names the default project, or when the port is invalid. It then passes the project with `-p`. It accepts only its own fixed commands (`up`, `migrate`, `seed`, `capture`, `ps`, `logs`, `down`, `verify` and `config`) and a few fixed options; it has no Compose passthrough, so no argument can change the project, the files or the env file. The overlay refuses to load without the entry point, but Compose still runs `down`, `stop` and `kill` without loading it, so never stop a preview with a direct `docker compose` command.

```sh
# Preview A, from checkout A's repository root, with an existing .env. Terminal 1: build, start and follow Compose Watch.
COMPOSE_PROJECT_NAME=webdev-a WEB_DEV_HTTPS_PORT=1543 infra/local/web-dev.sh up
# Terminal 2, once A is up: create the schema and load the sign-in data into A's own database
COMPOSE_PROJECT_NAME=webdev-a WEB_DEV_HTTPS_PORT=1543 infra/local/web-dev.sh migrate
COMPOSE_PROJECT_NAME=webdev-a WEB_DEV_HTTPS_PORT=1543 infra/local/web-dev.sh seed
# Signed-in screenshot of https://org-a.localhost:1543/account into ./previews (PATH is optional; /account by default)
COMPOSE_PROJECT_NAME=webdev-a WEB_DEV_HTTPS_PORT=1543 infra/local/web-dev.sh capture /account previews
# A's containers and logs (logs [-f] [SERVICE]); config [--format json|--format yaml|--services|--quiet] renders it
COMPOSE_PROJECT_NAME=webdev-a WEB_DEV_HTTPS_PORT=1543 infra/local/web-dev.sh ps
COMPOSE_PROJECT_NAME=webdev-a WEB_DEV_HTTPS_PORT=1543 infra/local/web-dev.sh logs web
# Preview B, from checkout B, once A's build has finished: COMPOSE_PROJECT_NAME=webdev-b WEB_DEV_HTTPS_PORT=2543, same commands
# Stop A and remove everything it owns, then confirm nothing of it remains
COMPOSE_PROJECT_NAME=webdev-a WEB_DEV_HTTPS_PORT=1543 infra/local/web-dev.sh down
COMPOSE_PROJECT_NAME=webdev-a WEB_DEV_HTTPS_PORT=1543 infra/local/web-dev.sh verify
```

- **What runs.** Web runs `next dev` (Dockerfile target `dev`). The stack publishes only its TLS proxy, on `127.0.0.1:<WEB_DEV_HTTPS_PORT>`. Every other host port is removed, so two previews never collide. The proxy uses the development copy `infra/identity/proxy-dev.conf`. It differs from `proxy.conf` only by the route for the Next.js Fast Refresh WebSocket (`/_next/hmr` in Next 16).
- **What syncs and when to rebuild.** One Compose Watch rule copies `web/` into the container, one way, with no bind mount. It does not copy the UI kit source (`web/src`), `package.json`, the lockfile, dependencies or tests. After changing any of those, stop the preview (Ctrl-C in terminal 1) and run `web-dev.sh up` again. Run one image build at a time, so start the second preview only after the first has built.
- **Sign-in data.** Each stack has its own database, emulator and per-run CA. `migrate` applies the migrations. `seed` loads `infra/identity/mcp-seed.sql` with the stack's emulator user IDs, the same way the identity tests do. The emulator's API key and the seeded passwords stay inside the containers: the scripts never print them, pass them as arguments or write them to a file. Keep them out of notes and evidence.
- **Browser and screenshots.** The sign-in redirect goes to the stack's emulator, which is reachable only inside the stack's network, so a browser on the host cannot complete sign-in. `capture` runs the pinned browser-test image (`infra/compose/browser.yml`) in the preview's network. It uses a new Chromium profile that trusts only this stack's own certificate key (from the per-run CA's leaf), signs in as the synthetic test user `alice` and saves a 1280x800 screenshot named after the project. It fails (exit 1) unless the session is really signed in: the account page must answer 200 at `/account` with its title, and the requested page must answer 2xx at the requested path, not fall back to sign-in. A failed run saves only a `-FAILED.png` for diagnosis. For other interactive checks, drive the preview the same way from a browser attached to that network.
- **Stopping.** Ctrl-C in terminal 1 stops the preview but keeps its per-run CA, sessions and data. `down` removes its containers, volumes, networks and locally built images (including the migrate and browser runners), then fails if anything of that project remains. `verify` repeats that check.
- **Names and ownership.** A preview belongs to the checkout that started it. Before any Compose command, the entry point refuses when Docker cannot be queried, when the project has a container that was not created with this checkout's overlay (another checkout's preview of the same name, or a stack that is not a preview), or when the project has volumes or networks but no container of this checkout's preview. In that case, find out whose they are before removing them, or choose another name. `verify` still lists them. The preview's web image and container carry the label `web-dev.project=<project>`.

## Development notes

- Core hot reload is a later foundation step: add Compose `develop.watch` rules or bind mounts for `core/` with container-owned dependency directories. Never require host runtimes for it.
- Database roles: `infra/postgres/init/10-roles.sh` creates `<db>_owner` (NOLOGIN), `<db>_migrator`, `<db>_runtime` and `<db>_retention` on first initialization. Core connects as `<db>_runtime`, which is never a superuser, never has BYPASSRLS and never owns tables.
- Object storage: local MinIO is built from the final upstream source release (`infra/docker/minio.Dockerfile`) because upstream no longer publishes maintained images. It is for local development only; see `docs/foundation/VENDORS.md`.
- Next steps: `docs/foundation/FOLLOW-UP.md` lists the foundation stages that remain to be implemented.
