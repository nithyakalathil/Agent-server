import crypto from 'crypto';
export const sign = (body) => crypto.createHmac('sha256', process.env.WEBHOOK_SECRET || 'dev').update(body).digest('hex');
// Signed webhook delivery with exponential backoff; inbox (RoutingLog) is always the source of truth.
export async function deliver(agent, payload, tries = 3) {
  if (!agent.webhookUrl) return 'inbox';
  const body = JSON.stringify(payload);
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(agent.webhookUrl, { method: 'POST', body, signal: AbortSignal.timeout(4000),
        headers: { 'Content-Type': 'application/json', 'X-Signature-SHA256': sign(body) } });
      if (r.ok) return 'webhook';
    } catch { /* retry */ }
    await new Promise((res) => setTimeout(res, 2 ** i * 300));
  }
  return 'webhook-failed';
}
