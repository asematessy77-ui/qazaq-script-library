FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN mkdir -p var && chown node:node var
USER node
EXPOSE 3000
CMD ["sh", "-c", "node scripts/migrate.ts && exec node src/server.ts"]
