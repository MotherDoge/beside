# Build from the top folder:  docker build -f server/Dockerfile -t tapalong .
FROM node:22-slim
WORKDIR /app
COPY server/package*.json server/
RUN cd server && npm ci --omit=dev
COPY server/src server/src
COPY shared/strings shared/strings
COPY store/privacy.html store/privacy.html
USER node
ENV NODE_ENV=production PORT=8080
EXPOSE 8080
CMD ["node", "server/src/main.ts"]
