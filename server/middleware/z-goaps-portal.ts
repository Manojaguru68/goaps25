import { existsSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

type HeaderBag = {
  forEach?: (fn: (value: string, key: string) => void) => void;
  entries?: () => Iterable<[string, string]>;
};

interface GoapsEvent {
  url: URL;
  req: {
    method?: string;
    headers: HeaderBag;
    arrayBuffer?: () => Promise<ArrayBuffer>;
  };
}

interface IncomingRes extends Writable {
  statusCode: number;
  headersSent: boolean;
  writeHead(code: number, hdrs?: Record<string, string | number | readonly string[]>): IncomingRes;
  setHeader(name: string, value: string | number): void;
  getHeader(name: string): string | number | undefined;
}

let handlerPromise: Promise<(req: Readable, res: IncomingRes) => Promise<void>> | null = null;

function goapsRoot(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, "goaps-portal"),
    path.join(here, "..", "goaps-portal"),
    path.join(process.cwd(), "goaps-portal"),
    path.join(process.cwd(), "server", "goaps-portal"),
  ];
  return candidates.find((dir) => existsSync(path.join(dir, "server.js"))) ?? null;
}

function loadHandler() {
  if (!handlerPromise) {
    const root = goapsRoot();
    if (!root) return null;
    const specifier = pathToFileURL(path.join(root, "server.js")).href;
    handlerPromise = import(/* @vite-ignore */ specifier).then((mod) => {
      const handle = (mod.handleIncoming || mod.default?.handleIncoming) as
        | ((req: Readable, res: IncomingRes) => Promise<void>)
        | undefined;
      if (!handle) throw new Error("GOAPS handler missing");
      return handle;
    });
  }
  return handlerPromise;
}

function skip(pathname: string): boolean {
  return (
    pathname.startsWith("/__grok") ||
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/src/") ||
    pathname === "/auth/popup"
  );
}

function headerRecord(headers: HeaderBag): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof headers?.forEach === "function") {
    headers.forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  if (headers && typeof headers === "object") {
    for (const [key, value] of Object.entries(headers)) {
      if (typeof value === "string") out[key.toLowerCase()] = value;
    }
  }
  return out;
}

export default async function goapsPortalMiddleware(
  event: GoapsEvent,
  next: () => unknown | Promise<unknown>,
): Promise<unknown> {
  const pathname = event.url.pathname;
  if (skip(pathname) || !goapsRoot()) return next();

  try {
    const method = (event.req.method ?? "GET").toUpperCase();
    const headers = headerRecord(event.req.headers);
    let raw = Buffer.alloc(0);
    if (method !== "GET" && method !== "HEAD" && typeof event.req.arrayBuffer === "function") {
      raw = Buffer.from(await event.req.arrayBuffer());
    }

    const req = new Readable({
      read() {
        /* body is pushed immediately */
      },
    });
    req.push(raw);
    req.push(null);
    Object.assign(req, { method, url: pathname + event.url.search, headers });

    const chunks: Buffer[] = [];
    const outHeaders: Record<string, string> = {};
    let status = 200;
    const res = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        cb();
      },
    }) as IncomingRes;
    res.statusCode = 200;
    res.headersSent = false;
    res.setHeader = (name, value) => {
      outHeaders[name.toLowerCase()] = String(value);
    };
    res.getHeader = (name) => outHeaders[name.toLowerCase()];
    res.writeHead = (code, hdrs) => {
      status = code;
      res.statusCode = code;
      res.headersSent = true;
      if (hdrs) {
        for (const [key, value] of Object.entries(hdrs)) {
          outHeaders[key.toLowerCase()] = Array.isArray(value) ? value.join(", ") : String(value);
        }
      }
      return res;
    };

    const handle = await loadHandler();
    if (!handle) return next();
    const finished = new Promise<void>((resolve) => {
      res.once("finish", () => resolve());
    });
    await handle(req, res);
    if (!res.writableEnded) await finished;

    const body = Buffer.concat(chunks);
    return new Response(status === 204 || method === "HEAD" ? null : new Uint8Array(body), {
      status,
      headers: outHeaders,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "GOAPS request failed";
    return new Response(JSON.stringify({ status: 500, error: { errAlert: message } }), {
      status: 500,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }
}
