import { request } from "node:http";
import { baseUrl } from "./paths.ts";
import type { Service } from "./services.ts";

// directUrl reaches a service on the app port without the gateway:
// /<service>/<the service's own path>, which starts with its name again.
export const directUrl = (svc: Service, path: string): string => `${baseUrl}/${svc.name}/${svc.name}/${path}`;

// processUrl reaches the service's own process at addr (see processAddr),
// which serves its full path: /<service>/<path>.
export const processUrl = (svc: Service, addr: string, path: string): string => `http://${addr}/${svc.name}/${path}`;

export type Health = "up" | "busy" | "down";

// probe asks the service's own /ping, on a new connection (agent: false).
// fetch would keep the first connection alive and reuse it: if that one
// reached another server on the port before `encore run` bound it (here, a
// dual-stack listener on *:4000), every later check would keep asking that
// server and get 404.
//
//   up    it replied {"ok":true}
//   busy  it accepted the connection but did not reply in time, as under a
//         load test
//   down  nothing answered, or something else did
export function probe(svc: Service, timeoutMs = 2000): Promise<Health> {
  return new Promise((resolve) => {
    let connected = false;
    const req = request(directUrl(svc, "ping"), { agent: false }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (body += d));
      res.on("end", () => {
        clearTimeout(timer);
        try {
          resolve(res.statusCode === 200 && JSON.parse(body).ok === true ? "up" : "down");
        } catch {
          resolve("down");
        }
      });
    });
    req.on("socket", (socket) => socket.on("connect", () => (connected = true)));
    const timer = setTimeout(() => {
      req.destroy();
      resolve(connected ? "busy" : "down");
    }, timeoutMs);
    req.on("error", () => {
      clearTimeout(timer);
      resolve(connected ? "busy" : "down");
    });
    req.end();
  });
}

// answers reports whether the service replies {"ok":true}.
export const answers = async (svc: Service, timeoutMs = 2000): Promise<boolean> => (await probe(svc, timeoutMs)) === "up";
