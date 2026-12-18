# Build with Docker BuildKit enabled (DOCKER_BUILDKIT=1) so .dockerignore
# negation rules keep prisma/migrations/*/migration.sql while excluding dumps.
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV TZ=Asia/Kolkata
ENV APP_TIMEZONE=Asia/Kolkata
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/dist ./dist
COPY prisma ./prisma
EXPOSE 4000
# Do NOT run migrations inside the runtime container startup command.
# The runtime stage uses `npm ci --omit=dev` and omits Prisma CLI & tsx.
# Execute migrations separately from CI or a `builder` target job with BOTH:
#   DATABASE_URL (Neon -pooler runtime URL, required by schema.prisma)
#   DIRECT_URL   (explicit direct non-pooled Neon URL, never fallback)
# Example:
#   docker build --target builder -t cable-tv-migrator .
#   docker run --rm -e NODE_ENV=production -e DB_PROVIDER=neon -e DATABASE_URL=... -e DIRECT_URL=... cable-tv-migrator npm run prisma:migrate
CMD ["node", "dist/server.js"]
