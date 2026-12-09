import { request } from "node:http";
import { baseUrl } from "./paths.ts";
import type { Service } from "./services.ts";

// directUrl reaches a service on the app port without the gateway:
// /<service>/<the service's own path>, which starts with its name again.
export const directUrl = (svc: Service, path: string): string => `${baseUrl}/${svc.name}/${svc.name}/${path}`;

// answers reports whether the service's own /ping replies {"ok":true}.
//
// Each check opens a new connection (agent: false). fetch would keep the
// first connection alive and reuse it: if that one reached another server on
// the port before `encore run` bound it (here, a dual-stack listener on
// *:4000), every later check would keep asking that server and get 404.
export function answers(svc: Service, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const req = request(directUrl(svc, "ping"), { agent: false, timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (body += d));
      res.on("end", () => {
        try {
          resolve(res.statusCode === 200 && JSON.parse(body).ok === true);
        } catch {
          resolve(false);
        }
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
    req.end();
  });
}
