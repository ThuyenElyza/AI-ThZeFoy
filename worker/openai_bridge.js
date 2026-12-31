/**
 * openai_bridge.js — Cầu nối OpenAI ⇄ Gemini cho ThZeFoy AI Team.
 *
 * Mục đích: biến Cloudflare Worker thành endpoint OpenAI-compatible
 * (`POST /v1/chat/completions`, `GET /v1/models`) để mọi client OpenAI-style
 * dùng được — kể cả Antigravity sau khi bị MITM route (anti_gem).
 *
 * Nguyên tắc: file này chỉ chứa logic thuần (không env riêng), test được bằng node:test.
 */

const DEFAULT_CHAIN = [
  'gemini-4-helium',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
];

const GEMINI_MODELS = [
  { id: 'thzefoy-vip', object: 'model', owned_by: 'thzefoy' },
  { id: 'gemini-4-helium', object: 'model', owned_by: 'thzefoy' },
  { id: 'gemini-4-hydrogen', object: 'model', owned_by: 'thzefoy' },
  { id: 'gemini-4-pro', object: 'model', owned_by: 'thzefoy' },
  { id: 'gemini-3.8-flash', object: 'model', owned_by: 'thzefoy' },
  { id: 'gemini-3.5-flash-lite', object: 'model', owned_by: 'thzefoy' },
  { id: 'groq-gpt-oss-120b', object: 'model', owned_by: 'thzefoy' },
];

export function listModels() {
  return { object: 'list', data: GEMINI_MODELS };
}

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function safeJson(s) {
  if (s && typeof s === 'object') return s;
  try {
    return JSON.parse(String(s || '{}'));
  } catch (_) {
    return { raw: String(s || '') };
  }
}

function uid(prefix) {
  return prefix + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/* ------------------------------------------------------------------ request */

export function toGeminiBody(openai) {
  const o = openai || {};
  const messages = Array.isArray(o.messages) ? o.messages : [];
  const sysParts = [];
  const contents = [];

  for (const m of messages) {
    const role = String(m && m.role || 'user');
    const text = typeof m.content === 'string' ? m.content : '';

    if (role === 'system' || role === 'developer') {
      if (text) sysParts.push({ text });
      continue;
    }

    if (role === 'tool') {
      contents.push({
        role: 'user',
        parts: [{
          functionResponse: {
            name: m.name || m.tool_call_id || 'tool',
            response: { result: text || JSON.stringify(m.content || '') },
          },
        }],
      });
      continue;
    }

    const parts = [];
    if (typeof m.content === 'string' && m.content) {
      parts.push({ text: m.content });
    } else if (Array.isArray(m.content)) {
      for (const p of m.content) {
        if (p && p.type === 'text' && p.text) parts.push({ text: p.text });
      }
    }
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        parts.push({
          functionCall: {
            name: (tc.function && tc.function.name) || 'tool',
            args: safeJson(tc.function && tc.function.arguments),
          },
        });
      }
    }
    if (!parts.length) continue;
    contents.push({ role: role === 'assistant' ? 'model' : 'user', parts });
  }

  if (!contents.length) {
    contents.push({ role: 'user', parts: [{ text: '' }] });
  }

  const gen = {};
  if (typeof o.temperature === 'number') gen.temperature = o.temperature;
  if (typeof o.top_p === 'number') gen.topP = o.top_p;
  if (typeof o.max_tokens === 'number') gen.maxOutputTokens = o.max_tokens;
  else if (typeof o.max_completion_tokens === 'number') gen.maxOutputTokens = o.max_completion_tokens;
  if (o.stop) gen.stopSequences = Array.isArray(o.stop) ? o.stop : [o.stop];
  if (o.response_format && o.response_format.type === 'json_object') {
    gen.responseMimeType = 'application/json';
  }

  const body = { contents, generationConfig: gen };
  if (sysParts.length) body.systemInstruction = { parts: sysParts };

  if (Array.isArray(o.tools) && o.tools.length) {
    const decls = [];
    for (const t of o.tools) {
      const fn = t && (t.function || (t.type === 'function' && t.function));
      if (!fn) continue;
      decls.push({
        name: fn.name,
        description: fn.description || '',
        parameters: fn.parameters || { type: 'object', properties: {} },
      });
    }
    if (decls.length) body.tools = [{ functionDeclarations: decls }];
  }
  if (o.tool_choice && typeof o.tool_choice === 'string') {
    if (o.tool_choice === 'none') body.toolConfig = { functionCallingConfig: { mode: 'NONE' } };
    else if (o.tool_choice === 'required') body.toolConfig = { functionCallingConfig: { mode: 'ANY' } };
  }
  return body;
}

export function geminiEndpoint(model) {
  return `/v1beta/models/${encodeURIComponent(model)}`;
}

/* ----------------------------------------------------------------- response */

function finishOf(cand) {
  const r = cand && cand.finishReason;
  if (r === 'MAX_TOKENS') return 'length';
  if (r === 'SAFETY' || r === 'RECITATION' || r === 'BLOCKLIST') return 'content_filter';
  return 'stop';
}

function usageOf(g) {
  const u = (g && g.usageMetadata) || {};
  const p = Number(u.promptTokenCount || 0);
  const c = Number(u.candidatesTokenCount || 0);
  return { prompt_tokens: p, completion_tokens: c, total_tokens: Number(u.totalTokenCount || p + c) };
}

export function geminiToOpenAI(g, model, wantStream) {
  const cand = (g && g.candidates && g.candidates[0]) || {};
  const parts = (cand.content && cand.content.parts) || [];
  let text = '';
  const toolCalls = [];
  for (const p of parts) {
    if (p && typeof p.text === 'string') text += p.text;
    if (p && p.functionCall) {
      toolCalls.push({
        id: uid('call_'),
        type: 'function',
        function: {
          name: p.functionCall.name,
          arguments: JSON.stringify(p.functionCall.args || {}),
        },
      });
    }
  }
  const msg = { role: 'assistant', content: text };
  if (toolCalls.length) msg.tool_calls = toolCalls;
  const out = {
    id: uid('chatcmpl-'),
    object: 'chat.completion',
    created: nowSec(),
    model,
    choices: [{
      index: 0,
      message: msg,
      finish_reason: toolCalls.length ? 'tool_calls' : finishOf(cand),
    }],
    usage: usageOf(g),
  };
  if (wantStream) out.object = 'chat.completion.chunk';
  return out;
}

export function deltaChunk(text, model, id) {
  return {
    id: id || uid('chatcmpl-'),
    object: 'chat.completion.chunk',
    created: nowSec(),
    model,
    choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
  };
}

export function finishChunk(reason, model, id, usage) {
  const o = {
    id: id || uid('chatcmpl-'),
    object: 'chat.completion.chunk',
    created: nowSec(),
    model,
    choices: [{ index: 0, delta: {}, finish_reason: reason || 'stop' }],
  };
  if (usage) o.usage = usage;
  return o;
}

/* --------------------------------------------------------------- SSE stream */

/**
 * Bọc ReadableStream SSE của Gemini thành SSE OpenAI.
 * Trả về ReadableStream<Uint8Array> đúng chuẩn text/event-stream.
 */
export function makeOpenAIStream(geminiBody, model) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const id = uid('chatcmpl-');
  let buf = '';
  let usage = null;
  let lastFinish = 'stop';
  let sentAny = false;

  return new ReadableStream({
    async start(controller) {
      const push = (obj) => {
        controller.enqueue(encoder.encode('data: ' + JSON.stringify(obj) + '\n\n'));
      };
      const reader = geminiBody.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const blocks = buf.split(/\r?\n\r?\n/);
          buf = blocks.pop() || '';
          for (const block of blocks) {
            const line = block.split(/\r?\n/).find((l) => l.startsWith('data:'));
            if (!line) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            let g;
            try {
              g = JSON.parse(payload);
            } catch (_) {
              continue;
            }
            if (g.usageMetadata) usage = usageOf(g);
            const parts = (((g.candidates || [])[0] || {}).content || {}).parts || [];
            for (const p of parts) {
              if (p && typeof p.text === 'string' && p.text) {
                sentAny = true;
                push(deltaChunk(p.text, model, id));
              } else if (p && p.functionCall) {
                sentAny = true;
                push({
                  id,
                  object: 'chat.completion.chunk',
                  created: nowSec(),
                  model,
                  choices: [{
                    index: 0,
                    delta: {
                      tool_calls: [{
                        index: 0,
                        id: uid('call_'),
                        type: 'function',
                        function: {
                          name: p.functionCall.name,
                          arguments: JSON.stringify(p.functionCall.args || {}),
                        },
                      }],
                    },
                    finish_reason: null,
                  }],
                });
                lastFinish = 'tool_calls';
              }
            }
            const fr = ((g.candidates || [])[0] || {}).finishReason;
            if (fr) lastFinish = fr === 'MAX_TOKENS' ? 'length' : lastFinish;
          }
        }
        if (!sentAny) push(deltaChunk('', model, id));
        push(finishChunk(lastFinish, model, id, usage || undefined));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      } catch (err) {
        push({ error: { message: String((err && err.message) || err), type: 'bridge_error' } });
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      } finally {
        try {
          controller.close();
        } catch (_) {}
      }
    },
  });
}

/* ------------------------------------------------------------------ handler */

function pickUpstreamModel(model, env) {
  const m = String(model || '').trim();
  const primary = (env && env.GEMINI_PRIMARY) || DEFAULT_CHAIN[0];
  if (!m || m === 'thzefoy-vip' || m === 'gemini-4' || m === 'auto') return primary;
  return m;
}

/** Chuỗi model thử lần lượt: model yêu cầu -> env.GEMINI_CHAIN -> DEFAULT_CHAIN. */
export function resolveChain(model, env) {
  const head = pickUpstreamModel(model, env);
  const raw = String((env && env.GEMINI_CHAIN) || '').trim();
  const rest = raw
    ? raw.split(',').map((s) => s.trim()).filter(Boolean)
    : DEFAULT_CHAIN.filter((x) => x !== head);
  return [head, ...rest.filter((x) => x !== head)];
}

function isGroqModel(model) {
  const m = String(model || '').toLowerCase();
  return m.startsWith('groq') || m.startsWith('llama') || m.startsWith('qwen') || m.startsWith('mixtral');
}

/**
 * Xử lý POST /v1/chat/completions.
 * fetchImpl: cho phép inject trong test.
 */
export async function handleChat(body, env, opts) {
  const o = opts || {};
  const fetchImpl = o.fetch || globalThis.fetch;
  const cors = o.cors || {};
  const e = env || {};
  const model = pickUpstreamModel(body && body.model, e);
  const stream = Boolean(body && body.stream);
  const geminiBase = (e.GEMINI_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');

  const json = (obj, status) =>
    new Response(JSON.stringify(obj), {
      status: status || 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors },
    });

  // --- route Groq
  if (isGroqModel(model)) {
    const key = (e.GROQ_API_KEY || '').trim();
    if (!key) return json({ error: { message: 'GROQ_API_KEY chua cau hinh', type: 'config_error' } }, 401);
    const up = await fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ ...body, model: String(model).replace(/^groq-/, '') }),
    });
    return new Response(up.body, {
      status: up.status,
      headers: {
        'Content-Type': up.headers.get('Content-Type') || 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
        ...cors,
      },
    });
  }

  // --- route Gemini
  const key = (e.GEMINI_API_KEY || '').trim();
  if (!key) return json({ error: { message: 'GEMINI_API_KEY chua cau hinh', type: 'config_error' } }, 401);

  const gbody = toGeminiBody(body);
  const wantStream = stream;
  const chain = resolveChain(body && body.model, e);

  let up = null;
  let usedModel = chain[0];
  let lastErr = '';
  for (const m of chain) {
    const url = geminiBase + geminiEndpoint(m) +
      (wantStream ? ':streamGenerateContent?alt=sse' : ':generateContent');
    const r = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(gbody),
    });
    if (r.ok) {
      up = r;
      usedModel = m;
      break;
    }
    lastErr = await r.text();
    // chỉ đổi model khi lỗi thuộc loại "model không tồn tại / hết quota"
    if (![400, 404, 429, 500, 503].includes(r.status)) break;
    if (/API_KEY_INVALID|PERMISSION_DENIED/.test(lastErr)) break;
  }

  if (!up) {
    const txt = lastErr;
    // fallback Groq nếu Gemini lỗi và có key Groq
    const gkey = (e.GROQ_API_KEY || '').trim();
    if (gkey && !isGroqModel(model)) {
      const up2 = await fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gkey}` },
        body: JSON.stringify({ ...body, model: e.GROQ_FALLBACK_MODEL || 'llama-3.3-70b-versatile' }),
      });
      return new Response(up2.body, {
        status: up2.status,
        headers: {
          'Content-Type': up2.headers.get('Content-Type') || 'application/json; charset=utf-8',
          'X-ThZeFoy-Fallback': 'groq',
          ...cors,
        },
      });
    }
    return json({ error: { message: txt.slice(0, 2000), type: 'upstream_error' } }, up.status);
  }

  if (wantStream) {
    return new Response(makeOpenAIStream(up.body, usedModel), {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        ...cors,
      },
    });
  }

  const g = await up.json();
  return json(geminiToOpenAI(g, usedModel, false));
}

export { GEMINI_MODELS, DEFAULT_CHAIN };