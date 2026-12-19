"use strict";
/* Codigo compartido por todas las paginas del sitio (portada, acta, estadisticas, manual). */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const statsStorageKey = "gerencia-tecnologia-certificacion-estadisticas-v12";
const sessionStorageKey = "gerencia-tecnologia-certificacion-sesion-v12";
const severity = ["Critica", "Alta", "Media", "Baja"];
const APP_VERSION = "2.14.0";
const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
// Ingreso sin clave: basta con elegir el usuario. El rol define los permisos.
// Desde la 2.0.0 el Administrador gestiona los usuarios (pagina Usuarios); estos son los de fabrica.
const DEFAULT_USERS = [
  { id: "admin", label: "Administrador", role: "administrador", team: "", email: "", active: true },
  { id: "analista", label: "Analista de calidad", role: "analista", team: "", email: "", active: true },
  { id: "coordinador", label: "Aprobador QA", role: "coordinador", team: "", email: "", active: true }
];
const ROLE_NAMES = { analista: "Analista de calidad", coordinador: "Aprobador QA", administrador: "Administrador" };
const USERS_KEY = "certqa-usuarios-v1";
const PARAMS_KEY = "certqa-parametros-v1";
const CATALOGS_KEY = "certqa-catalogos-v1";
const AUDIT_KEY = "certqa-auditoria-v1";

function readCache(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

/** Lista viva de usuarios: se lee de la cache local y se actualiza desde el servidor cuando hay API. */
const users = [];
function setUsers(list) {
  const clean = (Array.isArray(list) && list.length ? list : DEFAULT_USERS)
    .filter((user) => user && user.id && user.role)
    .map((user) => ({ team: "", email: "", ...user, active: user.active !== false }))
    // El usuario de fabrica "Coordinador" (2.4.0) o "Aprobador" (2.14.0) pasa a llamarse "Aprobador QA" (2.14.0).
    .map((user) => (user.id === "coordinador" && ["Coordinador", "Aprobador"].includes(user.label) ? { ...user, label: "Aprobador QA" } : user));

  users.splice(0, users.length, ...clean);
  return users;
}
setUsers(readCache(USERS_KEY, DEFAULT_USERS));

/** Iniciales para el avatar: "Javier Chilatra" -> JC, "Administrador" -> AD. */
function initialsOf(label = "") {
  const all = String(label).trim().split(/\s+/).filter(Boolean);
  const words = all.filter((word) => word.length > 2).length ? all.filter((word) => word.length > 2) : all;
  if (!words.length) return "";
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0]).toUpperCase();
}

function activeUsers() {
  return users.filter((user) => user.active);
}

/* Parametros del concepto (pagina Parametros). Los valores de fabrica son las reglas de la 1.9.0. */
const TEST_TYPE_NAMES = [
  "Funcionales", "Regresivas", "End to end", "UAT (Producto)", "OAT (Operaciones)",
  "Automatización", "No funcionales"
];
// Esquema 2 (2.14.0): se agrega OAT y los No funcionales quedan en uno solo. Indices del esquema 1 -> 2.
// Esquema 3 (2.14.0): mismos indices; los obligatorios de fabrica pasan a Funcionales, Regresivas y UAT.
const TYPES_SCHEMA = 3;
const TYPE_INDEX_V1 = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 5, 5: 6, 6: 6, 7: 6 };
function migrateRequiredTypes(list, schema) {
  const values = (Array.isArray(list) ? list : []).map(Number);
  if (schema === TYPES_SCHEMA || schema === 2) return values;
  return [...new Set(values.map((index) => TYPE_INDEX_V1[index]).filter((index) => index !== undefined))].sort((a, b) => a - b);
}
const DEFAULT_PARAMS = {
  version: 1,
  coverage: 100,
  minCycles: 1,
  maxCritical: 0,
  maxHigh: 0,
  requiredTypes: [0, 1, 3],
  typesSchema: TYPES_SCHEMA,
  publishedAt: "",
  publishedBy: "Valores de fábrica",
  history: []
};
function normalizeParams(params) {
  const p = { ...DEFAULT_PARAMS, ...(params || {}) };
  const clamp = (value, min, max, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
  };
  return {
    ...p,
    version: clamp(p.version, 1, 100000, 1),
    coverage: clamp(p.coverage, 0, 100, 100),
    minCycles: clamp(p.minCycles, 0, 50, 1),
    maxCritical: clamp(p.maxCritical, 0, 50, 0),
    maxHigh: clamp(p.maxHigh, 0, 50, 0),
    // Los parametros de fabrica (v1, nunca publicados) de esquemas anteriores toman los obligatorios nuevos.
    requiredTypes: (Array.isArray(p.requiredTypes) && !((params?.typesSchema || 1) < TYPES_SCHEMA && Number(p.version || 1) === 1)
      ? migrateRequiredTypes(p.requiredTypes, params?.typesSchema) : DEFAULT_PARAMS.requiredTypes)
      .filter((index) => index >= 0 && index < TEST_TYPE_NAMES.length),
    typesSchema: TYPES_SCHEMA,
    history: (Array.isArray(p.history) ? p.history : []).map((item) => item && item.typesSchema !== TYPES_SCHEMA
      ? { ...item, requiredTypes: migrateRequiredTypes(item.requiredTypes, item.typesSchema), typesSchema: TYPES_SCHEMA }
      : item)
  };
}
let conceptParams = normalizeParams(readCache(PARAMS_KEY, DEFAULT_PARAMS));

/* Catalogos (pagina Catalogos): listas sugeridas en el acta. */
// 2.14.0: ambientes de fabrica QA, PREPRO, PROD y TEST; nuevo catalogo de Aprobadores.
const DEFAULT_CATALOGS = {
  equipos: [],
  ambientes: [
    { name: "QA", active: true },
    { name: "PREPRO", active: true },
    { name: "PROD", active: true },
    { name: "TEST", active: true }
  ],
  aprobadores: [
    { name: "Didier Jair Gaitán Morales", active: true },
    { name: "Moisés Felipe Rodríguez", active: true },
    { name: "Yuliette Liliana Peña", active: true }
  ]
};
const OLD_DEFAULT_AMBIENTES = "qa|staging|uat";
function normalizeCatalogs(value) {
  const out = {};
  Object.keys(DEFAULT_CATALOGS).forEach((key) => {
    let list = Array.isArray(value?.[key]) ? value[key] : DEFAULT_CATALOGS[key];
    // Los ambientes de fabrica anteriores (QA, Staging, UAT) se reemplazan por los nuevos.
    if (key === "ambientes" && list.map((item) => String(item?.name || "").toLowerCase()).join("|") === OLD_DEFAULT_AMBIENTES) {
      list = DEFAULT_CATALOGS.ambientes;
    }
    out[key] = list.filter((item) => item && String(item.name || "").trim())
      .map((item) => ({ name: String(item.name).trim().slice(0, 120), active: item.active !== false }));
  });
  return out;
}
let catalogs = normalizeCatalogs(readCache(CATALOGS_KEY, DEFAULT_CATALOGS));


function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

let feedbackTimer = null;

function showPopup({ type = "success", eyebrow, title, message, detail = "", loading = false, autoClose = 4200 }) {
  clearTimeout(feedbackTimer);
  const popup = $("#feedbackPopup");
  const card = $("#feedbackCard");
  const icon = $("#feedbackIcon");
  popup.hidden = false;
  card.className = `feedback-card ${type}`;
  icon.className = `feedback-icon ${loading ? "loading" : ""}`;
  icon.textContent = loading ? "" : type === "error" ? "!" : "OK";
  $("#feedbackEyebrow").textContent = eyebrow || (loading ? "Procesando" : type === "error" ? "Revisar" : "Proceso listo");
  $("#feedbackTitle").textContent = title;
  $("#feedbackMessage").textContent = message;
  $("#feedbackDetail").textContent = detail;
  $("#feedbackClose").hidden = loading;
  if (autoClose && !loading) {
    feedbackTimer = setTimeout(hidePopup, autoClose);
  }
}

function hidePopup() {
  clearTimeout(feedbackTimer);
  $("#feedbackPopup").hidden = true;
}

function formatNumber(value) {
  if (typeof value === "string" && /[^\d.,-]/.test(value)) return value;
  return Number(value || 0).toLocaleString("es-CO");
}

function numericPercent(value) {
  const clean = String(value || "0").replace("%", "").replace(",", ".");
  const number = Number(clean);
  return Number.isFinite(number) ? number : 0;
}

function statsRecords() {
  try {
    const records = JSON.parse(localStorage.getItem(statsStorageKey) || "[]");
    return Array.isArray(records) ? records : [];
  } catch {
    return [];
  }
}

function saveStatsRecords(records) {
  localStorage.setItem(statsStorageKey, JSON.stringify(records));
}

function bucketKey(date, period) {
  const value = new Date(date);
  const year = value.getFullYear();
  const month = value.getMonth() + 1;
  if (period === "year") return String(year);
  if (period === "semester") return `${year}-S${month <= 6 ? 1 : 2}`;
  return `${year}-${String(month).padStart(2, "0")}`;
}

function summarizeStats(period = "month", team = "") {
  const records = statsRecords().filter((record) => !team || (record.team || "Sin equipo") === team);
  const buckets = new Map();
  const severityTotals = severity.map((label) => ({ severity: label, found: 0, closed: 0, reopened: 0, open: 0, accepted: 0 }));
  records.forEach((record) => {
    const key = bucketKey(record.updatedAt || record.createdAt, period);
    if (!buckets.has(key)) {
      buckets.set(key, {
        period: key,
        certifications: 0,
        approved: 0,
        cycles: 0,
        cases: 0,
        stories: 0,
        bugs: 0,
        reopened: 0,
        approvedCoverageSum: 0,
        approvedCoverageCount: 0
      });
    }
    const bucket = buckets.get(key);
    const metrics = record.metrics || {};
    bucket.certifications += 1;
    bucket.cycles += Number(metrics.cyclesExecuted || 0);
    bucket.cases += Number(metrics.casesExecuted || 0);
    bucket.stories += Number(metrics.stories || 0);
    bucket.bugs += Number(metrics.bugsTotal || 0);
    bucket.reopened += Number(metrics.reopenedTotal || 0);
    if (["Aprobado", "Cerrado"].includes(metrics.status)) {
      bucket.approved += 1;
      bucket.approvedCoverageSum += Number(metrics.approvedCoverage || metrics.requirementCoverage || 0);
      bucket.approvedCoverageCount += 1;
    }
    (metrics.defectTotals || []).forEach((item) => {
      const target = severityTotals.find((row) => row.severity === item.severity);
      if (!target) return;
      target.found += Number(item.found || 0);
      target.closed += Number(item.closed || 0);
      target.reopened += Number(item.reopened || 0);
      target.open += Number(item.open || 0);
      target.accepted += Number(item.accepted || 0);
    });
  });
  return {
    records,
    buckets: [...buckets.values()].sort((a, b) => a.period.localeCompare(b.period)),
    severityTotals
  };
}

function downloadBlob(blob, filename) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

/* ---------- Sesion compartida entre paginas ---------- */
// La sesion vive en sessionStorage (por pestana) y expira por inactividad.
const STATS_ROLES = ["administrador", "coordinador"];
const PAGES = {
  inicio: "index.html",
  acta: "app.html",
  actas: "actas.html",
  estadisticas: "estadisticas.html",
  manual: "manual.html",
  usuarios: "usuarios.html",
  parametros: "parametros.html",
  catalogos: "catalogos.html",
  auditoria: "auditoria.html"
};
const ADMIN_NAV = ["usuarios", "parametros", "catalogos", "auditoria"];
const REVIEWER_ROLES = ["administrador", "coordinador"];

function isReviewer(role) {
  return REVIEWER_ROLES.includes(role);
}

function roleCanViewStats(role) {
  return STATS_ROLES.includes(role);
}

/** Devuelve el usuario de la sesion vigente o null (y borra la sesion si expiro o es invalida). */
function readSession() {
  let session = null;
  try { session = JSON.parse(sessionStorage.getItem(sessionStorageKey) || "null"); } catch { session = null; }
  if (!session) return null;
  const user = users.find((item) => item.id === session.id && item.active);
  if (!user || Date.now() - Number(session.lastActivity || 0) > SESSION_TIMEOUT_MS) {
    sessionStorage.removeItem(sessionStorageKey);
    return null;
  }
  return { id: user.id, label: user.label, role: user.role };
}

function refreshSessionActivity() {
  const user = readSession();
  if (user) sessionStorage.setItem(sessionStorageKey, JSON.stringify({ ...user, lastActivity: Date.now() }));
  return user;
}

function clearSession() {
  sessionStorage.removeItem(sessionStorageKey);
}

/** Solo permite volver a paginas propias del sitio despues del login. */
function safeNextPage(value) {
  return Object.values(PAGES).includes(value) ? value : "";
}

/* ---------- Barra de navegacion comun ---------- */
let siteNavOptions = {};

function renderSiteNav() {
  const nav = $("#siteNav");
  if (!nav) return;
  const user = readSession();
  const statsLink = $("[data-nav='estadisticas']", nav);
  if (statsLink) statsLink.hidden = !(user && roleCanViewStats(user.role));
  ensureAdminLinks(nav);
  ADMIN_NAV.forEach((key) => {
    const link = $(`[data-nav='${key}']`, nav);
    if (link) link.hidden = !(user && user.role === "administrador");
  });
  const userChip = $("#navUser", nav);
  const loginLink = $("#navLogin", nav);
  const logoutButton = $("#navLogout", nav);
  if (userChip) {
    userChip.hidden = !user;
    // Avatar con iniciales, nombre y rol (diseño UX/UI v2).
    const initials = user ? initialsOf(user.label) : "";
    userChip.innerHTML = user
      ? `<span class="nav-avatar ${escapeHtml(user.role)}" aria-hidden="true">${escapeHtml(initials)}</span><span class="nav-who"><strong>${escapeHtml(user.label)}</strong>${(ROLE_NAMES[user.role] || user.role) === user.label ? "" : `<small>${escapeHtml(ROLE_NAMES[user.role] || user.role)}</small>`}</span>`
      : "";
  }
  if (loginLink) loginLink.hidden = Boolean(user) || document.body.dataset.page === "acta";
  if (logoutButton) logoutButton.hidden = !user;
  fitSiteNav(nav);
  nav.classList.add("nav-ready"); // ver site.css: el menú se pinta ya con la sesión resuelta
  renderBell(user);
}

/** Las paginas de administracion se agregan al menu (ocultas salvo para el Administrador). */
function ensureAdminLinks(nav) {
  const links = $(".site-links", nav);
  if (!links || $("[data-nav='usuarios']", links)) return;
  const labels = { usuarios: "Usuarios", parametros: "Parámetros", catalogos: "Catálogos", auditoria: "Auditoría" };
  const manual = $("[data-nav='manual']", links);
  ADMIN_NAV.forEach((key) => {
    const link = document.createElement("a");
    link.dataset.nav = key;
    link.href = PAGES[key];
    link.textContent = labels[key];
    link.hidden = true;
    links.insertBefore(link, manual);
  });
}

// 2.11.1: si los enlaces del rol no caben a lo ancho (el Administrador tiene 8), la barra primero se compacta
// y, si aun así no caben, pasa al botón «Menú» como en celular. Se decide antes de mostrar la barra, así no hay salto visual.
function fitSiteNav(nav = $("#siteNav")) {
  const inner = nav && $(".site-nav-inner", nav);
  if (!inner) return;
  nav.classList.remove("nav-compact", "nav-tight");
  if (window.matchMedia("(max-width: 820px)").matches) return; // en celular ya es «Menú»
  const menu = $(".site-menu", nav);
  const overflows = () => inner.scrollWidth > inner.clientWidth + 1 || (menu && menu.scrollWidth > menu.clientWidth + 1);
  if (!overflows()) return;
  nav.classList.add("nav-tight"); // primero: sin subtítulo de la marca y con menos espacio entre enlaces
  if (!overflows()) return;
  nav.classList.replace("nav-tight", "nav-compact"); // si aun asi no cabe: botón «Menú»
}
// 2.14.0: se vuelve a medir cuando cargan las fuentes y las imagenes (el logo cambia el ancho de la marca).
window.addEventListener("load", () => fitSiteNav());
try { document.fonts?.ready.then(() => fitSiteNav()); } catch (error) { /* sin API de fuentes */ }
let fitSiteNavFrame = 0;
window.addEventListener("resize", () => {
  cancelAnimationFrame(fitSiteNavFrame);
  fitSiteNavFrame = requestAnimationFrame(() => fitSiteNav());
});

function initSiteNav(options = {}) {
  siteNavOptions = options;
  const nav = $("#siteNav");
  if (!nav) return;
  ensureAdminLinks(nav);
  $$("[data-nav]", nav).forEach((link) => {
    if (link.dataset.nav === options.page) link.setAttribute("aria-current", "page");
  });
  const toggle = $("#navToggle", nav);
  if (toggle) {
    toggle.addEventListener("click", () => {
      const open = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
    });
  }
  const logoutButton = $("#navLogout", nav);
  if (logoutButton) {
    logoutButton.addEventListener("click", () => {
      if (typeof options.onLogout === "function") {
        options.onLogout();
      } else {
        clearSession();
        window.location.href = PAGES.inicio;
      }
    });
  }
  const year = $("#footerYear");
  if (year) year.textContent = String(new Date().getFullYear());
  $$("[data-app-version]").forEach((el) => { el.textContent = APP_VERSION; });
  renderSiteNav();
}


/* =====================================================================
   Datos compartidos: actas, notificaciones y estadisticas.
   - Modo "servidor": hay backend (OpenShift) y todo se guarda en la API.
   - Modo "demo": sin backend (GitHub Pages o archivo local); se guarda en
     localStorage, compartido entre los usuarios de este navegador.
   ===================================================================== */
const ACTAS_KEY = "certqa-actas-v1";
const NOTIF_KEY = "certqa-notificaciones-v1";
const WORKFLOW_STATUS = {
  borrador: "Borrador",
  revision: "En revision",
  rechazado: "Rechazado",
  aprobado: "Aprobado"
};
/**
 * 2.14.0: en esta fase no hay aprobacion. El analista emite la certificacion y genera el PDF oficial.
 * El flujo de aprobacion (Aprobador QA aprueba o rechaza) queda guardado y se reactiva con
 * localStorage "certqa-flujo-aprobacion" = "on".
 */
const APPROVAL_FLOW_KEY = "certqa-flujo-aprobacion";
function approvalFlowEnabled() {
  try { return localStorage.getItem(APPROVAL_FLOW_KEY) === "on"; } catch (error) { return false; }
}

/** 2.14.0: en esta fase solo ingresa el Analista de calidad; con el flujo de aprobacion activo ingresan todos los roles. */
function loginUsers() {
  const list = activeUsers();
  return approvalFlowEnabled() ? list : list.filter((user) => user.role === "analista");
}

// 2.14.0: un acta aprobada es un acta "Certificada" (estado oficial del PDF).
const STATUS_LABELS = { "En revision": "En revisión", "Aprobado": "Certificado", "Cerrado": "Certificado" };

function statusLabel(status) {
  return STATUS_LABELS[status] || status || "Borrador";
}

function readJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

const LocalStore = {
  mode: "demo",
  async listActas() {
    return Object.values(readJson(ACTAS_KEY, {}));
  },
  async getActa(id) {
    return readJson(ACTAS_KEY, {})[id] || null;
  },
  async saveActa(acta) {
    const all = readJson(ACTAS_KEY, {});
    all[acta.id] = acta;
    localStorage.setItem(ACTAS_KEY, JSON.stringify(all));
    return acta;
  },
  async listNotifications() {
    const list = readJson(NOTIF_KEY, []);
    return Array.isArray(list) ? list : [];
  },
  async addNotification(notification) {
    const list = await this.listNotifications();
    list.push(notification);
    localStorage.setItem(NOTIF_KEY, JSON.stringify(list.slice(-300)));
  },
  async markRead(ids, userId) {
    const list = await this.listNotifications();
    list.forEach((item) => {
      if (ids.includes(item.id) && !(item.readBy || []).includes(userId)) item.readBy = [...(item.readBy || []), userId];
    });
    localStorage.setItem(NOTIF_KEY, JSON.stringify(list));
  },
  async pullStats() {
    return statsRecords();
  },
  async pushStat() {},
  async listUsers() {
    return readCache(USERS_KEY, DEFAULT_USERS);
  },
  async saveUsers(list) {
    localStorage.setItem(USERS_KEY, JSON.stringify(list));
    return list;
  },
  async getParams() {
    return readCache(PARAMS_KEY, DEFAULT_PARAMS);
  },
  async saveParams(params) {
    localStorage.setItem(PARAMS_KEY, JSON.stringify(params));
    return params;
  },
  async getCatalogs() {
    return readCache(CATALOGS_KEY, DEFAULT_CATALOGS);
  },
  async saveCatalogs(value) {
    localStorage.setItem(CATALOGS_KEY, JSON.stringify(value));
    return value;
  },
  async listAudit() {
    const list = readCache(AUDIT_KEY, []);
    return Array.isArray(list) ? list : [];
  },
  async addAudit(entry) {
    const list = await this.listAudit();
    list.push(entry);
    localStorage.setItem(AUDIT_KEY, JSON.stringify(list.slice(-2000)));
  }
};

function apiHeaders() {
  const user = readSession();
  return { "Content-Type": "application/json", "X-User": user?.id || "" };
}

async function api(path, options = {}) {
  const response = await fetch(`api/${path}`, { cache: "no-store", ...options, headers: { ...apiHeaders(), ...(options.headers || {}) } });
  if (!response.ok) throw new Error(`API ${path}: ${response.status}`);
  return response.status === 204 ? null : response.json();
}

const ApiStore = {
  mode: "servidor",
  listActas: () => api("actas"),
  getActa: (id) => api(`actas/${encodeURIComponent(id)}`).catch(() => null),
  saveActa: (acta) => api(`actas/${encodeURIComponent(acta.id)}`, { method: "PUT", body: JSON.stringify(acta) }),
  listNotifications: () => api("notificaciones"),
  addNotification: (notification) => api("notificaciones", { method: "POST", body: JSON.stringify(notification) }),
  markRead: (ids, userId) => api("notificaciones/leidas", { method: "POST", body: JSON.stringify({ ids, user: userId }) }),
  async pullStats() {
    const records = await api("estadisticas");
    saveStatsRecords(records);
    return records;
  },
  pushStat: (record) => api(`estadisticas/${encodeURIComponent(record.id)}`, { method: "PUT", body: JSON.stringify(record) }),
  listUsers: () => api("usuarios"),
  saveUsers: (list) => api("usuarios", { method: "PUT", body: JSON.stringify(list) }),
  getParams: () => api("parametros"),
  saveParams: (params) => api("parametros", { method: "PUT", body: JSON.stringify(params) }),
  getCatalogs: () => api("catalogos"),
  saveCatalogs: (value) => api("catalogos", { method: "PUT", body: JSON.stringify(value) }),
  listAudit: () => api("auditoria"),
  addAudit: (entry) => api("auditoria", { method: "POST", body: JSON.stringify(entry) })
};

let Store = LocalStore;

/** Usa la API si el backend responde; si no (GitHub Pages, archivo local), el modo demo. */
const storeReady = (async () => {
  if (!/^https?:$/.test(window.location.protocol)) return Store;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const response = await fetch("api/health", { cache: "no-store", signal: controller.signal });
    clearTimeout(timer);
    const body = response.ok ? await response.json() : null;
    if (body?.ok) Store = ApiStore;
  } catch {
    Store = LocalStore;
  }
  document.documentElement.dataset.storeMode = Store.mode;
  await refreshSharedData();
  return Store;
})();

/** En modo servidor trae usuarios, parametros y catalogos compartidos y los deja en la cache local. */
async function refreshSharedData() {
  if (Store.mode !== "servidor") return;
  try {
    const [list, params, cats] = await Promise.all([Store.listUsers(), Store.getParams(), Store.getCatalogs()]);
    if (Array.isArray(list) && list.length) {
      setUsers(list);
      localStorage.setItem(USERS_KEY, JSON.stringify(users));
    }
    if (params && typeof params === "object") {
      conceptParams = normalizeParams(params);
      localStorage.setItem(PARAMS_KEY, JSON.stringify(conceptParams));
    }
    if (cats && typeof cats === "object") {
      catalogs = normalizeCatalogs(cats);
      localStorage.setItem(CATALOGS_KEY, JSON.stringify(catalogs));
    }
  } catch (error) {
    console.warn("No se pudieron traer los datos compartidos", error);
  }
}

/* ---------- Auditoria: registro de acciones (no se edita ni se borra) ---------- */
async function audit(action, target = "", detail = "", kind = "actas") {
  const user = readSession();
  try {
    await storeReady;
    await Store.addAudit({
      id: `A-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      at: new Date().toISOString(),
      userId: user?.id || "",
      user: user?.label || "",
      role: user?.role || "",
      action: String(action).slice(0, 80),
      target: String(target || "").slice(0, 200),
      detail: String(detail || "").slice(0, 500),
      kind
    });
  } catch (error) {
    console.warn("No se pudo registrar la auditoria", error);
  }
}

/** Portero de las paginas de administracion: solo el Administrador. */
function guardAdminPage({ gate = "#adminGate", content = "#adminContent", next = "" } = {}) {
  const user = readSession();
  const ok = Boolean(user && user.role === "administrador");
  $(content).hidden = !ok;
  $(gate).hidden = ok;
  if (!ok) {
    $(`${gate} h1`).textContent = user ? "Tu rol no tiene acceso a esta página" : "Ingresa como Administrador";
    $(`${gate} p`).textContent = user
      ? `Ingresaste como ${user.label}. La administración es solo para el Administrador.`
      : "Esta sección está disponible solo para el Administrador.";
    const action = $(`${gate} a`);
    action.textContent = user ? "Ir a las actas" : "Ingresar";
    action.href = user ? PAGES.actas : `${PAGES.acta}?next=${next}`;
  }
  return ok;
}

function downloadText(text, filename, type = "text/csv;charset=utf-8") {
  downloadBlob(new Blob(["\ufeff", text], { type }), filename);
}

/* ---------- Notificaciones ---------- */
function notificationIsFor(item, user) {
  if (!user) return false;
  if (item.to === user.id) return true;
  return item.to === "revisores" && isReviewer(user.role);
}

function notificationIsUnread(item, user) {
  return !(item.readBy || []).includes(user.id);
}

async function notify({ to, type, acta, message, comment = "" }) {
  const user = readSession();
  await storeReady;
  await Store.addNotification({
    id: `N-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    to,
    type,
    actaId: acta.id,
    release: acta.release || "",
    message,
    comment,
    from: user?.label || "",
    at: new Date().toISOString(),
    readBy: []
  });
}

async function myNotifications(user) {
  await storeReady;
  const list = await Store.listNotifications().catch(() => []);
  return list.filter((item) => notificationIsFor(item, user)).sort((a, b) => b.at.localeCompare(a.at));
}

function timeAgo(iso) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "hace un momento";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  return new Date(iso).toLocaleDateString("es-CO");
}

let bellPollTimer = null;

/** Campana en la barra: contador de no leidas y panel con las ultimas notificaciones. */
async function renderBell(user = readSession()) {
  const session = $("#siteNav .site-session");
  if (!session) return;
  let bell = $("#navBell");
  if (!user) {
    if (bell) bell.closest(".bell-wrap").remove();
    return;
  }
  if (!bell) {
    session.insertAdjacentHTML("afterbegin", `
      <div class="bell-wrap">
        <button type="button" class="nav-bell" id="navBell" aria-haspopup="true" aria-expanded="false" aria-label="Notificaciones">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z"/></svg>
          <span class="bell-count" id="bellCount" hidden>0</span>
        </button>
        <div class="bell-panel" id="bellPanel" hidden>
          <div class="bell-head"><strong>Notificaciones</strong><button type="button" class="bell-readall" id="bellReadAll">Marcar todo como leído</button></div>
          <div class="bell-list" id="bellList"></div>
        </div>
      </div>`);
    bell = $("#navBell");
    bell.addEventListener("click", (event) => {
      event.stopPropagation();
      const panel = $("#bellPanel");
      panel.hidden = !panel.hidden;
      bell.setAttribute("aria-expanded", String(!panel.hidden));
    });
    document.addEventListener("click", (event) => {
      const panel = $("#bellPanel");
      if (panel && !event.target.closest(".bell-wrap")) panel.hidden = true;
    });
    $("#bellReadAll").addEventListener("click", async () => {
      const current = readSession();
      const unread = (await myNotifications(current)).filter((item) => notificationIsUnread(item, current)).map((item) => item.id);
      if (unread.length) await Store.markRead(unread, current.id);
      renderBell(current);
    });
    $("#bellList").addEventListener("click", async (event) => {
      const link = event.target.closest("[data-notification]");
      if (!link) return;
      event.preventDefault();
      const current = readSession();
      await Store.markRead([link.dataset.notification], current.id);
      window.location.href = link.getAttribute("href");
    });
    window.addEventListener("storage", (event) => {
      if (event.key === NOTIF_KEY) renderBell();
    });
    clearInterval(bellPollTimer);
    bellPollTimer = setInterval(() => renderBell(), 20000);
  }
  const items = await myNotifications(user);
  const unread = items.filter((item) => notificationIsUnread(item, user));
  const count = $("#bellCount");
  count.hidden = unread.length === 0;
  count.textContent = unread.length > 9 ? "9+" : String(unread.length);
  // El nombre accesible incluye el número visible (WCAG 2.5.3: etiqueta en el nombre).
  $("#navBell").setAttribute("aria-label", unread.length ? `${count.textContent} notificaciones sin leer` : "Notificaciones");
  $("#bellList").innerHTML = items.length
    ? items.slice(0, 12).map((item) => `
      <a class="bell-item ${item.type} ${notificationIsUnread(item, user) ? "unread" : ""}" href="${PAGES.acta}?acta=${encodeURIComponent(item.actaId)}" data-notification="${escapeHtml(item.id)}">
        <strong>${escapeHtml(item.message)}</strong>
        ${item.comment ? `<span class="bell-comment">“${escapeHtml(item.comment)}”</span>` : ""}
        <small>${escapeHtml(item.from)} · ${escapeHtml(timeAgo(item.at))}</small>
      </a>`).join("")
    : `<p class="bell-empty">No tienes notificaciones.</p>`;
}
