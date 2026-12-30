import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";

function skipGit(src) {
  return !src.split(sep).includes(".git");
}

/** Bundle the GOAPS portal into the Vercel function and the static CDN output. */
export default function goapsNitroModule(nitro) {
  nitro.hooks.hook("compiled", async (built) => {
    const root = join(built.options.rootDir, "goaps-portal");
    if (!existsSync(join(root, "server.js"))) return;

    const serverDir = built.options.output.serverDir;
    const publicDir = built.options.output.publicDir;
    cpSync(root, join(serverDir, "goaps-portal"), { recursive: true, filter: skipGit });

    if (!publicDir) return;
    const nextDir = join(root, "_next");
    if (existsSync(nextDir)) cpSync(nextDir, join(publicDir, "_next"), { recursive: true });
    const favicon = join(root, "favicon.ico");
    if (existsSync(favicon)) cpSync(favicon, join(publicDir, "favicon.ico"));
    const candidate = join(root, "candidate");
    if (existsSync(candidate)) cpSync(candidate, join(publicDir, "candidate"), { recursive: true });
    const docs = join(root, "docs");
    if (existsSync(docs)) cpSync(docs, join(publicDir, "docs"), { recursive: true });
    const dataDocs = join(root, "data", "docs");
    if (existsSync(dataDocs)) cpSync(dataDocs, join(publicDir, "docs"), { recursive: true });

    const fonts = join(built.options.rootDir, "fonts");
    if (existsSync(fonts)) cpSync(fonts, join(publicDir, "fonts"), { recursive: true });

    const FONT_LINK = '<link rel="stylesheet" href="/fonts/portal.css?v=2"/>';
    const htmlNames = readdirSync(root).filter((name) => name.endsWith(".html"));
    for (const name of htmlNames) {
      let html = readFileSync(join(root, name), "utf8");
      if (!html.includes("/fonts/portal.css") && html.includes("<head>")) {
        html = html.replace("<head>", `<head>${FONT_LINK}`);
      }
      writeFileSync(join(publicDir, name), html);
    }

    const configPath = join(built.options.output.dir, "config.json");
    if (!existsSync(configPath)) return;
    const config = JSON.parse(readFileSync(configPath, "utf8"));
    const rewrites = htmlNames
      .filter((name) => name !== "index.html")
      .map((name) => ({ src: `/${name.slice(0, -5)}`, dest: `/${name}` }));
    rewrites.push({ src: "/paymentCommon", dest: "/payment.html" });
    const at = Array.isArray(config.routes)
      ? config.routes.findIndex((route) => route.handle === "filesystem")
      : -1;
    if (!Array.isArray(config.routes)) config.routes = [];
    config.routes.splice(at === -1 ? config.routes.length : at, 0, ...rewrites);
    writeFileSync(configPath, JSON.stringify(config, null, 2));
  });
}
