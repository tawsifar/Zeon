import { NextRequest } from 'next/server';
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { getFfmpegDir, killProcessTree } from '@/modules/public-downloader/server/executor';
import { parseTimestampToSeconds, formatSecondsForFilename } from '@/modules/public-downloader/time';
import { DownloadMode } from '@/modules/public-downloader/types';

const DOWNLOAD_DIR = path.join(os.tmpdir(), 'zeon-media-downloads');
const MAX_CONCURRENT_MUX = Number(process.env.MAX_CONCURRENT_DOWNLOADS) || 3;
const MAX_MUX_BYTES = 250 * 1024 * 1024; // 250 MB safety cap for small container instances
let activeMuxJobs = 0;

function jsonError(error: string, status: number) {
  return Response.json({ error }, { status });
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

async function writeBlobToTempFile(file: File, destPath: string): Promise<void> {
  const webStream = file.stream() as unknown as Parameters<typeof Readable.fromWeb>[0];
  await pipeline(Readable.fromWeb(webStream), fs.createWriteStream(destPath));
}

function runLocalFfmpeg(
  args: string[],
  outPath: string,
  signal: AbortSignal
): Promise<void> {
  if (signal.aborted) {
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
      signal.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve();
    };

    const onAbort = () => {
      killProcessTree(proc);
      finish(new Error('Download request was cancelled.'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      killProcessTree(proc);
      finish(new Error('Media processing timed out.'));
    }, 120_000);

    proc.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    proc.on('close', (code) => {
      if (signal.aborted) return;
      if (code !== 0) {
        const lastLine = stderr.trim().split(/\r?\n/).pop() || `ffmpeg exited with code ${code}`;
        finish(new Error(lastLine));
        return;
      }
      if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
        finish(new Error('FFmpeg produced an empty output file.'));
        return;
      }
      finish();
    });

    proc.on('error', (err) => {
      finish(new Error(`Failed to launch ffmpeg: ${err.message}`));
    });
  });
}

/**
 * Local-only FFmpeg muxing, MP3 transcoding, and precision trimming for browser-fetched
 * YouTube video/audio tracks. Makes zero outbound network calls, so it works reliably on
 * datacenter hosts (such as Render) where YouTube/GoogleVideo IPs are blocked.
 */
export async function POST(req: NextRequest) {
  if (activeMuxJobs >= MAX_CONCURRENT_MUX) {
    return jsonError('Server is busy with other downloads. Please try again in a minute.', 429);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return jsonError('Invalid multipart upload payload.', 400);
  }

  const mode: DownloadMode = form.get('mode') === 'audio' ? 'audio' : 'video';
  const rawTitle = form.get('title');
  const startTimeParam = typeof form.get('startTime') === 'string' ? (form.get('startTime') as string) : null;
  const endTimeParam = typeof form.get('endTime') === 'string' ? (form.get('endTime') as string) : null;
  const videoNeedsTranscode = form.get('videoNeedsTranscode') === '1';
  const audioNeedsTranscode = form.get('audioNeedsTranscode') === '1';

  const videoEntry = form.get('video');
  const audioEntry = form.get('audio');
  const videoFile = videoEntry instanceof File && videoEntry.size > 0 ? videoEntry : null;
  const audioFile = audioEntry instanceof File && audioEntry.size > 0 ? audioEntry : null;

  if (mode === 'audio' && !audioFile && !videoFile) {
    return jsonError('Audio track is required for MP3 conversion.', 400);
  }
  if (mode === 'video' && !videoFile) {
    return jsonError('Video track is required for MP4 muxing.', 400);
  }

  const totalInputBytes = (videoFile?.size ?? 0) + (audioFile?.size ?? 0);
  if (totalInputBytes > MAX_MUX_BYTES) {
    return jsonError('Media tracks exceed the 250 MB processing limit.', 413);
  }

  const hasStart = !!startTimeParam?.trim();
  const hasEnd = !!endTimeParam?.trim();
  let trim: { startSeconds: number; endSeconds: number } | null = null;

  if (hasStart || hasEnd) {
    if (!hasStart || !hasEnd) {
      return jsonError('Both startTime and endTime parameters are required for clipped downloads.', 400);
    }
    const startSec = parseTimestampToSeconds(startTimeParam);
    const endSec = parseTimestampToSeconds(endTimeParam);
    if (startSec === null || endSec === null) {
      return jsonError('Invalid timestamp format. Use MM:SS, HH:MM:SS, or numeric seconds.', 400);
    }
    if (endSec <= startSec || endSec - startSec < 1) {
      return jsonError('endTime must be at least 1 second greater than startTime.', 400);
    }
    trim = { startSeconds: startSec, endSeconds: endSec };
  }

  activeMuxJobs++;
  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
  const jobId = crypto.randomUUID();
  const ext = mode === 'audio' ? 'mp3' : 'mp4';
  const inVideoPath = path.join(DOWNLOAD_DIR, `${jobId}-in-vid.bin`);
  const inAudioPath = path.join(DOWNLOAD_DIR, `${jobId}-in-aud.bin`);
  const outPath = path.join(DOWNLOAD_DIR, `${jobId}-out.${ext}`);

  const cleanupInputs = () => {
    for (const p of [inVideoPath, inAudioPath]) {
      try {
        fs.rmSync(p, { force: true });
      } catch {
        // Already gone
      }
    }
  };
  const cleanupAll = () => {
    cleanupInputs();
    try {
      fs.rmSync(outPath, { force: true });
    } catch {
      // Already gone
    }
  };

  try {
    const started = Date.now();
    await Promise.all([
      videoFile ? writeBlobToTempFile(videoFile, inVideoPath) : Promise.resolve(),
      audioFile ? writeBlobToTempFile(audioFile, inAudioPath) : Promise.resolve(),
    ]);

    const ffmpegArgs: string[] = ['-y', '-loglevel', 'error'];
    const trimInputArgs = trim
      ? ['-ss', trim.startSeconds.toString(), '-t', Math.max(1, trim.endSeconds - trim.startSeconds).toString()]
      : [];

    if (mode === 'audio') {
      const sourcePath = audioFile ? inAudioPath : inVideoPath;
      ffmpegArgs.push(...trimInputArgs, '-i', sourcePath, '-vn', '-c:a', 'libmp3lame', '-q:a', '0', outPath);
    } else if (videoFile && audioFile) {
      ffmpegArgs.push(
        ...trimInputArgs, '-i', inVideoPath,
        ...trimInputArgs, '-i', inAudioPath,
        '-map', '0:v:0',
        '-map', '1:a:0'
      );
      if (trim || videoNeedsTranscode) {
        ffmpegArgs.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23');
      } else {
        ffmpegArgs.push('-c:v', 'copy');
      }
      if (trim || audioNeedsTranscode) {
        ffmpegArgs.push('-c:a', 'aac', '-b:a', '128k');
      } else {
        ffmpegArgs.push('-c:a', 'copy');
      }
      ffmpegArgs.push('-movflags', '+faststart', '-shortest', outPath);
    } else {
      // Single progressive video+audio file
      ffmpegArgs.push(...trimInputArgs, '-i', inVideoPath);
      if (trim || videoNeedsTranscode) {
        ffmpegArgs.push(
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
          '-c:a', 'aac', '-b:a', '128k'
        );
      } else {
        ffmpegArgs.push('-c', 'copy');
      }
      ffmpegArgs.push('-movflags', '+faststart', outPath);
    }

    await runLocalFfmpeg(ffmpegArgs, outPath, req.signal);
    cleanupInputs();

    const size = fs.statSync(outPath).size;
    const safeTitle = toSafeTitle(rawTitle);
    const filename = trim
      ? `${safeTitle}_clip_${formatSecondsForFilename(trim.startSeconds)}-${formatSecondsForFilename(trim.endSeconds)}.${ext}`
      : `${safeTitle}.${ext}`;
    const safeAscii = filename.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');

    console.info(`[youtube-mux] ok (${mode}, trim=${!!trim}, in=${totalInputBytes}B, out=${size}B, ${Date.now() - started}ms)`);

    const nodeStream = fs.createReadStream(outPath);
    nodeStream.once('close', cleanupAll);

    return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
      headers: {
        'Content-Type': ext === 'mp3' ? 'audio/mpeg' : 'video/mp4',
        'Content-Length': size.toString(),
        'X-File-Size': size.toString(),
        'Content-Disposition': `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    });
  } catch (err: unknown) {
    cleanupAll();
    const message = err instanceof Error ? err.message : 'YouTube media processing failed';
    console.error('[youtube-mux] failed:', message);
    return jsonError(message, 500);
  } finally {
    activeMuxJobs--;
  }
}
