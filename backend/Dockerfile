# DocuChat API image: compiles the TypeScript backend, runs database migrations, then starts Express.
# Used by docker-compose.yml at the repository root.

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
# tsc emits JavaScript only, so the SQL migrations are copied next to the compiled migrate.js.
RUN npm run build && cp -r src/db/migrations dist/db/migrations && npm prune --omit=dev

FROM node:24-slim
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
EXPOSE 5000
# Migrations are idempotent (tracked in _migrations), so running them on every start is safe.
CMD ["sh", "-c", "node dist/db/migrate.js && node dist/server.js"]
