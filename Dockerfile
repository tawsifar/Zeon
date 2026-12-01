FROM node:20-bookworm-slim

# System dependencies: ffmpeg for merging/transcoding, python3 for yt-dlp, curl for fetching binaries
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    python3 \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Deno: yt-dlp needs a JavaScript runtime to solve YouTube's player challenges.
# Without it YouTube fails with "Failed to extract any player response".
COPY --from=denoland/deno:bin /deno /usr/local/bin/deno

# Latest official yt-dlp binary (rebuild the image to pick up extractor fixes)
RUN curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
    && chmod a+rx /usr/local/bin/yt-dlp \
    && yt-dlp --version && deno --version

WORKDIR /app

# Install Node dependencies from the lockfile (reproducible builds)
COPY package*.json ./
RUN npm ci

# Copy application source code (local ./bin Windows executables are excluded by .dockerignore)
COPY . .

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME="0.0.0.0" \
    PORT=3000 \
    YT_DLP_PATH=/usr/local/bin/yt-dlp \
    FFMPEG_PATH=/usr/bin/ffmpeg

RUN npm run build

EXPOSE 3000
CMD ["npm", "run", "start"]
