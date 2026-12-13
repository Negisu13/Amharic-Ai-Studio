FROM node:22-bookworm-slim
# ffmpeg: audio/video muxing + MP4 export. python3/make/g++: fallback if better-sqlite3 must compile.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 make g++ ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
# devDependencies are needed for the build step (vite, esbuild) even though NODE_ENV=production at runtime
RUN npm ci --include=dev
COPY . .
RUN npm run build && npm prune --omit=dev
ENV NODE_ENV=production DATA_DIR=/data
EXPOSE 5000
CMD ["node", "dist/index.cjs"]
