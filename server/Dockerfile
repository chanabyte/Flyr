# Flyr server image (works on Render, Railway, Fly.io, or plain `docker run`).
#   docker build -t flyr-server server/
#   docker run -p 3000:3000 -e GEMINI_API_KEY=... -v flyr-data:/data flyr-server
FROM node:22-bookworm-slim

WORKDIR /app

# Dev dependencies are included on purpose: the server runs TypeScript via tsx.
# npm ci picks sharp's prebuilt linux binaries (@img/sharp-linux-*) from the lockfile.
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund && npm cache clean --force

# Bake the OCR model into the image so cold starts don't download it
ENV TESSDATA_DIR=/app/tessdata
RUN npm run -s ocr:prefetch

COPY tsconfig.json ./
COPY src ./src

# DATA_DIR holds tokens.json: mount a persistent disk/volume here.
# PORT is normally overridden by the host (Render sets 10000, Railway/Fly set their own).
ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=3000
RUN mkdir -p /data && chown node:node /data
EXPOSE 3000

# Runs as the unprivileged "node" user. Hosts mount volumes owned by root, so if
# we start as root we first hand DATA_DIR to "node", then drop privileges.
ENTRYPOINT ["/bin/sh", "-c", "if [ \"$(id -u)\" = 0 ]; then mkdir -p \"$DATA_DIR\" && chown -R node:node \"$DATA_DIR\" && exec setpriv --reuid=node --regid=node --init-groups \"$@\"; fi; exec \"$@\"", "--"]
CMD ["node", "--import", "tsx", "src/index.ts"]
