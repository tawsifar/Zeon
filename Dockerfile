FROM node:20-bookworm-slim

# System dependencies: ffmpeg for merging/transcoding, curl + ca-certificates + unzip for binaries/plugins
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    curl \
    ca-certificates \
    unzip \
    && rm -rf /var/lib/apt/lists/*

# Deno: yt-dlp needs a JavaScript runtime to solve YouTube's player challenges.
# Without it YouTube fails with "Failed to extract any player response".
COPY --from=denoland/deno:bin /deno /usr/local/bin/deno

# Standalone official yt-dlp binary (bundles yt-dlp-ejs, curl_cffi, requests, brotli, mutagen)
# plus native Rust bgutil-pot PO-token provider + yt-dlp plugin for YouTube datacenter resilience.
RUN arch="$(uname -m)" \
    && case "$arch" in \
         x86_64|amd64) yt_bin="yt-dlp_linux"; pot_bin="bgutil-pot-linux-x86_64" ;; \
         aarch64|arm64) yt_bin="yt-dlp_linux_aarch64"; pot_bin="bgutil-pot-linux-aarch64" ;; \
         *) echo "Unsupported architecture: $arch" >&2; exit 1 ;; \
       esac \
    && curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/latest/download/${yt_bin}" -o /usr/local/bin/yt-dlp \
    && chmod a+rx /usr/local/bin/yt-dlp \
    && curl -fsSL "https://github.com/jim60105/bgutil-ytdlp-pot-provider-rs/releases/latest/download/${pot_bin}" -o /usr/local/bin/bgutil-pot \
    && chmod a+rx /usr/local/bin/bgutil-pot \
    && mkdir -p /etc/yt-dlp/plugins/bgutil-ytdlp-pot-provider \
    && curl -fsSL "https://github.com/jim60105/bgutil-ytdlp-pot-provider-rs/releases/latest/download/bgutil-ytdlp-pot-provider-rs.zip" -o /tmp/bgutil-plugin.zip \
    && unzip -q /tmp/bgutil-plugin.zip -d /etc/yt-dlp/plugins/bgutil-ytdlp-pot-provider \
    && rm -f /tmp/bgutil-plugin.zip \
    && yt-dlp --version && bgutil-pot --version && deno --version

WORKDIR /app

# Install Node dependencies from the lockfile (reproducible builds)
COPY package*.json ./
RUN npm ci

# Copy application source code (local ./bin Windows executables are excluded by .dockerignore)
COPY . .

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS="--dns-result-order=ipv4first --use-openssl-ca" \
    HOSTNAME="0.0.0.0" \
    PORT=3000 \
    YT_DLP_PATH=/usr/local/bin/yt-dlp \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    BGUTIL_POT_PATH=/usr/local/bin/bgutil-pot \
    YT_DLP_PLUGIN_DIR=/etc/yt-dlp/plugins

RUN npm run build

EXPOSE 3000
CMD ["npm", "run", "start"]
