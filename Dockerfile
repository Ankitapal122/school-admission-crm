FROM node:22-slim

RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates git && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV PUPPETEER_SKIP_DOWNLOAD=true

# 1. Install & build React frontend
COPY client/package.json client/package-lock.json* ./client/
RUN cd client && npm install --include=dev --no-audit --no-fund
COPY client ./client
RUN cd client && npm run build

# 2. Install & build NestJS backend + Prisma Client
COPY server/package.json server/package-lock.json* ./server/
RUN cd server && npm install --include=dev --no-audit --no-fund
COPY server ./server
RUN cd server && npx prisma generate --schema=prisma/schema.prisma && npx nest build

# 3. Copy root package.json
COPY package.json ./

ENV NODE_ENV=production

CMD ["node", "--max-old-space-size=384", "server/dist/src/main.js"]
