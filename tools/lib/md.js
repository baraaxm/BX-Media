/*
 * md.js  (zero dependencies)
 *
 * Minimal Markdown -> HTML for the articles in content/insights/*.md.
 * Supports: ## / ### headings (with ids for the table of contents), paragraphs,
 * - and 1. lists (one level), **bold**, *italic*, `code`, [links](url),
 * GFM pipe tables, > callouts, raw HTML lines, and fenced blocks:
 *
 *   ::: stats                 value | label | source
 *   ::: bars <title>          label | number | shown value | hl   (last line may be "source: ...")
 *   ::: steps                 title | text
 *   ::: note <title>          markdown paragraphs
 *   ::: cta                   heading | text | href | button label
 *   :::
 */

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function slugify(s) {
  return String(s)
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[*`]/g, "")
    .replace(/[^a-z0-9؀-ۿ]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function inline(s) {
  let out = esc(s);
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, "$1<em>$2</em>");
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, href) => {
    const external = /^https?:\/\//.test(href) && !/^https:\/\/bx\.media(\/|$)/.test(href);
    return `<a href="${href}"${external ? ' target="_blank" rel="noopener"' : ""}>${text}</a>`;
  });
  // Arabic phrases inside English text: isolate them so quotes and commas stay in place.
  out = out.replace(/[\u0600-\u06ff]+(?:[ \u060c]+[\u0600-\u06ff]+)*/g, '<bdi lang="ar">$&</bdi>');
  return out;
}

const cells = (line) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

const isBlockStart = (line) =>
  /^(#{2,3})\s/.test(line) ||
  /^:::/.test(line) ||
  /^\|/.test(line) ||
  /^>\s?/.test(line) ||
  /^[-*]\s+/.test(line) ||
  /^\d+\.\s+/.test(line) ||
  /^\s*<\w/.test(line);

function paragraphs(lines) {
  return lines
    .join("\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${inline(p.replace(/\n/g, " "))}</p>`)
    .join("\n");
}

function customBlock(kind, arg, body) {
  const rows = body.filter((l) => l.trim());
  switch (kind) {
    case "stats":
      return `<div class="stat-grid">\n${rows
        .map((l) => {
          const [value, label, source] = cells(l);
          return `  <div class="stat"><span class="stat-value">${inline(value)}</span><span class="stat-label">${inline(label)}</span>${
            source ? `<span class="stat-source">${inline(source)}</span>` : ""
          }</div>`;
        })
        .join("\n")}\n</div>`;
    case "bars": {
      let source = "";
      const data = [];
      rows.forEach((l) => {
        const m = l.match(/^source:\s*(.*)$/i);
        if (m) source = m[1];
        else data.push(cells(l));
      });
      const max = Math.max(...data.map((d) => Number(d[1]) || 0));
      return `<figure class="bar-chart">
  <figcaption class="bar-chart-title">${inline(arg)}</figcaption>
${data
  .map(([label, n, shown, hl]) => {
    const w = max ? ((Number(n) / max) * 100).toFixed(1) : 0;
    return `  <div class="bar-row${hl ? " is-highlight" : ""}"><span class="bar-label">${inline(label)}</span><span class="bar-track"><span class="bar-fill" style="width: ${w}%"></span></span><span class="bar-value">${inline(shown || n)}</span></div>`;
  })
  .join("\n")}
${source ? `  <p class="bar-chart-source">${inline(source)}</p>\n` : ""}</figure>`;
    }
    case "steps":
      return `<ol class="steps steps--article">\n${rows
        .map((l) => {
          const [title, text] = cells(l);
          return `  <li><h3>${inline(title)}</h3><p>${inline(text || "")}</p></li>`;
        })
        .join("\n")}\n</ol>`;
    case "note":
      return `<aside class="callout">${arg ? `<p class="callout-title">${inline(arg)}</p>\n` : ""}${paragraphs(body)}</aside>`;
    case "cta": {
      const [heading, text, href, button] = cells(rows.join(" "));
      return `<aside class="inline-cta"><div><p class="inline-cta-title">${inline(heading)}</p><p>${inline(text)}</p></div><a class="cta-btn" href="${esc(href)}"><span>${inline(button)}</span><i class="fas fa-arrow-right" aria-hidden="true"></i></a></aside>`;
    }
    default:
      throw new Error(`Unknown ::: block "${kind}"`);
  }
}

function render(md) {
  const lines = md.replace(/\r/g, "").split("\n");
  const out = [];
  const toc = [];
  let words = 0;
  let i = 0;
  const countWords = (s) => {
    words += String(s).replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;
  };

  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (!line.trim()) {
      i++;
      continue;
    }
    if ((m = line.match(/^:::\s*(\w+)\s*(.*)$/))) {
      const body = [];
      i++;
      while (i < lines.length && !/^:::\s*$/.test(lines[i])) body.push(lines[i++]);
      i++;
      countWords(body.join(" "));
      out.push(customBlock(m[1], m[2].trim(), body));
      continue;
    }
    if ((m = line.match(/^(#{2,3})\s+(.*)$/))) {
      const level = m[1].length;
      const text = m[2].trim();
      const id = slugify(text);
      if (level === 2) toc.push([id, text]);
      countWords(text);
      out.push(`<h${level} id="${id}">${inline(text)}</h${level}>`);
      i++;
      continue;
    }
    if (/^\s*<\w/.test(line)) {
      const buf = [];
      while (i < lines.length && lines[i].trim()) buf.push(lines[i++]);
      out.push(buf.join("\n"));
      continue;
    }
    if (/^\|/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const head = cells(rows[0]);
      const body = rows.slice(2).map(cells);
      countWords(rows.join(" "));
      out.push(`<div class="table-wrap"><table>
  <thead><tr>${head.map((h) => `<th scope="col">${inline(h)}</th>`).join("")}</tr></thead>
  <tbody>
${body.map((r) => `    <tr>${r.map((c, j) => (j === 0 ? `<th scope="row">${inline(c)}</th>` : `<td>${inline(c)}</td>`)).join("")}</tr>`).join("\n")}
  </tbody>
</table></div>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      countWords(buf.join(" "));
      out.push(`<aside class="callout">${paragraphs(buf)}</aside>`);
      continue;
    }
    if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
      const ordered = /^\d+\.\s+/.test(line);
      const re = ordered ? /^\d+\.\s+/ : /^[-*]\s+/;
      const items = [];
      while (i < lines.length && re.test(lines[i])) {
        let item = lines[i++].replace(re, "");
        // continuation lines indented under the item
        while (i < lines.length && /^\s{2,}\S/.test(lines[i])) item += " " + lines[i++].trim();
        items.push(item);
      }
      countWords(items.join(" "));
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>\n${items.map((t) => `  <li>${inline(t)}</li>`).join("\n")}\n</${tag}>`);
      continue;
    }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++]);
    countWords(buf.join(" "));
    out.push(paragraphs(buf));
  }
  return { html: out.join("\n"), toc, words };
}

module.exports = { render, inline, slugify, esc };
