# The Chappi API for staging: builds the API, then runs the migrations and starts it.
# Build from the repository root: docker build -f infra/staging/Dockerfile .
FROM node:24-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts && pnpm build:api

FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --from=build /repo/package.json ./package.json
RUN node -e "const p=require('./package.json');require('fs').writeFileSync('package.json',JSON.stringify({name:'chappi-api',private:true,type:p.type,dependencies:p.dependencies}))" \
  && npm install --omit=dev --no-audit --no-fund
COPY --from=build /repo/dist ./dist
COPY apps/api/db ./db
COPY infra/staging/start.sh ./start.sh
ENV NODE_ENV=staging
EXPOSE 3000
CMD ["bash", "start.sh"]
