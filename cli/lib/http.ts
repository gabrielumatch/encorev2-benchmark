import { baseUrl } from "./paths.ts";
import type { Service } from "./services.ts";

// directUrl reaches a service on the app port without the gateway:
// /<service>/<the service's own path>, which starts with its name again.
export const directUrl = (svc: Service, path: string): string => `${baseUrl}/${svc.name}/${svc.name}/${path}`;

export async function answers(svc: Service): Promise<boolean> {
  try {
    const res = await fetch(directUrl(svc, "ping"), { signal: AbortSignal.timeout(2000) });
    await res.body?.cancel();
    return res.status === 200;
  } catch {
    return false;
  }
}
