# syntax=docker/dockerfile:1
# One image, two processes (serve.js + wsproxy.js) under a tiny supervisor.
# Works the same on an Oracle Cloud VM, Fly.io, Railway, or any Docker host.
ARG NODE_VERSION=26
FROM node:${NODE_VERSION}-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8288 \
    WS_PROXY=127.0.0.1:8090

WORKDIR /app
COPY . /app
RUN mkdir -p /app/data /app/backups

EXPOSE 8288
# SQLite lives on the mounted volume at /app/data (see docker-compose.yml).
# When the Postgres backend lands, set DATABASE_URL and this switches over.
CMD ["node", "deploy/docker-entrypoint.mjs"]
