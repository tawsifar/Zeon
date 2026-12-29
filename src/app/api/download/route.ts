import { NextRequest } from 'next/server';
import fs from 'fs';
import { Readable } from 'stream';
import { stageMediaDownload, stageTrimmedMediaDownload, StagedDownloadResult } from '@/modules/public-downloader/server/executor';
import { stageYouTubeFromResolvedStreams } from '@/modules/public-downloader/server/youtube-downloader';
import { isAllowedYouTubeStreamUrl, SelectedYouTubeStreams } from '@/modules/public-downloader/youtube-client';
import { DownloadMode } from '@/modules/public-downloader/types';
import { parseTimestampToSeconds } from '@/modules/public-downloader/time';
import { detectPlatform, isValidMediaUrl } from '@/modules/public-downloader/platform-registry';
import { isPrivacyOrLoginError } from '@/modules/public-downloader/privacy-detector';

// Each download runs yt-dlp + ffmpeg; cap parallel jobs so a burst can't exhaust a small instance.
const MAX_CONCURRENT_DOWNLOADS = Number(process.env.MAX_CONCURRENT_DOWNLOADS) || 3;
let activeDownloads = 0;

function jsonError(error: string, status: number) {
  return Response.json({ error }, { status });
}

interface ResolvedStreamsPayload {
  title?: string;
  kind?: 'mux' | 'single' | 'audio';
  videoUrl?: string;
  audioUrl?: string;
  videoNeedsTranscode?: boolean;
  audioNeedsTranscode?: boolean;
}

function parseValidatedResolvedStreams(payload?: ResolvedStreamsPayload | null): { title?: string; selected: SelectedYouTubeStreams } | null {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.kind !== 'mux' && payload.kind !== 'single' && payload.kind !== 'audio') return null;

  const videoUrl = typeof payload.videoUrl === 'string' ? payload.videoUrl : undefined;
  const audioUrl = typeof payload.audioUrl === 'string' ? payload.audioUrl : undefined;
  if (videoUrl && !isAllowedYouTubeStreamUrl(videoUrl)) return null;
  if (audioUrl && !isAllowedYouTubeStreamUrl(audioUrl)) return null;

  if (payload.kind === 'mux' && (!videoUrl || !audioUrl)) return null;
  if (payload.kind === 'single' && !videoUrl) return null;
  if (payload.kind === 'audio' && !audioUrl) return null;

  return {
    title: typeof payload.title === 'string' ? payload.title : undefined,
    selected: {
      kind: payload.kind,
      videoUrl,
      audioUrl,
      videoNeedsTranscode: Boolean(payload.videoNeedsTranscode),
      audioNeedsTranscode: Boolean(payload.audioNeedsTranscode),
    },
  };
}

async function handleDownload(params: {
  url?: string;
  mode: DownloadMode;
  startTimeParam?: string | null;
  endTimeParam?: string | null;
  resolvedStreams?: ResolvedStreamsPayload | null;
  signal: AbortSignal;
}) {
  const { mode, startTimeParam, endTimeParam, resolvedStreams, signal } = params;
  const url = params.url?.trim();

  if (!url || !isValidMediaUrl(url)) {
    return jsonError('Please provide a valid public media URL.', 400);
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
    if (endSec <= startSec) {
      return jsonError('endTime must be greater than startTime.', 400);
    }
    if (endSec - startSec < 1) {
      return jsonError('Minimum clip length is 1 second.', 400);
    }
    trim = { startSeconds: startSec, endSeconds: endSec };
  }

  if (activeDownloads >= MAX_CONCURRENT_DOWNLOADS) {
    return jsonError('Server is busy with other downloads. Please try again in a minute.', 429);
  }

  activeDownloads++;
  let staged: StagedDownloadResult | null = null;

  try {
    const detected = detectPlatform(url);
    const validatedResolved =
      detected.platform === 'youtube' ? parseValidatedResolvedStreams(resolvedStreams) : null;

    if (validatedResolved) {
      try {
        staged = await stageYouTubeFromResolvedStreams(validatedResolved, mode, trim, { signal });
      } catch (resolvedErr) {
        if (signal.aborted) throw resolvedErr;
        console.warn(
          '[youtube-resolved] FFmpeg staging of client-resolved streams failed, falling back to server pipeline:',
          resolvedErr instanceof Error ? resolvedErr.message : String(resolvedErr)
        );
      }
    }

    if (!staged) {
      staged = trim
        ? await stageTrimmedMediaDownload(url, mode, trim, { signal })
        : await stageMediaDownload(url, mode, { signal });
    }

    const done = staged.cleanup;
    const nodeStream = fs.createReadStream(staged.filePath);
    // Delete the temp file once the stream finishes, errors, or the client disconnects.
    nodeStream.once('close', done);

    const safeAscii = staged.filename.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
    return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
      headers: {
        'Content-Type': staged.contentType,
        'Content-Length': staged.size.toString(),
        'X-File-Size': staged.size.toString(), // Next.js drops Content-Length on streamed bodies
        'Content-Disposition': `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(staged.filename)}`,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    });
  } catch (err: unknown) {
    staged?.cleanup();
    const errMessage = err instanceof Error ? err.message : 'Media download failed';
    const detected = detectPlatform(url);

    if (errMessage.startsWith('PRIVATE-RESTRICTED') || isPrivacyOrLoginError(errMessage, detected.displayName)) {
      return Response.json(
        {
          status: 'PRIVATE-RESTRICTED',
          isPrivateRestricted: true,
          platform: detected.displayName,
          message: 'This video is private or inside a restricted group and cannot be downloaded directly by the server.',
        },
        { status: 403 }
      );
    }

    return jsonError(errMessage, 500);
  } finally {
    activeDownloads--;
  }
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  return handleDownload({
    url: searchParams.get('url') ?? undefined,
    mode: searchParams.get('mode') === 'audio' ? 'audio' : 'video',
    startTimeParam: searchParams.get('startTime'),
    endTimeParam: searchParams.get('endTime'),
    signal: req.signal,
  });
}

export async function POST(req: NextRequest) {
  let body: {
    url?: string;
    mode?: string;
    startTime?: string | null;
    endTime?: string | null;
    resolvedStreams?: ResolvedStreamsPayload | null;
  };
  try {
    body = await req.json();
  } catch {
    return jsonError('Invalid JSON request body.', 400);
  }

  return handleDownload({
    url: body.url,
    mode: body.mode === 'audio' ? 'audio' : 'video',
    startTimeParam: body.startTime,
    endTimeParam: body.endTime,
    resolvedStreams: body.resolvedStreams,
    signal: req.signal,
  });
}
