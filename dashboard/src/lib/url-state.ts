"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { basePath } from "@/lib/static";

// The page's state lives in the URL, so a link says exactly what is shown
// (and, on /run, what to run). Defaults are left out to keep links short.
// Lists are comma-separated and left readable: ?tests=ping,image:blur.

export type Params = Record<string, string | undefined>;

const encode = (v: string) => encodeURIComponent(v).replace(/%2C/gi, ",").replace(/%3A/gi, ":");

export function href(path: string, params: Params): string {
  const q = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encode(v!)}`)
    .join("&");
  return q ? `${path}?${q}` : path;
}

export function useUrlState() {
  const pathname = usePathname();
  const search = useSearchParams();
  const get = (k: string): string | undefined => search.get(k) ?? undefined;
  const list = (k: string): string[] | undefined => {
    const v = search.get(k);
    return v === null ? undefined : v.split(",").filter(Boolean);
  };
  // set replaces the URL without a navigation (no server request, no new
  // history entry), merging the changes into the current parameters.
  const set = (changes: Params, path = pathname) => {
    const next: Params = Object.fromEntries(search.entries());
    Object.assign(next, changes);
    // usePathname leaves out the base path the site is served under.
    window.history.replaceState(null, "", basePath + href(path, next));
  };
  return { pathname, get, list, set };
}
