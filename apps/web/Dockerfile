FROM node:24-slim
WORKDIR /workspace
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY apps/web ./apps/web
COPY packages/domain ./packages/domain
COPY scripts ./scripts
RUN npm run build
ENV NODE_ENV=production
EXPOSE 3000
CMD ["sh", "-c", "node scripts/init-db.cjs && npm run start"]
