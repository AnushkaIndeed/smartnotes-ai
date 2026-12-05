FROM node:20-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .
RUN mkdir -p /data/storage && chown -R node:node /data /app

USER node
EXPOSE 5000
CMD ["node", "index.js"]
