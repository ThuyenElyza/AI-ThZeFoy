# SIEU AI — Gemini 4 & Groq Engine

Web chat chay tren **GitHub Pages** voi **Gemini (Google)** va **Groq** lam du phong, khong luu API key trong ma nguon cong khai de tranh bi Google/Groq tu dong khoa (revoke).

## Noi dung goi

| Tep | Vai tro |
|---|---|
| `index.html` | Toan bo ung dung chat (UI + streaming SSE + cai dat API Key / Proxy). |
| `models.json` | Cau hinh chuoi model, timeout, va `proxy_url` tuy chon. |
| `404.html` | Tu chuyen ve `index.html` tren GitHub Pages. |
| `.nojekyll` | Tat Jekyll de GitHub Pages phuc vu file tinh nguyen ban. |
| `worker/worker.js` | Cloudflare Worker proxy mien phi de giu bi mat API key khi chia se web dung chung. |

## Cach 1: Dung ngay tren GitHub Pages (khong can server)

1. Mo trang web: `https://thuyenelyza.github.io/AI-ThZeFoy/`
2. Bam nut **⚙️** o goc phai tren.
3. Dan **Gemini API Key** (lay mien phi tai https://aistudio.google.com/apikey) va/hoac **Groq API Key** (lay mien phi tai https://console.groq.com/keys).
4. Bam **Kiem tra ket noi** -> **Luu cai dat** va bat dau chat.

Key chi luu cuc bo trong `localStorage` cua trinh duyet, khong bao gio day len GitHub.

## Cach 2: Cho moi nguoi dung chung khong can nhap key (Cloudflare Workers — Mien phi)

1. Vao https://dash.cloudflare.com -> **Workers & Pages** -> **Create** -> **Create Worker** (dat ten vi du `sieu-ai-proxy`).
2. Bam **Edit code**, dan toan bo noi dung tep `worker/worker.js` vao roi bam **Deploy**.
3. Vao tab **Settings** -> **Variables and Secrets** -> **Add** (chon kieu **Secret**):
   - `GEMINI_API_KEY`: API key Google AI Studio moi cua ban
   - `GROQ_API_KEY`: API key Groq moi cua ban
   - *(Tuy chon)* `ALLOWED_ORIGIN` (kieu Text): `https://thuyenelyza.github.io`
4. Copy URL Worker (dang `https://sieu-ai-proxy.<ten-ban>.workers.dev`) va dien vao truong `"proxy_url"` trong `models.json` (hoac `DEFAULT_PROXY_URL` trong `index.html`), sau do commit & push len GitHub.

Tu luc do, bat ky ai mo trang GitHub Pages deu chat duoc ngay ma API key cua ban hoan toan bi mat va khong bi khoa.
