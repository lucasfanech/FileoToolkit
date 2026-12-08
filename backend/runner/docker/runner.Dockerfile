# Service qui tire la file et pilote les conteneurs de moteurs.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json tsconfig.json tsconfig.build.json ./
COPY --from=root tsconfig.base.json /tsconfig.base.json
# npm 10 plante sur « edgesOut » dans ce contexte : npm 11.
RUN npm install -g npm@11 && sed -i "s#../../tsconfig.base.json#/tsconfig.base.json#" tsconfig.json && npm install --no-audit --no-fund
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends docker.io && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
CMD ["node", "dist/index.js"]
