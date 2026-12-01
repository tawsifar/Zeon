/**
 * Keep-alive agent. Free hosts (e.g. Render) put a service to sleep after ~15 minutes without
 * inbound traffic. While the server is running it pings its own public URL every 10 minutes, so it
 * never goes idle. The GitHub Actions workflow (.github/workflows/keep-alive.yml) is the external
 * backup that wakes it if it ever does sleep (deploys, restarts, platform maintenance).
 */
export function register() {
  // RENDER_EXTERNAL_URL is injected by Render automatically; KEEP_ALIVE_URL covers other hosts.
  const baseUrl = process.env.KEEP_ALIVE_URL || process.env.RENDER_EXTERNAL_URL;
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NODE_ENV !== 'production' || !baseUrl) return;

  const ping = () => fetch(`${baseUrl.replace(/\/$/, '')}/api/health`, { cache: 'no-store' }).catch(() => {});
  setInterval(ping, 10 * 60 * 1000).unref();
}
