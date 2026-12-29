import { DownloadMode, MediaInfoResult } from './types';
import { isPrivacyOrLoginError } from './privacy-detector';

const PRIVATE_MESSAGE =
  'This video is private or inside a restricted group and cannot be downloaded directly by the server.';

const INVIDIOUS_REGISTRY_URL = 'https://api.invidious.io/instances.json?sort_by=health';
const DEFAULT_INVIDIOUS_SEEDS = ['https://yt.chocolatemoo53.com'];
const REGISTRY_CACHE_TTL_MS = 10 * 60 * 1000;

let cachedBrowserInstances: { urls: string[]; expiresAt: number } | null = null;
let lastWorkingBrowserInstance: string | null = null;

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

export interface ResolvedBrowserYouTubeData {
  url: string;
  videoId: string;
  info: MediaInfoResult;
  adaptiveFormats: InvidiousFormat[];
  formatStreams: InvidiousFormat[];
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

/**
 * Strict SSRF guard for client-resolved YouTube CDN stream URLs passed to POST /api/download.
 * Only permits official GoogleVideo /videoplayback HTTPS endpoints.
 */
export function isAllowedYouTubeStreamUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return (
      parsed.protocol === 'https:' &&
      /^[a-z0-9-]+\.googlevideo\.com$/i.test(parsed.hostname) &&
      parsed.pathname === '/videoplayback'
    );
  } catch {
    return false;
  }
}

function formatDurationLocal(seconds?: number): string {
  if (!seconds || isNaN(seconds)) return '0:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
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

  if (h264Mp4Videos[0]?.url && anyAudio?.url) {
    return {
      kind: 'mux',
      videoUrl: h264Mp4Videos[0].url,
      audioUrl: anyAudio.url,
      videoNeedsTranscode: false,
      audioNeedsTranscode: !aacAudio,
    };
  }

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

async function getBrowserInvidiousInstances(signal?: AbortSignal): Promise<string[]> {
  const ordered: string[] = [];
  const pushUnique = (raw?: string | null) => {
    if (!raw) return;
    try {
      const u = new URL(raw.trim());
      if (u.protocol === 'https:') {
        const origin = `${u.protocol}//${u.host}`;
        if (!ordered.includes(origin)) ordered.push(origin);
      }
    } catch {
      // Ignore invalid URL
    }
  };

  pushUnique(lastWorkingBrowserInstance);
  for (const s of DEFAULT_INVIDIOUS_SEEDS) pushUnique(s);

  const now = Date.now();
  if (cachedBrowserInstances && cachedBrowserInstances.expiresAt > now) {
    for (const u of cachedBrowserInstances.urls) pushUnique(u);
    return ordered;
  }

  // Only query the registry in the background if we don't already have a working seed cached
  try {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(INVIDIOUS_REGISTRY_URL, { signal: controller.signal });
      if (res.ok) {
        const data = (await res.json()) as Array<[string, { api?: boolean; type?: string; uri?: string }]>;
        if (Array.isArray(data)) {
          const urls = data
            .filter((entry) => entry?.[1]?.type === 'https' && entry?.[1]?.api === true && entry?.[1]?.uri)
            .map((entry) => entry[1].uri!);
          cachedBrowserInstances = { urls, expiresAt: now + REGISTRY_CACHE_TTL_MS };
          for (const u of urls) pushUnique(u);
        }
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  } catch {
    // Seed instances are already in `ordered`
  }

  return ordered;
}

/**
 * Resolves YouTube metadata + direct GoogleVideo CDN stream URLs directly from the user's browser
 * via CORS-enabled public Invidious instances (bypasses server datacenter IP firewalls).
 */
export async function resolveYouTubeInBrowser(
  url: string,
  signal?: AbortSignal
): Promise<ResolvedBrowserYouTubeData | null> {
  const videoId = extractYouTubeVideoId(url);
  if (!videoId) return null;

  const instances = await getBrowserInvidiousInstances(signal);

  for (const instance of instances.slice(0, 4)) {
    if (signal?.aborted) return null;
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), 7000);

    try {
      const res = await fetch(`${instance}/api/v1/videos/${encodeURIComponent(videoId)}`, {
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => null)) as InvidiousVideoResponse | null;

      if (data?.error && isPrivacyOrLoginError(data.error, 'YouTube')) {
        return {
          url,
          videoId,
          info: {
            success: false,
            status: 'PRIVATE-RESTRICTED',
            isPrivateRestricted: true,
            title: 'Private / Restricted Media',
            platform: 'YouTube',
            message: PRIVATE_MESSAGE,
            error: 'Private video detected',
          },
          adaptiveFormats: [],
          formatStreams: [],
        };
      }

      if (!res.ok || !data?.title) continue;

      const adaptiveFormats = (data.adaptiveFormats || []).filter((f) => isAllowedYouTubeStreamUrl(f.url));
      const formatStreams = (data.formatStreams || []).filter((f) => isAllowedYouTubeStreamUrl(f.url));
      if (adaptiveFormats.length === 0 && formatStreams.length === 0) continue;

      const duration =
        typeof data.lengthSeconds === 'number' && data.lengthSeconds > 0
          ? Math.round(data.lengthSeconds)
          : undefined;

      lastWorkingBrowserInstance = instance;
      return {
        url,
        videoId,
        info: {
          success: true,
          title: data.title,
          duration,
          durationFormatted: formatDurationLocal(duration),
          thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          uploader: data.author || undefined,
          platform: 'YouTube',
        },
        adaptiveFormats,
        formatStreams,
      };
    } catch {
      // Try next instance
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  return null;
}
