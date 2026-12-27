# Build from repository root: docker build -f website/open-platform/Dockerfile .
# FDL constructs linux/amd64 and may override image origin and npm mirror.
ARG BASE_IMAGE=node:24.12.0-bookworm-slim
FROM ${BASE_IMAGE} AS build
ARG NPM_CONFIG_REGISTRY=https://registry.npmjs.org/
ENV NPM_CONFIG_REGISTRY=${NPM_CONFIG_REGISTRY}
WORKDIR /workspace
COPY website/open-platform/package*.json website/open-platform/
COPY website/open-platform/playground/ website/open-platform/playground/
COPY website/open-platform/src/ website/open-platform/src/
COPY website/modules-src/_sdk/ website/modules-src/_sdk/
COPY website/modules-src/hbut_stack/project/ website/modules-src/hbut_stack/project/
COPY website/modules-src/hecheng_hugongda/project/ website/modules-src/hecheng_hugongda/project/
# Build approved game bundles into a fixed release directory.
ENV PLAYGROUND_GAMES_DIST=/built-games
RUN npm ci --prefix website/open-platform --omit=dev --no-audit --no-fund \
 && npm --prefix website/open-platform run build:games -- hbut_stack hecheng_hugongda

# API-only target: docker build --target api-only -f website/open-platform/Dockerfile .
# Docker BuildKit skips the independent legacy bundles stage for this target.
FROM ${BASE_IMAGE} AS api-only
ARG NPM_CONFIG_REGISTRY=https://registry.npmjs.org/
WORKDIR /app
ENV NODE_ENV=production NODE_USE_ENV_PROXY=1 PORT=8080 BIND_HOST=0.0.0.0 PLAYGROUND_API_ONLY=1
COPY website/open-platform/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund --registry ${NPM_CONFIG_REGISTRY} && npm cache clean --force
COPY website/open-platform/src/ ./src/
COPY website/open-platform/playground/ ./playground/
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s CMD ["node","-e","require('node:http').get({hostname:'127.0.0.1',port:Number(process.env.PORT||8080),path:'/health',agent:false},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"]
CMD ["node","playground/start.js"]

# Default, backward-compatible image still hosts the two existing games.
FROM ${BASE_IMAGE} AS runtime
ARG NPM_CONFIG_REGISTRY=https://registry.npmjs.org/
WORKDIR /app
ENV NODE_ENV=production NODE_USE_ENV_PROXY=1 PORT=8080 BIND_HOST=0.0.0.0 \
    PLAYGROUND_GAMES_DIST=/app/games-dist PLAYGROUND_ENABLED_GAMES=hbut_stack,hecheng_hugongda
COPY --from=build /workspace/website/open-platform/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund --registry ${NPM_CONFIG_REGISTRY} && npm cache clean --force
COPY --from=build /workspace/website/open-platform/src/ ./src/
COPY --from=build /workspace/website/open-platform/playground/ ./playground/
COPY --from=build /built-games/ ./games-dist/
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s CMD ["node","-e","require('node:http').get({hostname:'127.0.0.1',port:Number(process.env.PORT||8080),path:'/health',agent:false},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"]
CMD ["node","playground/start.js"]
