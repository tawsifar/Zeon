import { connection } from 'next/server';

// Lightweight liveness probe for the keep-alive pinger and uptime monitors.
export async function GET() {
  await connection(); // opt out of build-time prerendering so every ping hits the live server
  return Response.json(
    { status: 'ok', uptimeSeconds: Math.round(process.uptime()), timestamp: new Date().toISOString() },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
