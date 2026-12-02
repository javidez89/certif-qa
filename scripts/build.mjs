#!/usr/bin/env node
/**
 * Genera dist/: una copia del sitio donde cada pagina HTML es autocontenida
 * (CSS, JavaScript, librerias e imagenes embebidos) y funciona sin internet.
 * Los enlaces entre paginas (index.html, app.html, ...) se conservan, asi que la
 * carpeta dist/ completa es lo que se entrega para demos o empaqueta el instalador.
 *
 * Uso: npm run build
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "src");
const distDir = join(root, "dist");

const mimeTypes = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp"
};

function dataUri(filePath) {
  const mime = mimeTypes[extname(filePath).toLowerCase()];
  if (!mime) throw new Error(`Tipo de archivo no soportado para embeber: ${filePath}`);
  return `data:${mime};base64,${readFileSync(filePath).toString("base64")}`;
}

function inlineCss(cssPath) {
  const css = readFileSync(cssPath, "utf8");
  return css.replace(/url\("([^"]+)"\)/g, (match, ref) => {
    if (ref.startsWith("data:") || /^https?:/i.test(ref)) return match;
    return `url("${dataUri(join(dirname(cssPath), ref))}")`;
  });
}

function inlineScript(scriptPath) {
  const code = readFileSync(scriptPath, "utf8");
  if (/<\/script/i.test(code)) {
    throw new Error(`${scriptPath} contiene "</script" y no puede embeberse sin escapar.`);
  }
  return code;
}

function buildPage(name) {
  let html = readFileSync(join(srcDir, name), "utf8");

  html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, href) =>
    `<style>\n${inlineCss(join(srcDir, href))}</style>`);

  html = html.replace(/<link rel="icon" href="([^"]+)"([^>]*)>/g, (_, href, rest) =>
    `<link rel="icon" href="${dataUri(join(srcDir, href))}"${rest}>`);

  html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, src) =>
    `<script>\n${inlineScript(join(srcDir, src))}\n</script>`);

  html = html.replace(/<img([^>]*?) src="(?!data:|https?:)([^"]+)"/g, (_, attrs, src) =>
    `<img${attrs} src="${dataUri(join(srcDir, src))}"`);

  const leftovers = html.match(/(?:src|href)="(?!data:|https?:|#|mailto:)[^"]+\.(?:js|css|png|jpe?g|gif|svg)"/g);
  if (leftovers) throw new Error(`${name}: referencias sin embeber: ${leftovers.join(", ")}`);
  return html;
}

const pages = readdirSync(srcDir).filter((file) => file.endsWith(".html")).sort();
if (!pages.includes("index.html")) throw new Error("Falta src/index.html (portada).");

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });
let total = 0;
for (const page of pages) {
  const html = buildPage(page);
  writeFileSync(join(distDir, page), html);
  const size = Buffer.byteLength(html);
  total += size;
  console.log(`OK dist/${page} (${(size / 1024 / 1024).toFixed(2)} MB)`);
}
console.log(`${pages.length} paginas, ${(total / 1024 / 1024).toFixed(2)} MB en total. Abre dist/index.html.`);
