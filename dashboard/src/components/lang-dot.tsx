import { LANG_LABEL } from "@/lib/catalog";

export function LangDot({ lang, dim = false }: { lang: string; dim?: boolean }) {
  return <span className="inline-block size-2 shrink-0 rounded-full" style={{ background: `var(--lang-${lang})`, opacity: dim ? 0.3 : 1 }} aria-hidden />;
}

export function LangName({ lang }: { lang: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <LangDot lang={lang} />
      {LANG_LABEL[lang] ?? lang}
    </span>
  );
}
