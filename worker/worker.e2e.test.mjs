/**
 * worker.e2e.test.mjs — gọi thẳng worker.js default.fetch (không cần Cloudflare),
 * mock upstream Google để chứng minh route /v1/chat/completions hoạt động.
 * Chạy: node --test worker/worker.e2e.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.js';

const realFetch = globalThis.fetch;
const enc = new TextEncoder();

function geminiSSEStream() {
  return new ReadableStream({
    start(c) {
      c.enqueue(enc.encode('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Xin chào ' }] } }] }) + '\n\n'));
      c.enqueue(enc.encode('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ba!' }] }, finishReason: 'STOP' }] }) + '\n\n'));
      c.close();
    },
  });
}

function mockFetch(calls) {
  return async (url, init) => {
    calls.push(String(url));
    if (String(url).includes('generativelanguage.googleapis.com')) {
      const body = JSON.parse(init.body);
      if (String(url).includes('streamGenerateContent')) {
        return new Response(geminiSSEStream(), { headers: { 'Content-Type': 'text/event-stream' } });
      }
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'ok non-stream' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 2, totalTokenCount: 3 },
      }), { headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 500 });
  };
}

test('worker: /health báo openaiCompatible', async () => {
  const r = await worker.fetch(new Request('https://w.example/health'), { GEMINI_API_KEY: 'k' });
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.equal(j.openaiCompatible, '/v1/chat/completions');
});

test('worker: GET /v1/models', async () => {
  const r = await worker.fetch(new Request('https://w.example/v1/models'), {});
  const j = await r.json();
  assert.equal(j.object, 'list');
  assert.ok(j.data.find((m) => m.id === 'gemini-4-pro'));
});

test('worker: POST /v1/chat/completions stream', async () => {
  const calls = [];
  globalThis.fetch = mockFetch(calls);
  try {
    const r = await worker.fetch(new Request('https://w.example/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://thuyenelyza.github.io' },
      body: JSON.stringify({ model: 'gemini-4-pro', stream: true, messages: [{ role: 'user', content: 'chào' }] }),
    }), { GEMINI_API_KEY: 'key-test' });

    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /event-stream/);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');

    const txt = await r.text();
    const blocks = txt.split(/\r?\n\r?\n/).filter(Boolean);
    const parsed = blocks.map((b) => b.slice(b.indexOf('data:') + 5).trim());
    assert.equal(parsed[parsed.length - 1], '[DONE]');
    const text = parsed.filter((p) => p !== '[DONE]')
      .map((p) => JSON.parse(p).choices[0].delta.content || '').join('');
    assert.equal(text, 'Xin chào ba!');
    assert.ok(calls[0].includes(':streamGenerateContent'));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('worker: POST /v1/chat/completions non-stream', async () => {
  const calls = [];
  globalThis.fetch = mockFetch(calls);
  try {
    const r = await worker.fetch(new Request('https://w.example/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-4-flash', messages: [{ role: 'user', content: 'x' }] }),
    }), { GEMINI_API_KEY: 'key-test' });
    const j = await r.json();
    assert.equal(j.choices[0].message.content, 'ok non-stream');
    assert.equal(j.usage.total_tokens, 3);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('worker: body JSON hỏng -> 400', async () => {
  const r = await worker.fetch(new Request('https://w.example/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{hỏng',
  }), { GEMINI_API_KEY: 'k' });
  assert.equal(r.status, 400);
});