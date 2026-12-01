import { NextRequest } from 'next/server';
import fs from 'fs';
import { Readable } from 'stream';
import { stageMediaDownload, stageTrimmedMediaDownload, StagedDownloadResult } from '@/modules/public-downloader/server/executor';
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

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const url = searchParams.get('url')?.trim();
  const mode: DownloadMode = searchParams.get('mode') === 'audio' ? 'audio' : 'video';
  const startTimeParam = searchParams.get('startTime');
  const endTimeParam = searchParams.get('endTime');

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
    staged = trim
      ? await stageTrimmedMediaDownload(url, mode, trim, { signal: req.signal })
      : await stageMediaDownload(url, mode, { signal: req.signal });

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
