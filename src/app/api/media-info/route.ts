import { NextRequest, NextResponse } from 'next/server';
import { fetchMediaInfo } from '@/modules/public-downloader/server/executor';
import { isValidMediaUrl, detectPlatform } from '@/modules/public-downloader/platform-registry';

export async function GET(req: NextRequest) {
  const url = new URL(req.url).searchParams.get('url')?.trim();

  if (!url || !isValidMediaUrl(url)) {
    return NextResponse.json(
      {
        success: false,
        title: 'Unknown Media',
        error: 'Please enter a valid public media URL from any supported platform.',
        platform: url ? detectPlatform(url).displayName : 'Unknown',
      },
      { status: 400 }
    );
  }

  // fetchMediaInfo never throws: failures (including private media) come back as { success: false }.
  return NextResponse.json(await fetchMediaInfo(url));
}
