import { detectPlatform, isValidMediaUrl, getPlatformExtractorArgs } from '../platform-registry';
import { getBaseYtDlpArgs, isRetryableYouTubeClientError } from '../server/executor';
import { extractYouTubeVideoId, isAllowedYouTubeStreamUrl, selectYouTubeStreams } from '../server/youtube-downloader';
import { buildRangedTrackUrl } from '../youtube-client';
import { isTeraBoxUrl, extractTeraBoxKey, getTeraBoxFallback, resolveTeraBox } from '../terabox-adapter';

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runTests() {
  console.log('🧪 Starting Platform Registry & TeraBox Unit Tests...\n');

  // 1. YouTube & Short Links
  console.log('1. Testing YouTube URL detection...');
  assert(detectPlatform('https://www.youtube.com/watch?v=dQw4w9WgXcQ').platform === 'youtube', 'YouTube standard watch URL');
  assert(detectPlatform('https://youtu.be/dQw4w9WgXcQ').platform === 'youtube', 'YouTube youtu.be short URL');
  assert(detectPlatform('https://m.youtube.com/shorts/abc123XYZ').platform === 'youtube', 'YouTube Shorts URL');
  assert(detectPlatform('https://music.youtube.com/watch?v=dQw4w9WgXcQ').platform === 'youtube', 'YouTube Music URL');
  assert(detectPlatform('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ').platform === 'youtube', 'YouTube nocookie embed URL');
  assert(detectPlatform('https://www.youtube.com/live/dQw4w9WgXcQ').platform === 'youtube', 'YouTube Live URL');

  // 2. TikTok & Douyin
  console.log('2. Testing TikTok & Douyin URL detection...');
  assert(detectPlatform('https://www.tiktok.com/@creator/video/7123456789012345678').platform === 'tiktok', 'TikTok web URL');
  assert(detectPlatform('https://vm.tiktok.com/ZM8vXYZ12/').platform === 'tiktok', 'TikTok vm.tiktok.com short URL');
  assert(detectPlatform('https://vt.tiktok.com/ZS8vXYZ12/').platform === 'tiktok', 'TikTok vt.tiktok.com short URL');
  assert(detectPlatform('https://v.douyin.com/iJabc12/').platform === 'douyin', 'Douyin v.douyin.com short URL');

  // 3. Reddit & Redd.it
  console.log('3. Testing Reddit URL detection...');
  assert(detectPlatform('https://www.reddit.com/r/gaming/comments/18xyz/cool_video/').platform === 'reddit', 'Reddit post URL');
  assert(detectPlatform('https://redd.it/18xyz').platform === 'reddit', 'Reddit redd.it short URL');
  assert(detectPlatform('https://v.redd.it/abc123xyz').platform === 'reddit', 'Reddit v.redd.it direct video URL');

  // 4. X (Twitter) & Threads
  console.log('4. Testing X (Twitter) & Threads URL detection...');
  assert(detectPlatform('https://x.com/jack/status/20').platform === 'twitter', 'x.com status URL');
  assert(detectPlatform('https://twitter.com/jack/status/20').platform === 'twitter', 'twitter.com status URL');
  assert(detectPlatform('https://t.co/abcXYZ123').platform === 'twitter', 't.co short URL');
  assert(detectPlatform('https://www.threads.net/@zuck/post/Cx12345').platform === 'threads', 'threads.net post URL');

  // 5. Pinterest & Short Links
  console.log('5. Testing Pinterest URL detection...');
  assert(detectPlatform('https://www.pinterest.com/pin/123456789012345678/').platform === 'pinterest', 'pinterest.com pin URL');
  assert(detectPlatform('https://pin.it/7XYZ123').platform === 'pinterest', 'pin.it short URL');

  // 6. Bilibili & Dailymotion
  console.log('6. Testing Bilibili & Dailymotion URL detection...');
  assert(detectPlatform('https://www.bilibili.com/video/BV1xx411c7mD').platform === 'bilibili', 'bilibili.com video URL');
  assert(detectPlatform('https://b23.tv/xyz789').platform === 'bilibili', 'b23.tv short URL');
  assert(detectPlatform('https://www.dailymotion.com/video/x8xyz12').platform === 'dailymotion', 'dailymotion.com video URL');
  assert(detectPlatform('https://dai.ly/x8xyz12').platform === 'dailymotion', 'dai.ly short URL');

  // 7. Twitch, Kick & Vimeo
  console.log('7. Testing Twitch, Kick & Vimeo URL detection...');
  assert(detectPlatform('https://clips.twitch.tv/GloriousFunnyMom').platform === 'twitch', 'clips.twitch.tv URL');
  assert(detectPlatform('https://www.twitch.tv/shroud/clip/AwesomeClip').platform === 'twitch', 'twitch.tv clip URL');
  assert(detectPlatform('https://kick.com/video/123456').platform === 'kick', 'kick.com video URL');
  assert(detectPlatform('https://vimeo.com/76979871').platform === 'vimeo', 'vimeo.com URL');

  // 8. SoundCloud & Bandcamp (Audio-First)
  console.log('8. Testing SoundCloud & Bandcamp URL detection...');
  const soundcloudInfo = detectPlatform('https://soundcloud.com/user/track-slug');
  assert(soundcloudInfo.platform === 'soundcloud', 'soundcloud.com URL');
  assert(soundcloudInfo.isAudioFirst === true, 'SoundCloud flagged as isAudioFirst');
  assert(detectPlatform('https://on.soundcloud.com/abc123XYZ').platform === 'soundcloud', 'on.soundcloud.com short URL');

  const bandcampInfo = detectPlatform('https://artist.bandcamp.com/track/great-song');
  assert(bandcampInfo.platform === 'bandcamp', 'bandcamp.com URL');
  assert(bandcampInfo.isAudioFirst === true, 'Bandcamp flagged as isAudioFirst');

  // 9. TeraBox Cloud Share & Mirrors
  console.log('9. Testing TeraBox URL detection & Adapter...');
  const teraInfo = detectPlatform('https://www.terabox.com/s/1abcXYZ123');
  assert(teraInfo.platform === 'terabox', 'terabox.com URL');
  assert(teraInfo.isCloudShare === true, 'TeraBox flagged as isCloudShare');
  assert(detectPlatform('https://1024tera.com/s/1abcXYZ123').platform === 'terabox', '1024tera.com mirror URL');
  assert(detectPlatform('https://teraboxapp.com/s/1abcXYZ123').platform === 'terabox', 'teraboxapp.com mirror URL');
  assert(detectPlatform('https://freeterabox.com/wap/share/filelist?surl=abcXYZ123').platform === 'terabox', 'freeterabox.com mirror URL');

  assert(isTeraBoxUrl('https://1024tera.com/s/1xyz') === true, 'isTeraBoxUrl helper');
  assert(extractTeraBoxKey('https://www.terabox.com/s/1abcXYZ123') === '1abcXYZ123', 'extractTeraBoxKey from path');
  assert(extractTeraBoxKey('https://terabox.app/sharing/link?surl=abcXYZ999') === 'abcXYZ999', 'extractTeraBoxKey from query');

  const fallback = getTeraBoxFallback('https://www.terabox.com/s/1abcXYZ123');
  assert(fallback.embedUrl.includes('sharing/embed?surl=1abcXYZ123'), 'Fallback embed URL generated');
  assert(fallback.wapUrl.includes('wap/share/filelist?surl=1abcXYZ123'), 'Fallback WAP URL generated');

  const resolved = await resolveTeraBox('https://www.terabox.com/s/1abcXYZ123');
  assert(resolved.success === true, 'resolveTeraBox returns success');
  assert(resolved.teraBoxFallback !== undefined, 'resolveTeraBox returns fallback data');

  // 10. Existing Platforms (Non-Regression)
  console.log('10. Testing Existing Platforms (Instagram, Facebook, LinkedIn)...');
  assert(detectPlatform('https://www.instagram.com/reel/C12345/').platform === 'instagram', 'Instagram Reel');
  assert(detectPlatform('https://www.facebook.com/watch/?v=123456').platform === 'facebook', 'Facebook Watch');
  assert(detectPlatform('https://fb.watch/xyz123/').platform === 'facebook', 'Facebook fb.watch');
  assert(detectPlatform('https://www.linkedin.com/posts/xyz_video-activity-123').platform === 'linkedin', 'LinkedIn Post');

  // 11. Extractor Flags Isolation
  console.log('11. Testing Platform Extractor Arguments...');
  const bilibiliArgs = getPlatformExtractorArgs('bilibili', 'video');
  assert(bilibiliArgs.includes('Referer:https://www.bilibili.com/'), 'Bilibili includes Referer header');
  assert(bilibiliArgs.some(a => a.includes('User-Agent')), 'Bilibili includes desktop User-Agent');

  const vimeoArgs = getPlatformExtractorArgs('vimeo', 'video');
  assert(vimeoArgs.includes('Referer:https://vimeo.com/'), 'Vimeo includes Referer header');

  const tiktokArgs = getPlatformExtractorArgs('tiktok', 'video');
  assert(tiktokArgs.includes('bv*[vcodec^=avc1]+ba/b[vcodec^=avc1]/bv*+ba/b'), 'TikTok prioritizes watermark-free stream');

  const scArgs = getPlatformExtractorArgs('soundcloud', 'audio');
  assert(scArgs.includes('-x') && scArgs.includes('mp3'), 'SoundCloud extractor forces MP3 audio');

  // YouTube base args must not hardcode broken android,web player_client override
  const baseArgs = getBaseYtDlpArgs();
  assert(!baseArgs.some((a) => a.includes('player_client=android,web')), 'Base args must not hardcode broken android,web player_client');
  assert(baseArgs.includes('--remote-components') && baseArgs.includes('ejs:github'), 'Base args enable remote EJS components');

  // Optional YT_DLP_YOUTUBE_PLAYER_CLIENT override
  const prevClientEnv = process.env.YT_DLP_YOUTUBE_PLAYER_CLIENT;
  delete process.env.YT_DLP_YOUTUBE_PLAYER_CLIENT;
  assert(!getPlatformExtractorArgs('youtube', 'video').includes('--extractor-args'), 'YouTube defaults omit player_client override');
  process.env.YT_DLP_YOUTUBE_PLAYER_CLIENT = 'default,-tv_samsung';
  const ytOverrideArgs = getPlatformExtractorArgs('youtube', 'video');
  assert(
    ytOverrideArgs.includes('--extractor-args') && ytOverrideArgs.includes('youtube:player_client=default,-tv_samsung'),
    'YouTube applies YT_DLP_YOUTUBE_PLAYER_CLIENT when configured'
  );
  if (prevClientEnv === undefined) delete process.env.YT_DLP_YOUTUBE_PLAYER_CLIENT;
  else process.env.YT_DLP_YOUTUBE_PLAYER_CLIENT = prevClientEnv;

  // Retryable YouTube client error classification
  assert(isRetryableYouTubeClientError('ERROR: [youtube] id: No video formats found!'), 'No video formats found is retryable');
  assert(isRetryableYouTubeClientError('ERROR: [youtube] id: Failed to extract any player response'), 'Player response failure is retryable');
  assert(isRetryableYouTubeClientError('WARNING: YouTube is forcing SABR streaming'), 'SABR warning is retryable');
  assert(isRetryableYouTubeClientError('WARNING: Formats skipped as they are DRM protected'), 'DRM warning is retryable');
  assert(!isRetryableYouTubeClientError('ERROR: [youtube] id: Video unavailable'), 'Video unavailable is not retryable');
  assert(!isRetryableYouTubeClientError('ERROR: [youtube] id: Private video'), 'Private video is not retryable');

  // Rebuilt YouTube video ID extraction & stream selection
  assert(extractYouTubeVideoId('https://www.youtube.com/watch?v=jNQXAC9IVRw') === 'jNQXAC9IVRw', 'Extract ID from watch URL');
  assert(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=42') === 'dQw4w9WgXcQ', 'Extract ID from youtu.be URL');
  assert(extractYouTubeVideoId('https://m.youtube.com/shorts/aqz-KE-bpKQ') === 'aqz-KE-bpKQ', 'Extract ID from Shorts URL');
  assert(extractYouTubeVideoId('https://music.youtube.com/watch?v=dQw4w9WgXcQ') === 'dQw4w9WgXcQ', 'Extract ID from YouTube Music URL');
  assert(extractYouTubeVideoId('https://www.youtube-nocookie.com/embed/jNQXAC9IVRw') === 'jNQXAC9IVRw', 'Extract ID from nocookie embed URL');
  assert(extractYouTubeVideoId('https://www.youtube.com/live/jNQXAC9IVRw') === 'jNQXAC9IVRw', 'Extract ID from live URL');
  assert(extractYouTubeVideoId('https://vimeo.com/76979871') === null, 'Non-YouTube URL returns null video ID');

  const sampleAdaptive = [
    { itag: '136', url: 'https://cdn.example/720.mp4', type: 'video/mp4; codecs="avc1.4D401F"', qualityLabel: '720p', bitrate: '1058310', clen: '1234567' },
    { itag: '137', url: 'https://cdn.example/1080.mp4', type: 'video/mp4; codecs="avc1.640028"', qualityLabel: '1080p', bitrate: '4334157', clen: '8844221' },
    { itag: '401', url: 'https://cdn.example/2160.mp4', type: 'video/mp4; codecs="av01.0.12M.08"', qualityLabel: '2160p', bitrate: '17400774', clen: '35000000' },
    { itag: '139', url: 'https://cdn.example/49k.m4a', type: 'audio/mp4; codecs="mp4a.40.5"', bitrate: '50152', clen: '120000' },
    { itag: '140', url: 'https://cdn.example/128k.m4a', type: 'audio/mp4; codecs="mp4a.40.2"', bitrate: '130677', clen: '309288' },
    { itag: '251', url: 'https://cdn.example/opus.webm', type: 'audio/webm; codecs="opus"', bitrate: '136544', clen: '320000' },
  ];
  const videoSel = selectYouTubeStreams(sampleAdaptive, [], 'video');
  assert(videoSel?.kind === 'mux' && videoSel.videoUrl === 'https://cdn.example/1080.mp4' && videoSel.audioUrl === 'https://cdn.example/128k.m4a', 'Video selector picks 1080p H.264 + highest AAC M4A');
  assert(videoSel?.videoBytes === 8844221 && videoSel?.audioBytes === 309288, 'Video selector propagates videoBytes and audioBytes from clen');
  assert(videoSel?.videoNeedsTranscode === false && videoSel?.audioNeedsTranscode === false, 'H.264 + AAC requires zero transcode');

  const audioSel = selectYouTubeStreams(sampleAdaptive, [], 'audio');
  assert(audioSel?.kind === 'audio' && audioSel.audioUrl === 'https://cdn.example/128k.m4a' && audioSel.audioBytes === 309288, 'Audio selector picks highest-bitrate M4A with audioBytes');

  const progressiveSel = selectYouTubeStreams([], [{ itag: '18', url: 'https://cdn.example/360.mp4', type: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', qualityLabel: '360p', bitrate: '500000', clen: '433081' }], 'video');
  assert(progressiveSel?.kind === 'single' && progressiveSel.videoUrl === 'https://cdn.example/360.mp4' && progressiveSel.videoBytes === 433081, 'Progressive MP4 fallback works with videoBytes when adaptiveFormats is empty');

  // Ranged query builder preserves signed query params verbatim and replaces existing range=
  assert(
    buildRangedTrackUrl('https://yt.example/videoplayback?sparams=expire,ei&clen=433081', 0, 433080) ===
      'https://yt.example/videoplayback?sparams=expire,ei&clen=433081&range=0-433080',
    'buildRangedTrackUrl appends &range= without re-encoding commas in sparams'
  );
  assert(
    buildRangedTrackUrl('https://yt.example/videoplayback?range=0-99&itag=137&xrange=1', 100, 199) ===
      'https://yt.example/videoplayback?itag=137&xrange=1&range=100-199',
    'buildRangedTrackUrl replaces existing range= while preserving xrange='
  );

  // Strict SSRF guard for client-resolved YouTube stream URLs
  assert(isAllowedYouTubeStreamUrl('https://rr1---sn-qja5m5-59.googlevideo.com/videoplayback?itag=137&sig=abc'), 'Official GoogleVideo HTTPS /videoplayback allowed');
  assert(!isAllowedYouTubeStreamUrl('http://rr1---sn-qja5m5-59.googlevideo.com/videoplayback?itag=137'), 'Non-HTTPS GoogleVideo rejected');
  assert(!isAllowedYouTubeStreamUrl('https://googlevideo.com.evil.com/videoplayback?itag=137'), 'Spoofed domain rejected');
  assert(!isAllowedYouTubeStreamUrl('https://rr1.googlevideo.com/otherpath'), 'Non-/videoplayback path rejected');
  assert(!isAllowedYouTubeStreamUrl('http://127.0.0.1:3000/api/health'), 'Loopback SSRF URL rejected');

  // 12. URL validation at the API trust boundary (yt-dlp option injection + SSRF)
  console.log('12. Testing URL validation guards...');
  assert(isValidMediaUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'Public URL is valid');
  assert(isValidMediaUrl('youtu.be/dQw4w9WgXcQ'), 'Schemeless platform URL is valid');
  assert(!isValidMediaUrl('--exec=calc'), 'yt-dlp option injection rejected');
  assert(!isValidMediaUrl('http://localhost:3000/api/health'), 'localhost rejected');
  assert(!isValidMediaUrl('http://169.254.169.254/latest/meta-data/'), 'Cloud metadata IP rejected');
  assert(!isValidMediaUrl('http://192.168.1.1/video.mp4'), 'Private LAN IP rejected');
  assert(!isValidMediaUrl('http://[::1]/clip.mp4'), 'IPv6 loopback rejected');

  console.log('\n✅ ALL Platform Registry & TeraBox Unit Tests Passed Successfully!\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
