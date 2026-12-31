/**
 * SIEU AI — Cloudflare Worker Proxy
 * Giu bi mat GEMINI_API_KEY va GROQ_API_KEY tren Cloudflare Workers
 * de web GitHub Pages goi khong bi lo/khoa API key.
 *
 * Bien moi truong (Cloudflare Dashboard -> Settings -> Variables and Secrets):
 *   - GEMINI_API_KEY  (Secret)  : Key Google AI Studio (AIza... hoac AQ...)
 *   - GROQ_API_KEY    (Secret)  : Key Groq Console (gsk_...)
 *   - ALLOWED_ORIGIN  (Tuy chon): Vi du "https://thuyenelyza.github.io" (bo trong = cho phep moi domain)
 */

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL_RE = /^[a-zA-Z0-9._-]+$/;

function resolveOrigin(request, env) {
  const allowedRaw = (env.ALLOWED_ORIGIN || '').trim();
  const reqOrigin = request.headers.get('Origin') || '';
  if (!allowedRaw) {
    return { allowed: true, headerValue: '*' };
  }
  const list = allowedRaw.split(',').map((s) => s.trim()).filter(Boolean);
  if (reqOrigin && list.includes(reqOrigin)) {
    return { allowed: true, headerValue: reqOrigin };
  }
  return { allowed: false, headerValue: list[0] || '' };
}

function corsHeaders(originValue) {
  const h = {
    'Access-Control-Allow-Origin': originValue || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };
  if (originValue && originValue !== '*') {
    h['Vary'] = 'Origin';
  }
  return h;
}

function jsonResponse(obj, status, originValue) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(originValue),
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const originCheck = resolveOrigin(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: originCheck.allowed ? 204 : 403,
        headers: corsHeaders(originCheck.headerValue),
      });
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      return jsonResponse(
        {
          ok: true,
          service: 'sieu-ai-proxy',
          gemini: Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim()),
          groq: Boolean(env.GROQ_API_KEY && env.GROQ_API_KEY.trim()),
        },
        200,
        originCheck.headerValue
      );
    }

    if (!originCheck.allowed) {
      return jsonResponse({ error: 'Origin not allowed' }, 403, originCheck.headerValue);
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed' }, 405, originCheck.headerValue);
    }

    // POST /gemini/:model -> Stream SSE tu Google Gemini
    if (url.pathname.startsWith('/gemini/')) {
      const apiKey = (env.GEMINI_API_KEY || '').trim();
      if (!apiKey) {
        return jsonResponse({ error: 'GEMINI_API_KEY chua duoc cau hinh tren Worker' }, 401, originCheck.headerValue);
      }
      const model = decodeURIComponent(url.pathname.slice('/gemini/'.length)).trim();
      if (!model || !MODEL_RE.test(model)) {
        return jsonResponse({ error: 'Ten model khong hop le' }, 400, originCheck.headerValue);
      }

      const bodyText = await request.text();
      const upstream = await fetch(
        `${GEMINI_BASE}${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: bodyText,
        }
      );

      const contentType = upstream.headers.get('Content-Type') || 'text/event-stream; charset=utf-8';
      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'no-cache',
          ...corsHeaders(originCheck.headerValue),
        },
      });
    }

    // POST /groq -> Chat completions tu Groq
    if (url.pathname === '/groq') {
      const apiKey = (env.GROQ_API_KEY || '').trim();
      if (!apiKey) {
        return jsonResponse({ error: 'GROQ_API_KEY chua duoc cau hinh tren Worker' }, 401, originCheck.headerValue);
      }

      const bodyText = await request.text();
      const upstream = await fetch(GROQ_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: bodyText,
      });

      const contentType = upstream.headers.get('Content-Type') || 'application/json; charset=utf-8';
      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          'Content-Type': contentType,
          ...corsHeaders(originCheck.headerValue),
        },
      });
    }

    return jsonResponse({ error: 'Not found' }, 404, originCheck.headerValue);
  },
};
