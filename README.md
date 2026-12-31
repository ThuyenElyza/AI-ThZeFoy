# SIEU AI — Gemini 4 & Groq Engine (v2.2 Pro)

Web chat chay tren **GitHub Pages** voi **Gemini (Google)** va **Groq** lam du phong, khong luu API key trong ma nguon cong khai.

## Tinh nang noi bat

- **📦 Gui file nang (`.zip`, `.java`, `.txt` va ma nguon):** Ho tro file toi da 100MB, tu dong giai nen `.zip` ngay tren trinh duyet (JSZip), loc file nhi phan, tao cay thu muc, giu file trong RAM cua phien (khong tran `localStorage`) va tu can chinh dung luong theo tung bo may AI.
- **🌐 Tu kiem tra web:** Tu dong nhan dien URL trong tin nhan, doc trang web truc tiep (qua Cloudflare Worker `/fetch-url` khong vuong CORS hoac qua Jina Reader/Fetch truc tiep) + bat Google Search Grounding tren Gemini.
- **🧠 Do thong minh lam nhiem vu:** 3 che do (`⚡ Nhanh`, `🧠 Thong minh`, `🚀 Nhiem vu sau`), hien thi suy luan co the mo/dong (`💭 Qua trinh suy luan`).
- **∞ Khong ngat van ban:** Nang `maxOutputTokens` len `65536`, stream SSE tren ca Gemini & Groq, tu dong phat hien `MAX_TOKENS`/`length`/code block chua dong de **viet tiep lien mach (toi da 5 vong)** + co nut `➕ Viet tiep` thu cong.
- **📋 Sao chep & ⏹ Dung:** Nut **Sao chep** tren tung tin nhan va tung khung code (`Copy`), nut **⏹ Dung** (hoac phim `Esc`) ngat stream ngay nhung van giu nguyen toan bo noi dung da hien.

## Cach 1: Dung ngay tren GitHub Pages (khong can server)

1. Mo https://thuyenelyza.github.io/AI-ThZeFoy/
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
