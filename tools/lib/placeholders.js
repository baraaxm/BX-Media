/*
 * placeholders.js  (zero dependencies)
 *
 * Before an HTML fragment goes to the translation model, every tag is swapped
 * for a numbered placeholder (<x1>...</x1>, <x2/>), so the model never sees or
 * rewrites real tags, classes or links. restore() puts the original tags back
 * and throws if any placeholder is missing, duplicated or invented.
 */

const H = require("./html");

function simplify(fragment) {
  const map = [];
  const ser = (nodes) =>
    nodes
      .map((n) => {
        if (n.type === "text") return n.raw;
        if (n.type !== "element") return "";
        map.push(n);
        const id = map.length;
        if (H.VOID.has(n.tag) || n.selfClosing) return `<x${id}/>`;
        return `<x${id}>${ser(n.children)}</x${id}>`;
      })
      .join("");
  return { simple: ser(H.parse(fragment).children), map };
}

function restore(simple, map) {
  const used = new Set();
  const rebuild = (nodes) =>
    nodes
      .map((n) => {
        if (n.type === "text") return n;
        if (n.type !== "element") return null;
        const m = n.tag.match(/^x(\d+)$/);
        if (!m) throw new Error(`unexpected tag <${n.tag}>`);
        const id = Number(m[1]);
        const orig = map[id - 1];
        if (!orig) throw new Error(`unknown placeholder x${id}`);
        if (used.has(id)) throw new Error(`placeholder x${id} used twice`);
        used.add(id);
        const isVoid = H.VOID.has(orig.tag) || orig.selfClosing;
        return { ...orig, children: isVoid ? [] : rebuild(n.children) };
      })
      .filter(Boolean);
  const nodes = rebuild(H.parse(simple).children);
  if (used.size !== map.length) throw new Error(`expected ${map.length} placeholders, got ${used.size}`);
  return H.serialize(nodes);
}

module.exports = { simplify, restore };
