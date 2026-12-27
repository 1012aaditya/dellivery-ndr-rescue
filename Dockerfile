FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production DB_PATH=/data/app.db PORT=8080
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY config ./config
COPY public ./public
COPY src ./src
RUN mkdir -p /data
EXPOSE 8080
CMD ["node", "src/server.ts"]
