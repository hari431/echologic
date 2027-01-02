# EchoLogic production image (Node 24, Next.js standalone server).
# Reproducible build from the committed lockfile. The public runtime image contains only
# production dependencies; Playwright and other development tooling are never installed in the
# final stage.

FROM node:24-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json tsconfig.next.json tsconfig.ui.json next-env.d.ts ./
COPY next.config.mjs ./
COPY src ./src
COPY app ./app
COPY public ./public
COPY fixtures ./fixtures
COPY reports ./reports
COPY thirdparty ./thirdparty

RUN npm run web:build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    ECHOLOGIC_MODE=public \
    ECHOLOGIC_DATA_DIR=/app/data \
    PORT=3117 \
    HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 nextjs \
    && useradd --system --uid 1001 --gid nextjs --create-home nextjs \
    && mkdir -p /app/data /app/data/uploads \
    && chown -R nextjs:nextjs /app

COPY --from=builder --chown=nextjs:nextjs /app/package.json /app/package-lock.json ./
COPY --from=builder --chown=nextjs:nextjs /app/node_modules ./node_modules
RUN npm prune --omit=dev && npm cache clean --force

COPY --from=builder --chown=nextjs:nextjs /app/.next ./.next
COPY --from=builder --chown=nextjs:nextjs /app/next.config.mjs ./next.config.mjs
COPY --from=builder --chown=nextjs:nextjs /app/public ./public
COPY --from=builder --chown=nextjs:nextjs /app/fixtures ./fixtures
COPY --from=builder --chown=nextjs:nextjs /app/reports ./reports
COPY --from=builder --chown=nextjs:nextjs /app/thirdparty ./thirdparty
COPY --from=builder --chown=nextjs:nextjs /app/tools ./tools

USER nextjs
EXPOSE 3117
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3117/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3117", "-H", "0.0.0.0"]
