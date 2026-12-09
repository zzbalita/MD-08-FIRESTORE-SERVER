const staticOrigins = [
  "http://localhost:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:8080",
  "http://127.0.0.1:8080",
  "http://192.168.1.7:8080",
  "http://192.168.1.5:8080",
  "https://md-08-firestore-admin.vercel.app",
  // Capacitor native apps (Android / iOS)
  "https://localhost",
  "capacitor://localhost",
];

/** Extra origins from Railway/env: CORS_ORIGINS=https://store.vercel.app,https://admin.vercel.app */
function envOrigins() {
  const raw = process.env.CORS_ORIGINS || "";
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const allowedOrigins = [...staticOrigins, ...envOrigins()];

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  // Local web apps on LAN (Store Vite :5173, Flutter/legacy :8080)
  if (/^http:\/\/192\.168\.\d+\.\d+:(5173|8080|3000)$/.test(origin)) return true;
  // Vercel preview / production URLs for store or admin
  if (/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin)) return true;
  // ngrok tunnels (temporary public HTTPS for local API)
  if (/^https:\/\/[a-z0-9-]+\.ngrok(-free)?\.dev$/.test(origin)) return true;
  if (/^https:\/\/[a-z0-9-]+\.ngrok-free\.app$/.test(origin)) return true;
  return false;
}

module.exports = { allowedOrigins, isAllowedOrigin };
