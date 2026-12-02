FROM node:24-slim

WORKDIR /workspace
COPY packages/domain ./packages/domain
COPY services/incident-gateway/package.json services/incident-gateway/package-lock.json ./services/incident-gateway/
WORKDIR /workspace/services/incident-gateway
RUN npm ci --omit=dev --no-audit --no-fund
COPY services/incident-gateway/index.js ./index.js
COPY services/incident-gateway/install-gg.sh ./install-gg.sh
COPY services/incident-gateway/start-gg.sh ./start-gg.sh
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
RUN sh ./install-gg.sh

ENV GG_PORT=8080
ENV GG_HTTP_PORT=8081
EXPOSE 8081
CMD ["npm", "start"]
