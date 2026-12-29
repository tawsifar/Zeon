<div align="center">

<img src="public/zeon-logo.png" alt="Zeon" width="120" />

# ZEON

**All-in-one media toolkit: download, trim and clean media in one place.**

[![CI](https://github.com/tawsifar/Zeon/actions/workflows/ci.yml/badge.svg)](https://github.com/tawsifar/Zeon/actions/workflows/ci.yml)
[![Keep Alive](https://github.com/tawsifar/Zeon/actions/workflows/keep-alive.yml/badge.svg)](https://github.com/tawsifar/Zeon/actions/workflows/keep-alive.yml)
![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![React](https://img.shields.io/badge/React-19-149eca?logo=react)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-38bdf8?logo=tailwindcss)
[![License: MIT](https://img.shields.io/badge/License-MIT-violet.svg)](LICENSE)

[Live demo](https://zeon-1-n3i2.onrender.com/) · [Report a bug](https://github.com/tawsifar/Zeon/issues)

</div>

> [!WARNING]
> **Active development.** This project is an experimental prototype and is not ready for production use. Expect occasional bugs and unfinished edge cases.

---

## Features

| | Feature | Details |
|---|---|---|
| 🎬 | **Universal downloader** | Best-quality MP4 (H.264 + AAC, faststart) or MP3 from 18+ platforms: YouTube, TikTok, Instagram, Facebook, X, Reddit, Vimeo, Twitch, SoundCloud, Bilibili and more, via `yt-dlp` + `ffmpeg`. |
| ✂️ | **Precision trimming** | Keyframe-accurate clips down to the second. Only the selected range is fetched, never the whole video. |
| 🛡️ | **AI metadata stripper** | Removes C2PA/JUMBF manifests, XMP packets, Midjourney/ComfyUI prompts and EXIF from JPEG, PNG, WebP, AVIF and HEIC **entirely in the browser**. Nothing is uploaded. |
| 🔒 | **Private-link helper** | Detects private/group media and generates a browser-session link you can open while logged in. |
| ⚡ | **Always on** | A built-in keep-alive agent plus a GitHub Actions watchdog stop the free hosting tier from sleeping. |
| 📱 | **Mobile-first UI** | Glassmorphism interface with GPU-only animations, dark/light themes and reduced-motion support. |

## Tech stack

- **Framework:** Next.js 16 (App Router, Cache Components) + React 19 + TypeScript
- **Styling & motion:** Tailwind CSS v4, Framer Motion, CSS keyframes
- **Media engines:** `yt-dlp`, `ffmpeg`, Deno (YouTube JS challenges)
- **Client-side cleaning:** Pure TypeScript binary parsers (no WASM, no uploads)
- **Deployment:** Docker on Render, with CI and keep-alive on GitHub Actions

## Getting started

### Prerequisites

- [Node.js 20+](https://nodejs.org/)
- [`yt-dlp`](https://github.com/yt-dlp/yt-dlp), [`ffmpeg`](https://ffmpeg.org/) and [`deno`](https://deno.com/) on your `PATH`, or placed in `./bin/` (Windows `.exe` builds work too)

### Run locally

```bash
git clone https://github.com/tawsifar/Zeon.git
cd Zeon
npm install
npm run dev
```

Open <http://localhost:3000>.

### Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` / `npm start` | Production build / serve |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript type check |
| `npm test` | Unit tests (platform detection, URL guards, privacy detection, metadata stripping) |
| `npm run test:live` | Live integration tests that download from YouTube (needs network + binaries) |

### Environment variables

All are optional. See [`.env.example`](.env.example).

| Variable | Purpose |
|---|---|
| `YT_DLP_PATH` / `FFMPEG_PATH` | Explicit binary locations |
| `YT_DLP_COOKIES_FILE` | Netscape cookies file passed to `yt-dlp` (copied to a writable temp file per job so read-only mounts like `/etc/secrets/` work). Fixes YouTube's *"confirm you're not a bot"* wall on datacenter IPs. |
| `YT_DLP_PROXY` | Proxy URL used for YouTube only. Required on hosts whose IP YouTube blocks (HTTP 429/403), such as Render's free tier; a residential proxy works best. |
| `YT_DLP_YOUTUBE_PLAYER_CLIENT` | Optional `youtube:player_client` override for `yt-dlp`. Leave unset to use `yt-dlp`'s built-in default clients with automatic fallback. |
| `INVIDIOUS_INSTANCES` | Optional comma-separated Invidious API base URLs prioritized for YouTube extraction (auto-discovered by default). |
| `MAX_CONCURRENT_DOWNLOADS` | Parallel download jobs before the API returns `429` (default `3`) |
| `KEEP_ALIVE_URL` | Public URL the server pings to stay awake (Render sets `RENDER_EXTERNAL_URL` automatically) |

## Deployment

The included [`Dockerfile`](Dockerfile) installs `ffmpeg`, `deno` and the latest `yt-dlp`, then builds the app. It works out of the box on [Render](https://render.com) (Docker runtime) or any container host.

```bash
docker build -t zeon .
docker run -p 3000:3000 zeon
```

### Keep-alive (never sleeps)

Render's free tier spins a service down after ~15 minutes without traffic. Zeon prevents that two ways:

1. **In-process agent** ([`src/instrumentation.ts`](src/instrumentation.ts)) pings `/api/health` every 10 minutes while the server runs.
2. **External watchdog** ([`.github/workflows/keep-alive.yml`](.github/workflows/keep-alive.yml)) hits the same endpoint every 10 minutes and wakes the service if it ever does sleep. Set a repository variable `APP_URL` if the deployment URL changes.

A single always-on service uses about 744 of the 750 free instance hours Render gives each month.

## API

| Endpoint | Description |
|---|---|
| `GET /api/media-info?url=` | Title, duration, thumbnail and uploader for a media URL |
| `GET /api/download?url=&mode=video\|audio[&startTime=&endTime=]` | Streams the (optionally trimmed) file as an attachment |
| `GET /api/health` | Liveness probe used by the keep-alive agent |

URLs are validated at the API boundary: option-style input (`--exec`) and internal/private hosts are rejected before `yt-dlp` ever runs.

## Project structure

```
src/
├── app/                      # Next.js routes: page, layout, API handlers
│   └── api/{download,media-info,health}/
├── components/               # UI: command card, navbar, background, modals
│   └── ui/                   # Primitive components (dock, glass button)
├── context/                  # Theme provider
├── modules/
│   ├── public-downloader/    # Platform registry, yt-dlp executor, trimming, tests
│   ├── ai-label-remover/     # Client-side JPEG/PNG/WebP/ISOBMFF metadata engine, tests
│   └── private-link-helper/  # Private/group link transformer
└── instrumentation.ts        # Keep-alive agent
```

---

## ⚠️ Legal notice & research disclaimer

**Please read before cloning or running this code:**

1. **Non-commercial prototype (work in progress):** This repository is strictly an **experimental, educational prototype created solely for personal testing, academic research and private developer evaluation**. It is not intended for general public reliance.
2. **No public marketing or commercial operation:** This project is **not** a commercial product, is not marketed, runs no advertisements, solicits no donations or subscriptions, and is not operated as a public commercial service.
3. **No search engine indexing:** The site deliberately **blocks all crawlers** (`Disallow: /`, `noindex, nofollow`, no cache) and is intentionally kept out of Google, Bing, Yahoo, DuckDuckGo and other indexes.
4. **No hosting or distribution of copyrighted content:** Zeon **does not host, cache, index or distribute any media files**. Transient files are piped on the fly to the user's own device for authorized personal backup under fair-use principles and deleted immediately. Users are solely responsible for having lawful access to the content they interact with.
5. **Trademark attribution:** All product names, logos and trademarks shown (including YouTube, TikTok, Instagram, Facebook, X, Spotify, Twitch, Vimeo, Reddit and Pinterest) belong to their respective owners. Their inclusion is strictly nominative and implies no endorsement, affiliation or sponsorship.

## License

[MIT](LICENSE) © Tawsif Azam Rahin. Released for personal developer education and private experimentation, within the boundaries of the disclaimer above.
