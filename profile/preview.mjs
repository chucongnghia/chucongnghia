// Serves a local preview of README.md in light and dark at GitHub's README width.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, normalize } from "node:path";

const root = new URL("../", import.meta.url).pathname;
const port = Number(process.env.PORT ?? 4173);
const TYPES = { ".svg": "image/svg+xml", ".html": "text/html; charset=utf-8", ".jpg": "image/jpeg" };

async function page() {
  const readme = await readFile(root + "README.md", "utf8");
  const light = readme.replace(/<source[^>]*>/g, "");
  const dark = light.replace(/-light\.svg/g, "-dark.svg");
  const panel = (mode, html, bg) => `<section style="background:${bg}"><h2>${mode}</h2><article>${html}</article></section>`;
  return `<!doctype html><meta charset="utf-8"><title>Profile preview</title>
<style>body{margin:0;display:flex;flex-wrap:wrap;font:14px system-ui}section{flex:1 1 900px;padding:24px 0}h2{width:830px;margin:0 auto 12px;color:#888}article{width:830px;margin:0 auto}article img{vertical-align:top;margin:2px 0}a{text-decoration:none}</style>
${panel("Light", light, "#ffffff")}${panel("Dark", dark, "#0d1117")}`;
}

createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path === "/") {
      res.writeHead(200, { "Content-Type": TYPES[".html"] }).end(await page());
      return;
    }
    const file = normalize(root + path);
    if (!file.startsWith(root) || !TYPES[extname(file)]) throw Object.assign(new Error("not found"), { code: "ENOENT" });
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] }).end(await readFile(file));
  } catch (error) {
    res.writeHead(error.code === "ENOENT" ? 404 : 500).end(String(error.message));
  }
}).listen(port, "127.0.0.1", () => console.log(`Preview: http://127.0.0.1:${port}/`));
