# OminiFlow AI — workflow worker (BullMQ)
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm db:generate
ENV NODE_ENV=production WORKER_HEALTH_PORT=8081
EXPOSE 8081
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:'+(process.env.PORT||8081)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# SIGTERM → graceful shutdown: active jobs finish, unfinished ones resume from checkpoints
STOPSIGNAL SIGTERM
CMD ["pnpm", "start:worker"]
