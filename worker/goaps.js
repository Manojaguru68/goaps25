import { Readable, Writable } from "node:stream";
import goaps from "../goaps-portal/server.js";

const { handleIncoming } = goaps;

const FONT_LINK = '<link rel="stylesheet" href="/fonts/portal.css?v=2"/>';

async function withPortalFonts(response) {
  const type = response.headers.get("content-type") || "";
  if (!response.ok || !type.includes("text/html")) return response;
  const html = await response.text();
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  if (html.includes("/fonts/portal.css") || !html.includes("<head>")) {
    return new Response(html, { status: response.status, headers });
  }
  return new Response(html.replace("<head>", `<head>${FONT_LINK}`), {
    status: response.status,
    headers,
  });
}

const FILES = {
  response: {
    path: "/docs/CE25S87401406-response.pdf",
    filename: "CE25S87401406-response.pdf",
    disposition: "inline",
  },
  application: {
    path: "/docs/MANOJ_KUMAR_AGURU_GATE2025_Application.pdf",
    filename: "MANOJ_KUMAR_AGURU_GATE2025_Application.pdf",
    disposition: "attachment",
  },
  admit: {
    path: "/docs/CE25S87401406_AdmitCard_1.pdf",
    filename: "CE25S87401406_AdmitCard_1.pdf",
    disposition: "attachment",
  },
};

function headerRecord(headers) {
  const out = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function nodeResponse(request, body) {
  const url = new URL(request.url);
  const req = new Readable({
    read() {
      /* body is pushed immediately */
    },
  });
  req.push(body);
  req.push(null);
  Object.assign(req, {
    method: request.method,
    url: url.pathname + url.search,
    headers: headerRecord(request.headers),
  });

  const chunks = [];
  const outHeaders = {};
  const res = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      cb();
    },
  });
  res.statusCode = 200;
  res.headersSent = false;
  res.setHeader = (name, value) => {
    outHeaders[String(name).toLowerCase()] = value;
  };
  res.getHeader = (name) => outHeaders[String(name).toLowerCase()];
  res.writeHead = (code, hdrs = {}) => {
    res.statusCode = code;
    res.headersSent = true;
    for (const [name, value] of Object.entries(hdrs)) {
      outHeaders[name.toLowerCase()] = value;
    }
    return res;
  };

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      const headers = new Headers();
      for (const [name, value] of Object.entries(outHeaders)) {
        if (value == null) continue;
        if (name === "set-cookie") {
          const list = Array.isArray(value) ? value : [value];
          for (const cookie of list) headers.append("Set-Cookie", String(cookie));
        } else if (Array.isArray(value)) {
          headers.set(name, value.map(String).join(", "));
        } else {
          headers.set(name, String(value));
        }
      }
      resolve(new Response(Buffer.concat(chunks), { status: res.statusCode || 200, headers }));
    };
    res.on("finish", finish);
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      res.headersSent = true;
      finish();
    };
    Promise.resolve(handleIncoming(req, res)).catch((err) => {
      resolve(
        new Response(JSON.stringify({ status: 500, error: { errAlert: err.message } }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
  });
}

async function assetFile(request, env, spec) {
  const url = new URL(request.url);
  url.pathname = spec.path;
  url.search = "";
  const upstream = await env.ASSETS.fetch(new Request(url, { method: "GET" }));
  if (!upstream.ok) return null;
  const headers = new Headers(upstream.headers);
  headers.set("Content-Type", "application/pdf");
  headers.set("Content-Disposition", `${spec.disposition}; filename="${spec.filename}"`);
  headers.set("Cache-Control", "no-store");
  return new Response(upstream.body, { status: 200, headers });
}

async function routedFile(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/goapsbe/api/auth/file/dlCert" && url.searchParams.get("type") === "response") {
    return assetFile(request, env, FILES.response);
  }
  if (url.pathname === "/goapsbe/api/auth/file/dlApplicationForm") {
    return assetFile(request, env, FILES.application);
  }
  if (url.pathname === "/goapsbe/api/auth/file/dlAdmitCard") {
    return assetFile(request, env, FILES.admit);
  }
  if (url.pathname === "/goapsbe/api/auth/file/preview") {
    const type = (url.searchParams.get("type") || "photo").toLowerCase();
    const path = type.includes("sign") ? "/candidate/sign.jpg" : "/candidate/photo.jpg";
    const assetUrl = new URL(request.url);
    assetUrl.pathname = path;
    assetUrl.search = "";
    const upstream = await env.ASSETS.fetch(new Request(assetUrl, { method: "GET" }));
    if (!upstream.ok) return null;
    const headers = new Headers(upstream.headers);
    headers.set("Content-Type", "image/jpeg");
    headers.set("Cache-Control", "no-store");
    return new Response(upstream.body, { status: 200, headers });
  }
  return null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/goapsbe/")) {
      const file = await routedFile(request, env);
      if (file) return file;
      const body =
        request.method === "GET" || request.method === "HEAD" ? Buffer.alloc(0) : Buffer.from(await request.arrayBuffer());
      return nodeResponse(request, body);
    }
    return withPortalFonts(await env.ASSETS.fetch(request));
  },
};
