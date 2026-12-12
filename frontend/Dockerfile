# DocuChat web image: builds the Next.js app and serves it with next start. API calls to /api are proxied
# to the backend container. Used by docker-compose.yml at the repository root.

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Next.js bakes rewrite destinations into the build, so the backend address is needed at build time.
ARG BACKEND_URL=http://backend:5000
ENV BACKEND_URL=$BACKEND_URL
# public/ is empty in the repo and git does not keep empty folders.
RUN mkdir -p public && npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
ARG BACKEND_URL=http://backend:5000
ENV BACKEND_URL=$BACKEND_URL
COPY --from=build /app/package.json ./
COPY --from=build /app/next.config.ts ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/public ./public
COPY --from=build /app/.next ./.next
EXPOSE 3000
CMD ["npx", "next", "start", "-H", "0.0.0.0", "-p", "3000"]
