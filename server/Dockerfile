# server/Dockerfile — production image for the optional PostgreSQL/SaaS
# backend. Build from the repo root: `docker build -f server/Dockerfile .`
# (needs repo-root context because server/src/routes/{students,marks}.js
# import shared pure logic from ../../../www/core/ — see those files'
# header comments on why that sharing exists).

FROM node:22-alpine AS base
WORKDIR /app

# Install server dependencies only (not the client's — the image doesn't
# need Electron, Capacitor, or browser tooling).
COPY server/package.json server/package-lock.json* ./server/
RUN cd server && npm ci --omit=dev

# Copy the server source AND the shared client modules it imports from
# (core/curriculum.js, core/grading.js, core/permissions-matrix.js).
COPY server/src ./server/src
COPY server/db ./server/db
COPY www/core ./www/core

ENV NODE_ENV=production
EXPOSE 4000

WORKDIR /app/server
CMD ["node", "src/index.js"]
