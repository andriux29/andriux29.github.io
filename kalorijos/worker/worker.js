/*
  Kalorijos iš nuotraukos – tarpinis serveris (Cloudflare Worker)
  Laiko tavo Anthropic API raktą serveryje, kad naudotojams jo nereikėtų,
  ir riboja nemokamų skaičiavimų skaičių per dieną vienam naudotojui (IP adresui).

  Reikalingi nustatymai Cloudflare skydelyje (Worker → Settings → Variables and Secrets / Bindings):
    ANTHROPIC_API_KEY  – Secret: tavo Anthropic API raktas (sk-ant-…)
    DAILY_LIMIT        – Text (nebūtina): skaičiavimų per dieną vienam naudotojui, numatyta 10
    LIMITS             – KV namespace binding: limitų skaitikliai (be jo limitas neveikia!)
*/
const ALLOWED_ORIGINS = ['https://andriux29.github.io'];
const MODELS = ['claude-sonnet-5-5', 'claude-haiku-5-5'];
const MAX_BYTES = 3_000_000;

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allowed = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type, anthropic-version',
      'Access-Control-Expose-Headers': 'x-remaining, x-limit',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    const json = (obj, status, extra = {}) =>
      new Response(JSON.stringify(obj), { status, headers: { ...cors, 'content-type': 'application/json', ...extra } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return json({ error: { message: 'Leidžiamas tik POST' } }, 405);
    if (!allowed) return json({ error: { message: 'Neleistinas šaltinis' } }, 403);
    if (!env.ANTHROPIC_API_KEY) return json({ error: { message: 'Serveryje nenustatytas API raktas' } }, 500);
    if (Number(req.headers.get('content-length') || 0) > MAX_BYTES)
      return json({ error: { message: 'Per didelė nuotrauka' } }, 413);

    let body;
    try { body = await req.json(); } catch { return json({ error: { message: 'Blogas užklausos formatas' } }, 400); }

    const limit = Number(env.DAILY_LIMIT || 10);
    const ip = req.headers.get('CF-Connecting-IP') || 'nezinomas';
    const key = new Date().toISOString().slice(0, 10) + ':' + ip;
    let used = 0;
    if (env.LIMITS) {
      used = Number(await env.LIMITS.get(key)) || 0;
      if (used >= limit)
        return json({ error: { type: 'daily_limit', message: 'Šiandienos nemokami skaičiavimai baigėsi' } }, 429,
          { 'x-remaining': '0', 'x-limit': String(limit) });
    }

    const model = MODELS.includes(body.model) ? body.model : MODELS[0];
    const messages = Array.isArray(body.messages) ? body.messages.slice(0, 1) : [];
    const upstream = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: Math.min(Number(body.max_tokens) || 1500, 1500), messages }),
    });

    if (upstream.ok && env.LIMITS) {
      used++;
      await env.LIMITS.put(key, String(used), { expirationTtl: 172800 });
    }
    const extra = env.LIMITS ? { 'x-remaining': String(Math.max(0, limit - used)), 'x-limit': String(limit) } : {};
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { ...cors, 'content-type': 'application/json', ...extra },
    });
  },
};
