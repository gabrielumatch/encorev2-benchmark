// impl names what did the work for a test in a language: "hand" when the
// benchmark's own code did it, else the library. Kept here so the database
// and the dashboard can tell implementations apart when one changes.
const nativeResize: Record<string, string> = {
  go: "x/image/draw",
  bun: "Bun.Image",
  node: "sharp",
  python: "numpy + Pillow",
  rust: "image crate",
};

// Python blurs whole arrays with numpy; every other service loops by hand.
const nativeBlur: Record<string, string> = { python: "numpy" };

const stdlib: Record<string, string> = {
  "sort:builtin": "stdlib sort",
  "search:hash": "stdlib hash set",
};

const regex: Record<string, string> = { go: "regexp", bun: "RegExp", node: "RegExp", python: "re", rust: "regex crate" };
const parse: Record<string, string> = {
  go: "encoding/json",
  bun: "JSON.parse + checks",
  node: "JSON.parse + checks",
  python: "pydantic",
  rust: "serde_json",
};

export function implFor(test: string, lang: string): string {
  if (test === "image:resize") return nativeResize[lang] ?? "hand";
  if (test === "image:blur") return nativeBlur[lang] ?? "hand";
  if (test === "regex") return regex[lang] ?? "hand";
  if (test === "parse") return parse[lang] ?? "hand";
  if (test.startsWith("crud:")) return "Postgres";
  return stdlib[test] ?? "hand";
}
