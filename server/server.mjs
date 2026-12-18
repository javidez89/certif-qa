/**
 * Certificación QA - servidor para OpenShift.
 *
 * Sirve el sitio estático (src/) y una API JSON para compartir entre usuarios:
 *   GET  /api/health                     -> { ok, version }
 *   GET  /api/actas                      -> resumen de todas las actas (sin el contenido del formulario)
 *   GET  /api/actas/:id                  -> acta completa
 *   PUT  /api/actas/:id                  -> crea o actualiza un acta
 *   GET  /api/notificaciones             -> notificaciones (el navegador filtra las del usuario)
 *   POST /api/notificaciones             -> nueva notificación
 *   POST /api/notificaciones/leidas      -> { ids, user } marca como leídas
 *   GET  /api/estadisticas               -> registros de estadísticas
 *   PUT  /api/estadisticas/:id           -> crea o actualiza un registro
 *   GET  /api/usuarios                   -> usuarios (sin clave; el rol define los permisos)
 *   PUT  /api/usuarios                   -> reemplaza la lista (solo Administrador)
 *   GET  /api/parametros                 -> parametros del concepto (version vigente e historial)
 *   PUT  /api/parametros                 -> publica una version nueva (solo Administrador)
 *   GET  /api/catalogos                  -> equipos y ambientes
 *   PUT  /api/catalogos                  -> reemplaza los catalogos (solo Administrador)
 *   GET  /api/auditoria                  -> registro de acciones (solo Administrador)
 *   POST /api/auditoria                  -> agrega una accion (no se puede editar ni borrar)
 *
 * Los datos se guardan como JSON en DATA_DIR (en OpenShift, un volumen persistente).
 * Sin dependencias externas: solo Node.js 18 o superior.
 *
 * Variables de entorno:
 *   PORT        puerto HTTP (8080)
 *   STATIC_DIR  carpeta del sitio (../src respecto a este archivo)
 *   DATA_DIR    carpeta de datos (../data respecto a este archivo)
 */
import { createServer } from "node:http";
import { readFile, writeFile, rename, mkdir, stat } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join, normalize, extname, dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const STATIC_DIR = resolve(process.env.STATIC_DIR || join(here, "..", "src"));
const DATA_DIR = resolve(process.env.DATA_DIR || join(here, "..", "data"));
const MAX_BODY = 5 * 1024 * 1024;
const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")).version;
  } catch {
    return "desconocida";
  }
})();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
};

/* ---------- Almacenamiento en archivos JSON ---------- */
const collections = {
  actas: { file: "actas.json", data: Object.create(null) },
  notificaciones: { file: "notificaciones.json", data: [] },
  estadisticas: { file: "estadisticas.json", data: [] },
  usuarios: { file: "usuarios.json", data: [] },
  parametros: { file: "parametros.json", data: null },
  catalogos: { file: "catalogos.json", data: null },
  auditoria: { file: "auditoria.json", data: [] }
};

// Usuarios de fabrica: los mismos de src/js/core.js. Se usan mientras el Administrador no cree otros.
const DEFAULT_USERS = [
  { id: "admin", label: "Administrador", role: "administrador", team: "", email: "", active: true },
  { id: "analista", label: "Analista de calidad", role: "analista", team: "", email: "", active: true },
  { id: "coordinador", label: "Aprobador QA", role: "coordinador", team: "", email: "", active: true }
];
const ROLES = ["analista", "coordinador", "administrador"];

function currentUsers() {
  return collections.usuarios.data.length ? collections.usuarios.data : DEFAULT_USERS;
}

/** Sin clave no hay autenticacion real: el encabezado X-User solo filtra errores de uso (ver README). */
function isAdminRequest(req) {
  const id = String(req.headers["x-user"] || "");
  return currentUsers().some((user) => user.id === id && user.role === "administrador" && user.active !== false);
}
let writeQueue = Promise.resolve();

async function loadCollections() {
  await mkdir(DATA_DIR, { recursive: true });
  for (const collection of Object.values(collections)) {
    const path = join(DATA_DIR, collection.file);
    if (!existsSync(path)) continue;
    try {
      const parsed = JSON.parse(await readFile(path, "utf8"));
      collection.data = collection === collections.actas ? Object.assign(Object.create(null), parsed) : parsed;
    } catch (error) {
      console.error(`No se pudo leer ${path}; se conserva y se inicia vacío.`, error.message);
      await rename(path, `${path}.corrupto-${Date.now()}`);
    }
  }
}

/** Escritura atómica (archivo temporal + rename), en serie para no mezclar escrituras. */
function persist(name) {
  const collection = collections[name];
  writeQueue = writeQueue.then(async () => {
    const path = join(DATA_DIR, collection.file);
    const tmp = `${path}.tmp`;
    await writeFile(tmp, JSON.stringify(collection.data));
    await rename(tmp, path);
  }).catch((error) => console.error(`Error guardando ${name}:`, error));
  return writeQueue;
}

/* ---------- Utilidades HTTP ---------- */
function send(res, status, body, headers = {}) {
  const payload = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("Cuerpo demasiado grande"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolveBody(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(Object.assign(new Error("JSON inválido"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

const text = (value, max = 500) => String(value ?? "").slice(0, max);
const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// IDs que chocan con propiedades internas de los objetos de JavaScript: nunca son actas válidas.
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);
const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

/* ---------- API ---------- */
async function handleApi(req, res, path) {
  let parts;
  try {
    parts = path.split("/").filter(Boolean).slice(1).map(decodeURIComponent); // sin "api"
  } catch {
    throw badRequest("Ruta mal codificada");
  }
  const [resource, id, extra] = parts;

  if (resource === "health" && req.method === "GET") return send(res, 200, { ok: true, version: VERSION });

  if (resource === "actas") {
    const actas = collections.actas.data;
    if (!id && req.method === "GET") {
      const summaries = Object.values(actas).map(({ data, ...summary }) => summary);
      return send(res, 200, summaries);
    }
    if (id && req.method === "GET") {
      return Object.hasOwn(actas, id) ? send(res, 200, actas[id]) : send(res, 404, { error: "Acta no encontrada" });
    }
    if (id && req.method === "PUT") {
      if (RESERVED_IDS.has(id)) return send(res, 400, { error: "ID de acta no permitido" });
      const body = await readBody(req);
      if (!isPlainObject(body) || body.id !== id) return send(res, 400, { error: "El ID del acta no coincide" });
      actas[id] = { ...body, serverUpdatedAt: new Date().toISOString() };
      await persist("actas");
      return send(res, 200, actas[id]);
    }
  }

  if (resource === "notificaciones") {
    const list = collections.notificaciones.data;
    if (!id && req.method === "GET") return send(res, 200, list);
    if (!id && req.method === "POST") {
      const body = await readBody(req);
      if (!body?.id || !body?.to) return send(res, 400, { error: "Notificación incompleta" });
      list.push({
        id: text(body.id, 80),
        to: text(body.to, 80),
        type: text(body.type, 40),
        actaId: text(body.actaId, 120),
        release: text(body.release, 200),
        message: text(body.message),
        comment: text(body.comment, 2000),
        from: text(body.from, 120),
        at: text(body.at, 40) || new Date().toISOString(),
        readBy: []
      });
      if (list.length > 1000) list.splice(0, list.length - 1000);
      await persist("notificaciones");
      return send(res, 201, { ok: true });
    }
    if (id === "leidas" && req.method === "POST") {
      const body = await readBody(req);
      if (!isPlainObject(body)) return send(res, 400, { error: "Formato inválido" });
      const ids = Array.isArray(body.ids) ? body.ids : [];
      const user = text(body.user, 80);
      list.forEach((item) => {
        if (ids.includes(item.id) && user && !item.readBy.includes(user)) item.readBy.push(user);
      });
      await persist("notificaciones");
      return send(res, 200, { ok: true });
    }
  }

  if (resource === "estadisticas") {
    const records = collections.estadisticas.data;
    if (!id && req.method === "GET") return send(res, 200, records);
    if (id && req.method === "PUT") {
      const body = await readBody(req);
      if (body?.id !== id) return send(res, 400, { error: "El ID no coincide" });
      const index = records.findIndex((record) => record.id === id);
      if (index >= 0) records[index] = body;
      else records.push(body);
      await persist("estadisticas");
      return send(res, 200, { ok: true });
    }
  }

  if (resource === "usuarios") {
    if (!id && req.method === "GET") return send(res, 200, currentUsers());
    if (!id && req.method === "PUT") {
      if (!isAdminRequest(req)) return send(res, 403, { error: "Solo el Administrador gestiona usuarios" });
      const body = await readBody(req);
      if (!Array.isArray(body) || !body.length) return send(res, 400, { error: "Lista de usuarios inválida" });
      const seen = new Set();
      const list = [];
      for (const item of body) {
        const userId = text(item?.id, 60).trim();
        if (!userId || seen.has(userId) || !ROLES.includes(item?.role)) return send(res, 400, { error: `Usuario inválido: ${userId || "(sin id)"}` });
        seen.add(userId);
        list.push({ id: userId, label: text(item.label, 120).trim() || userId, role: item.role, team: text(item.team, 120), email: text(item.email, 160), active: item.active !== false });
      }
      if (!list.some((user) => user.role === "administrador" && user.active)) return send(res, 400, { error: "Debe quedar al menos un Administrador activo" });
      collections.usuarios.data = list;
      await persist("usuarios");
      return send(res, 200, list);
    }
  }

  if (resource === "parametros" || resource === "catalogos") {
    if (!id && req.method === "GET") return send(res, 200, collections[resource].data || {});
    if (!id && req.method === "PUT") {
      if (!isAdminRequest(req)) return send(res, 403, { error: "Solo el Administrador cambia esta configuración" });
      const body = await readBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body)) return send(res, 400, { error: "Formato inválido" });
      collections[resource].data = body;
      await persist(resource);
      return send(res, 200, body);
    }
  }

  if (resource === "auditoria") {
    const list = collections.auditoria.data;
    if (!id && req.method === "GET") {
      if (!isAdminRequest(req)) return send(res, 403, { error: "Solo el Administrador consulta la auditoría" });
      return send(res, 200, list);
    }
    if (!id && req.method === "POST") {
      const body = await readBody(req);
      if (!body?.action) return send(res, 400, { error: "Acción incompleta" });
      list.push({
        id: text(body.id, 80) || `A-${Date.now().toString(36)}`,
        at: new Date().toISOString(),
        userId: text(req.headers["x-user"], 60),
        user: text(body.user, 120),
        role: text(body.role, 40),
        action: text(body.action, 80),
        target: text(body.target, 200),
        detail: text(body.detail, 500),
        kind: text(body.kind, 20) || "actas"
      });
      if (list.length > 20000) list.splice(0, list.length - 20000);
      await persist("auditoria");
      return send(res, 201, { ok: true });
    }
  }

  return send(res, extra ? 404 : 405, { error: "Ruta o método no soportado" });
}

/* ---------- Archivos estáticos ---------- */
async function handleStatic(req, res, path) {
  if (!["GET", "HEAD"].includes(req.method)) return send(res, 405, { error: "Método no soportado" });
  const relative = path === "/" ? "index.html" : path.slice(1);
  const file = normalize(join(STATIC_DIR, relative));
  if (!file.startsWith(STATIC_DIR + sep)) return send(res, 403, { error: "Prohibido" });
  let info;
  try {
    info = await stat(file);
  } catch {
    info = null;
  }
  if (!info || !info.isFile()) {
    res.writeHead(404, { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8" });
    return res.end("<!doctype html><title>No encontrado</title><p>Página no encontrada. <a href=\"/\">Ir al inicio</a></p>");
  }
  const ext = extname(file).toLowerCase();
  // HTML, CSS y JS se revalidan en cada visita; las imágenes se guardan 7 días.
  const cache = [".png", ".jpg", ".jpeg", ".svg", ".ico"].includes(ext) ? "public, max-age=604800" : "no-cache";
  const etag = `"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  const headers = { ...SECURITY_HEADERS, "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": cache, ETag: etag };
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(200, { ...headers, "Content-Length": info.size });
  if (req.method === "HEAD") return res.end();
  res.end(await readFile(file));
}

const server = createServer(async (req, res) => {
  try {
    let path;
    try {
      path = decodeURI(new URL(req.url, "http://localhost").pathname);
    } catch {
      return send(res, 400, { error: "Ruta mal codificada" });
    }
    if (path === "/api" || path.startsWith("/api/")) await handleApi(req, res, path);
    else await handleStatic(req, res, path);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) send(res, error.status || 500, { error: error.status ? error.message : "Error interno" });
  }
});

await loadCollections();
server.listen(PORT, () => {
  console.log(`Certificación QA ${VERSION} en http://localhost:${PORT} · sitio: ${STATIC_DIR} · datos: ${DATA_DIR}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, async () => {
    server.close();
    await writeQueue;
    process.exit(0);
  });
}
