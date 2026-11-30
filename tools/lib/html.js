/*
 * html.js  (zero dependencies)
 *
 * A small, forgiving HTML parser and serializer for the site's own pages.
 * It keeps the markup byte-for-byte where it can (raw attribute text, raw
 * text with entities, comments, doctype), so a page that is parsed and
 * serialized without changes comes out the same.
 *
 * Node shapes:
 *   { type: "root", children }
 *   { type: "element", tag, attrs: [{ name, value, quote }], children, selfClosing }
 *   { type: "text", raw }
 *   { type: "comment" | "doctype", raw }
 */

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);

const TAG_RE = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/gi;
const ATTR_RE = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseAttrs(src) {
  const attrs = [];
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(src || ""))) {
    if (m[2] !== undefined) attrs.push({ name: m[1], value: m[2], quote: '"' });
    else if (m[3] !== undefined) attrs.push({ name: m[1], value: m[3], quote: "'" });
    else if (m[4] !== undefined) attrs.push({ name: m[1], value: m[4], quote: "" });
    else attrs.push({ name: m[1], value: null, quote: "" });
  }
  return attrs;
}

function parse(html) {
  const root = { type: "root", children: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  let last = 0;
  let m;
  TAG_RE.lastIndex = 0;
  while ((m = TAG_RE.exec(html))) {
    if (m.index > last) top().children.push({ type: "text", raw: html.slice(last, m.index) });
    last = TAG_RE.lastIndex;
    const token = m[0];
    if (token.startsWith("<!--")) {
      top().children.push({ type: "comment", raw: token });
    } else if (/^<!doctype/i.test(token)) {
      top().children.push({ type: "doctype", raw: token });
    } else if (m[1]) {
      // closing tag: pop to the matching element if it is open, else ignore
      const tag = m[1].toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
    } else {
      const tag = m[2].toLowerCase();
      const el = { type: "element", tag, attrs: parseAttrs(m[3]), children: [], selfClosing: !!m[4] };
      top().children.push(el);
      if (VOID.has(tag) || el.selfClosing) continue;
      if (RAW_TEXT.has(tag)) {
        const close = new RegExp(`</${tag}\\s*>`, "ig");
        close.lastIndex = last;
        const c = close.exec(html);
        const end = c ? c.index : html.length;
        if (end > last) el.children.push({ type: "text", raw: html.slice(last, end) });
        last = c ? close.lastIndex : html.length;
        TAG_RE.lastIndex = last;
        continue;
      }
      stack.push(el);
    }
  }
  if (last < html.length) top().children.push({ type: "text", raw: html.slice(last) });
  return root;
}

function attrsToString(attrs) {
  return attrs
    .map((a) => (a.value === null ? ` ${a.name}` : ` ${a.name}=${a.quote}${a.value}${a.quote}`))
    .join("");
}

function serialize(node) {
  if (Array.isArray(node)) return node.map(serialize).join("");
  switch (node.type) {
    case "root":
      return serialize(node.children);
    case "text":
    case "comment":
    case "doctype":
      return node.raw;
    case "element": {
      const open = `<${node.tag}${attrsToString(node.attrs)}${node.selfClosing ? " /" : ""}>`;
      if (VOID.has(node.tag) || node.selfClosing) return open;
      return `${open}${serialize(node.children)}</${node.tag}>`;
    }
    default:
      return "";
  }
}

const getAttr = (el, name) => {
  const a = el.attrs.find((x) => x.name === name);
  return a ? a.value : undefined;
};

function setAttr(el, name, value) {
  const a = el.attrs.find((x) => x.name === name);
  if (a) {
    a.value = value;
    if (!a.quote) a.quote = '"';
  } else el.attrs.push({ name, value, quote: '"' });
}

function decode(s) {
  return String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function encode(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function walk(node, fn, parent = null) {
  if (fn(node, parent) === false) return;
  if (node.children) node.children.forEach((c) => walk(c, fn, node));
}

module.exports = { parse, serialize, getAttr, setAttr, decode, encode, walk, VOID };
