/**
 * bridge.test.mjs — kiểm thử openai_bridge.js bằng node:test, không cần mạng.
 * Chạy: node --test worker/bridge.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toGeminiBody, geminiToOpenAI, makeOpenAIStream, handleChat, listModels, deltaChunk,
} from './openai_bridge.js';

const enc = new TextEncoder();

function geminiSSE(pieces) {
  return new ReadableStream({
    start(c) {
      for (const p of pieces) {
        c.enqueue(enc.encode('data: ' + JSON.stringify(p) + '\r\n\r\n'));
      }
      c.close();
    },
  });
}

async function drainSSE(res) {
  const txt = await res.text();
  const out = [];
  for (const block of txt.split(/\r?\n\r?\n/)) {
    const line = block.split(/\r?\n/).find((l) => l.startsWith('data:'));
    if (!line) continue;
    const p = line.slice(5).trim();
    if (p === '[DONE]') {
      out.push('[DONE]');
      continue;
    }
    out.push(JSON.parse(p));
  }
  return out;
}

test('toGeminiBody: system + assistant + tools', () => {
  const g = toGeminiBody({
    model: 'gemini-4-pro',
    messages: [
      { role: 'system', content: 'luật gốc' },
      { role: 'user', content: 'chạy ls' },
      { role: 'assistant', content: '', tool_calls: [{ id: '1', type: 'function', function: { name: 'run', arguments: '{"cmd":"ls"}' } }] },
      { role: 'tool', name: 'run', content: 'a.txt' },
    ],
    tools: [{ type: 'function', function: { name: 'run', description: 'shell', parameters: { type: 'object', properties: { cmd: { type: 'string' } } } } }],
    temperature: 0.3,
    max_tokens: 4096,
    stop: ['END'],
  });
  assert.equal(g.systemInstruction.parts[0].text, 'luật gốc');
  assert.equal(g.contents.length, 3);
  assert.equal(g.contents[1].role, 'model');
  assert.equal(g.contents[1].parts[0].functionCall.name, 'run');
  assert.deepEqual(g.contents[1].parts[0].functionCall.args, { cmd: 'ls' });
  assert.equal(g.contents[2].parts[0].functionResponse.name, 'run');
  assert.equal(g.contents[2].parts[0].functionResponse.response.result, 'a.txt');
  assert.equal(g.generationConfig.temperature, 0.3);
  assert.equal(g.generationConfig.maxOutputTokens, 4096);
  assert.deepEqual(g.generationConfig.stopSequences, ['END']);
  assert.equal(g.tools[0].functionDeclarations[0].name, 'run');
});

test('toGeminiBody: rỗng vẫn hợp lệ', () => {
  const g = toGeminiBody({ messages: [] });
  assert.equal(g.contents.length, 1);
  assert.equal(g.contents[0].role, 'user');
});

test('geminiToOpenAI: text + usage', () => {
  const o = geminiToOpenAI({
    candidates: [{ content: { parts: [{ text: 'chào ba' }] }, finishReason: 'MAX_TOKENS' }],
    usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3, totalTokenCount: 10 },
  }, 'gemini-4-pro', false);
  assert.equal(o.choices[0].message.content, 'chào ba');
  assert.equal(o.choices[0].finish_reason, 'length');
  assert.equal(o.usage.total_tokens, 10);
  assert.equal(o.object, 'chat.completion');
});

test('geminiToOpenAI: functionCall -> tool_calls', () => {
  const o = geminiToOpenAI({
    candidates: [{ content: { parts: [{ functionCall: { name: 'exec', args: { c: 'whoami' } } }] } }],
  }, 'm', false);
  assert.equal(o.choices[0].message.tool_calls[0].function.name, 'exec');
  assert.deepEqual(JSON.parse(o.choices[0].message.tool_calls[0].function.arguments), { c: 'whoami' });
  assert.equal(o.choices[0].finish_reason, 'tool_calls');
});

test('makeOpenAIStream: ghép delta khớp text gốc + DONE', async () => {
  const s = makeOpenAIStream(geminiSSE([
    { candidates: [{ content: { parts: [{ text: 'Việt' }] } }] },
    { candidates: [{ content: { parts: [{ text: ' Nam' }] } }] },
    { candidates: [{ content: { parts: [{ text: '!' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 5 } },
  ]), 'gemini-4-pro');

  const evs = await drainSSE(new Response(s));
  assert.equal(evs[evs.length - 1], '[DONE]');
  const text = evs.filter((e) => e !== '[DONE]' && e.choices[0].delta.content)
    .map((e) => e.choices[0].delta.content).join('');
  assert.equal(text, 'Việt Nam!');
  const last = evs[evs.length - 2];
  assert.equal(last.choices[0].finish_reason, 'stop');
  assert.ok(last.usage);
});

test('makeOpenAIStream: functionCall trong stream -> tool_calls delta', async () => {
  const s = makeOpenAIStream(geminiSSE([
    { candidates: [{ content: { parts: [{ functionCall: { name: 'ls', args: { p: '/' } } }] } }] },
  ]), 'm');
  const evs = await drainSSE(new Response(s));
  const tc = evs.find((e) => e !== '[DONE]' && e.choices[0].delta.tool_calls);
  assert.ok(tc);
  assert.equal(tc.choices[0].delta.tool_calls[0].function.name, 'ls');
});

test('handleChat: thiếu key -> 401', async () => {
  const r = await handleChat({ messages: [{ role: 'user', content: 'x' }] }, {}, {});
  assert.equal(r.status, 401);
  const j = await r.json();
  assert.match(j.error.message, /GEMINI_API_KEY/);
});

test('handleChat: non-stream qua Gemini', async () => {
  const fakeFetch = async (url, init) => {
    assert.match(url, /:generateContent$/);
    const body = JSON.parse(init.body);
    assert.equal(body.contents[0].parts[0].text, 'ping');
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'pong' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
    }), { headers: { 'Content-Type': 'application/json' } });
  };
  const r = await handleChat({ model: 'gemini-4-pro', messages: [{ role: 'user', content: 'ping' }] },
    { GEMINI_API_KEY: 'k' }, { fetch: fakeFetch });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.choices[0].message.content, 'pong');
});

test('handleChat: stream qua Gemini', async () => {
  const fakeFetch = async (url) => {
    assert.match(url, /:streamGenerateContent\?alt=sse/);
    return new Response(geminiSSE([
      { candidates: [{ content: { parts: [{ text: 'a' }] } }] },
      { candidates: [{ content: { parts: [{ text: 'b' }] }, finishReason: 'STOP' }] },
    ]), { headers: { 'Content-Type': 'text/event-stream' } });
  };
  const r = await handleChat({ model: 'gemini-4-pro', stream: true, messages: [{ role: 'user', content: 'x' }] },
    { GEMINI_API_KEY: 'k' }, { fetch: fakeFetch });
  assert.match(r.headers.get('content-type'), /event-stream/);
  const evs = await drainSSE(r);
  const text = evs.filter((e) => e !== '[DONE]' && e.choices[0].delta.content).map((e) => e.choices[0].delta.content).join('');
  assert.equal(text, 'ab');
});

test('handleChat: Gemini lỗi -> fallback Groq', async () => {
  const fakeFetch = async (url) => {
    if (url.includes('googleapis.com')) {
      return new Response('quota exceeded', { status: 429 });
    }
    return new Response(JSON.stringify({ id: 'x', choices: [{ message: { content: 'groq trả lời' } }] }),
      { headers: { 'Content-Type': 'application/json' } });
  };
  const r = await handleChat({ model: 'gemini-4-pro', messages: [{ role: 'user', content: 'x' }] },
    { GEMINI_API_KEY: 'k', GROQ_API_KEY: 'g' }, { fetch: fakeFetch });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-thzefoy-fallback'), 'groq');
  const j = await r.json();
  assert.equal(j.choices[0].message.content, 'groq trả lời');
});

test('listModels: có gemini-4-pro', () => {
  const l = listModels();
  assert.equal(l.object, 'list');
  assert.ok(l.data.some((m) => m.id === 'gemini-4-pro'));
});

test('deltaChunk: đúng shape chunk', () => {
  const c = deltaChunk('hi', 'm');
  assert.equal(c.object, 'chat.completion.chunk');
  assert.equal(c.choices[0].delta.content, 'hi');
  assert.equal(c.choices[0].finish_reason, null);
});