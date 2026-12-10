# Stratum API image. Build it with the monorepo root as the context, because Stratum links the
# shared backend packages from ../../packages and Keel's engine from ../keel/core:
#   docker build -f products/stratum/Dockerfile -t stratum-api .
FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN npm install -g pnpm@12.25.1
WORKDIR /repo

# Linked packages resolve their own dependencies from their own workspace's node_modules, so the
# root workspace, Keel's and Stratum's are each installed.
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/auth/package.json packages/auth/
COPY packages/cache/package.json packages/cache/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/http/package.json packages/http/
COPY packages/llm/package.json packages/llm/
COPY packages/nexus/package.json packages/nexus/
COPY packages/providers/package.json packages/providers/
COPY packages/runtime/package.json packages/runtime/
RUN pnpm install --frozen-lockfile
COPY products/keel/package.json products/keel/pnpm-lock.yaml products/keel/pnpm-workspace.yaml products/keel/
COPY products/keel/core/package.json products/keel/core/
COPY products/keel/api/package.json products/keel/api/
RUN cd products/keel && pnpm install --frozen-lockfile
COPY products/stratum/package.json products/stratum/pnpm-lock.yaml products/stratum/pnpm-workspace.yaml products/stratum/
COPY products/stratum/core/package.json products/stratum/core/
COPY products/stratum/api/package.json products/stratum/api/
RUN cd products/stratum && pnpm install --frozen-lockfile

FROM deps AS runtime
COPY packages packages
COPY products/keel/tsconfig.base.json products/keel/
COPY products/keel/core products/keel/core
COPY products/stratum/tsconfig.base.json products/stratum/
COPY products/stratum/core products/stratum/core
COPY products/stratum/api products/stratum/api
# Source copied from a checkout keeps its file modes; the app runs as an unprivileged user.
RUN chmod -R a+rX packages products/keel products/stratum
ENV NODE_ENV=production STRATUM_API_HOST=0.0.0.0 STRATUM_API_PORT=4200
USER node
WORKDIR /repo/products/stratum
EXPOSE 4200
CMD ["pnpm", "--filter", "@stratum/api", "start"]
