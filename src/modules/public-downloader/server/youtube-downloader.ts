import { spawn } from 'child_process';
import http from 'http';
import https from 'https';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { DownloadMode, MediaInfoResult, TrimTimeRange } from '../types';
import { isPrivacyOrLoginError } from '../privacy-detector';
import { formatSecondsForFilename } from '../time';
import {
  formatDuration,
  getFfmpegDir,
  killProcessTree,
  StagedDownloadResult,
} from './executor';

const PRIVATE_MESSAGE =
  'This video is private or inside a restricted group and cannot be downloaded directly by the server.';

const DOWNLOAD_DIR = path.join(os.tmpdir(), 'zeon-media-downloads');
const INVIDIOUS_REGISTRY_URL = 'https://api.invidious.io/instances.json?sort_by=health';
const DEFAULT_INVIDIOUS_SEEDS = ['https://yt.chocolatemoo53.com'];
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const REGISTRY_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedInstances: { urls: string[]; expiresAt: number } | null = null;
let lastWorkingInstance: string | null = null;

export interface InvidiousFormat {
  itag?: string;
  url?: string;
  type?: string;
  container?: string;
  encoding?: string;
  qualityLabel?: string;
  resolution?: string;
  bitrate?: string | number;
  audioChannels?: number;
  fps?: number;
}

export interface InvidiousVideoResponse {
  error?: string;
  videoId?: string;
  title?: string;
  lengthSeconds?: number;
  author?: string;
  videoThumbnails?: Array<{ quality?: string; url?: string; width?: number; height?: number }>;
  formatStreams?: InvidiousFormat[];
  adaptiveFormats?: InvidiousFormat[];
}

export interface SelectedYouTubeStreams {
  kind: 'mux' | 'single' | 'audio';
  videoUrl?: string;
  audioUrl?: string;
  videoNeedsTranscode?: boolean;
  audioNeedsTranscode?: boolean;
}

/**
 * Extracts the canonical 11-character YouTube video ID from any supported YouTube URL:
 * watch?v=, youtu.be/, shorts/, live/, embed/, music.youtube.com, youtube-nocookie.com.
 */
export function extractYouTubeVideoId(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();

    let candidate: string | null = null;
    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      candidate = parsed.pathname.split('/').filter(Boolean)[0] || null;
    } else if (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube-nocookie.com')
    ) {
      const vParam = parsed.searchParams.get('v');
      if (vParam) {
        candidate = vParam;
      } else {
        const segments = parsed.pathname.split('/').filter(Boolean);
        if (segments.length >= 2 && ['shorts', 'embed', 'live', 'v'].includes(segments[0].toLowerCase())) {
          candidate = segments[1];
        }
      }
    }

    if (candidate && /^[A-Za-z0-9_-]{11}$/.test(candidate)) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

function getFfmpegExecutable(): string {
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    return process.env.FFMPEG_PATH;
  }
  const dir = getFfmpegDir();
  if (dir) {
    const candidate = path.join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'ffmpeg';
}

function toSafeTitle(title: unknown): string {
  const clean = String(title || '')
    .replace(/[/\\?%*:|"<>\r\n]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return clean || 'zeon_media';
}

function normalizeInstanceUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

function resolveStreamUrl(instanceOrigin: string, rawUrl?: string): string | null {
  if (!rawUrl) return null;
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  if (rawUrl.startsWith('/')) return `${instanceOrigin}${rawUrl}`;
  return null;
}

function formatNetworkError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const withCode = err as Error & { code?: string; cause?: Error & { code?: string } };
  const parts = [withCode.message];
  if (withCode.code) parts.push(`code=${withCode.code}`);
  if (withCode.cause) {
    parts.push(`cause=${withCode.cause.code || withCode.cause.message || String(withCode.cause)}`);
  }
  return parts.join(' ');
}

/**
 * IPv4-forced HTTP(S) GET helper (avoids Node Undici IPv6 AAAA ENETUNREACH failures on IPv4-only
 * Docker/Render containers) with explicit timeout, AbortSignal, redirect handling, and detailed error codes.
 */
function httpGetText(
  rawUrl: string,
  timeoutMs: number,
  signal?: AbortSignal,
  redirectsLeft = 3
): Promise<{ status: number; body: string }> {
  if (signal?.aborted) {
    return Promise.reject(new Error('Download request was cancelled.'));
  }

  return new Promise((resolve, reject) => {
    const parsed = new URL(rawUrl);
    const transport = parsed.protocol === 'http:' ? http : https;
    let settled = false;

    const finish = (err?: Error, result?: { status: number; body: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(result!);
    };

    const req = transport.get(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: `${parsed.pathname}${parsed.search}`,
        family: 4,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json',
          'Accept-Encoding': 'identity',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = res.headers.location;
        if (location && [301, 302, 303, 307, 308].includes(status) && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(location, parsed).toString();
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          settled = true;
          httpGetText(nextUrl, timeoutMs, signal, redirectsLeft - 1).then(resolve, reject);
          return;
        }

        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          finish(undefined, { status, body: Buffer.concat(chunks).toString('utf8') });
        });
        res.on('error', (err) => finish(new Error(formatNetworkError(err))));
      }
    );

    const onAbort = () => {
      req.destroy();
      finish(new Error('Download request was cancelled.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      req.destroy();
      finish(new Error(`Request timed out after ${timeoutMs}ms (${parsed.hostname})`));
    }, timeoutMs);

    req.on('error', (err) => finish(new Error(formatNetworkError(err))));
  });
}

/**
 * Discovers public API-enabled HTTPS Invidious instances dynamically (cached 10 min),
 * honoring optional INVIDIOUS_INSTANCES env override and verified seed fallbacks.
 */
export async function getInvidiousInstances(signal?: AbortSignal): Promise<string[]> {
  const configured = (process.env.INVIDIOUS_INSTANCES || '')
    .split(',')
    .map((s) => normalizeInstanceUrl(s))
    .filter((u): u is string => !!u);

  const now = Date.now();
  let discovered: string[] = [];

  if (cachedInstances && cachedInstances.expiresAt > now) {
    discovered = cachedInstances.urls;
  } else {
    try {
      const res = await httpGetText(INVIDIOUS_REGISTRY_URL, 5000, signal);
      if (res.status >= 200 && res.status < 300) {
        const data = JSON.parse(res.body) as Array<[string, { api?: boolean; type?: string; uri?: string }]>;
        if (Array.isArray(data)) {
          discovered = data
            .filter((entry) => entry?.[1]?.type === 'https' && entry?.[1]?.api === true && entry?.[1]?.uri)
            .map((entry) => normalizeInstanceUrl(entry[1].uri!))
            .filter((u): u is string => !!u);
          cachedInstances = { urls: discovered, expiresAt: now + REGISTRY_CACHE_TTL_MS };
        }
      }
    } catch {
      // Fall back to configured/default seed instances
    }
  }

  const ordered: string[] = [];
  const pushUnique = (u: string | null) => {
    if (u && !ordered.includes(u)) ordered.push(u);
  };

  for (const u of configured) pushUnique(u);
  if (lastWorkingInstance) pushUnique(lastWorkingInstance);
  for (const u of discovered) pushUnique(u);
  for (const u of DEFAULT_INVIDIOUS_SEEDS) pushUnique(normalizeInstanceUrl(u));

  return ordered;
}

interface ResolvedInvidiousVideo {
  instance: string;
  videoId: string;
  title: string;
  duration?: number;
  uploader?: string;
  thumbnail: string;
  adaptiveFormats: InvidiousFormat[];
  formatStreams: InvidiousFormat[];
}

class PrivateYouTubeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrivateYouTubeError';
  }
}

async function fetchFromInvidiousInstance(
  instance: string,
  videoId: string,
  localProxy: boolean,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<ResolvedInvidiousVideo> {
  const endpoint = `${instance}/api/v1/videos/${encodeURIComponent(videoId)}${localProxy ? '?local=true' : ''}`;
  const res = await httpGetText(endpoint, timeoutMs, signal);
  const bodyText = res.body;

  let data: InvidiousVideoResponse | null = null;
  try {
    data = JSON.parse(bodyText) as InvidiousVideoResponse;
  } catch {
    // Non-JSON HTML error page
  }

  if (data?.error) {
    if (isPrivacyOrLoginError(data.error, 'YouTube')) {
      throw new PrivateYouTubeError(PRIVATE_MESSAGE);
    }
    throw new Error(`Invidious (${instance}) returned error: ${data.error}`);
  }

  if (res.status < 200 || res.status >= 300 || !data || !data.title) {
    throw new Error(`Invidious (${instance}) failed with HTTP ${res.status}`);
  }

  const adaptiveFormats = (data.adaptiveFormats || [])
    .map((f) => ({ ...f, url: resolveStreamUrl(instance, f.url) || undefined }))
    .filter((f) => !!f.url);
  const formatStreams = (data.formatStreams || [])
    .map((f) => ({ ...f, url: resolveStreamUrl(instance, f.url) || undefined }))
    .filter((f) => !!f.url);

  if (adaptiveFormats.length === 0 && formatStreams.length === 0) {
    throw new Error(`Invidious (${instance}) returned no downloadable streams`);
  }

  const duration =
    typeof data.lengthSeconds === 'number' && data.lengthSeconds > 0
      ? Math.round(data.lengthSeconds)
      : undefined;

  // Standard YouTube thumbnail URL works reliably without hotlinking an Invidious proxy.
  const thumbnail = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  lastWorkingInstance = instance;
  return {
    instance,
    videoId,
    title: data.title,
    duration,
    uploader: data.author || undefined,
    thumbnail,
    adaptiveFormats,
    formatStreams,
  };
}

async function fetchYouTubeFromInvidious(
  videoId: string,
  options: { localProxy?: boolean; timeoutMs?: number; signal?: AbortSignal; preferredInstance?: string } = {}
): Promise<ResolvedInvidiousVideo> {
  const { localProxy = false, timeoutMs = 12000, signal, preferredInstance } = options;
  const instances = await getInvidiousInstances(signal);
  if (preferredInstance && instances.includes(preferredInstance)) {
    instances.splice(instances.indexOf(preferredInstance), 1);
    instances.unshift(preferredInstance);
  }

  const deadline = Date.now() + timeoutMs;
  const errors: string[] = [];

  for (const instance of instances.slice(0, 5)) {
    if (signal?.aborted) throw new Error('Download request was cancelled.');
    const remaining = deadline - Date.now();
    if (remaining < 1500) break;

    try {
      return await fetchFromInvidiousInstance(
        instance,
        videoId,
        localProxy,
        Math.min(remaining, 8000),
        signal
      );
    } catch (err) {
      if (err instanceof PrivateYouTubeError) throw err;
      if (signal?.aborted) throw new Error('Download request was cancelled.');
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  throw new Error(errors[0] || 'No public Invidious instance returned playable YouTube streams.');
}

function parseQualityHeight(fmt: InvidiousFormat): number {
  const label = fmt.qualityLabel || fmt.resolution || '';
  const match = label.match(/(\d{3,4})p/i);
  if (match) return parseInt(match[1], 10);
  const dim = label.match(/x(\d{3,4})/i);
  if (dim) return parseInt(dim[1], 10);
  return 0;
}

function parseBitrate(fmt: InvidiousFormat): number {
  const n = Number(fmt.bitrate);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Selects the optimal video/audio stream pair from Invidious formats:
 * - Audio mode: highest-bitrate AAC/Opus audio stream.
 * - Video mode: prefers highest-resolution H.264 MP4 (up to 1080p) + highest-bitrate AAC M4A
 *   for fast zero-reencode MP4 muxing with universal playback compatibility.
 */
export function selectYouTubeStreams(
  adaptiveFormats: InvidiousFormat[],
  formatStreams: InvidiousFormat[],
  mode: DownloadMode
): SelectedYouTubeStreams | null {
  const audioFormats = adaptiveFormats
    .filter((f) => f.url && (f.type || '').toLowerCase().startsWith('audio/'))
    .sort((a, b) => parseBitrate(b) - parseBitrate(a));

  if (mode === 'audio') {
    const preferredAudio =
      audioFormats.find((f) => (f.type || '').toLowerCase().includes('audio/mp4')) ||
      audioFormats[0] ||
      formatStreams.find((f) => !!f.url);
    if (!preferredAudio?.url) return null;
    return { kind: 'audio', audioUrl: preferredAudio.url };
  }

  const videoFormats = adaptiveFormats.filter(
    (f) => f.url && (f.type || '').toLowerCase().startsWith('video/')
  );

  // Sort by resolution (prefer <= 1080p so H.264/MP4 stays fast and memory-safe), then bitrate.
  const scoreVideo = (f: InvidiousFormat) => {
    const h = parseQualityHeight(f);
    const cappedH = h > 1080 ? 1080 - (h - 1080) * 0.01 : h;
    return cappedH * 1_000_000_000 + parseBitrate(f);
  };

  const h264Mp4Videos = videoFormats
    .filter((f) => {
      const t = (f.type || '').toLowerCase();
      return t.includes('video/mp4') && (t.includes('avc1') || t.includes('avc'));
    })
    .sort((a, b) => scoreVideo(b) - scoreVideo(a));

  const aacAudio = audioFormats.find((f) => (f.type || '').toLowerCase().includes('audio/mp4'));
  const anyAudio = aacAudio || audioFormats[0];

  // Best case: H.264 MP4 + AAC M4A -> pure stream copy into MP4 with zero transcoding!
  if (h264Mp4Videos[0]?.url && anyAudio?.url) {
    return {
      kind: 'mux',
      videoUrl: h264Mp4Videos[0].url,
      audioUrl: anyAudio.url,
      videoNeedsTranscode: false,
      audioNeedsTranscode: !aacAudio,
    };
  }

  // Fallback 1: progressive combined MP4 stream (video + audio already muxed)
  const progressiveMp4 = formatStreams
    .filter((f) => f.url && (f.type || '').toLowerCase().includes('video/mp4'))
    .sort((a, b) => scoreVideo(b) - scoreVideo(a))[0];

  if (progressiveMp4?.url) {
    return {
      kind: 'single',
      videoUrl: progressiveMp4.url,
      videoNeedsTranscode: false,
      audioNeedsTranscode: false,
    };
  }

  // Fallback 2: any adaptive video (e.g. VP9/AV1) + any adaptive audio -> transcode into H.264 + AAC MP4
  const anyVideo = videoFormats.sort((a, b) => scoreVideo(b) - scoreVideo(a))[0];
  if (anyVideo?.url && anyAudio?.url) {
    const isMp4 = (anyVideo.type || '').toLowerCase().includes('video/mp4');
    return {
      kind: 'mux',
      videoUrl: anyVideo.url,
      audioUrl: anyAudio.url,
      videoNeedsTranscode: !isMp4,
      audioNeedsTranscode: !aacAudio,
    };
  }

  return null;
}

function buildHttpInputArgs(url: string, trim: TrimTimeRange | null): string[] {
  const args = [
    '-user_agent', BROWSER_USER_AGENT,
    '-reconnect', '1',
    '-reconnect_streamed', '1',
    '-reconnect_delay_max', '3',
  ];
  if (trim) {
    const clipDuration = Math.max(1, trim.endSeconds - trim.startSeconds);
    args.push('-ss', trim.startSeconds.toString(), '-t', clipDuration.toString());
  }
  args.push('-i', url);
  return args;
}

function runFfmpegJob(
  args: string[],
  outPath: string,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<void> {
  if (options?.signal?.aborted) {
    return Promise.reject(new Error('Download request was cancelled.'));
  }

  return new Promise((resolve, reject) => {
    let stderr = '';
    let settled = false;

    const proc = spawn(/*turbopackIgnore: true*/ getFfmpegExecutable(), args, { windowsHide: true });

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onAbort);
      if (err) {
        try {
          fs.rmSync(outPath, { force: true });
        } catch {
          // Already gone
        }
        reject(err);
      } else {
        resolve();
      }
    };

    const onAbort = () => {
      killProcessTree(proc);
      finish(new Error('Download request was cancelled.'));
    };
    options?.signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      killProcessTree(proc);
      finish(new Error('YouTube media stream processing timed out.'));
    }, options?.timeoutMs ?? 120_000);

    proc.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    proc.on('close', (code) => {
      if (options?.signal?.aborted) return;
      if (code !== 0) {
        const lastLine = stderr.trim().split(/\r?\n/).pop() || `ffmpeg exited with code ${code}`;
        finish(new Error(lastLine));
        return;
      }
      if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
        finish(new Error('YouTube stream produced an empty media file.'));
        return;
      }
      finish();
    });

    proc.on('error', (err) => {
      finish(new Error(`Failed to launch ffmpeg: ${err.message}`));
    });
  });
}

async function downloadStreamsWithFfmpeg(
  video: ResolvedInvidiousVideo,
  mode: DownloadMode,
  trim: TrimTimeRange | null,
  options?: { signal?: AbortSignal }
): Promise<StagedDownloadResult> {
  const selected = selectYouTubeStreams(video.adaptiveFormats, video.formatStreams, mode);
  if (!selected) {
    throw new Error('No compatible YouTube media streams were available for this format.');
  }

  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
  const jobId = crypto.randomUUID();
  const ext = mode === 'audio' ? 'mp3' : 'mp4';
  const outPath = path.join(DOWNLOAD_DIR, `${jobId}.${ext}`);

  const ffmpegArgs: string[] = ['-y', '-loglevel', 'error'];

  if (selected.kind === 'audio' && selected.audioUrl) {
    ffmpegArgs.push(
      ...buildHttpInputArgs(selected.audioUrl, trim),
      '-vn',
      '-c:a', 'libmp3lame',
      '-q:a', '0',
      outPath
    );
  } else if (selected.kind === 'mux' && selected.videoUrl && selected.audioUrl) {
    ffmpegArgs.push(
      ...buildHttpInputArgs(selected.videoUrl, trim),
      ...buildHttpInputArgs(selected.audioUrl, trim),
      '-map', '0:v:0',
      '-map', '1:a:0'
    );

    if (trim || selected.videoNeedsTranscode) {
      ffmpegArgs.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23');
    } else {
      ffmpegArgs.push('-c:v', 'copy');
    }

    if (trim || selected.audioNeedsTranscode) {
      ffmpegArgs.push('-c:a', 'aac', '-b:a', '128k');
    } else {
      ffmpegArgs.push('-c:a', 'copy');
    }

    ffmpegArgs.push('-movflags', '+faststart', '-shortest', outPath);
  } else if (selected.kind === 'single' && selected.videoUrl) {
    ffmpegArgs.push(...buildHttpInputArgs(selected.videoUrl, trim));
    if (trim) {
      ffmpegArgs.push(
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
        '-c:a', 'aac', '-b:a', '128k'
      );
    } else {
      ffmpegArgs.push('-c', 'copy');
    }
    ffmpegArgs.push('-movflags', '+faststart', outPath);
  } else {
    throw new Error('Could not build ffmpeg pipeline for YouTube streams.');
  }

  await runFfmpegJob(ffmpegArgs, outPath, { signal: options?.signal });

  const safeTitle = toSafeTitle(video.title);
  const filename = trim
    ? `${safeTitle}_clip_${formatSecondsForFilename(trim.startSeconds)}-${formatSecondsForFilename(trim.endSeconds)}.${ext}`
    : `${safeTitle}.${ext}`;

  const cleanup = () => {
    try {
      fs.rmSync(outPath, { force: true });
    } catch {
      // Already deleted
    }
  };

  return {
    filePath: outPath,
    filename,
    size: fs.statSync(outPath).size,
    contentType: ext === 'mp3' ? 'audio/mpeg' : 'video/mp4',
    cleanup,
  };
}

/**
 * Fetches YouTube metadata via the open-source Invidious API (works from datacenter IPs
 * like Render where direct youtube.com requests fail).
 */
export async function fetchYouTubeInfoViaInvidious(
  url: string,
  timeoutMs = 12000
): Promise<MediaInfoResult> {
  const videoId = extractYouTubeVideoId(url);
  if (!videoId) {
    return {
      success: false,
      title: 'Unknown Media',
      platform: 'YouTube',
      error: 'Could not extract a valid YouTube video ID from this URL.',
    };
  }

  try {
    const started = Date.now();
    const video = await fetchYouTubeFromInvidious(videoId, { timeoutMs });
    console.info(`[youtube-invidious] info ok ${videoId} via ${video.instance} (${Date.now() - started}ms)`);
    return {
      success: true,
      title: video.title,
      duration: video.duration,
      durationFormatted: formatDuration(video.duration),
      thumbnail: video.thumbnail,
      uploader: video.uploader,
      platform: 'YouTube',
    };
  } catch (err) {
    if (err instanceof PrivateYouTubeError) {
      return {
        success: false,
        status: 'PRIVATE-RESTRICTED',
        isPrivateRestricted: true,
        title: 'Private / Restricted Media',
        platform: 'YouTube',
        message: PRIVATE_MESSAGE,
        error: 'Private video detected',
      };
    }

    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[youtube-invidious] info failed ${videoId}: ${msg}`);
    return {
      success: false,
      title: 'Unknown Media',
      platform: 'YouTube',
      error: msg,
    };
  }
}

/**
 * Downloads (and optionally trims) a YouTube video/audio via Invidious + FFmpeg.
 * Tries direct CDN stream URLs first, and automatically retries with Invidious local-proxied
 * (?local=true) stream URLs if GoogleVideo blocks the server's IP.
 */
export async function stageYouTubeDownloadViaInvidious(
  url: string,
  mode: DownloadMode,
  trim: TrimTimeRange | null,
  options?: { signal?: AbortSignal }
): Promise<StagedDownloadResult> {
  if (options?.signal?.aborted) {
    throw new Error('Download request was cancelled.');
  }

  const videoId = extractYouTubeVideoId(url);
  if (!videoId) {
    throw new Error('Could not extract a valid YouTube video ID from this URL.');
  }

  let directVideo: ResolvedInvidiousVideo;
  try {
    directVideo = await fetchYouTubeFromInvidious(videoId, {
      localProxy: false,
      timeoutMs: 12000,
      signal: options?.signal,
    });
  } catch (err) {
    if (err instanceof PrivateYouTubeError) {
      throw new Error(`PRIVATE-RESTRICTED: ${PRIVATE_MESSAGE}`);
    }
    throw err;
  }

  const started = Date.now();
  try {
    const res = await downloadStreamsWithFfmpeg(directVideo, mode, trim, options);
    console.info(
      `[youtube-invidious] download ok ${videoId} (${mode}, direct via ${directVideo.instance}, ${res.size}B, ${Date.now() - started}ms)`
    );
    return res;
  } catch (directErr) {
    if (options?.signal?.aborted) throw directErr;

    console.warn(
      `[youtube-invidious] Direct stream download failed on ${directVideo.instance}, retrying via ?local=true proxy:`,
      directErr instanceof Error ? directErr.message : String(directErr)
    );

    const proxiedVideo = await fetchYouTubeFromInvidious(videoId, {
      localProxy: true,
      timeoutMs: 12000,
      signal: options?.signal,
      preferredInstance: directVideo.instance,
    });

    const res = await downloadStreamsWithFfmpeg(proxiedVideo, mode, trim, options);
    console.info(
      `[youtube-invidious] download ok ${videoId} (${mode}, local-proxy via ${proxiedVideo.instance}, ${res.size}B, ${Date.now() - started}ms)`
    );
    return res;
  }
}
