/*
  Kalorijos iš nuotraukos – tarpinis serveris (Cloudflare Worker)
  Pagal nutylėjimą naudoja NEMOKAMĄ Cloudflare Workers AI (Llama 4 Scout su vaizdo atpažinimu).
  Jei nustatysi PROVIDER=claude ir turėsi Anthropic kreditų, naudos tikslesnį Claude.
  Riboja nemokamų skaičiavimų skaičių per dieną vienam naudotojui (IP adresui).

  Nustatymai Cloudflare skydelyje (Worker → Settings):
    AI                 – Workers AI binding (privalomas nemokamam režimui)
    LIMITS             – KV namespace binding: limitų skaitikliai
    DAILY_LIMIT        – Text (nebūtina): skaičiavimų per dieną vienam naudotojui, numatyta 10
    PROVIDER           – Text (nebūtina): "cloudflare" (numatyta) arba "claude"
    ANTHROPIC_API_KEY  – Secret (tik jei PROVIDER=claude)
*/
const ALLOWED_ORIGINS = ['https://andriux29.github.io'];
const CF_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
const CLAUDE_MODELS = ['claude-sonnet-5-5', 'claude-haiku-5-5'];
const MAX_BYTES = 3_000_000;

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allowed = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type, anthropic-version',
      'Access-Control-Expose-Headers': 'x-remaining, x-limit, x-provider',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    const json = (obj, status, extra = {}) =>
      new Response(JSON.stringify(obj), { status, headers: { ...cors, 'content-type': 'application/json', ...extra } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return json({ error: { message: 'Leidžiamas tik POST' } }, 405);
    if (!allowed) return json({ error: { message: 'Neleistinas šaltinis' } }, 403);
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

    const msg = Array.isArray(body.messages) && body.messages[0] ? body.messages[0] : { content: '' };
    const parts = Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: String(msg.content || '') }];
    const maxTokens = Math.min(Number(body.max_tokens) || 1500, 1500);
    const useClaude = env.PROVIDER === 'claude' && env.ANTHROPIC_API_KEY;

    let status = 200, out, provider;
    if (useClaude) {
      provider = 'claude';
      const model = CLAUDE_MODELS.includes(body.model) ? body.model : CLAUDE_MODELS[0];
      const up = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: 'user', content: parts }] }),
      });
      status = up.status;
      out = await up.text();
    } else {
      provider = 'cloudflare';
      if (!env.AI) return json({ error: { message: 'Serveryje neįjungtas Workers AI' } }, 500);
      const content = [];
      for (const p of parts) {
        if (p.type === 'text') content.push({ type: 'text', text: String(p.text || '') });
        else if (p.type === 'image' && p.source && p.source.data)
          content.push({ type: 'image_url', image_url: { url: 'data:' + (p.source.media_type || 'image/jpeg') + ';base64,' + p.source.data } });
      }
      try {
        const r = await env.AI.run(CF_MODEL, {
          messages: [
            { role: 'system', content: 'You are a precise nutrition expert. Follow the output format exactly. Write all names and comments in Lithuanian.' },
            { role: 'user', content },
          ],
          max_tokens: maxTokens,
          temperature: 0.2,
        });
        let text = r && r.response;
        if (text && typeof text === 'object') text = JSON.stringify(text);
        out = JSON.stringify({ content: [{ type: 'text', text: String(text || '') }] });
      } catch (e) {
        const m = String(e && e.message || e);
        if (/4006|neuron|daily free allocation|quota/i.test(m))
          return json({ error: { type: 'global_limit', message: 'Šiandienos bendras nemokamas limitas išnaudotas' } }, 429);
        return json({ error: { message: 'AI klaida: ' + m.slice(0, 200) } }, 502);
      }
    }

    if (status === 200 && env.LIMITS) {
      used++;
      await env.LIMITS.put(key, String(used), { expirationTtl: 172800 });
    }
    const extra = env.LIMITS ? { 'x-remaining': String(Math.max(0, limit - used)), 'x-limit': String(limit) } : {};
    return new Response(out, { status, headers: { ...cors, 'content-type': 'application/json', 'x-provider': provider, ...extra } });
  },
};
