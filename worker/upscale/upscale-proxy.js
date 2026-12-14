// Cloudflare Worker: keeps FAL_KEY server-side and forwards upscale requests to fal.ai.
// Secrets: FAL_KEY, UPSCALE_PIN (wrangler secret put <NAME>). Vars: ALLOWED_ORIGINS (comma-separated).

const FAL_ENDPOINTS = {
  esrgan: 'https://fal.run/fal-ai/esrgan',
  seedvr: 'https://fal.run/fal-ai/seedvr/upscale/image',
  topaz: 'https://fal.run/fal-ai/topaz/upscale/image'
};
const FAL_TIMEOUT_MS = 120000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
// base64 inflates by 4/3; leave room for the JSON wrapper.
const MAX_BODY_BYTES = Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 1024;
const ESRGAN_MODELS = { photo: 'RealESRGAN_x4plus', anime: 'RealESRGAN_x4plus_anime_6B' };
const TOPAZ_MODELS = { photo: 'Standard V2', anime: 'CGI' };
const TOPAZ_VARIANTS = ['Standard V2', 'High Fidelity V2', 'Recovery V2', 'Text Refine', 'Redefine', 'CGI'];
const SCALES = [2, 4];
const DATA_URI_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Upscale-Pin',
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

// Hash both sides so lengths match, then compare in constant time.
async function pinMatches(given, expected) {
  if (typeof given !== 'string' || !given || given.length > 128) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(given)),
    crypto.subtle.digest('SHA-256', enc.encode(expected))
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

// fal serves outputs from fal.media or its GCS bucket; anything else is refused (SSRF guard).
function isFalOutputUrl(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:') return false;
    if (u.hostname === 'fal.media' || u.hostname.endsWith('.fal.media')) return true;
    return u.hostname === 'storage.googleapis.com' && u.pathname.startsWith('/falserverless/');
  } catch (e) {
    return false;
  }
}

function buildFalInput(model, type, scale, face, image, variant) {
  if (model === 'esrgan') {
    return { image_url: image, scale, model: ESRGAN_MODELS[type], face: type === 'photo' && face, output_format: 'png' };
  }
  if (model === 'seedvr') {
    return { image_url: image, upscale_mode: 'factor', upscale_factor: scale, output_format: 'png' };
  }
  return { image_url: image, model: variant || TOPAZ_MODELS[type], upscale_factor: scale, face_enhancement: face, output_format: 'png' };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!allowed.includes(origin)) return json({ error: 'forbidden' }, 403);
    const cors = corsHeaders(origin);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const path = new URL(request.url).pathname;
    if (request.method !== 'POST' || (path !== '/upscale' && path !== '/verify')) {
      return json({ error: 'not_found' }, 404, cors);
    }
    // Fail closed: without a configured PIN nobody can use the key.
    if (!env.FAL_KEY || !env.UPSCALE_PIN) return json({ error: 'not_configured' }, 500, cors);

    // Runs before the PIN check so it also caps PIN guessing per IP.
    if (env.UPSCALE_LIMITER) {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const { success } = await env.UPSCALE_LIMITER.limit({ key: ip });
      if (!success) return json({ error: 'rate_limited' }, 429, cors);
    }

    if (!(await pinMatches(request.headers.get('X-Upscale-Pin'), env.UPSCALE_PIN))) {
      return json({ error: 'bad_pin' }, 401, cors);
    }
    if (path === '/verify') return new Response(null, { status: 204, headers: cors });

    const len = Number(request.headers.get('Content-Length'));
    if (!len || len > MAX_BODY_BYTES) return json({ error: 'too_large' }, 413, cors);

    let body;
    try {
      body = await request.json();
    } catch (e) {
      return json({ error: 'bad_request' }, 400, cors);
    }
    if (!body || typeof body !== 'object') return json({ error: 'bad_request' }, 400, cors);

    const model = body.model === undefined ? 'esrgan' : body.model;
    const type = body.type;
    const scale = body.scale;
    const face = body.face === true;
    if (typeof model !== 'string' || !Object.prototype.hasOwnProperty.call(FAL_ENDPOINTS, model)) {
      return json({ error: 'bad_model' }, 400, cors);
    }
    if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(ESRGAN_MODELS, type)) {
      return json({ error: 'bad_type' }, 400, cors);
    }
    // 'auto' or missing falls back to the per-type default.
    let variant = null;
    if (body.variant !== undefined && body.variant !== 'auto') {
      if (!TOPAZ_VARIANTS.includes(body.variant)) return json({ error: 'bad_variant' }, 400, cors);
      variant = body.variant;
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
      falRes = await fetch(FAL_ENDPOINTS[model], {
        method: 'POST',
        headers: { 'Authorization': 'Key ' + env.FAL_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify(buildFalInput(model, type, scale, face, body.image, variant)),
        signal: AbortSignal.timeout(FAL_TIMEOUT_MS)
      });
    } catch (e) {
      return json({ error: 'upstream_timeout' }, 504, cors);
    }
    if (!falRes.ok) {
      console.error('fal error', model, falRes.status);
      return json({ error: 'upstream_error' }, 502, cors);
    }

    let result;
    try {
      result = await falRes.json();
    } catch (e) {
      return json({ error: 'upstream_error' }, 502, cors);
    }
    const url = result && result.image && result.image.url;
    if (!isFalOutputUrl(url)) {
      console.error('unexpected output host', model);
      return json({ error: 'upstream_error' }, 502, cors);
    }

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
