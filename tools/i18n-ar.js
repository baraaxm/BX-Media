/*
 * i18n-ar.js  (zero dependencies)
 *
 * Builds the Arabic site under /ar/ from the English pages and a translation
 * memory, i18n/ar.json. No network calls happen here: tools/translate-ar.js
 * fills the memory through the OpenAI API, and tools/build-site.js calls
 * buildArabic() at the end of every build.
 *
 * What gets translated on each page:
 *   - every block of visible text (headings, paragraphs, list items, buttons,
 *     labels, options...), sent as an HTML fragment so inline links and bold
 *     text stay in place
 *   - alt / title / aria-label / placeholder and the data-* captions used by
 *     the video lightbox and story steps
 *   - <title>, meta description, Open Graph and Twitter text
 *   - text fields of the JSON-LD structured data
 *   - the prefilled message in wa.me WhatsApp links
 *
 * A page is only published in Arabic when every one of its strings has a
 * translation. Only those pages get the language switch and hreflang links,
 * so nobody lands on a half-English Arabic page.
 *
 * To fix a translation by hand, edit its "ar" value in i18n/ar.json and
 * rebuild. The key is a hash of the English text, so the fix stays until the
 * English changes.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const H = require("./lib/html");

const CACHE_FILE = "i18n/ar.json";

const INLINE = new Set(["a", "abbr", "b", "bdi", "br", "cite", "code", "em", "i", "img", "mark", "q", "s", "small", "span", "strong", "sub", "sup", "time", "u"]);
const SKIP = new Set(["script", "style", "svg", "noscript", "template", "iframe", "video", "head"]);
const ATTRS = ["alt", "title", "aria-label", "placeholder", "data-title", "data-description", "data-project", "data-name"];
const META = new Set(["description", "og:title", "og:description", "twitter:title", "twitter:description", "og:image:alt"]);
const LD_KEYS = new Set(["name", "headline", "description", "text", "abstract", "serviceType", "audienceType", "genre", "keywords", "articleSection", "caption"]);
const URL_ATTRS = ["href", "src", "poster", "action", "data-media", "data-url"];

const norm = (s) => String(s).replace(/\s+/g, " ").trim();
const keyOf = (s) => crypto.createHash("sha1").update(norm(s)).digest("hex").slice(0, 16);
const hasLetters = (s) => /[A-Za-z]/.test(String(s).replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " "));
const notWords = (s) => {
  const t = norm(H.decode(String(s).replace(/<[^>]*>/g, " ")));
  return !hasLetters(t) || /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(t) || /^https?:\/\/\S+$/.test(t);
};

/* ---------- translation memory ---------- */

function loadCache(root) {
  const file = path.join(root, CACHE_FILE);
  if (!fs.existsSync(file)) return { entries: {} };
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  return { entries: data.entries || {} };
}

function saveCache(root, cache) {
  const file = path.join(root, CACHE_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const entries = Object.fromEntries(Object.keys(cache.entries).sort().map((k) => [k, cache.entries[k]]));
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        about: "Arabic translation memory for bx.media. Keys are hashes of the English text. Edit an \"ar\" value to fix a translation, then run node tools/build-site.js.",
        entries,
      },
      null,
      1
    ) + "\n"
  );
}

/* ---------- finding the strings on a page ---------- */

const isEl = (n) => n.type === "element";
const skipped = (el) =>
  SKIP.has(el.tag) || H.getAttr(el, "translate") === "no" || /\bnotranslate\b/.test(H.getAttr(el, "class") || "");

// Links and spans styled as cards or buttons are translated on their own, so a
// grid of cards or a row of buttons isn't sent as one long fragment.
const BLOCKY = /\b(\w+-)*(card|btn|tile)\b/;

function inlineOnly(node) {
  if (node.type === "text") return true;
  if (!isEl(node)) return false;
  if (!INLINE.has(node.tag) || skipped(node)) return false;
  if ((node.tag === "a" || node.tag === "span") && BLOCKY.test(H.getAttr(node, "class") || "")) return false;
  return node.children.every(inlineOnly);
}

// Visible text units: { kind: "html", nodes, parent, el } where `el` is set when
// the whole element content is the unit, else `nodes` is a run inside `parent`.
function textUnits(body) {
  const units = [];
  const visit = (el) => {
    if (!isEl(el) || skipped(el)) return;
    const kids = el.children;
    const leafable = !INLINE.has(el.tag) || BLOCKY.test(H.getAttr(el, "class") || "");
    if (leafable && kids.length && kids.every(inlineOnly)) {
      const src = H.serialize(kids);
      if (!notWords(src)) units.push({ el, text: src });
      return;
    }
    let run = [];
    const flush = () => {
      const src = H.serialize(run);
      if (run.length && !notWords(src)) units.push({ parent: el, nodes: run, text: src });
      run = [];
    };
    for (const c of kids) {
      if (inlineOnly(c)) run.push(c);
      else {
        flush();
        visit(c);
      }
    }
    flush();
  };
  visit(body);
  return units;
}

function attrUnits(root) {
  const out = [];
  H.walk(root, (n) => {
    if (!isEl(n)) return;
    if (n.tag === "script" || n.tag === "style" || n.tag === "svg") return false;
    if (n.tag === "a" && H.getAttr(n, "translate") === "no") return false;
    for (const name of ATTRS) {
      const v = H.getAttr(n, name);
      if (v && !notWords(v)) out.push({ el: n, name, text: H.decode(v) });
    }
    if (n.tag === "meta") {
      const k = H.getAttr(n, "name") || H.getAttr(n, "property");
      const v = H.getAttr(n, "content");
      if (META.has(k) && v && !notWords(v)) out.push({ el: n, name: "content", text: H.decode(v) });
    }
    if (n.tag === "a") {
      const href = H.getAttr(n, "href") || "";
      const m = H.decode(href).match(/^https:\/\/wa\.me\/(\d+)\?text=(.*)$/);
      if (m) out.push({ el: n, name: "href", wa: m[1], text: decodeURIComponent(m[2]) });
    }
  });
  return out;
}

function titleUnit(root) {
  let t = null;
  H.walk(root, (n) => {
    if (isEl(n) && n.tag === "title") {
      t = n;
      return false;
    }
    if (isEl(n) && n.tag === "body") return false;
  });
  return t && t.children[0] ? { el: t, text: H.decode(t.children[0].raw) } : null;
}

function ldScripts(root) {
  const out = [];
  H.walk(root, (n) => {
    if (isEl(n) && n.tag === "script" && H.getAttr(n, "type") === "application/ld+json" && n.children[0]) out.push(n);
  });
  return out;
}

// The Organization node defines who BX Media Automotive is. It stays exactly
// the same on Arabic pages, so search engines see one consistent entity.
const ORG_ID = "https://bx.media/#org";

function ldStrings(obj, fn, ctx = {}) {
  if (Array.isArray(obj)) return obj.map((v) => ldStrings(v, fn, ctx));
  if (obj && typeof obj === "object" && obj["@id"] === ORG_ID) return obj;
  if (obj && typeof obj === "object") {
    const types = [].concat(obj["@type"] || []);
    const isOrg = types.includes("Organization");
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      const translatable = LD_KEYS.has(k) && !(isOrg && k === "name");
      if (typeof v === "string") out[k] = translatable ? fn(v, k) : v;
      else if (Array.isArray(v) && translatable && v.every((x) => typeof x === "string")) out[k] = v.map((x) => fn(x, k));
      else out[k] = ldStrings(v, fn, ctx);
    }
    return out;
  }
  return obj;
}

// Every string on one page that needs a translation: [{ text, kind }]
function collect(html) {
  const root = H.parse(html);
  const items = [];
  const add = (text, kind) => {
    if (!notWords(text)) items.push({ text: norm(text), kind });
  };
  const t = titleUnit(root);
  if (t) add(t.text, "text");
  let body = null;
  H.walk(root, (n) => {
    if (isEl(n) && n.tag === "body") {
      body = n;
      return false;
    }
  });
  if (body) textUnits(body).forEach((u) => add(u.text, "html"));
  attrUnits(root).forEach((u) => add(u.text, "text"));
  ldScripts(root).forEach((s) => {
    ldStrings(JSON.parse(s.children[0].raw), (v) => {
      add(v, "text");
      return v;
    });
  });
  const seen = new Set();
  return items.filter((i) => (seen.has(i.text) ? false : seen.add(i.text)));
}

/* ---------- writing the Arabic page ---------- */

const fileToPath = (f) => "/" + f.replace(/index\.html$/, "").replace(/^\/+/, "");

function makeArUrl(complete) {
  // Rewrite a same-site page link to its /ar/ version when that page exists in Arabic.
  return (u, absolute) => {
    if (!u) return u;
    let m;
    if (absolute) m = u.match(/^https:\/\/bx\.media(\/[^?#]*)?([?#].*)?$/);
    else m = u.match(/^(\/(?!\/)[^?#]*)?([?#].*)?$/);
    if (!m || (!absolute && !u.startsWith("/"))) return u;
    const p = m[1] || "/";
    const rest = m[2] || "";
    if (p === "/" && /^#(org|website|showreel)$/.test(rest) && absolute) return u;
    if (p.startsWith("/ar/") || !complete.has(p)) return u;
    return (absolute ? "https://bx.media" : "") + "/ar" + p + rest;
  };
}

function absolutize(u) {
  if (!u || /^([a-z]+:|\/|#|\?)/i.test(u)) return u;
  return "/" + u.replace(/^\.\//, "");
}

function isolateNumbers(root) {
  // Keep phone numbers and names like Advantage+ readable inside right-to-left
  // text, by wrapping them in invisible left-to-right isolates (U+2066 ... U+2069).
  const LRI = "\u2066";
  const PDI = "\u2069";
  H.walk(root, (n) => {
    if (isEl(n) && (n.tag === "script" || n.tag === "style")) return false;
    if (n.type === "text")
      n.raw = n.raw
        .replace(/(\+?\d[\d ]{6,}\d)/g, `${LRI}$1${PDI}`)
        .replace(/([A-Za-z][A-Za-z0-9.]*\+)/g, `${LRI}$1${PDI}`);
  });
}

function fixAmp(nodes) {
  H.walk({ type: "root", children: nodes }, (n) => {
    if (n.type === "text") n.raw = n.raw.replace(/&(?![a-zA-Z]+;|#\d+;|#x[0-9a-fA-F]+;)/g, "&amp;");
  });
  return nodes;
}

function langSwitch(href, toAr) {
  return toAr
    ? `<a class="lang-switch" href="${href}" hreflang="ar" lang="ar" translate="no">العربية</a>`
    : `<a class="lang-switch" href="${href}" hreflang="en" lang="en" translate="no">English</a>`;
}

function altLinks(domain, p) {
  return [
    `  <link rel="alternate" hreflang="en" href="${domain}${p}" />`,
    `  <link rel="alternate" hreflang="ar" href="${domain}/ar${p}" />`,
    `  <link rel="alternate" hreflang="x-default" href="${domain}${p}" />`,
  ].join("\n");
}

function inject(html, name, content) {
  const re = new RegExp(`(<!-- ${name}:START -->)[\\s\\S]*?(\\s*<!-- ${name}:END -->)`);
  return re.test(html) ? html.replace(re, (m, a, b) => `${a}${content ? "\n" + content : ""}${b}`) : html;
}

function translatePage(html, lookup, arUrl, domain, p) {
  const root = H.parse(html);
  let body = null;
  let headEl = null;
  H.walk(root, (n) => {
    if (isEl(n) && n.tag === "head") headEl = n;
    if (isEl(n) && n.tag === "body") {
      body = n;
      return false;
    }
  });

  // 1. visible text
  const units = body ? textUnits(body) : [];
  for (const u of units) {
    const ar = lookup(u.text);
    const lead = (u.text.match(/^\s*/) || [""])[0];
    const trail = (u.text.match(/\s*$/) || [""])[0];
    const nodes = fixAmp(H.parse(ar).children);
    const replacement = [{ type: "text", raw: lead }, ...nodes, { type: "text", raw: trail }];
    if (u.el) u.el.children = replacement;
    else {
      const i = u.parent.children.indexOf(u.nodes[0]);
      u.parent.children.splice(i, u.nodes.length, ...replacement);
    }
  }

  // 2. attributes, meta and WhatsApp messages (after the text pass, so
  //    attributes inside translated fragments are covered too)
  for (const a of attrUnits(root)) {
    if (a.wa) H.setAttr(a.el, "href", `https://wa.me/${a.wa}?text=${encodeURIComponent(lookup(a.text))}`);
    else H.setAttr(a.el, a.name, H.encode(lookup(a.text)));
  }
  const t = titleUnit(root);
  if (t) t.el.children = [{ type: "text", raw: H.encode(lookup(t.text)) }];

  // 3. structured data
  for (const s of ldScripts(root)) {
    const data = JSON.parse(s.children[0].raw);
    let out = ldStrings(data, (v) => (notWords(v) ? v : lookup(v)));
    const fixUrls = (o) => {
      if (Array.isArray(o)) return o.map(fixUrls);
      if (o && typeof o === "object" && o["@id"] === ORG_ID) return o;
      if (o && typeof o === "object") {
        const r = {};
        for (const [k, v] of Object.entries(o)) {
          if (typeof v === "string" && /^https:\/\/bx\.media/.test(v) && k !== "logo" && k !== "image") r[k] = arUrl(v, true);
          else r[k] = fixUrls(v);
        }
        if (r.inLanguage === "en") r.inLanguage = "ar";
        if ([].concat(r["@type"] || []).includes("WebSite")) r.inLanguage = ["en", "ar"];
        return r;
      }
      return o;
    };
    out = fixUrls(out);
    const json = JSON.stringify(out, null, 2).replace(/<\//g, "<\\/");
    s.children = [{ type: "text", raw: `\n${json}\n  ` }];
  }

  // 4. links, assets, language attributes
  H.walk(root, (n) => {
    if (!isEl(n)) return;
    if (n.tag === "html") {
      H.setAttr(n, "lang", "ar");
      H.setAttr(n, "dir", "rtl");
    }
    for (const name of URL_ATTRS) {
      const v = H.getAttr(n, name);
      if (v === undefined || v === null) continue;
      if (n.tag === "link" && H.getAttr(n, "rel") === "canonical") continue;
      const abs = absolutize(v);
      H.setAttr(n, name, arUrl(abs, false));
    }
    if (n.tag === "link" && H.getAttr(n, "rel") === "canonical") H.setAttr(n, "href", `${domain}/ar${p}`);
    if (n.tag === "meta" && H.getAttr(n, "property") === "og:url") H.setAttr(n, "content", `${domain}/ar${p}`);
    if (n.tag === "meta" && H.getAttr(n, "property") === "og:locale") H.setAttr(n, "content", "ar_SA");
  });
  if (body) isolateNumbers(body);

  let out = H.serialize(root);
  out = out.replace(
    /(<meta property="og:locale" content="ar_SA" \/>)/,
    `$1\n  <meta property="og:locale:alternate" content="en_US" />`
  );
  out = out.replace(
    /(<link[^>]+fonts\.googleapis\.com\/css2\?family=Poppins[^>]*>)/,
    `$1\n  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@300;400;500;600;700&display=swap" rel="stylesheet">`
  );
  return out;
}

/* ---------- the build step ---------- */

function buildArabic({ root, pages, domain }) {
  const cache = loadCache(root);
  const lookupKey = (text) => cache.entries[keyOf(text)];
  const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

  // Pass 1: which pages have every string translated?
  const complete = new Set();
  const missingByPage = {};
  for (const f of pages) {
    const missing = collect(read(f)).filter((i) => !lookupKey(i.text));
    if (missing.length) missingByPage[f] = missing.length;
    else complete.add(fileToPath(f));
  }

  // Pass 2: write /ar/ pages, then add the switch and hreflang to both languages.
  const arUrl = makeArUrl(complete);
  const lookup = (text) => {
    const e = lookupKey(text);
    if (!e) throw new Error(`Missing translation: ${norm(text).slice(0, 80)}`);
    return e.ar.replace(/\s*\u2014\s*/g, "، ");
  };
  for (const f of pages) {
    const p = fileToPath(f);
    const arFile = path.join(root, "ar", f);
    let en = read(f);
    if (complete.has(p)) {
      let ar = translatePage(en, lookup, arUrl, domain, p);
      ar = inject(ar, "LANG", "      " + langSwitch(p, false));
      ar = inject(ar, "ALT", altLinks(domain, p));
      fs.mkdirSync(path.dirname(arFile), { recursive: true });
      fs.writeFileSync(arFile, ar);
      en = inject(en, "LANG", "      " + langSwitch("/ar" + p, true));
      en = inject(en, "ALT", altLinks(domain, p));
    } else {
      if (fs.existsSync(arFile)) fs.unlinkSync(arFile);
      en = inject(en, "LANG", "");
      en = inject(en, "ALT", "");
    }
    fs.writeFileSync(path.join(root, f), en);
  }

  // Remove Arabic pages whose English page no longer exists.
  const arRoot = path.join(root, "ar");
  if (fs.existsSync(arRoot)) {
    const keep = new Set(pages.map((f) => path.join(arRoot, f)));
    const sweep = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          sweep(full);
          if (!fs.readdirSync(full).length) fs.rmdirSync(full);
        } else if (e.name.endsWith(".html") && !keep.has(full)) fs.unlinkSync(full);
      }
    };
    sweep(arRoot);
  }

  const missing = Object.values(missingByPage).reduce((a, b) => a + b, 0);
  return { paths: complete, missing, missingByPage };
}

module.exports = { buildArabic, collect, loadCache, saveCache, keyOf, norm, fileToPath };
