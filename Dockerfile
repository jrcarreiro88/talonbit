FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV TLBT_STRATUM_HOST=0.0.0.0
ENV TLBT_STRATUM_PORT=3333

EXPOSE 3456 3333

CMD ["npm", "start"]
