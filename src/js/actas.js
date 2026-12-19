"use strict";
/* Bandeja de actas: el analista ve las suyas; Aprobador QA y Administrador, todas (por defecto las pendientes). */

const TABS = [
  // 2.10.0: sin "Enviar a revision", el Aprobador QA revisa las actas en Borrador de otros usuarios.
  { key: "pendientes", label: "Por revisar", reviewerOnly: true, match: (acta) => awaitsReview(acta) },
  { key: "todas", label: "Todas", match: () => true },
  { key: "borrador", label: "Borrador", match: (acta) => acta.status === "Borrador" },
  { key: "revision", label: "En revisión", match: (acta) => acta.status === "En revision", analystOnly: true, flowOnly: true },
  { key: "rechazado", label: "Rechazadas", match: (acta) => acta.status === "Rechazado", flowOnly: true },
  { key: "aprobado", label: "Certificadas", match: (acta) => ["Aprobado", "Cerrado"].includes(acta.status) }
];
const STATUS_CLASS = { "Borrador": "draft", "En revision": "review", "Rechazado": "rejected", "Aprobado": "approved", "Cerrado": "approved" };
let allActas = [];
let activeTab = "";

function visibleTabs(user) {
  return TABS.filter((tab) => (!tab.flowOnly || approvalFlowEnabled()) && (tab.reviewerOnly ? isReviewer(user.role) && approvalFlowEnabled() : true) && (tab.analystOnly ? !isReviewer(user.role) : true));
}

function renderTabs(user) {
  $("#statusTabs").innerHTML = visibleTabs(user).map((tab) => {
    const count = allActas.filter(tab.match).length;
    return `<button type="button" role="tab" class="status-tab ${tab.key === activeTab ? "active" : ""}" aria-selected="${tab.key === activeTab}" data-tab="${tab.key}">${tab.label}<span>${count}</span></button>`;
  }).join("");
}

function awaitsReview(acta) {
  if (!approvalFlowEnabled()) return false;
  return ["Borrador", "En revision"].includes(acta.status) && acta.owner?.id !== readSession()?.id;
}

/** Accion de cada fila segun el estado y el rol (diseño UX/UI v2). */
function rowAction(acta) {
  const reviewer = isReviewer(readSession()?.role);
  if (reviewer) {
    if (awaitsReview(acta)) return ["Revisar", "primary"];
    if (["Aprobado", "Cerrado"].includes(acta.status)) return ["Generar PDF", "", "pdf"];
    return ["Abrir", ""];
  }
  return {
    "Borrador": ["Continuar", "primary"],
    "Rechazado": ["Ajustar", "primary"],
    "En revision": ["Ver", ""],
    "Aprobado": ["Generar PDF", "primary", "pdf"],
    "Cerrado": ["Generar PDF", "", "pdf"]
  }[acta.status] || ["Abrir", ""];
}

function sentAt(acta) {
  const sent = [...(acta.history || [])].reverse().find((entry) => entry.action === "enviada");
  return sent?.at || "";
}

function ageChip(acta) {
  if (acta.status !== "En revision") return "";
  const at = sentAt(acta);
  if (!at) return "";
  const days = Math.floor((Date.now() - new Date(at).getTime()) / 86400000);
  return `<span class="age-chip ${days >= 2 ? "old" : ""}">${days < 1 ? "Hoy" : days === 1 ? "Hace 1 día" : `Hace ${days} días`}</span>`;
}

function renderTable() {
  const tab = TABS.find((item) => item.key === activeTab) || TABS[1];
  const rows = allActas.filter(tab.match).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  $("#actasTable tbody").innerHTML = rows.length
    ? rows.map((acta) => `
      <tr>
        <td><strong>${escapeHtml(acta.release || "Sin release")}</strong>${ageChip(acta)}<small>${escapeHtml(acta.id)}</small></td>
        <td>${escapeHtml(acta.team || "—")}</td>
        <td>${escapeHtml(acta.owner?.label || "—")}</td>
        <td><span class="status-chip ${STATUS_CLASS[acta.status] || "draft"}">${escapeHtml(statusLabel(acta.status))}</span></td>
        <td>${acta.concept ? `<strong>${escapeHtml(acta.concept)}</strong>` : `${escapeHtml(acta.recommended || "—")}<small>recomendado</small>`}</td>
        <td>${acta.criteria ? `<span class="${acta.criteria.ok === acta.criteria.total ? "crit-ok" : "crit-bad"}">${acta.criteria.ok} de ${acta.criteria.total}</span>` : "—"}</td>
        <td>${escapeHtml(acta.updatedAt ? timeAgo(acta.updatedAt) : "—")}</td>
        <td><a class="btn small ${rowAction(acta)[1]}" href="${PAGES.acta}?acta=${encodeURIComponent(acta.id)}${rowAction(acta)[2] === "pdf" ? "&pdf=1" : ""}">${rowAction(acta)[0]}</a></td>
      </tr>`).join("")
    : `<tr><td colspan="8" class="empty">No hay actas en esta vista.</td></tr>`;
}

/** Contadores por estado (cada uno filtra la tabla) y aviso de actas rechazadas para el analista. */
function renderCounters(user) {
  const reviewer = isReviewer(user.role);
  const counters = [
    { key: "borrador", label: "Borradores", cls: "draft" },
    reviewer ? { key: "pendientes", label: "Por revisar", cls: "review" } : { key: "revision", label: "En revisión", cls: "review" },
    { key: "rechazado", label: "Rechazadas", cls: "rejected" },
    { key: "aprobado", label: "Certificadas", cls: "approved" }
  ].filter((item) => approvalFlowEnabled() || ["borrador", "aprobado"].includes(item.key));
  $("#inboxCounters").innerHTML = counters.map((item) => {
    const tab = TABS.find((entry) => entry.key === item.key);
    const count = allActas.filter(tab.match).length;
    return `<button type="button" class="inbox-counter ${item.cls} ${count ? "has-items" : ""} ${item.key === activeTab ? "active" : ""}" data-tab="${item.key}" aria-pressed="${item.key === activeTab}">${item.label}<strong>${count}</strong></button>`;
  }).join("");

  const rejected = reviewer ? [] : allActas.filter((acta) => acta.status === "Rechazado");
  $("#attentionBox").hidden = !rejected.length;
  $("#attentionList").innerHTML = rejected.map((acta) => {
    const last = [...(acta.history || [])].reverse().find((entry) => entry.action === "rechazada");
    return `<li>
      <span><strong>${escapeHtml(acta.release || acta.id)}</strong> fue rechazada${last?.by ? ` por ${escapeHtml(last.by)}` : ""}.${last?.comment ? ` <q>${escapeHtml(last.comment)}</q>` : ""}</span>
      <a class="btn small primary" href="${PAGES.acta}?acta=${encodeURIComponent(acta.id)}">Ajustar</a>
    </li>`;
  }).join("");
}

/** Panel lateral: notificaciones del usuario (las mismas de la campana). */
async function renderActivity(user) {
  // 2.14.0 (fase 1): sin flujo de aprobación no hay notificaciones; la tabla de actas usa todo el ancho.
  const panel = $("#activityList").closest(".activity");
  const enabled = approvalFlowEnabled();
  if (panel) panel.hidden = !enabled;
  panel?.parentElement?.classList.toggle("single", !enabled);
  if (!enabled) return;
  const items = (await myNotifications(user).catch(() => [])).slice(0, 8);
  $("#activityList").innerHTML = items.length
    ? items.map((item) => `<li class="${escapeHtml(item.type)}"><a href="${PAGES.acta}?acta=${encodeURIComponent(item.actaId)}">
        <strong>${escapeHtml(item.message)}</strong>${item.comment ? ` <q>${escapeHtml(item.comment)}</q>` : ""}
        <small>${escapeHtml(item.from)} · ${escapeHtml(timeAgo(item.at))}</small></a></li>`).join("")
    : `<li class="empty-activity"><span>No tienes notificaciones todavía.</span></li>`;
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
  if (!activeTab) activeTab = reviewer && allActas.some(awaitsReview) ? "pendientes" : "todas";
  const pending = allActas.filter(awaitsReview).length;
  $("#actasEyebrow").textContent = reviewer ? "Bandeja de revisión" : "Mis actas";
  $("#actasSub").textContent = reviewer
    ? `${pending} acta${pending === 1 ? "" : "s"} esperando tu revisión · ${allActas.length} en total`
    : `${allActas.length} acta${allActas.length === 1 ? "" : "s"} · el PDF se puede generar desde cada acta`;
  $("#modeNote").textContent = Store.mode === "servidor"
    ? "Las actas se guardan en el servidor y se comparten con tu equipo."
    : "Sin conexión con el servidor: las actas se guardan en este navegador.";
  renderTabs(user);
  renderCounters(user);
  renderTable();
  renderActivity(user);
}

function selectTab(event) {
  const button = event.target.closest("[data-tab]");
  if (!button) return;
  activeTab = button.dataset.tab;
  renderTabs(readSession());
  renderCounters(readSession());
  renderTable();
}
$("#statusTabs").addEventListener("click", selectTab);
$("#inboxCounters").addEventListener("click", selectTab);
window.addEventListener("storage", (event) => {
  if (event.key === ACTAS_KEY) loadActas();
});
["click", "keydown"].forEach((type) => document.addEventListener(type, refreshSessionActivity, { passive: true }));
$("#feedbackClose").addEventListener("click", hidePopup);
initSiteNav({ page: "actas" });
loadActas();
setInterval(() => { if (Store.mode === "servidor") loadActas(); }, 30000);
