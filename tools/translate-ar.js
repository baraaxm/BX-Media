#!/usr/bin/env node
/*
 * translate-ar.js  (zero dependencies, Node 18+)
 *
 * Translates every English string on the site that has no Arabic version yet,
 * using the OpenAI API, saves the results in i18n/ar.json (the translation
 * memory), then rebuilds the site so /ar/ is up to date.
 *
 *   node tools/translate-ar.js               translate what's missing, then rebuild
 *   node tools/translate-ar.js --dry-run     only count what's missing
 *   node tools/translate-ar.js --redo "text" re-translate entries whose English contains "text"
 *
 * Options: --model <id> (default gpt-6.2-sol, or OPENAI_MODEL)
 *          --effort <low|medium|high> (default medium, or OPENAI_REASONING_EFFORT)
 *          --concurrency <n> (default 4)
 *
 * The API key comes from OPENAI_API_KEY, or from a .env file in the repo root
 * (OPENAI_API_KEY=sk-...). .env is git-ignored. Only text that is already
 * public on bx.media is sent to the API.
 *
 * Voice and terminology live in i18n/glossary.md, which is sent with every request.
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const H = require("./lib/html");
const i18n = require("./i18n-ar");

const ROOT = path.resolve(__dirname, "..");

/* ---------- options ---------- */

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? def : argv[i + 1];
};
const DRY = argv.includes("--dry-run");
const REDO = opt("redo", null);
const CONCURRENCY = Number(opt("concurrency", 4));

function loadEnv() {
  const file = path.join(ROOT, ".env");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv();
const MODEL = opt("model", process.env.OPENAI_MODEL || "gpt-6.2-sol");
const EFFORT = opt("effort", process.env.OPENAI_REASONING_EFFORT || "medium");
const KEY = process.env.OPENAI_API_KEY;

/* ---------- prompt ---------- */

const GLOSSARY = fs.readFileSync(path.join(ROOT, "i18n/glossary.md"), "utf8");

const SYSTEM = `You are the senior Arabic copywriter for BX Media Automotive (bx.media), a premium automotive video production and performance marketing agency in Riyadh, Saudi Arabia. You are localising its English website into Arabic for Saudi readers: owners of car detailing, PPF, ceramic coating and tint centres; marketing managers at car dealerships and distributors; and automotive brands launching in Saudi Arabia and the GCC.

Write the Arabic the way a leading Saudi agency would write its own website. It must never read like a translation:
- Rewrite for meaning, tone and impact, not word for word. Restructure sentences so they read as if they were written in Arabic first. Avoid literal calques of English idioms.
- Natural Modern Standard Arabic for Saudi business readers: confident, warm, direct, premium. Everyday Saudi marketing vocabulary is welcome where it is what people really say; no heavy dialect.
- Keep the brand voice: specialist in cars, cinematic, focused on real business results, a partner rather than a supplier.
- Headlines short and punchy. Buttons and calls to action short and action-led.
- Keep the same facts, numbers, claims and level of certainty as the English. Do not add, drop or soften information. No emojis.
- Use the terminology in the glossary consistently across the whole site.

Format rules:
1. Each item has an id, a type and text. Return exactly one translation per id.
2. Items of type "html" contain placeholder tags such as <x1>…</x1> and <x2/>. Keep every placeholder exactly once, with the same number, around the Arabic words that correspond to the English inside it. You may move placeholders to fit Arabic word order. Do not add other tags or attributes. Keep HTML entities such as &amp; valid.
3. Items of type "text" are plain text. Return plain text only.
4. Keep unchanged: brand, model, client and company names in Latin script, @handles, phone numbers, emails, URLs, and any Arabic already in the text.
5. Use Western digits (0-9) and keep every figure exactly.
7. Never use the em dash. Use a comma, a full stop or a colon instead.
6. If an item is only a name or a code that should stay as it is, return it unchanged.

Glossary and voice notes:
${GLOSSARY}`;

const SCHEMA = {
  type: "object",
  properties: {
    translations: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "string" }, ar: { type: "string" } },
        required: ["id", "ar"],
        additionalProperties: false,
      },
    },
  },
  required: ["translations"],
  additionalProperties: false,
};

const { simplify, restore } = require("./lib/placeholders");

/* ---------- pages and missing strings ---------- */

function sitePages() {
  const out = [];
  const skipDirs = new Set([".git", "ar", "dashboard", "node_modules", "assets", "content", "data", "tools", "i18n", ".claude"]);
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!skipDirs.has(e.name)) walk(rel);
      } else if (e.name.endsWith(".html") && rel !== "project-details.html") out.push(rel);
    }
  };
  walk("");
  return out;
}

function pageTitle(html) {
  const m = html.match(/<title>([\s\S]*?)<\/title>/);
  return m ? H.decode(m[1]).trim() : "";
}

/* ---------- API ---------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callApi(payload, attempt = 1) {
  const body = {
    model: MODEL,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: JSON.stringify(payload) },
    ],
    response_format: { type: "json_schema", json_schema: { name: "translations", strict: true, schema: SCHEMA } },
  };
  if (EFFORT && EFFORT !== "none") body.reasoning_effort = EFFORT;
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw Object.assign(new Error("The OpenAI API key was rejected (401). Check OPENAI_API_KEY."), { fatal: true });
  if (res.status === 404) throw Object.assign(new Error(`Model "${MODEL}" not found. Pass --model <id>.`), { fatal: true });
  if (res.status === 429 || res.status >= 500) {
    if (attempt >= 5) throw new Error(`API error ${res.status} after ${attempt} attempts`);
    await sleep(2000 * 2 ** attempt);
    return callApi(payload, attempt + 1);
  }
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(`API error ${res.status}: ${JSON.stringify(data.error || data).slice(0, 300)}`), { fatal: res.status === 400 });
  const content = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  return JSON.parse(content).translations;
}

/* ---------- run ---------- */

async function main() {
  execFileSync(process.execPath, [path.join(__dirname, "build-site.js")], { stdio: "inherit" });

  const cache = i18n.loadCache(ROOT);
  if (REDO) {
    let n = 0;
    for (const [k, e] of Object.entries(cache.entries)) {
      if (e.en.includes(REDO)) {
        delete cache.entries[k];
        n++;
      }
    }
    console.log(`--redo: cleared ${n} entries containing "${REDO}".`);
  }

  // Missing strings, grouped by the first page they appear on (for context).
  const seen = new Set();
  const groups = [];
  for (const f of sitePages()) {
    const html = fs.readFileSync(path.join(ROOT, f), "utf8");
    const items = i18n.collect(html).filter((it) => {
      const k = i18n.keyOf(it.text);
      if (cache.entries[k] || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (items.length) groups.push({ url: i18n.fileToPath(f), title: pageTitle(html), items });
  }
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const chars = groups.reduce((n, g) => n + g.items.reduce((m, it) => m + it.text.length, 0), 0);
  console.log(`${total} strings to translate (${chars.toLocaleString("en-US")} characters) across ${groups.length} pages.`);
  if (DRY || !total) return finish(cache, 0);

  if (!KEY) {
    console.error(
      "\nNo OpenAI API key found. Add it to a .env file in the repo root:\n\n  OPENAI_API_KEY=sk-...\n\n" +
        "or run: OPENAI_API_KEY=sk-... node tools/translate-ar.js"
    );
    process.exit(1);
  }
  console.log(`Model: ${MODEL} (reasoning effort: ${EFFORT})`);

  // Batches of up to 30 strings / ~6,000 characters, kept within one page.
  const batches = [];
  for (const g of groups) {
    let cur = [];
    let size = 0;
    for (const it of g.items) {
      if (cur.length && (cur.length >= 30 || size + it.text.length > 6000)) {
        batches.push({ g, items: cur });
        cur = [];
        size = 0;
      }
      cur.push(it);
      size += it.text.length;
    }
    if (cur.length) batches.push({ g, items: cur });
  }

  let done = 0;
  const failed = [];
  const runBatch = async ({ g, items }, note) => {
    const prepared = items.map((it, i) => {
      const s = it.kind === "html" ? simplify(it.text) : { simple: it.text, map: null };
      return { id: String(i + 1), it, ...s };
    });
    const payload = {
      page: { url: `https://bx.media${g.url}`, title: g.title },
      ...(note ? { note } : {}),
      items: prepared.map((p) => ({ id: p.id, type: p.it.kind, text: p.simple })),
    };
    const out = await callApi(payload);
    const byId = Object.fromEntries((out || []).map((t) => [t.id, t.ar]));
    for (const p of prepared) {
      try {
        const ar = byId[p.id];
        if (typeof ar !== "string" || !ar.trim()) throw new Error("no translation returned");
        const full = (p.map ? restore(ar, p.map) : ar).trim();
        cache.entries[i18n.keyOf(p.it.text)] = { en: p.it.text, ar: full };
        done++;
      } catch (e) {
        failed.push({ g, it: p.it, error: e.message });
      }
    }
    i18n.saveCache(ROOT, cache);
    process.stdout.write(`\r  translated ${done}/${total}`);
  };

  const pool = async (jobs, fn) => {
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        try {
          await fn(job);
        } catch (e) {
          if (e.fatal) throw e;
          job.items.forEach((it) => failed.push({ g: job.g, it, error: e.message }));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
  };

  await pool(batches, (b) => runBatch(b));

  // One retry, item by item, for anything that failed validation.
  if (failed.length) {
    const retry = failed.splice(0);
    console.log(`\nRetrying ${retry.length} strings one by one...`);
    await pool(
      retry.map((f) => ({ g: f.g, items: [f.it], error: f.error })),
      (b) => runBatch(b, `A previous attempt failed (${b.error}). Keep every placeholder tag exactly once.`)
    );
  }
  console.log("");
  if (failed.length) {
    console.log(`${failed.length} strings could not be translated:`);
    failed.forEach((f) => console.log(`  - ${f.it.text.slice(0, 90)} (${f.error})`));
  }
  finish(cache, failed.length);
}

function finish(cache, failedCount) {
  i18n.saveCache(ROOT, cache);
  if (!DRY) execFileSync(process.execPath, [path.join(__dirname, "build-site.js")], { stdio: "inherit" });
  if (failedCount) process.exitCode = 1;
}

main().catch((e) => {
  console.error("\n" + e.message);
  process.exit(1);
});
