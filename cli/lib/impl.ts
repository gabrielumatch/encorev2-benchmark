// impl names what did the work for a test in a language: "hand" when the
// benchmark's own code did it, else the library. Kept here so the database
// and the dashboard can tell implementations apart when one changes.
const nativeResize: Record<string, string> = {
  go: "x/image/draw",
  bun: "Bun.Image",
  node: "sharp",
  python: "Pillow",
  rust: "image crate",
};

const stdlib: Record<string, string> = {
  "sort:builtin": "stdlib sort",
  "search:hash": "stdlib hash set",
};

export function implFor(test: string, lang: string): string {
  if (test === "image:resize") return nativeResize[lang] ?? "hand";
  return stdlib[test] ?? "hand";
}
