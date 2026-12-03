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

CMD ["node", "server/src/index.js"]
