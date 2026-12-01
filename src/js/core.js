"use strict";
/* Codigo compartido por todas las paginas del sitio (portada, acta, estadisticas, manual). */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const statsStorageKey = "gerencia-tecnologia-certificacion-estadisticas-v12";
const sessionStorageKey = "gerencia-tecnologia-certificacion-sesion-v12";
const severity = ["Critica", "Alta", "Media", "Baja"];
const APP_VERSION = "1.6.0";
const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
// Ingreso sin clave: basta con elegir el usuario. El rol define los permisos.
const users = [
  { id: "admin", label: "Administrador", role: "administrador" },
  { id: "analista", label: "Analista de calidad", role: "analista" },
  { id: "coordinador", label: "Coordinador", role: "coordinador" }
];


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

function summarizeStats(period = "month") {
  const records = statsRecords();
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
const folderSummaryKey = "gerencia-tecnologia-certificacion-carpeta-v16";
const STATS_ROLES = ["administrador", "coordinador"];
const PAGES = {
  inicio: "index.html",
  acta: "app.html",
  estadisticas: "estadisticas.html",
  manual: "manual.html"
};

function roleCanViewStats(role) {
  return STATS_ROLES.includes(role);
}

/** Devuelve el usuario de la sesion vigente o null (y borra la sesion si expiro o es invalida). */
function readSession() {
  let session = null;
  try { session = JSON.parse(sessionStorage.getItem(sessionStorageKey) || "null"); } catch { session = null; }
  if (!session) return null;
  const user = users.find((item) => item.id === session.id);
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
  const userChip = $("#navUser", nav);
  const loginLink = $("#navLogin", nav);
  const logoutButton = $("#navLogout", nav);
  if (userChip) {
    userChip.hidden = !user;
    userChip.textContent = user ? user.label : "";
  }
  if (loginLink) loginLink.hidden = Boolean(user) || siteNavOptions.page === "acta";
  if (logoutButton) logoutButton.hidden = !user;
}

function initSiteNav(options = {}) {
  siteNavOptions = options;
  const nav = $("#siteNav");
  if (!nav) return;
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
