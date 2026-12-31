/**
 * ThZeFoy AI Team — Cloudflare Worker Proxy (Gemini SSE + Groq SSE + Live Web Check)
 * Giu bi mat GEMINI_API_KEY va GROQ_API_KEY tren Cloudflare Workers
 * de web GitHub Pages goi khong bi lo/khoa API key va co the tu kiem tra web khong vuong CORS.
 *
 * Bien moi truong (Cloudflare Dashboard -> Settings -> Variables and Secrets):
 *   - GEMINI_API_KEY  (Secret)  : Key Google AI Studio (AIza... hoac AQ...)
 *   - GROQ_API_KEY    (Secret)  : Key Groq Console (gsk_...)
 *   - ALLOWED_ORIGIN  (Tuy chon): Vi du "https://thuyenelyza.github.io" (bo trong = cho phep moi domain)
 */

import { handleChat, listModels } from './openai_bridge.js';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL_RE = /^[a-zA-Z0-9._-]+$/;
const MAX_WEB_BYTES = 300 * 1024; // 300KB cap per inspected URL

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

function isBlockedHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '::' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.localhost')
  ) {
    return true;
  }
  // Private / link-local IPv4 ranges
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  // Private / link-local IPv6
  if (/^(fc|fd|fe80:)/i.test(h)) return true;
  return false;
}

async function readLimitedText(response, maxBytes) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const txt = await response.text();
    return txt.slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const remain = maxBytes - total;
      const slice = value.byteLength > remain ? value.subarray(0, remain) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (total >= maxBytes) break;
    }
  } finally {
    try { await reader.cancel(); } catch (_) {}
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

function extractWebSummary(rawText, contentType) {
  const isHtml = /html|xml/i.test(contentType || '') || /<!doctype\s+html|<html/i.test(rawText.slice(0, 500));
  if (!isHtml) {
    return {
      isHtml: false,
      title: '',
      description: '',
      text: rawText.slice(0, 20000),
      htmlSnippet: '',
      meta: {},
    };
  }
  const titleMatch = rawText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
  const descMatch = rawText.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)
    || rawText.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const description = descMatch ? descMatch[1].trim() : '';
  const hasViewport = /<meta[^>]+name=["']viewport["']/i.test(rawText);
  const scriptCount = (rawText.match(/<script\b/gi) || []).length;
  const linkCount = (rawText.match(/<a\b/gi) || []).length;

  const cleaned = rawText
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|br|section|article|header|footer)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    isHtml: true,
    title,
    description,
    text: cleaned.slice(0, 20000),
    htmlSnippet: rawText.slice(0, 8000),
    meta: { hasViewport, scriptCount, linkCount },
  };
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
          service: 'thzefoy-ai-team',
          openaiCompatible: '/v1/chat/completions',
          gemini: Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim()),
          groq: Boolean(env.GROQ_API_KEY && env.GROQ_API_KEY.trim()),
          webFetch: true,
        },
        200,
        originCheck.headerValue
      );
    }

    if (!originCheck.allowed) {
      return jsonResponse({ error: 'Origin not allowed' }, 403, originCheck.headerValue);
    }

    // GET /v1/models -> danh sach model OpenAI-compatible
    if (url.pathname === '/v1/models' && request.method === 'GET') {
      return jsonResponse(listModels(), 200, originCheck.headerValue);
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed' }, 405, originCheck.headerValue);
    }

    // POST /v1/chat/completions -> cầu OpenAI-compatible (Gemini 4 + Groq fallback)
    if (url.pathname === '/v1/chat/completions') {
      let payload;
      try {
        payload = await request.json();
      } catch (_) {
        return jsonResponse({ error: { message: 'Body JSON khong hop le' } }, 400, originCheck.headerValue);
      }
      return handleChat(payload, env, {
        cors: corsHeaders(originCheck.headerValue),
        fetch: (...args) => fetch(...args),
      });
    }

    // POST /fetch-url -> Tu kiem tra web khong vuong CORS
    if (url.pathname === '/fetch-url') {
      let payload;
      try {
        payload = await request.json();
      } catch (_) {
        return jsonResponse({ error: 'Body JSON khong hop le' }, 400, originCheck.headerValue);
      }
      const rawUrl = String((payload && payload.url) || '').trim();
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch (_) {
        return jsonResponse({ error: 'URL khong hop le' }, 400, originCheck.headerValue);
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return jsonResponse({ error: 'Chi ho tro http/https' }, 400, originCheck.headerValue);
      }
      if (isBlockedHost(parsed.hostname)) {
        return jsonResponse({ error: 'Khong duoc truy cap dia chi noi bo' }, 403, originCheck.headerValue);
      }

      const start = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      try {
        const res = await fetch(parsed.toString(), {
          method: 'GET',
          redirect: 'follow',
          headers: {
            'User-Agent': 'ThZeFoy-AI-Team/2.3 (+https://github.com/ThuyenElyza/AI-ThZeFoy)',
            Accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5',
          },
          signal: ctrl.signal,
        });
        const contentType = res.headers.get('Content-Type') || '';
        const bodyText = await readLimitedText(res, MAX_WEB_BYTES);
        const elapsedMs = Date.now() - start;
        const summary = extractWebSummary(bodyText, contentType);
        return jsonResponse(
          {
            ok: res.ok,
            url: parsed.toString(),
            finalUrl: res.url || parsed.toString(),
            status: res.status,
            statusText: res.statusText || '',
            contentType,
            elapsedMs,
            bytesRead: bodyText.length,
            ...summary,
          },
          200,
          originCheck.headerValue
        );
      } catch (err) {
        return jsonResponse(
          {
            ok: false,
            url: parsed.toString(),
            error: err && err.name === 'AbortError' ? 'Timeout sau 15s' : String((err && err.message) || err),
            elapsedMs: Date.now() - start,
          },
          200,
          originCheck.headerValue
        );
      } finally {
        clearTimeout(timer);
      }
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

    // POST /groq -> Stream SSE hoac JSON chat completions tu Groq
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
          'Cache-Control': 'no-cache',
          ...corsHeaders(originCheck.headerValue),
        },
      });
    }

    return jsonResponse({ error: 'Not found' }, 404, originCheck.headerValue);
  },
};
