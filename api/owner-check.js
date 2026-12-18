// api/owner-check.js  ─── Vercel Serverless Function
// Checks the owner key on the server, so the key is never in your public code.
//
// Required env var in Vercel dashboard:
//   OWNER_KEY = a long random secret only you know (NOT the old one)

import crypto from "crypto";

const ALLOWED_ORIGINS = [
  "https://signalpulsepro.com",
  "https://www.signalpulsepro.com",
];

// Slow down guessing: 5 tries per visitor (IP) per 15 minutes
const MAX_TRIES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const tries = new Map();

export default async function handler(req, res) {
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  if (origin && !ALLOWED_ORIGINS.includes(origin)) return res.status(403).json({ ok: false });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  const now = Date.now();
  const recent = (tries.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_TRIES) {
    return res.status(429).json({ ok: false, error: "Too many tries. Wait 15 minutes." });
  }

  const secret = process.env.OWNER_KEY || "";
  const given = String((req.body && req.body.key) || "");
  if (secret.length < 16 || given.length === 0) {
    recent.push(now);
    tries.set(ip, recent);
    return res.status(401).json({ ok: false });
  }

  // Compare in constant time so the key can't be guessed letter by letter
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(secret).digest();
  const ok = crypto.timingSafeEqual(a, b);

  if (!ok) {
    recent.push(now);
    tries.set(ip, recent);
    return res.status(401).json({ ok: false });
  }
  tries.delete(ip);
  return res.status(200).json({ ok: true });
}
