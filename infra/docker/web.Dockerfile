# syntax=docker/dockerfile:1
# Web (Next.js) image. Build context: web/. Targets: check, dev, runtime (the default; keep it last).
FROM node:24-slim AS deps
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS source
COPY . .

FROM source AS check
# Lint and typecheck; runs without network.
CMD ["npm", "run", "check"]

FROM source AS build
RUN npm run build

# Opt-in hot-reload preview only (infra/compose/identity-dev.yml): `next dev`, kept current by Compose Watch sync.
# Dependencies and .next stay container-owned; node owns /app so synced files can be written.
FROM deps AS dev
ENV NODE_ENV=development
RUN chown node:node /app
COPY --chown=node:node . .
RUN mkdir -p .next && chown node:node .next
USER node
EXPOSE 3000
CMD ["npm", "run", "dev"]

FROM node:24-slim AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
