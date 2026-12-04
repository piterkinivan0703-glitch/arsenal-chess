# ——— Этап 4: multi-stage сборка «Арсенала» ———
# Stage 1: установка зависимостей всех workspace-пакетов.
FROM node:22-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/catalog/package.json packages/catalog/
COPY packages/rules-engine/package.json packages/rules-engine/
COPY packages/bot/package.json packages/bot/
COPY packages/server/package.json packages/server/
COPY packages/app/package.json packages/app/
RUN npm ci

# Stage 2: компиляция TypeScript (все пакеты) + vite-сборка приложения.
FROM node:22-alpine AS build
WORKDIR /repo
COPY --from=deps /repo/node_modules ./node_modules
COPY . .
RUN npm run build

# Stage 3: рантайм — только сервер и его dist.
FROM node:22-alpine AS run
WORKDIR /repo
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY packages/server/package.json packages/server/
COPY --from=build /repo/packages/server/dist packages/server/dist
COPY --from=build /repo/packages/server/runtime packages/server/runtime
RUN npm ci --omit=dev --workspace @arsenal/server
EXPOSE 8787
USER node
CMD ["node", "--import", "./packages/server/runtime/register.mjs", "packages/server/dist/index.js"]