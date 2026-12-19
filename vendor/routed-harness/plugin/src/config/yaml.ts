// A small YAML reader for our two config files (no dependencies, so the plugin installs with Pi alone).
// Supports: maps, lists ("- x" and "- key: value" blocks), inline lists [a, b], numbers, true/false/null,
// quoted and plain strings, # comments. Anything else is an error, never a silent guess.
type Line = { n: number; indent: number; text: string };

function scalar(v: string): unknown {
  const s = v.trim();
  if (/^".*"$|^'.*'$/.test(s)) return s.slice(1, -1);
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null" || s === "~" || s === "") return null;
  if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(s)) return Number(s);
  if (s.startsWith("[")) {
    if (!s.endsWith("]")) throw new Error(`unclosed inline list: ${s}`);
    const inner = s.slice(1, -1).trim();
    return inner ? inner.split(",").map((x) => scalar(x)) : [];
  }
  return s;
}

export function parseYaml(text: string): unknown {
  const lines: Line[] = [];
  text.split("\n").forEach((raw, i) => {
    if (raw.includes("\t")) throw new Error(`line ${i + 1}: tabs are not allowed, use spaces`);
    const noComment = raw.replace(/(^|\s)#.*$/, "").trimEnd();
    if (noComment.trim()) lines.push({ n: i + 1, indent: noComment.length - noComment.trimStart().length, text: noComment.trim() });
  });
  let i = 0;
  const isItem = (l: Line) => l.text === "-" || l.text.startsWith("- ");

  function block(indent: number): unknown {
    return isItem(lines[i]) ? list(indent) : map(indent);
  }
  function list(indent: number): unknown[] {
    const out: unknown[] = [];
    while (i < lines.length && lines[i].indent === indent && isItem(lines[i])) {
      const rest = lines[i].text.slice(1).trim();
      if (!rest) { i++; out.push(i < lines.length && lines[i].indent > indent ? block(lines[i].indent) : null); }
      else if (/^[^\s"'\[][^:]*:(\s|$)/.test(rest)) { lines[i] = { ...lines[i], indent: indent + 2, text: rest }; out.push(map(indent + 2)); }
      else { out.push(scalar(rest)); i++; }
    }
    return out;
  }
  function map(indent: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    while (i < lines.length && lines[i].indent === indent && !isItem(lines[i])) {
      const l = lines[i], m = l.text.match(/^([^:]+?):(?:\s+(.*))?$/);
      if (!m) throw new Error(`line ${l.n}: expected "key: value", got "${l.text}"`);
      const key = m[1].trim().replace(/^["']|["']$/g, "");
      if (key in out) throw new Error(`line ${l.n}: duplicate key "${key}"`);
      i++;
      if (m[2] !== undefined && m[2] !== "") out[key] = scalar(m[2]);
      else out[key] = i < lines.length && lines[i].indent > indent ? block(lines[i].indent) : null;
    }
    if (i < lines.length && lines[i].indent > indent) throw new Error(`line ${lines[i].n}: unexpected indent`);
    return out;
  }
  if (!lines.length) return {};
  const v = block(lines[0].indent);
  if (i < lines.length) throw new Error(`line ${lines[i].n}: could not read "${lines[i].text}"`);
  return v;
}
