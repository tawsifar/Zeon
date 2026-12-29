import { spawn, ChildProcess } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { DownloadMode, MediaInfoResult, TrimTimeRange } from '../types';
import { detectPlatform, getPlatformExtractorArgs } from '../platform-registry';
import { resolveTeraBox } from '../terabox-adapter';
import { isPrivacyOrLoginError } from '../privacy-detector';
import { formatSecondsForFilename } from '../time';
import {
  fetchYouTubeInfoViaInvidious,
  stageYouTubeDownloadViaInvidious,
} from './youtube-downloader';

const PRIVATE_MESSAGE =
  'This video is private or inside a restricted group and cannot be downloaded directly by the server.';

/**
 * Resolves the absolute path to yt-dlp executable.
 * Prioritizes YT_DLP_PATH, then project ./bin/, then WinGet packages, then PATH.
 */
export function getYtDlpPath(): string {
  if (process.env.YT_DLP_PATH && fs.existsSync(process.env.YT_DLP_PATH)) {
    return process.env.YT_DLP_PATH;
  }

  const localBin = path.join(process.cwd(), 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
  if (fs.existsSync(localBin)) {
    return localBin;
  }

  // Windows WinGet fallback path
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const wingetBase = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(wingetBase)) {
      for (const entry of fs.readdirSync(wingetBase)) {
        if (entry.startsWith('yt-dlp.yt-dlp')) {
          const candidate = path.join(wingetBase, entry, 'yt-dlp.exe');
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    }
  }

  return 'yt-dlp';
}

/**
 * Resolves the directory containing ffmpeg executable.
 */
export function getFfmpegDir(): string | undefined {
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    return path.dirname(process.env.FFMPEG_PATH);
  }

  const localBin = path.join(process.cwd(), 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (fs.existsSync(localBin)) {
    return path.dirname(localBin);
  }

  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const wingetBase = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(wingetBase)) {
      for (const entry of fs.readdirSync(wingetBase)) {
        if (!entry.startsWith('yt-dlp.FFmpeg')) continue;
        const binSub = path.join(wingetBase, entry);
        for (const sub of fs.readdirSync(binSub)) {
          const testPath = path.join(binSub, sub, 'bin');
          if (fs.existsSync(path.join(testPath, 'ffmpeg.exe'))) return testPath;
        }
      }
    }
  }

  return undefined;
}

/**
 * Forcefully kills a child process and its entire spawned subtree.
 * On Windows, calls taskkill /pid /T /F to kill ffmpeg/deno subprocesses.
 */
export function killProcessTree(proc: ChildProcess) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', proc.pid.toString(), '/T', '/F'], { windowsHide: true });
    } else {
      proc.kill('SIGKILL');
    }
  } catch {
    // Process already exited
  }
}

const YOUTUBE_FALLBACK_PLAYER_CLIENT = 'default,-tv_samsung,web_safari,android_vr';
const DOWNLOAD_DIR = path.join(os.tmpdir(), 'zeon-media-downloads');

/**
 * Resolves the Rust bgutil-pot PO-token binary and yt-dlp plugin directory when installed
 * (bundled in Docker; optional locally). Passed only on YouTube yt-dlp invocations.
 */
export function getYouTubePotArgs(): string[] {
  const potCandidates = [
    process.env.BGUTIL_POT_PATH,
    path.join(process.cwd(), 'bin', process.platform === 'win32' ? 'bgutil-pot.exe' : 'bgutil-pot'),
    '/usr/local/bin/bgutil-pot',
  ].filter((p): p is string => !!p);

  const potBin = potCandidates.find((p) => fs.existsSync(p));
  if (!potBin) return [];

  const args: string[] = [];
  const pluginDirCandidates = [
    process.env.YT_DLP_PLUGIN_DIR,
    '/etc/yt-dlp/plugins',
  ].filter((p): p is string => !!p);

  const pluginDir = pluginDirCandidates.find((p) => fs.existsSync(p));
  if (pluginDir) {
    args.push('--plugin-dirs', pluginDir);
  }

  args.push('--extractor-args', `youtubepot-bgutilcli:cli_path=${potBin}`);
  return args;
}

/**
 * Copies YT_DLP_COOKIES_FILE to a per-job writable temp path.
 * yt-dlp writes updated cookies back to --cookies on exit, which fails on read-only
 * secret mounts (e.g. Render's /etc/secrets/) and races across concurrent downloads.
 */
function prepareWritableCookiesFile(): { path?: string; cleanup: () => void } {
  const source = process.env.YT_DLP_COOKIES_FILE;
  if (!source || !fs.existsSync(source)) {
    return { cleanup: () => {} };
  }

  try {
    fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
    const tempPath = path.join(DOWNLOAD_DIR, `cookies-${crypto.randomUUID()}.txt`);
    // Write a fresh 0600 file rather than copyFileSync so read-only permissions from /etc/secrets/ are not inherited.
    fs.writeFileSync(tempPath, fs.readFileSync(source), { mode: 0o600 });
    return {
      path: tempPath,
      cleanup: () => {
        try {
          fs.rmSync(tempPath, { force: true });
        } catch {
          // Already deleted
        }
      },
    };
  } catch {
    return { path: source, cleanup: () => {} };
  }
}

/**
 * Identifies YouTube extraction errors that may recover when retried with an alternate player_client
 * (e.g. SABR-only responses, DRM-skipped TV formats, or blocked default client responses).
 */
export function isRetryableYouTubeClientError(stderr: string): boolean {
  const lower = stderr.toLowerCase();
  return (
    lower.includes('no video formats found') ||
    lower.includes('requested format is not available') ||
    lower.includes('failed to extract any player response') ||
    lower.includes('sabr') ||
    lower.includes('drm protected') ||
    lower.includes('http error 403') ||
    lower.includes('sign in to confirm')
  );
}

/**
 * Common base arguments for yt-dlp including JS runtime, EJS challenge scripts, and cookies.
 * Leaves YouTube's player_client to yt-dlp's own up-to-date defaults unless explicitly overridden.
 */
export function getBaseYtDlpArgs(cookiesPathOverride?: string): string[] {
  const args = [
    '--no-playlist',
    '--quiet',
    '--remote-components', 'ejs:github',
  ];

  const ffmpegDir = getFfmpegDir();
  if (ffmpegDir) {
    args.push('--ffmpeg-location', ffmpegDir);
  }

  // Local dev ships deno in ./bin; in Docker deno is on PATH and yt-dlp finds it automatically.
  const localDeno = path.join(process.cwd(), 'bin', process.platform === 'win32' ? 'deno.exe' : 'deno');
  if (fs.existsSync(localDeno)) {
    args.push('--js-runtimes', `deno:${localDeno}`);
  }

  // Datacenter IPs often hit YouTube's "confirm you're not a bot" wall; a cookies file is the documented fix.
  const cookiesFile = cookiesPathOverride ?? process.env.YT_DLP_COOKIES_FILE;
  if (cookiesFile && fs.existsSync(cookiesFile)) {
    args.push('--cookies', cookiesFile);
  }

  return args;
}

/**
 * Format duration in seconds to HH:MM:SS or MM:SS
 */
export function formatDuration(seconds?: number): string {
  if (!seconds || isNaN(seconds)) return '0:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/** Logs yt-dlp's full stderr (warnings included) server-side and returns only the user-facing ERROR line. */
function failureMessage(platform: string, stderr: string): string {
  const text = stderr.trim();
  if (text) console.error(`[yt-dlp] ${platform} failed:\n${text}`);
  const errorLines = text.split(/\r?\n/).filter((line) => line.startsWith('ERROR'));
  return errorLines.at(-1) || text;
}

function toSafeTitle(title: unknown): string {
  const clean = String(title || '')
    .replace(/[/\\?%*:|"<>\r\n]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return clean || 'zeon_media';
}

interface MediaInfoAttemptOutcome {
  result: MediaInfoResult;
  rawStderr: string;
  timedOut: boolean;
}

function runMediaInfoAttempt(
  url: string,
  platform: ReturnType<typeof detectPlatform>,
  timeoutMs: number,
  extraArgs: string[] = []
): Promise<MediaInfoAttemptOutcome> {
  const cookies = prepareWritableCookiesFile();
  const args = [
    '--dump-single-json',
    '--skip-download',
    ...getBaseYtDlpArgs(cookies.path),
    ...(platform.platform === 'youtube' ? getYouTubePotArgs() : []),
    ...getPlatformExtractorArgs(platform.platform, 'video'),
    ...extraArgs,
    '--',
    url,
  ];

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (outcome: MediaInfoAttemptOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cookies.cleanup();
      resolve(outcome);
    };

    const proc = spawn(/*turbopackIgnore: true*/ getYtDlpPath(), args, { windowsHide: true });

    const timer = setTimeout(() => {
      killProcessTree(proc);
      finish({
        result: {
          success: false,
          title: 'Unknown Media',
          platform: platform.displayName,
          error: 'Metadata extraction timed out. You can still download or enter clip timestamps manually.',
        },
        rawStderr: stderr.trim(),
        timedOut: true,
      });
    }, timeoutMs);

    proc.stdout?.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    proc.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    proc.on('close', (code) => {
      if (code !== 0 || !stdout.trim()) {
        const errorText = stderr.trim();
        if (isPrivacyOrLoginError(errorText, platform.displayName)) {
          finish({
            result: {
              success: false,
              status: 'PRIVATE-RESTRICTED',
              isPrivateRestricted: true,
              title: 'Private / Restricted Media',
              platform: platform.displayName,
              message: PRIVATE_MESSAGE,
              error: 'Private video detected',
            },
            rawStderr: errorText,
            timedOut: false,
          });
          return;
        }

        finish({
          result: {
            success: false,
            title: 'Unknown Media',
            platform: platform.displayName,
            error: failureMessage(platform.platform, errorText) || 'Failed to extract media information from this URL.',
          },
          rawStderr: errorText,
          timedOut: false,
        });
        return;
      }

      try {
        const data = JSON.parse(stdout);
        const duration = typeof data.duration === 'number' && data.duration > 0 ? Math.round(data.duration) : undefined;
        let thumbnail = data.thumbnail;
        if (!thumbnail && Array.isArray(data.thumbnails) && data.thumbnails.length > 0) {
          thumbnail = data.thumbnails[data.thumbnails.length - 1]?.url;
        }

        finish({
          result: {
            success: true,
            title: data.title || 'Untitled Media',
            duration,
            durationFormatted: formatDuration(duration),
            thumbnail,
            uploader: data.uploader || data.channel || data.creator || undefined,
            platform: platform.displayName || data.extractor_key || data.extractor || 'Unknown',
          },
          rawStderr: stderr.trim(),
          timedOut: false,
        });
      } catch (err: unknown) {
        finish({
          result: {
            success: false,
            title: 'Unknown Media',
            platform: platform.displayName,
            error: `Error parsing media response: ${err instanceof Error ? err.message : String(err)}`,
          },
          rawStderr: stderr.trim(),
          timedOut: false,
        });
      }
    });

    proc.on('error', (err) => {
      finish({
        result: {
          success: false,
          title: 'Unknown Media',
          platform: platform.displayName,
          error: `Could not launch media extractor engine: ${err.message}`,
        },
        rawStderr: stderr.trim(),
        timedOut: false,
      });
    });
  });
}

async function fetchMediaInfoViaYtDlp(
  url: string,
  detected: ReturnType<typeof detectPlatform>,
  timeoutMs: number
): Promise<MediaInfoResult> {
  const deadline = Date.now() + timeoutMs;
  const first = await runMediaInfoAttempt(url, detected, timeoutMs);

  const remainingMs = deadline - Date.now();
  if (
    !first.result.success &&
    !first.result.isPrivateRestricted &&
    !first.timedOut &&
    detected.platform === 'youtube' &&
    !process.env.YT_DLP_YOUTUBE_PLAYER_CLIENT &&
    remainingMs >= 5000 &&
    isRetryableYouTubeClientError(first.rawStderr)
  ) {
    const retry = await runMediaInfoAttempt(url, detected, remainingMs, [
      '--extractor-args',
      `youtube:player_client=${YOUTUBE_FALLBACK_PLAYER_CLIENT}`,
    ]);
    return retry.result;
  }

  return first.result;
}

/**
 * Metadata extraction with a hard timeout.
 * - TeraBox: isolated direct-player resolver.
 * - YouTube: dual-engine pipeline (Invidious API + hardened yt-dlp with bgutil-pot failover)
 *   so metadata works reliably even from datacenter IPs like Render.
 * - All other platforms: yt-dlp --dump-single-json --skip-download.
 */
export async function fetchMediaInfo(url: string, timeoutMs = 30000): Promise<MediaInfoResult> {
  const detected = detectPlatform(url);

  // Isolated TeraBox handler
  if (detected.platform === 'terabox') {
    return resolveTeraBox(url);
  }

  if (detected.platform === 'youtube') {
    const deadline = Date.now() + timeoutMs;
    const preferYtDlp = Boolean(process.env.YT_DLP_PROXY || process.env.YT_DLP_COOKIES_FILE);

    if (!preferYtDlp) {
      const invidiousResult = await fetchYouTubeInfoViaInvidious(url, Math.min(timeoutMs, 12000));
      if (invidiousResult.success || invidiousResult.isPrivateRestricted) {
        return invidiousResult;
      }
      const remainingMs = deadline - Date.now();
      if (remainingMs >= 4000) {
        return fetchMediaInfoViaYtDlp(url, detected, remainingMs);
      }
      return invidiousResult;
    }

    const ytDlpResult = await fetchMediaInfoViaYtDlp(url, detected, timeoutMs);
    if (ytDlpResult.success || ytDlpResult.isPrivateRestricted) {
      return ytDlpResult;
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs >= 4000) {
      const fallback = await fetchYouTubeInfoViaInvidious(url, remainingMs);
      if (fallback.success || fallback.isPrivateRestricted) {
        return fallback;
      }
    }
    return ytDlpResult;
  }

  return fetchMediaInfoViaYtDlp(url, detected, timeoutMs);
}

export interface StagedDownloadResult {
  filePath: string;
  filename: string;
  size: number;
  contentType: string;
  cleanup: () => void;
}

function runStageDownloadAttempt(
  url: string,
  detected: ReturnType<typeof detectPlatform>,
  mode: DownloadMode,
  trim: TrimTimeRange | null,
  extraArgs: string[],
  options?: { signal?: AbortSignal }
): Promise<StagedDownloadResult> {
  if (options?.signal?.aborted) {
    return Promise.reject(new Error('Download request was aborted.'));
  }

  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
  const jobId = crypto.randomUUID();
  const cookies = prepareWritableCookiesFile();

  const args: string[] = [
    ...getBaseYtDlpArgs(cookies.path),
    ...(detected.platform === 'youtube' ? getYouTubePotArgs() : []),
    '-o', path.join(DOWNLOAD_DIR, `${jobId}.%(ext)s`),
    '--print', 'after_move:%(.{title,filepath})j',
  ];

  if (trim) {
    args.push('--download-sections', `*${trim.startSeconds}-${trim.endSeconds}`, '--force-keyframes-at-cuts');
  }

  if (mode === 'audio') {
    args.push('-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0');
  } else {
    // TikTok & Douyin: prioritize watermark-free H.264 stream.
    const format =
      detected.platform === 'tiktok' || detected.platform === 'douyin'
        ? 'bv*[vcodec^=avc1]+ba/b[vcodec^=avc1]/bv*+ba/b'
        : 'bv*[vcodec^=avc][ext=mp4]+ba[ext=m4a]/bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b';
    args.push('-f', format, '--merge-output-format', 'mp4', '--postprocessor-args', 'ffmpeg:-movflags +faststart');
  }

  // Drop format/conversion flags already configured above
  const extraPlatformArgs = getPlatformExtractorArgs(detected.platform, mode).filter((arg, i, arr) => {
    const prev = arr[i - 1];
    if (arg === '-f' || prev === '-f' || arg === '-x') return false;
    if (arg === '--audio-format' || prev === '--audio-format') return false;
    if (arg === '--audio-quality' || prev === '--audio-quality') return false;
    if (arg === '--merge-output-format' || prev === '--merge-output-format') return false;
    return true;
  });
  args.push(...extraPlatformArgs, ...extraArgs, '--', url);

  const cleanup = () => {
    try {
      for (const f of fs.readdirSync(DOWNLOAD_DIR)) {
        if (f.startsWith(jobId)) fs.rmSync(path.join(DOWNLOAD_DIR, f), { force: true });
      }
    } catch {
      // Directory already gone
    }
  };

  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const proc = spawn(/*turbopackIgnore: true*/ getYtDlpPath(), args, { windowsHide: true });

    const onAbort = () => {
      killProcessTree(proc);
      cookies.cleanup();
      cleanup();
      reject(new Error('Download request was cancelled.'));
    };
    options?.signal?.addEventListener('abort', onAbort, { once: true });

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    proc.on('close', (code) => {
      options?.signal?.removeEventListener('abort', onAbort);
      cookies.cleanup();
      if (options?.signal?.aborted) return;

      if (code !== 0) {
        cleanup();
        const errorText = stderr.trim();
        if (isPrivacyOrLoginError(errorText, detected.displayName)) {
          reject(new Error(`PRIVATE-RESTRICTED: ${PRIVATE_MESSAGE}`));
          return;
        }
        const err = new Error(
          failureMessage(detected.platform, errorText) || `Download engine exited with code ${code}`
        ) as Error & { rawStderr?: string };
        err.rawStderr = errorText;
        reject(err);
        return;
      }

      try {
        const lastLine = stdout.trim().split(/\r?\n/).pop() || '{}';
        const printed = JSON.parse(lastLine) as { title?: string; filepath?: string };
        const filePath = printed.filepath;
        if (!filePath || !fs.existsSync(filePath)) {
          cleanup();
          reject(new Error('Downloaded file was not found in temporary cache.'));
          return;
        }

        const ext = path.extname(filePath).toLowerCase().replace('.', '') || (mode === 'audio' ? 'mp3' : 'mp4');
        const title = toSafeTitle(printed.title);
        const filename = trim
          ? `${title}_clip_${formatSecondsForFilename(trim.startSeconds)}-${formatSecondsForFilename(trim.endSeconds)}.${ext}`
          : `${title}.${ext}`;

        resolve({
          filePath,
          filename,
          size: fs.statSync(filePath).size,
          contentType: ext === 'mp3' ? 'audio/mpeg' : 'video/mp4',
          cleanup,
        });
      } catch (err) {
        cleanup();
        reject(err);
      }
    });

    proc.on('error', (err) => {
      options?.signal?.removeEventListener('abort', onAbort);
      cookies.cleanup();
      cleanup();
      reject(new Error(`Failed to start download process: ${err.message}`));
    });
  });
}

async function stageDownloadViaYtDlp(
  url: string,
  detected: ReturnType<typeof detectPlatform>,
  mode: DownloadMode,
  trim: TrimTimeRange | null,
  options?: { signal?: AbortSignal }
): Promise<StagedDownloadResult> {
  try {
    return await runStageDownloadAttempt(url, detected, mode, trim, [], options);
  } catch (err: unknown) {
    const rawStderr = (err as { rawStderr?: string })?.rawStderr || (err instanceof Error ? err.message : '');
    const isPrivate = err instanceof Error && err.message.startsWith('PRIVATE-RESTRICTED');
    if (
      !options?.signal?.aborted &&
      !isPrivate &&
      detected.platform === 'youtube' &&
      !process.env.YT_DLP_YOUTUBE_PLAYER_CLIENT &&
      isRetryableYouTubeClientError(rawStderr)
    ) {
      return runStageDownloadAttempt(
        url,
        detected,
        mode,
        trim,
        ['--extractor-args', `youtube:player_client=${YOUTUBE_FALLBACK_PLAYER_CLIENT}`],
        options
      );
    }
    throw err;
  }
}

/**
 * Downloads media to an ephemeral file:
 * - YouTube: dual-engine pipeline (Invidious API + FFmpeg mux/trim/MP3 with automatic ?local=true
 *   proxy failover, plus hardened yt-dlp + bgutil-pot failover) so downloads work on datacenter IPs.
 * - Other platforms: single yt-dlp run with H.264+AAC MP4 / MP3 extraction and optional trimming.
 * Partial files are always removed on failure or abort.
 */
async function stageDownload(
  url: string,
  mode: DownloadMode,
  trim: TrimTimeRange | null,
  options?: { signal?: AbortSignal }
): Promise<StagedDownloadResult> {
  if (options?.signal?.aborted) {
    throw new Error('Download request was aborted.');
  }

  const detected = detectPlatform(url);
  if (detected.platform === 'terabox') {
    throw new Error('TeraBox links require direct browser session tokens. Please use the Direct Web Player card.');
  }

  if (detected.platform === 'youtube') {
    const preferYtDlp = Boolean(process.env.YT_DLP_PROXY || process.env.YT_DLP_COOKIES_FILE);

    if (!preferYtDlp) {
      try {
        return await stageYouTubeDownloadViaInvidious(url, mode, trim, options);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (options?.signal?.aborted || msg.startsWith('PRIVATE-RESTRICTED')) {
          throw err;
        }
        console.warn(`[youtube] Invidious+FFmpeg failed, falling back to yt-dlp: ${msg}`);
        return stageDownloadViaYtDlp(url, detected, mode, trim, options);
      }
    }

    try {
      return await stageDownloadViaYtDlp(url, detected, mode, trim, options);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (options?.signal?.aborted || msg.startsWith('PRIVATE-RESTRICTED')) {
        throw err;
      }
      console.warn(`[youtube] yt-dlp failed, falling back to Invidious+FFmpeg: ${msg}`);
      return stageYouTubeDownloadViaInvidious(url, mode, trim, options);
    }
  }

  return stageDownloadViaYtDlp(url, detected, mode, trim, options);
}

/** Full media download (no trimming). */
export function stageMediaDownload(
  url: string,
  mode: DownloadMode,
  options?: { signal?: AbortSignal }
): Promise<StagedDownloadResult> {
  return stageDownload(url, mode, null, options);
}

/** Downloads only the requested time range slice. */
export async function stageTrimmedMediaDownload(
  url: string,
  mode: DownloadMode,
  trim: TrimTimeRange,
  options?: { signal?: AbortSignal }
): Promise<StagedDownloadResult> {
  if (
    typeof trim.startSeconds !== 'number' ||
    typeof trim.endSeconds !== 'number' ||
    isNaN(trim.startSeconds) ||
    isNaN(trim.endSeconds) ||
    trim.startSeconds < 0 ||
    trim.endSeconds - trim.startSeconds < 1
  ) {
    throw new Error('Invalid trim range: start time must be >= 0 and end time must be at least 1 second after start.');
  }
  return stageDownload(url, mode, trim, options);
}
