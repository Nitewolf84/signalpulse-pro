// api/ai-analysis.js  ─── Vercel Serverless Function
// Place this file at:  /api/ai-analysis.js  in your project root
//
// Required env var in Vercel dashboard:
//   ANTHROPIC_API_KEY = sk-ant-xxxxxxxxxxxxxxxx
//
// What this version adds (Dec 2026):
//   - Only signalpulsepro.com may call it from a browser
//   - Every field is checked against your coin list, so nobody can slip
//     their own text into the prompt and use it as a free Claude chatbot
//   - A simple limit of 20 AI calls per visitor per hour
//   - Error messages no longer show Anthropic's raw error text

const ALLOWED_ORIGINS = [
  "https://signalpulsepro.com",
  "https://www.signalpulsepro.com",
];

// The only coins the AI will talk about. Keep in step with COINS in App.jsx.
const COIN_LIST = {
  BTC: { name: "Bitcoin", cgId: "bitcoin" },
  ETH: { name: "Ethereum", cgId: "ethereum" },
  SOL: { name: "Solana", cgId: "solana" },
  XRP: { name: "XRP", cgId: "ripple" },
  BNB: { name: "BNB", cgId: "binancecoin" },
  ADA: { name: "Cardano", cgId: "cardano" },
  DOGE: { name: "Dogecoin", cgId: "dogecoin" },
  AVAX: { name: "Avalanche", cgId: "avalanche-2" },
  LINK: { name: "Chainlink", cgId: "chainlink" },
  DOT: { name: "Polkadot", cgId: "polkadot" },
  MATIC: { name: "Polygon", cgId: "matic-network" },
  UNI: { name: "Uniswap", cgId: "uniswap" },
  ATOM: { name: "Cosmos", cgId: "cosmos" },
  LTC: { name: "Litecoin", cgId: "litecoin" },
  BCH: { name: "Bitcoin Cash", cgId: "bitcoin-cash" },
  NEAR: { name: "NEAR Protocol", cgId: "near" },
  APT: { name: "Aptos", cgId: "aptos" },
  ARB: { name: "Arbitrum", cgId: "arbitrum" },
  USDC: { name: "USD Coin", cgId: "usd-coin" },
  USDT: { name: "Tether", cgId: "tether" },
};
const STABLES = ["USDC", "USDT"];

// ── Simple rate limit: 20 calls per visitor (IP) per hour ──────────────────
// This lives in memory, so it resets when Vercel starts a fresh copy of the
// function. It stops casual abuse; real accounts (Supabase) are the full fix.
const RATE_LIMIT = 20;
const WINDOW_MS = 60 * 60 * 1000;
const hits = new Map();
function tooManyCalls(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > RATE_LIMIT;
}

// ── Helpers that turn anything into a safe number or symbol ────────────────
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const cleanSymbol = (v) => {
  const s = String(v || "").toUpperCase().trim();
  return COIN_LIST[s] ? s : null;
};
const fmt = (n, d = 2) => {
  if (n == null) return "–";
  if (n >= 1000) return n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  if (n >= 1) return n.toFixed(d);
  return n.toFixed(6);
};

export default async function handler(req, res) {
  // ── CORS: only your own site ──────────────────────────────────────────────
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Browsers always send Origin on a POST. Turn away other websites.
  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).json({ error: "Not allowed" });
  }

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (tooManyCalls(ip)) {
    return res.status(429).json({ error: "Too many AI requests. Please try again in a little while." });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("ANTHROPIC_API_KEY is not set in Vercel environment variables.");
    return res.status(500).json({ error: "AI analysis is not available right now." });
  }

  try {
    const { type, payload } = req.body || {};
    if (!type || !payload || typeof payload !== "object") {
      return res.status(400).json({ error: "Missing type or payload in request body." });
    }

    let prompt = "";

    // ── DEEP ANALYSIS ───────────────────────────────────────────────────────
    if (type === "deep") {
      const symbol = cleanSymbol(payload.coin && payload.coin.symbol);
      if (!symbol) return res.status(400).json({ error: "Unknown coin." });
      const coin = COIN_LIST[symbol];
      const price = num(payload.price);
      const change = num(payload.change) || 0;
      const history = (Array.isArray(payload.history) ? payload.history : [])
        .map(num)
        .filter((n) => n != null)
        .slice(-10);
      const recentPrices = history.map((p) => "$" + fmt(p)).join(", ");

      prompt = `You are a professional crypto trading analyst with deep technical analysis expertise.

Coin: ${coin.name} (${symbol})
Current Price: $${fmt(price)}
24h Change: ${change.toFixed(2)}%
Recent Price History: ${recentPrices || "unavailable"}

Provide a detailed trading analysis. Reply ONLY with valid JSON — no markdown, no code fences, no extra text whatsoever:
{
  "summary": "2 clear sentences describing the current market situation for this coin",
  "signal": "BUY",
  "confidence": 78,
  "shortTermOutlook": "1 to 2 sentences on what to expect in the next 4-24 hours",
  "keyLevels": {
    "support": "$X",
    "resistance": "$Y"
  },
  "bullish": ["bullish factor 1", "bullish factor 2", "bullish factor 3"],
  "bearish": ["bearish risk 1", "bearish risk 2"],
  "targetPrice": "$X",
  "stopLoss": "$X",
  "riskLevel": "MEDIUM",
  "holdPeriod": "4-8 hours",
  "action": "1 clear sentence telling the user exactly what to do right now"
}

signal must be exactly one of: BUY, HODL, EXIT
riskLevel must be exactly one of: LOW, MEDIUM, HIGH`;
    }

    // ── PIVOT ADVISOR ───────────────────────────────────────────────────────
    else if (type === "pivot") {
      const exitSymbol = cleanSymbol(payload.exitSymbol);
      if (!exitSymbol) return res.status(400).json({ error: "Unknown coin." });
      const priceMap = payload.priceMap && typeof payload.priceMap === "object" ? payload.priceMap : {};

      // Market snapshot built only from your coin list, with numbers only
      const snap = Object.entries(COIN_LIST)
        .map(([sym, c]) => {
          const d = priceMap[c.cgId] || {};
          const usd = num(d.usd);
          if (usd == null) return null;
          const ch = num(d.usd_24h_change) || 0;
          return `${sym}: $${fmt(usd)} | 24h: ${ch.toFixed(2)}%`;
        })
        .filter(Boolean)
        .join("\n");

      // Holdings: only known symbols, only numbers
      const holdings = {};
      const portfolio = payload.portfolio && typeof payload.portfolio === "object" ? payload.portfolio : {};
      Object.entries(portfolio).forEach(([sym, h]) => {
        const s = cleanSymbol(sym);
        if (!s || !h || typeof h !== "object") return;
        const amount = num(h.amount);
        if (amount == null) return;
        holdings[s] = { amount, avgBuy: num(h.avgBuy) };
      });

      prompt = `You are a professional crypto day-trading AI advisor.

The user is exiting ${exitSymbol} and wants to pivot to the best opportunity right now.

Current Market Snapshot:
${snap || "unavailable"}

User's Current Holdings: ${JSON.stringify(holdings)}

Pick the single best coin to pivot into. Rules:
- Do NOT suggest ${exitSymbol}
- Do NOT suggest stablecoins (${STABLES.join(", ")}, DAI, BUSD)
- Choose based on momentum and short-term potential

Reply ONLY with valid JSON — no markdown, no code fences, no extra text:
{
  "pivotCoin": "SYMBOL",
  "confidence": 82,
  "exitReason": "1 sentence explaining why exiting ${exitSymbol} makes sense now",
  "entryReason": "1 sentence explaining why this pivot coin is the best choice right now",
  "bullish": ["bullish factor 1", "bullish factor 2", "bullish factor 3"],
  "bearish": ["risk 1", "risk 2"],
  "targetGain": "+7.5%",
  "timeframe": "4-12h",
  "riskLevel": "MEDIUM",
  "stableReason": "1 sentence on how this protects or grows capital"
}

pivotCoin must be a valid symbol from the market snapshot above.
riskLevel must be exactly one of: LOW, MEDIUM, HIGH`;
    }

    else {
      return res.status(400).json({ error: 'Unknown type. Use "deep" or "pivot".' });
    }

    // ── CALL ANTHROPIC ──────────────────────────────────────────────────────
    const anthropicRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        // Haiku 5.5: about an eighth of Haiku 4.5's cost per analysis.
        // To switch back, use model "claude-haiku-4-5-20251001", max_tokens 1000,
        // and remove the thinking line.
        model: "claude-haiku-5-5",
        // Haiku 5.5 counts the same text as about 30% more tokens, so the cap is raised to match.
        max_tokens: 1300,
        // Haiku 5.5 thinks before answering by default. These short JSON answers don't need it,
        // and thinking would add cost and use up max_tokens.
        thinking: { type: "disabled" },
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!anthropicRes.ok) {
      console.error("Anthropic API error:", anthropicRes.status, await anthropicRes.text());
      return res.status(502).json({ error: "AI analysis is busy right now. Please try again." });
    }

    const data = await anthropicRes.json();
    const rawText = (data.content || [])
      .map((b) => b.text || "")
      .join("")
      .replace(/```json\s*/g, "")
      .replace(/```\s*/g, "")
      .trim();

    if (!rawText) {
      return res.status(502).json({ error: "AI analysis came back empty. Please try again." });
    }

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (parseErr) {
      console.error("JSON parse error. Raw text:", rawText);
      return res.status(502).json({ error: "AI analysis could not be read. Please try again." });
    }

    return res.status(200).json(parsed);
  } catch (err) {
    console.error("ai-analysis handler error:", err);
    return res.status(500).json({ error: "Something went wrong. Please try again." });
  }
}
