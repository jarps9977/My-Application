// Cloudflare Worker: keeps FAL_KEY server-side and forwards upscale requests to fal.ai ESRGAN.
// Secrets: FAL_KEY (wrangler secret put FAL_KEY). Vars: ALLOWED_ORIGINS (comma-separated).

const FAL_ENDPOINT = 'https://fal.run/fal-ai/esrgan';
const FAL_TIMEOUT_MS = 90000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
// base64 inflates by 4/3; leave room for the JSON wrapper.
const MAX_BODY_BYTES = Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 1024;
const MODELS = { photo: 'RealESRGAN_x4plus', anime: 'RealESRGAN_x4plus_anime_6B' };
const SCALES = [2, 4];
const DATA_URI_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function json(body, status, extra) {
  return new Response(JSON.stringify(body), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, extra || {})
  });
}

function isFalMediaUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && (u.hostname === 'fal.media' || u.hostname.endsWith('.fal.media'));
  } catch (e) {
    return false;
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!allowed.includes(origin)) return json({ error: 'forbidden' }, 403);
    const cors = corsHeaders(origin);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/upscale') {
      return json({ error: 'not_found' }, 404, cors);
    }
    if (!env.FAL_KEY) return json({ error: 'not_configured' }, 500, cors);

    // Origin check alone is spoofable outside browsers; per-IP limit caps key abuse.
    if (env.UPSCALE_LIMITER) {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const { success } = await env.UPSCALE_LIMITER.limit({ key: ip });
      if (!success) return json({ error: 'rate_limited' }, 429, cors);
    }

    const len = Number(request.headers.get('Content-Length'));
    if (!len || len > MAX_BODY_BYTES) return json({ error: 'too_large' }, 413, cors);

    let body;
    try {
      body = await request.json();
    } catch (e) {
      return json({ error: 'bad_request' }, 400, cors);
    }
    if (!body || typeof body !== 'object') return json({ error: 'bad_request' }, 400, cors);

    const type = body.type;
    const scale = body.scale;
    const face = body.face === true;
    if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(MODELS, type)) {
      return json({ error: 'bad_type' }, 400, cors);
    }
    if (!SCALES.includes(scale)) return json({ error: 'bad_scale' }, 400, cors);
    if (typeof body.image !== 'string') return json({ error: 'bad_image' }, 400, cors);
    const m = DATA_URI_RE.exec(body.image);
    if (!m) return json({ error: 'bad_image' }, 400, cors);
    const b64 = m[2];
    const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    if ((b64.length * 3) / 4 - pad > MAX_IMAGE_BYTES) return json({ error: 'too_large' }, 413, cors);

    let falRes;
    try {
      falRes = await fetch(FAL_ENDPOINT, {
        method: 'POST',
        headers: { 'Authorization': 'Key ' + env.FAL_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image_url: body.image,
          scale,
          model: MODELS[type],
          face: type === 'photo' && face,
          output_format: 'png'
        }),
        signal: AbortSignal.timeout(FAL_TIMEOUT_MS)
      });
    } catch (e) {
      return json({ error: 'upstream_timeout' }, 504, cors);
    }
    if (!falRes.ok) {
      console.error('fal error status', falRes.status);
      return json({ error: 'upstream_error' }, 502, cors);
    }

    let result;
    try {
      result = await falRes.json();
    } catch (e) {
      return json({ error: 'upstream_error' }, 502, cors);
    }
    const url = result && result.image && result.image.url;
    // Only fetch from fal's own CDN to avoid SSRF via a crafted upstream response.
    if (!isFalMediaUrl(url)) return json({ error: 'upstream_error' }, 502, cors);

    const imgRes = await fetch(url);
    const contentType = imgRes.headers.get('Content-Type') || '';
    if (!imgRes.ok || !/^image\/(png|jpeg|webp)$/.test(contentType.split(';')[0].trim())) {
      return json({ error: 'upstream_error' }, 502, cors);
    }

    // Stream bytes back so the page needs no CSP/CORS exception for fal.media.
    return new Response(imgRes.body, {
      status: 200,
      headers: Object.assign({}, cors, {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      })
    });
  }
};
