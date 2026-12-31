# ThZeFoy AI Team — Gemini 4 & Groq Engine (v2.3 VIP)

**Create By Thuyên** · Team: **ThZeFoy AI Team**

Web chat chay tren **GitHub Pages** voi **Gemini (Google)** va **Groq** lam du phong, khong luu API key trong ma nguon cong khai.

---

## Thong tin ban phat hanh

| Muc | Gia tri |
|---|---|
| Ten san pham | ThZeFoy AI Team |
| Phien ban | 2.3 VIP |
| Tac gia | Create By Thuyên |
| Engine | Gemini 4 (primary) → Groq 120B (fallback) |
| Giao dien | `index.html` (GitHub Pages) + `worker/worker.js` (Cloudflare Worker proxy) |
| Goi dich vu | VIP • Khong gioi han |

## Tinh nang noi bat

- **📦 Gui file nang (`.zip`, `.java`, `.txt` va ma nguon):** Ho tro file toi da 100MB, tu dong giai nen `.zip` ngay tren trinh duyet (JSZip), loc file nhi phan, tao cay thu muc, giu file trong RAM cua phien (khong tran `localStorage`) va tu can chinh dung luong theo tung bo may AI.
- **🌐 Tu kiem tra web:** Tu dong nhan dien URL trong tin nhan, doc trang web truc tiep (qua Cloudflare Worker `/fetch-url` khong vuong CORS hoac qua Jina Reader/Fetch truc tiep) + bat Google Search Grounding tren Gemini.
- **🧠 Do thong minh lam nhiem vu:** 3 che do (`⚡ Nhanh`, `🧠 Thong minh`, `🚀 Nhiem vu sau`), hien thi suy luan co the mo/dong (`💭 Qua trinh suy luan`).
- **∞ Khong ngat van ban:** Nang `maxOutputTokens` len `65536`, stream SSE tren ca Gemini & Groq, tu dong phat hien `MAX_TOKENS`/`length`/code block chua dong de **viet tiep lien mach (toi da 5 vong)** + co nut `➕ Viet tiep` thu cong.
- **📋 Sao chep & ⏹ Dung:** Nut **Sao chep** tren tung tin nhan va tung khung code (`Copy`), nut **⏹ Dung** (hoac phim `Esc`) ngat stream ngay nhung van giu nguyen toan bo noi dung da hien.

## Cach 1: Dung ngay tren GitHub Pages (khong can server)

1. Mo `https://thuyenelyza.github.io/AI-ThZeFoy/` (hoac domain rieng cua ban).
2. Bam **⚙️** o goc phai -> dan **Gemini API Key** (https://aistudio.google.com/apikey) va/hoac **Groq API Key** (https://console.groq.com/keys).
3. Bam **🔍 Kiem tra ket noi** -> **💾 Luu cai dat** va bat dau chat.

## Cach 2: Dung chung cho moi nguoi + Kiem tra moi web khong vuong CORS (Cloudflare Workers)

1. Vao https://dash.cloudflare.com -> **Workers & Pages** -> **Create Worker**.
2. Bam **Edit code**, dan toan bo `worker/worker.js` -> **Deploy**.
3. Trong **Settings -> Variables and Secrets**, them **Secret**:
   - `GEMINI_API_KEY`: Key Google AI Studio moi
   - `GROQ_API_KEY`: Key Groq Console moi
   - *(Tuy chon)* `ALLOWED_ORIGIN`: `https://thuyenelyza.github.io`
4. Dien URL Worker vao `"proxy_url"` trong `models.json` (hoac trong muc ⚙️ tren web).

Worker mac dinh co ten `thzefoy-ai-team` (xem `worker/wrangler.toml`).

## Cau truc thu muc

```
index.html            # Toan bo UI + engine goi Gemini/Groq (single-file, khong build)
models.json           # Cau hinh engine, version, thong tin team/tac gia
404.html              # Redirect ve index
worker/worker.js      # Cloudflare Worker: proxy /chat, /fetch-url, kiem tra key
worker/wrangler.toml  # Cau hinh deploy Worker
```

## Nhat ky thay doi

### v2.3 VIP — 2026
- Doi ten san pham: **SIEU AI → ThZeFoy AI Team** toan bo UI, system prompt, Worker User-Agent, `models.json`, `404.html`, `wrangler.toml`.
- Them dong dinh danh **Create By Thuyên** o header va modal Thong tin (2 the: Team / Tac gia).
- Nhan goi dich vu hien thi **VIP • Khong gioi han**.
- Giu nguyen key `localStorage` (`sieuAI_*`) de nguoi dung cu khong mat cau hinh API key / che do da luu.

### v2.2 Pro — 2025
- Ho tro gui file nang 100MB, giai nen ZIP tren trinh duyet.
- Tu kiem tra web qua Worker proxy.
- 3 che do thong minh + tu dong viet tiep khi bi cat van ban.

---

© ThZeFoy AI Team — Create By Thuyên
---

## API OpenAI-compatible (v2.4 bridge) — dùng cho Antigravity / client khác

Worker có thêm `worker/openai_bridge.js`, biến Worker thành endpoint chuẩn OpenAI:

| Route | Method | Ghi chú |
|---|---|---|
| `/v1/models` | GET | danh sách model (`thzefoy-vip`, `gemini-4-helium`, `groq-gpt-oss-120b`…) |
| `/v1/chat/completions` | POST | OpenAI body → Gemini, hỗ trợ `stream`, `tools`, `tool_choice`, `response_format` |

- Chain model: `GEMINI_PRIMARY` (mặc định `gemini-4-helium`) → `GEMINI_CHAIN` (env, phẩy) → Gemimi lỗi 429/404/5xx → fallback Groq `GROQ_FALLBACK_MODEL`.
- Upload `openai_bridge.js` **cùng thư mục** với `worker.js` (Worker ES module import tương đối).
- Test offline: `node --test worker/bridge.test.mjs worker/worker.e2e.test.mjs`

```bash
curl -s "$WORKER/v1/chat/completions" -H 'Content-Type: application/json' \
  -d '{"model":"thzefoy-vip","stream":true,"messages":[{"role":"user","content":"ping"}]}'
```
