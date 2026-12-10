# Stratum API image. Build it from the root of this repository:
#   docker build -t stratum-api .
FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN npm install -g pnpm@12.25.1
WORKDIR /app

# Manifests first, so dependencies are only reinstalled when they change.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY lib/contracts/package.json lib/contracts/
COPY lib/db/package.json lib/db/
COPY lib/http/package.json lib/http/
COPY lib/providers/package.json lib/providers/
COPY lib/runtime/package.json lib/runtime/
COPY engine/package.json engine/
COPY core/package.json core/
COPY api/package.json api/
RUN pnpm install --frozen-lockfile

FROM deps AS runtime
COPY tsconfig.base.json ./
COPY lib lib
COPY engine engine
COPY core core
COPY api api
# Source copied from a checkout keeps its file modes; the app runs as an unprivileged user.
RUN chmod -R a+rX /app
ENV NODE_ENV=production STRATUM_API_HOST=0.0.0.0 STRATUM_API_PORT=4200
USER node
EXPOSE 4200
CMD ["pnpm", "--filter", "@stratum/api", "start"]
