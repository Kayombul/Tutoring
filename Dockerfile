# syntax=docker/dockerfile:1
#
# PeerTute API image (Railway, or any container host).
#
# Built from the repo root rather than from api/, because the image needs two things from
# different directories: the compiled NestJS server, and the raw-SQL migration runner in db/
# that Railway's preDeployCommand invokes before each release.
#
# The Prisma client is generated at build time, never committed — api/src/generated/ is
# gitignored, so an image built without `prisma generate` would fail at import, not at build.

# ---------- build ----------
FROM node:24-alpine AS build
WORKDIR /app/api

# Dependencies first, so a source-only change does not reinstall the world.
COPY api/package.json api/package-lock.json ./
RUN npm ci

COPY api/ ./
# The generated client is plain TypeScript (the `prisma-client` generator with a nodejs
# runtime), so it compiles into dist/ with everything else and the runtime image needs no
# query-engine binary. That is also why alpine is safe here.
#
# DATABASE_URL is a placeholder, and deliberately so. prisma.config.ts resolves
# `env('DATABASE_URL')` whenever the config is loaded, and `prisma generate` loads it — but
# generate only reads schema.prisma and writes TypeScript. It never opens a connection. The
# real URL is injected by the host at runtime; there is no database in existence at build
# time, and baking a real one into an image layer would be worse than useless.
RUN DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/placeholder" \
    npx prisma generate && npm run build

# ---------- runtime ----------
FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

# Production dependencies only. `prisma` (the CLI) is a devDependency and is deliberately
# absent — nothing at runtime needs it once the client is generated.
COPY api/package.json api/package-lock.json ./api/
RUN cd api && npm ci --omit=dev && npm cache clean --force

# The migration runner and the migrations themselves. Kept in the image so releases migrate
# from the same artifact they run, rather than from whatever a laptop happens to have.
COPY db/package.json db/package-lock.json ./db/
RUN cd db && npm ci --omit=dev && npm cache clean --force
COPY db/scripts ./db/scripts
COPY db/migrations ./db/migrations

COPY --from=build /app/api/dist ./api/dist

WORKDIR /app/api
EXPOSE 3000
CMD ["node", "dist/main.js"]
