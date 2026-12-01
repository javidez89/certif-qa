"use strict";
/* Bandeja de actas: el analista ve las suyas; Coordinador y Administrador, todas (por defecto las pendientes). */

const TABS = [
  { key: "pendientes", label: "Por revisar", reviewerOnly: true, match: (acta) => acta.status === "En revision" },
  { key: "todas", label: "Todas", match: () => true },
  { key: "borrador", label: "Borrador", match: (acta) => acta.status === "Borrador" },
  { key: "revision", label: "En revisión", match: (acta) => acta.status === "En revision", analystOnly: true },
  { key: "rechazado", label: "Rechazadas", match: (acta) => acta.status === "Rechazado" },
  { key: "aprobado", label: "Aprobadas", match: (acta) => ["Aprobado", "Cerrado"].includes(acta.status) }
];
const STATUS_CLASS = { "Borrador": "draft", "En revision": "review", "Rechazado": "rejected", "Aprobado": "approved", "Cerrado": "approved" };
let allActas = [];
let activeTab = "";

function visibleTabs(user) {
  return TABS.filter((tab) => (tab.reviewerOnly ? isReviewer(user.role) : true) && (tab.analystOnly ? !isReviewer(user.role) : true));
}

function renderTabs(user) {
  $("#statusTabs").innerHTML = visibleTabs(user).map((tab) => {
    const count = allActas.filter(tab.match).length;
    return `<button type="button" role="tab" class="status-tab ${tab.key === activeTab ? "active" : ""}" aria-selected="${tab.key === activeTab}" data-tab="${tab.key}">${tab.label}<span>${count}</span></button>`;
  }).join("");
}

function renderTable() {
  const tab = TABS.find((item) => item.key === activeTab) || TABS[1];
  const rows = allActas.filter(tab.match).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  $("#actasTable tbody").innerHTML = rows.length
    ? rows.map((acta) => `
      <tr>
        <td><strong>${escapeHtml(acta.release || "Sin release")}</strong><small>${escapeHtml(acta.id)}</small></td>
        <td>${escapeHtml(acta.team || "—")}</td>
        <td>${escapeHtml(acta.owner?.label || "—")}</td>
        <td><span class="status-chip ${STATUS_CLASS[acta.status] || "draft"}">${escapeHtml(statusLabel(acta.status))}</span></td>
        <td>${acta.concept ? `<strong>${escapeHtml(acta.concept)}</strong>` : `${escapeHtml(acta.recommended || "—")}<small>recomendado</small>`}</td>
        <td>${escapeHtml(acta.updatedAt ? timeAgo(acta.updatedAt) : "—")}</td>
        <td><a class="btn small" href="${PAGES.acta}?acta=${encodeURIComponent(acta.id)}">${isReviewer(readSession()?.role) && acta.status === "En revision" ? "Revisar" : "Abrir"}</a></td>
      </tr>`).join("")
    : `<tr><td colspan="7" class="empty">No hay actas en esta vista.</td></tr>`;
}

async function loadActas() {
  const user = readSession();
  if (!user) {
    $("#actasGate").hidden = false;
    $("#actasContent").hidden = true;
    return;
  }
  $("#actasGate").hidden = true;
  $("#actasContent").hidden = false;
  await storeReady;
  const reviewer = isReviewer(user.role);
  const list = await Store.listActas().catch(() => []);
  allActas = reviewer ? list : list.filter((acta) => acta.owner?.id === user.id);
  if (!activeTab) activeTab = reviewer && allActas.some((acta) => acta.status === "En revision") ? "pendientes" : "todas";
  const pending = allActas.filter((acta) => acta.status === "En revision").length;
  $("#actasEyebrow").textContent = reviewer ? "Bandeja de revisión" : "Mis actas";
  $("#actasSub").textContent = reviewer
    ? `${pending} acta${pending === 1 ? "" : "s"} esperando tu revisión · ${allActas.length} en total`
    : `${allActas.length} acta${allActas.length === 1 ? "" : "s"} · el PDF se habilita cuando el coordinador aprueba`;
  $("#modeNote").textContent = Store.mode === "servidor"
    ? "Las actas se guardan en el servidor y se comparten con tu equipo."
    : "Modo demo: las actas y notificaciones se guardan en este navegador. Para probar el flujo, abre otra pestaña e ingresa con otro usuario.";
  renderTabs(user);
  renderTable();
}

$("#statusTabs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-tab]");
  if (!button) return;
  activeTab = button.dataset.tab;
  renderTabs(readSession());
  renderTable();
});
window.addEventListener("storage", (event) => {
  if (event.key === ACTAS_KEY) loadActas();
});
["click", "keydown"].forEach((type) => document.addEventListener(type, refreshSessionActivity, { passive: true }));
$("#feedbackClose").addEventListener("click", hidePopup);
initSiteNav({ page: "actas" });
loadActas();
setInterval(() => { if (Store.mode === "servidor") loadActas(); }, 30000);
