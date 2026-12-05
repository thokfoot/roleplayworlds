FROM node:22-alpine

WORKDIR /app

# Install & build client PWA
COPY client/package*.json ./client/
RUN npm --prefix client ci
COPY client ./client
RUN npm --prefix client run build

# Install server dependencies
COPY server/package*.json ./server/
RUN npm --prefix server ci --omit=dev
COPY server ./server

ENV PORT=4000
ENV NODE_ENV=production
EXPOSE 4000

# SQLite writes, temp uploads and encrypted backups must live on writable,
# node-owned paths (the compose stack mounts /data as a named volume).
RUN mkdir -p /app/server/data /app/server/storage /data \
    && chown -R node:node /app/server/data /app/server/storage /data

USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/health').then((res) => process.exit(res.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/src/index.js"]
