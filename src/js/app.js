"use strict";
// El estado del acta lo define el flujo de aprobacion (no se edita a mano).
const ALL_STATUSES = ["Borrador", "En revision", "Rechazado", "Aprobado", "Cerrado"];
const autosaveKeyPrefix = "gerencia-tecnologia-certificacion-autoguardado-v15";
let rowSeq = 0;
// Datos del acta en el flujo: dueno, estado e historial (el contenido del formulario va aparte).
let currentActa = null;
// Resultado de los criterios de salida del ultimo calculo (para la bandeja y el panel de decision).
let lastChecks = { ok: 0, total: 6, checks: {} };
// Revision: anotaciones por seccion y si el revisor activo "Corregir acta".
let annotations = {};
let correcting = false;
let decisionChoice = "approve";

// Punto 5: tipos de prueba. "required" = obligatorio para GO; "detail" define la columna Detalle.
const TEST_TYPES = [
  { label: "Funcionales", required: true },
  { label: "Regresivas", required: true },
  { label: "End to end", detail: "platforms" },
  { label: "UAT (Producto)", required: true, detail: "uat" },
  { label: "OAT (Operaciones)", detail: "oat" },
  { label: "Automatización" },
  { label: "No funcionales", detail: "nonfunctional" }
];
const E2E_INDEX = 2;
const UAT_INDEX = 3;
let currentUser = null;
let currentCertificationId = `CERT-${Date.now().toString(36).toUpperCase()}`;
let lastSessionTouch = 0;
let autosaveTimer = null;

/** Parametros con los que se evalua el acta: los de su creacion o, si es nueva, los vigentes. */
function activeParams() {
  return normalizeParams(currentActa?.params || conceptParams);
}

function paramsSnapshot(params = conceptParams) {
  const { version, coverage, minCycles, maxCritical, maxHigh, requiredTypes, typesSchema } = normalizeParams(params);
  return { version, coverage, minCycles, maxCritical, maxHigh, requiredTypes, typesSchema };
}

/** Marca como obligatorios los tipos de prueba que definen los parametros. */
function applyParamsToTestTypes() {
  const required = activeParams().requiredTypes;
  TEST_TYPES.forEach((type, index) => { type.required = required.includes(index); });
  $$("tbody tr", $("#testTypesTable")).forEach((row, index) => row.classList.toggle("required-type", Boolean(TEST_TYPES[index]?.required)));
}

function requiredTypeNames() {
  const names = TEST_TYPES.filter((type) => type.required).map((type) => type.label);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}` : names.join("");
}

function canApprove() {
  return ["administrador", "coordinador"].includes(currentUser?.role);
}

function canViewStats() {
  return roleCanViewStats(currentUser?.role);
}


function rebuildStatusOptions() {
  const control = $("[name='estado_documento']");
  if (!control) return;
  const current = currentActa?.status || control.value || "Borrador";
  control.innerHTML = ALL_STATUSES.map((item) => `<option value="${item}">${optionLabel(item)}</option>`).join("");
  control.value = current;
  control.disabled = true;
}

function setApprovalControls(enabled) {
  [
    // Aprobador QA y Product Owner son datos del punto 1 y cualquier rol los puede diligenciar.
    // La justificacion y observaciones del punto 9 la puede escribir cualquier rol (2.6.1).
    "concepto_emitido"
  ].forEach((name) => {
    const control = $(`[name="${name}"]`);
    if (control) control.disabled = !enabled;
  });
}

function applyRolePermissions() {
  if (!currentUser) return;
  document.body.dataset.role = currentUser.role;
  $("#roleBadge").textContent = currentUser.label;
  $("#permissionSummary").textContent = !approvalFlowEnabled()
    ? "Diligencia el acta, emite la certificación y genera el PDF oficial."
    : canApprove()
      ? "Revisa, edita, aprueba o rechaza actas y exporta el PDF."
      : "Diligencia y guarda el acta; el Aprobador QA la revisa. Genera el PDF cuando lo necesites.";
  $$("#qaForm input, #qaForm textarea, #qaForm select").forEach((control) => {
    control.disabled = false;
  });
  setApprovalControls(canApprove());
  applyWorkflowState();
  recalc();
}

const ROLE_CARDS = {
  analista: { icon: "AN", text: "Diligencia y guarda sus actas, emite la certificación y genera el PDF." },
  coordinador: { icon: "AP", text: "Revisa las actas, puede corregirlas y las aprueba o rechaza con comentario. Ve estadísticas." },
  administrador: { icon: "AD", text: "Igual que el Aprobador QA y, además, administra usuarios, parámetros, catálogos y auditoría." }
};

function fillLoginUsers() {
  const current = $("#loginUser").value;
  const list = loginUsers();
  $("#loginUser").innerHTML = list.map((user) => `<option value="${escapeHtml(user.id)}">${escapeHtml(user.label)}</option>`).join("");
  if (list.some((user) => user.id === current)) $("#loginUser").value = current;
  // 2.14.0: con un solo usuario (fase 1: Analista de calidad) basta la tarjeta; la lista no se muestra.
  $("#loginUser").closest(".field")?.classList.toggle("visually-hidden-field", list.length <= 1);
  const cards = $("#roleCards");
  if (!cards) return;
  cards.innerHTML = list.map((user) => {
    const card = ROLE_CARDS[user.role] || { icon: "", text: "" };
    const initials = initialsOf(user.label);
    const roleName = ROLE_NAMES[user.role] || user.role;
    return `<button type="button" class="role-card" role="radio" aria-checked="false" data-user="${escapeHtml(user.id)}">
      <span class="role-icon" aria-hidden="true">${escapeHtml(initials || card.icon)}</span>
      <span><strong>${escapeHtml(user.label)}</strong><small>${user.label === roleName ? "" : `${escapeHtml(roleName)}${user.team ? ` · ${escapeHtml(user.team)}` : ""} · `}${escapeHtml(card.text)}</small></span>
      <span class="role-dot" aria-hidden="true"></span>
    </button>`;
  }).join("");
  syncRoleCards();
}

/** Las tarjetas de rol y la lista de usuarios muestran siempre la misma selección. */
function syncRoleCards() {
  const selected = $("#loginUser").value;
  $$("#roleCards .role-card").forEach((card) => card.setAttribute("aria-checked", String(card.dataset.user === selected)));
}

function writeSession() {
  if (!currentUser) return;
  lastSessionTouch = Date.now();
  sessionStorage.setItem(sessionStorageKey, JSON.stringify({ ...currentUser, lastActivity: lastSessionTouch }));
}

function touchSession() {
  if (!currentUser || Date.now() - lastSessionTouch < 15000) return;
  writeSession();
}

function checkSessionTimeout() {
  if (!currentUser) return;
  let session = null;
  try { session = JSON.parse(sessionStorage.getItem(sessionStorageKey) || "null"); } catch { session = null; }
  if (!session || Date.now() - Number(session.lastActivity || 0) > SESSION_TIMEOUT_MS) {
    logout();
    showPopup({
      type: "error",
      title: "Sesión expirada",
      message: "La sesión se cerró tras 30 minutos sin actividad.",
      detail: "Tu trabajo quedó autoguardado; al ingresar podrás recuperarlo.",
      autoClose: 0
    });
  }
}

let loggingIn = false;
async function login() {
  if (loggingIn) return;
  const selectedUser = loginUsers().find((user) => user.id === $("#loginUser").value);
  if (!selectedUser) {
    $("#loginError").textContent = "Selecciona un usuario.";
    return;
  }
  loggingIn = true;
  currentUser = { id: selectedUser.id, label: selectedUser.label, role: selectedUser.role };
  writeSession();
  $("#loginError").textContent = "";
  const button = $("#btnLogin");
  button.disabled = true;
  button.textContent = "Ingresando…";
  // 2.11.1: todo ingreso termina en Mis actas (bandeja), sin importar desde dónde se llegó.
  // La pantalla de ingreso se queda visible hasta salir de la página: así no se alcanza a ver el acta en blanco.
  // Se espera el registro de auditoría (máx. 1,5 s) para que la navegación no lo cancele en modo servidor.
  await Promise.race([audit("Ingresó", "", ROLE_NAMES[selectedUser.role] || selectedUser.role, "sesion"), new Promise((done) => setTimeout(done, 1500))]);
  window.location.replace(PAGES.actas);
}

function logout() {
  autosaveNow();
  resetFormState();
  currentActa = null;
  history.replaceState(null, "", PAGES.acta);
  sessionStorage.removeItem(sessionStorageKey);
  currentUser = null;
  $("#authScreen").hidden = false;
  $("#roleBadge").textContent = "Sin sesión";
  $("#permissionSummary").textContent = "Ingresa para habilitar el formato.";
  renderSiteNav();
  $("#loginUser").focus();
}

function restoreSession() {
  fillLoginUsers();
  // La clase la pone el script del <head> si hay una sesión vigente; desde aquí decide el JavaScript.
  document.documentElement.classList.remove("sesion-previa");
  const raw = sessionStorage.getItem(sessionStorageKey);
  if (!raw) {
    $("#authScreen").hidden = false;
    return;
  }
  try {
    const session = JSON.parse(raw);
    const user = activeUsers().find((item) => item.id === session.id);
    if (!user) throw new Error("Sesion invalida");
    if (Date.now() - Number(session.lastActivity || 0) > SESSION_TIMEOUT_MS) throw new Error("Sesion expirada");
    currentUser = { id: user.id, label: user.label, role: user.role };
    writeSession();
    $("#authScreen").hidden = true;
    applyRolePermissions();
    openInitialActa();
  } catch {
    sessionStorage.removeItem(sessionStorageKey);
    $("#authScreen").hidden = false;
  }
}

function input(name, type = "text", attrs = "") {
  return `<input name="${name}" type="${type}" ${attrs}>`;
}

function textarea(name, attrs = "") {
  return `<textarea name="${name}" ${attrs}></textarea>`;
}

const OPTION_LABELS = {
  "Si": "Sí",
  "En revision": "En revisión",
  "En ejecucion": "En ejecución",
  "Critica": "Crítica"
};

function optionLabel(value) {
  if (value === "Aprobado" || value === "Cerrado") return "Certificado";
  return OPTION_LABELS[value] || value;
}

/**
 * 2.12.0: estado oficial del documento. Solo hay dos: "Certificado" (acta aprobada por el Aprobador QA)
 * y "Borrador" (cualquier otro estado). Se ve en el encabezado del acta y en el PDF.
 */
function isCertified() {
  return ["Aprobado", "Cerrado"].includes(actaStatus());
}

function updateDocState() {
  const box = $("#docState");
  if (!box) return;
  const certified = isCertified();
  const issued = certified ? lastHistory("certificada") : null;
  const approved = certified && !issued ? lastHistory("aprobada") : null;
  box.dataset.state = certified ? "certified" : "draft";
  $("#docStateTitle").textContent = certified ? "Certificado" : "Borrador";
  $("#docStateDetail").textContent = certified
    ? issued
      ? `Emitido por ${issued.by || "el analista"}${issued.at ? ` el ${formatWhen(issued.at)}` : ""}`
      : `Aprobado por ${approved?.by || $("[name='aprobador_coordinador']")?.value || "el Aprobador QA"}${approved?.at ? ` el ${formatWhen(approved.at)}` : ""}`
    : approvalFlowEnabled()
      ? "No válido como certificación oficial hasta que el Aprobador QA lo apruebe"
      : "No válido como certificación oficial hasta emitir la certificación";
}

function select(name, values, attrs = "") {
  return `<select name="${name}" ${attrs}><option value=""></option>${values.map((value) => `<option value="${value}">${optionLabel(value)}</option>`).join("")}</select>`;
}

function numberValue(name) {
  return Number($(`[name="${CSS.escape(name)}"]`)?.value || 0);
}

function pct(value) {
  return `${(Number.isFinite(value) ? value * 100 : 0).toFixed(1)}%`;
}

function setStatus(el, ok, warn = false) {
  el.classList.remove("status-ok", "status-warn", "status-bad");
  el.classList.add(ok ? "status-ok" : warn ? "status-warn" : "status-bad");
}

function setKpiStatus(selector, state) {
  const card = $(selector)?.closest(".kpi");
  if (!card) return;
  card.classList.remove("status-ok", "status-warn", "status-bad");
  card.classList.add(`status-${state}`);
}

function clearRequiredState() {
  $$(".required-missing").forEach((item) => {
    item.classList.remove("required-missing");
    item.removeAttribute("data-error");
  });
}

function markRequired(control, message = "Campo obligatorio") {
  const container = control.closest(".field, td") || control.parentElement;
  if (!container) return;
  container.classList.add("required-missing");
  container.dataset.error = message;
}

/** Lista los campos obligatorios vacíos, sin tocar la pantalla. Devuelve [{ control, message }]. */
function collectMissingFields() {
  const missing = [];
  const requireControl = (control, message = "Campo obligatorio") => {
    if (!control || String(control.value || "").trim()) return;
    missing.push({ control, message });
  };
  $$("[data-required='true']").forEach((control) => requireControl(control));

  const firstRequirement = $("#requirementsTable tbody tr");
  if (firstRequirement) {
    [
      $("input[name^='req_id_']", firstRequirement),
      $("input[name^='req_hu_']", firstRequirement),
    ].forEach((control) => requireControl(control, "Requisito obligatorio"));
    if (!requirementCaseTotal(firstRequirement)) {
      requireControl($("input[name^='req_manual_']", firstRequirement), "Indica cuántos casos cubren el requisito");
    }
  }

  TEST_TYPES.forEach((type, index) => {
    if (type.required) requireControl($(`[name="test_done_${index}"]`), "Tipo de prueba obligatorio");
  });
  // El detalle de cada tipo (plataformas, fecha/aprobador, cuales no funcionales) es opcional.

  // Un acta Aprobada exige el Aprobador QA. 2.10.0: el concepto que queda es el recomendado (no se emite aparte).
  // 2.13.0: sin flujo de aprobacion, la certificacion la emite el analista y el Aprobador QA es informativo.
  const documentStatus = $("[name='estado_documento']")?.value || "";
  if (approvalFlowEnabled() && ["Aprobado", "Cerrado"].includes(documentStatus)) {
    requireControl($("[name='aprobador_coordinador']"), "El Aprobador QA es obligatorio para aprobar");
  }

  return missing;
}

function validateRequiredFields({ show = false, focus = true } = {}) {
  clearRequiredState();
  const missing = collectMissingFields();
  if (show) missing.forEach(({ control, message }) => markRequired(control, message));
  if (show && focus && missing.length) {
    goToControl(missing[0].control);
  }
  return missing.length === 0;
}

/* ---------- Navegación por secciones (interfaz 1.10.0) ---------- */
function sectionTitle(section) {
  const h3 = $(".section-head h3", section);
  const num = $(".sec-num", h3)?.textContent.trim() || "";
  const text = [...(h3?.childNodes || [])].filter((node) => node.nodeType === 3).map((node) => node.textContent).join("").trim();
  return { num, text };
}

function buildSectionNav() {
  const links = $("#sectionLinks");
  if (!links) return;
  links.innerHTML = $$(".content > section").map((section) => {
    const { num, text } = sectionTitle(section);
    return `<a class="section-link" href="#${section.id}" data-section="${section.id}">
      <span class="section-badge">${escapeHtml(num)}</span>
      <span><strong>${escapeHtml(text)}</strong><small>Sin iniciar</small></span>
    </a>`;
  }).join("");
  links.addEventListener("click", (event) => {
    const link = event.target.closest(".section-link");
    if (!link) return;
    event.preventDefault();
    showStep(link.dataset.section, { scroll: true });
  });
  showStep(currentStep);
}

/* ---------- Acta por secciones (una a la vez, como en el diseño UX/UI v2) ---------- */
// En revisión se muestran todas las secciones juntas (lectura completa); al diligenciar, una por una.
let currentStep = "general";

function stepSections() {
  return $$(".content > section");
}

function stepMode() {
  return !inReviewMode();
}

function showStep(id, { scroll = false } = {}) {
  const sections = stepSections();
  if (!sections.length) return;
  if (!sections.some((section) => section.id === id)) id = sections[0].id;
  currentStep = id;
  const steps = stepMode();
  document.body.classList.toggle("acta-steps", steps);
  sections.forEach((section) => section.classList.toggle("step-hidden", steps && section.id !== id));
  $$(".section-link").forEach((link) => {
    const on = link.dataset.section === id;
    link.classList.toggle("current", on);
    if (on) link.setAttribute("aria-current", "step");
    else link.removeAttribute("aria-current");
  });
  const index = sections.findIndex((section) => section.id === id);
  const bar = $("#stepNav");
  if (bar) {
    bar.hidden = !steps;
    const prev = sections[index - 1];
    const next = sections[index + 1];
    $("#stepPrev").hidden = !prev;
    $("#stepNext").hidden = !next;
    // 2.11.1: la flecha va pegada al texto (sin quedar sola en otra línea) y en celular se muestra
    // «Anterior» / «Siguiente»; el nombre completo de la sección queda en aria-label.
    const stepLabel = (button, section, direction) => {
      const name = `${sectionTitle(section).num}. ${sectionTitle(section).text}`;
      button.dataset.step = section.id;
      button.setAttribute("aria-label", `${direction}: ${name}`);
      button.innerHTML = direction === "Anterior"
        ? `<span class="step-full">←\u00a0${escapeHtml(name)}</span><span class="step-short">←\u00a0Anterior</span>`
        : `<span class="step-full">${escapeHtml(name)}\u00a0→</span><span class="step-short">Siguiente\u00a0→</span>`;
    };
    if (prev) stepLabel($("#stepPrev"), prev, "Anterior");
    if (next) stepLabel($("#stepNext"), next, "Siguiente");
    $("#stepCount").textContent = `Sección ${index + 1} de ${sections.length}`;
  }
  if (scroll && steps) {
    const target = $(".editor-layout");
    if (target && target.getBoundingClientRect().top < 0) target.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

/** Lleva a un campo: si está en otra sección, primero abre esa sección. */
function goToControl(control) {
  const section = control.closest(".content > section");
  if (section && stepMode()) showStep(section.id);
  control.scrollIntoView({ behavior: "smooth", block: "center" });
  control.focus({ preventScroll: true });
}

function updateSectionNav() {
  const links = $$(".section-link");
  if (!links.length) return;
  const missing = collectMissingFields();
  let done = 0;
  links.forEach((link) => {
    const section = document.getElementById(link.dataset.section);
    if (!section) return;
    const pending = missing.filter(({ control }) => section.contains(control)).length;
    const controls = $$("input, textarea, select", section);
    const hasData = controls.some((control) => (control.tagName === "SELECT" ? control.value === "Si" : control.name !== "estado_documento" && hasUserValue(control)));
    const state = pending ? "warn" : hasData ? "done" : "todo";
    if (state === "done") done += 1;
    link.classList.remove("done", "warn", "todo");
    link.classList.add(state);
    $(".section-badge", link).textContent = state === "done" ? "✓" : state === "warn" ? "!" : sectionTitle(section).num;
    $("small", link).textContent = state === "warn"
      ? `${pending} obligatorio${pending === 1 ? "" : "s"} pendiente${pending === 1 ? "" : "s"}`
      : state === "done" ? "Completa" : "Sin iniciar";
  });
  $("#sectionProgressText").textContent = `${done} de ${links.length} secciones`;
  $("#sectionProgressBar").style.width = `${Math.round((done / links.length) * 100)}%`;
}

/* ---------- Ventana de envío con los pendientes ---------- */
function describeControl(control) {
  const section = control.closest("section");
  const { num, text } = section ? sectionTitle(section) : { num: "", text: "" };
  let label = control.closest(".field")?.querySelector("label")?.textContent.trim() || "";
  const cell = control.closest("td");
  if (!label && cell) {
    const row = cell.parentElement;
    const header = cell.closest("table")?.querySelectorAll("thead th")[cell.cellIndex]?.textContent.trim() || "";
    const rowName = row.cells[0] && !row.cells[0].querySelector("input, select, textarea") ? row.cells[0].textContent.trim() : "";
    label = [rowName, header].filter(Boolean).join(" · ");
  }
  if (!label) label = control.closest(".detail-pair label")?.textContent.trim() || control.placeholder || control.name;
  return { where: num ? `Sección ${num} · ${text}` : text, label: label.replace(/\s*\*$/, "") };
}

function openSendModal(missing) {
  const list = $("#pendingList");
  list.innerHTML = missing.map(({ control, message }, index) => {
    const { where, label } = describeControl(control);
    return `<li><button type="button" class="pending-item" data-pending="${index}">
      <span><strong>${escapeHtml(label)}</strong><small>${escapeHtml(where)} · ${escapeHtml(message)}</small></span>
      <span>Ir &rarr;</span>
    </button></li>`;
  }).join("");
  $("#sendIntro").textContent = `Faltan ${missing.length} campo${missing.length === 1 ? "" : "s"} obligatorio${missing.length === 1 ? "" : "s"}. Complétalo${missing.length === 1 ? "" : "s"} para enviar el acta a revisión.`;
  list.onclick = (event) => {
    const button = event.target.closest("[data-pending]");
    if (!button) return;
    const { control } = missing[Number(button.dataset.pending)];
    closeSendModal();
    goToControl(control);
  };
  $("#sendModal").hidden = false;
  $(".pending-item", list)?.focus();
}

function closeSendModal() {
  $("#sendModal").hidden = true;
}


function ensureRequiredForExport() {
  const valid = validateRequiredFields({ show: true });
  if (!valid) {
    showPopup({
      type: "error",
      title: "Faltan campos obligatorios",
      message: "Completa los campos marcados antes de generar el documento.",
      detail: "El primer campo pendiente quedó resaltado en el acta."
    });
  }
  return valid;
}

function addRequirement() {
  const id = rowSeq++;
  $("#requirementsTable tbody").insertAdjacentHTML("beforeend", `
    <tr>
      <td class="hu-cell">${input(`req_hu_${id}`, "text", "placeholder=\"HU-120\" aria-label=\"HU\"")}</td>
      <td>${input(`req_id_${id}`, "text", "placeholder=\"REQ-01\" aria-label=\"ID requisito\"")}</td>
      <td class="case-cell manual">${input(`req_manual_${id}`, "number", "min=\"0\" placeholder=\"0\" aria-label=\"Casos manuales\"")}</td>
      <td class="case-cell auto">${input(`req_auto_${id}`, "number", "min=\"0\" placeholder=\"0\" aria-label=\"Casos automatizados\"")}</td>
      <td class="case-cell total"><input class="readonly" name="req_total_${id}" readonly value="0" aria-label="Total de casos"></td>
      <td>${input(`req_tags_${id}`, "text", "placeholder=\"pagos, regresión\" aria-label=\"Etiqueta Jira\"")}</td>
      <td>${input(`req_url_${id}`, "url", "placeholder=\"https://...\" aria-label=\"URL filtro Jira\"")}</td>
      <td class="row-actions no-print"><button type="button" class="icon-btn add-to-hu" title="Agregar otro requisito a esta HU" data-add-to-hu>+</button><button type="button" class="icon-btn" title="Eliminar requisito" data-remove-row>X</button></td>
    </tr>
  `);
  return $("#requirementsTable tbody tr:last-child");
}

/**
 * 2.9.0: agrupa los requisitos por HU. Las filas con la misma HU quedan juntas (en el orden en que
 * aparece cada HU) y las que siguen a la primera se marcan para no repetir la HU visualmente.
 */
function groupRequirementsByHu() {
  const body = $("#requirementsTable tbody");
  const rows = $$("tr", body);
  const huOf = (row) => normalizeText($("input[name^='req_hu_']", row)?.value || "");
  const order = [];
  rows.forEach((row) => { const key = huOf(row); if (key && !order.includes(key)) order.push(key); });
  const sorted = [...rows].sort((a, b) => {
    const ka = huOf(a); const kb = huOf(b);
    if (!ka || !kb) return (ka ? 0 : 1) - (kb ? 0 : 1) || rows.indexOf(a) - rows.indexOf(b);
    return order.indexOf(ka) - order.indexOf(kb) || rows.indexOf(a) - rows.indexOf(b);
  });
  if (sorted.some((row, index) => row !== rows[index])) sorted.forEach((row) => body.appendChild(row));
  markHuGroups();
}

function markHuGroups() {
  let previous = "";
  $$("tbody tr", $("#requirementsTable")).forEach((row) => {
    const key = normalizeText($("input[name^='req_hu_']", row)?.value || "");
    const continues = Boolean(key) && key === previous;
    row.classList.toggle("hu-cont", continues);
    row.classList.toggle("hu-start", Boolean(key) && !continues);
    previous = key;
  });
}

/** Inserta un requisito nuevo al final del grupo de la HU de la fila indicada. */
function addRequirementToHu(row) {
  const hu = $("input[name^='req_hu_']", row)?.value.trim() || "";
  const key = normalizeText(hu);
  const group = $$("tbody tr", $("#requirementsTable")).filter((item) => key && normalizeText($("input[name^='req_hu_']", item).value) === key);
  const last = group[group.length - 1] || row;
  const added = addRequirement();
  last.after(added);
  $("input[name^='req_hu_']", added).value = hu;
  markHuGroups();
  $("input[name^='req_id_']", added).focus();
  recalc();
}

/** Total de casos de un requisito: manuales + automatizados + hibridos. */
function requirementCaseTotal(row) {
  return ["manual", "auto"].reduce((total, kind) => {
    const value = Number($(`input[name^='req_${kind}_']`, row)?.value);
    return total + (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
  }, 0);
}

/** IDs de casos de prueba escritos separados por coma, punto y coma, espacio o salto de linea (sin repetidos). */
function parseCaseIds(value) {
  return [...new Set(String(value || "").split(/[\s,;]+/).map((item) => item.trim()).filter(Boolean))];
}

function buildDefects() {
  $("#defectsTable tbody").innerHTML = severity.map((level, index) => `
    <tr data-severity="${level}">
      <td><strong>${optionLabel(level)}</strong></td>
      <td>${input(`def_found_${index}`, "number", `min="0" aria-label="Bugs ${optionLabel(level)}: encontrados"`)}</td>
      <td>${input(`def_closed_${index}`, "number", `min="0" aria-label="Bugs ${optionLabel(level)}: cerrados"`)}</td>
      <td>${input(`def_reopened_${index}`, "number", `min="0" aria-label="Bugs ${optionLabel(level)}: reabiertos"`)}</td>
      <td><input class="readonly" name="def_open_${index}" readonly value="0" aria-label="Bugs ${optionLabel(level)}: abiertos"></td>
      <td>${input(`def_accepted_${index}`, "number", `min="0" aria-label="Bugs ${optionLabel(level)}: aceptados"`)}</td>
      <td>${input(`def_obs_${index}`, "text", `aria-label="Bugs ${optionLabel(level)}: observación"`)}</td>
    </tr>
  `).join("");
}

function testTypeDetail(type, index) {
  if (type.detail === "platforms") {
    return input("test_platforms", "text", "placeholder=\"Plataformas integradas (ej. Web, App, Switch, Core)\" aria-label=\"Plataformas integradas\"");
  }
  if (type.detail === "uat" || type.detail === "oat") {
    const key = type.detail;
    return `<div class="detail-pair">
      <label>Fecha ${input(`test_${key}_date`, "date")}</label>
      <label>Aprobador ${input(`test_${key}_approver`, "text", "placeholder=\"Nombre\"")}</label>
    </div>`;
  }
  if (type.detail === "nonfunctional") {
    return input("test_nf_kind", "text", "placeholder=\"¿Cuáles? (ej. rendimiento, seguridad, compatibilidad)\" aria-label=\"Tipo de prueba no funcional\"");
  }
  return input(`test_obs_${index}`, "text", "placeholder=\"Observaciones\" aria-label=\"Observaciones\"");
}

function buildTestTypes() {
  $("#testTypesTable tbody").innerHTML = TEST_TYPES.map((type, index) => `
    <tr${type.required ? " class=\"required-type\"" : ""}>
      <td>${type.label}</td>
      <td>${select(`test_done_${index}`, ["Si", "No", "No aplica"], `aria-label="${escapeHtml(type.label)}: ejecutada"`)}</td>
      <td>${input(`test_result_${index}`, "text", `aria-label="${escapeHtml(type.label)}: resultado"`)}</td>
      <td>${testTypeDetail(type, index)}</td>
    </tr>
  `).join("");
}

function addRisk() {
  const id = rowSeq++;
  $("#risksTable tbody").insertAdjacentHTML("beforeend", `
    <tr>
      <td data-label="ID bug">${input(`risk_id_${id}`, "text", "aria-label=\"ID bug\"")}</td>
      <td data-label="Descripción">${textarea(`risk_desc_${id}`, "aria-label=\"Descripción del bug\"")}</td>
      <td data-label="Impacto">${select(`risk_impact_${id}`, ["Alto", "Medio", "Bajo"], "aria-label=\"Impacto\"")}</td>
      <td data-label="Aceptado por *">${input(`risk_approver_${id}`, "text", "aria-label=\"Aceptado por\"")}</td>
      <td data-label="Fecha de aceptación *">${input(`risk_date_${id}`, "date", "aria-label=\"Fecha de aceptación\"")}</td>
      <td data-label="Observaciones">${input(`risk_obs_${id}`, "text", "aria-label=\"Observaciones del bug\"")}</td>
      <td class="row-actions no-print"><button type="button" class="icon-btn" title="Eliminar bug aceptado" aria-label="Eliminar bug aceptado" data-remove-row>X</button></td>
    </tr>
  `);
}

// Punto 8: subtareas. Las tres primeras son obligatorias; Documentación y testware es opcional.
const EVIDENCE_ARTIFACTS = [
  { label: "Planeación y diseño", required: true },
  { label: "Ejecución de pruebas", required: true },
  { label: "Certificación y evidencias", required: true },
  { label: "Documentación y testware", optional: true },
  { label: "Aprobación UAT" }
];

function buildEvidence() {
  $("#evidenceTable tbody").innerHTML = EVIDENCE_ARTIFACTS.map((artifact, index) => {
    const label = (field) => `aria-label="${escapeHtml(artifact.label)}: ${field}"`;
    return `
    <tr${artifact.optional ? " class=\"optional-row\"" : ""}>
      <td>${artifact.label}</td>
      <td>${input(`ev_jira_name_${index}`, "text", label("nombre en Jira"))}</td>
      <td>${input(`ev_url_${index}`, "url", label("enlace"))}</td>
      <td>${select(`ev_status_${index}`, ["Completado", "En ejecucion", "Pendiente", "No aplica"], label("estado"))}</td>
      <td>${input(`ev_owner_${index}`, "text", label("responsable"))}</td>
      <td>${input(`ev_date_${index}`, "date", label("fecha"))}</td>
      <td>${input(`ev_obs_${index}`, "text", label("observación"))}</td>
    </tr>`;
  }).join("");
}

function hasUserValue(control) {
  if (control.type === "checkbox") return control.checked;
  const value = String(control.value || "").trim();
  if (!value) return false;
  if (control.classList.contains("readonly")) return false;
  if (control.type === "number" && Number(value) === 0) return false;
  return true;
}

function rowHasUserData(row) {
  return $$("input, textarea, select", row).some(hasUserValue);
}

function isUrl(value) {
  return /^https?:\/\//i.test(String(value || "").trim());
}

// cloneNode no copia la opcion seleccionada de un <select>; se guarda el valor antes de clonar.
function stampSelectValues() {
  $$("#qaForm select").forEach((control) => {
    const option = control.options[control.selectedIndex];
    const empty = control.id === "conceptoEmitido" ? "Sin emitir" : "";
    control.setAttribute("data-export-value", control.value ? (option?.textContent || control.value) : empty);
  });
}

function exportValue(field) {
  return field.tagName === "SELECT" ? (field.getAttribute("data-export-value") ?? field.value) : field.value;
}

/**
 * PDF: agrupa los campos de cada seccion en filas de 4 columnas (un texto largo ocupa 2 y los bloques
 * completos 4). Cada fila es un bloque, asi el salto de pagina nunca corta un campo a la mitad.
 */
function packPdfRows(clone) {
  $$(".section-body.grid", clone).forEach((body) => {
    const items = [...body.children];
    if (!items.length) return;
    const rows = [];
    let row = null;
    let used = 0;
    items.forEach((item) => {
      // 2.13.0: un texto largo (mas de ~5 lineas) ocupa toda la fila, asi se lee de corrido y puede
      // continuar en la pagina siguiente sin dejar huecos; un texto corto sigue en media fila.
      const longValue = $(".pdf-value.long", item);
      const isLongText = Boolean(longValue) && (longValue.textContent.length > 320 || longValue.textContent.split("\n").length > 5);
      const span = item.matches(".fourd-resp, .cert-statement, .print-note, .criteria-grid, .table-wrap")
        || (item.matches(".field.full") && !longValue) || isLongText ? 4
        : longValue ? 2 : 1;
      if (!row || used + span > 4 || isLongText || row.classList.contains("long")) {
        row = document.createElement("div");
        row.className = isLongText ? "pdf-row long" : "pdf-row";
        rows.push(row);
        used = 0;
      }
      item.style.gridColumn = `span ${span}`;
      row.appendChild(item);
      used += span;
    });
    body.classList.add("pdf-rows");
    rows.forEach((item) => body.appendChild(item));
  });
}

/** PDF: cada linea de un texto largo es un bloque propio, para poder pasar de pagina entre lineas. */
function splitPdfLines(clone) {
  $$(".pdf-value.long", clone).forEach((value) => {
    const lines = value.textContent.split("\n");
    value.textContent = "";
    lines.forEach((line) => {
      const div = document.createElement("div");
      div.className = "pdf-line";
      div.textContent = line || "\u00a0";
      value.appendChild(div);
    });
  });
}

/**
 * 2.13.0: paginacion propia del PDF (A4 horizontal). Recorre los bloques en orden y, si uno quedaria
 * partido entre dos paginas, lo pasa completo a la siguiente con un espacio justo del tamaño necesario.
 * Los textos largos se paginan linea por linea, asi no quedan paginas casi vacias.
 */
// 2.14.0: alto exacto con el que html2pdf corta el lienzo (scale 2): floor(2080 * 194 / 273) / 2 = 739 px.
// Antes se restaban 2 px por pagina y el error se acumulaba: desde la tercera pagina un bloque podia quedar
// corrido unos pixeles y el pie del acta pasaba solo a una pagina extra. La holgura va en PDF_PAGE_SAFE_PX.
const PDF_PAGE_HEIGHT_PX = Math.floor(1040 * 2 * (210 - 16) / (297 - 24)) / 2;
const PDF_PAGE_SAFE_PX = 3;
function paginatePdf(clone, pageHeight = PDF_PAGE_HEIGHT_PX) {
  const selector = [
    ".hero", ".kpis", ".section-head", ".pdf-row:not(.long)", ".pdf-row.long .field > label", ".pdf-line",
    "thead tr", "tbody tr", ".criteria-grid", ".print-note", ".cert-statement", ".no-bugs-note",
    ".content > section > .section-body:not(.grid) > .field > label", ".certificate-footer"
  ].join(", ");
  const units = $$(selector, clone).filter((unit, index, all) => !all.some((other) => other !== unit && other.contains(unit)));
  const origin = () => clone.getBoundingClientRect().top;
  units.forEach((item, index) => {
    const base = origin();
    // 2.14.0: el pie del documento nunca queda solo en una pagina: si no cabe, viaja con la ultima seccion
    // completa cuando es corta (por ejemplo el historial) o, si es larga, con su ultimo bloque.
    const footer = item.matches(".certificate-footer") && index > 0 ? item : null;
    let unit = footer ? units[index - 1] : item;
    if (footer) {
      const sections = $$(".content > section", clone).filter((section) => section.offsetHeight > 0);
      const last = sections[sections.length - 1];
      if (last && footer.getBoundingClientRect().bottom - last.getBoundingClientRect().top < pageHeight / 3) unit = last;
    }
    const rect = unit.getBoundingClientRect();
    const top = rect.top - base;
    // Un titulo de seccion o el rotulo de un campo no se quedan solos al final de la pagina: viajan
    // con lo que sigue (la primera linea del texto o el primer bloque de la seccion).
    let height = footer ? footer.getBoundingClientRect().bottom - rect.top
      : rect.height + (unit.matches(".section-head, thead tr") ? 48 : 0);
    if (!footer && unit.matches(".field > label")) {
      const first = unit.parentElement.querySelector(".pdf-line, .pdf-value");
      if (first) height = Math.max(height, first.getBoundingClientRect().bottom - rect.top);
    }
    if (height >= pageHeight || height <= 0) return;
    const page = Math.floor(top / pageHeight);
    if (Math.floor((top + height - 1 + PDF_PAGE_SAFE_PX) / pageHeight) === page) return;
    const gap = Math.ceil((page + 1) * pageHeight - top);
    if (unit.tagName === "TR") {
      const spacer = document.createElement("tr");
      spacer.className = "pdf-spacer";
      spacer.innerHTML = `<td colspan="${unit.cells.length || 1}" style="height:${gap}px;padding:0;border:0;background:#fff"></td>`;
      unit.before(spacer);
    } else {
      const spacer = document.createElement("div");
      spacer.className = "pdf-spacer";
      spacer.style.height = `${gap}px`;
      if (unit.parentElement && getComputedStyle(unit.parentElement).display === "grid") spacer.style.gridColumn = "1 / -1";
      unit.before(spacer);
    }
  });
}

/** PDF: en el punto 4 la HU se muestra una sola vez por grupo (celda combinada). */
function mergeHuCells(clone) {
  let head = null;
  let headKey = "";
  $$("#requirementsTable tbody tr", clone).forEach((row) => {
    const cell = row.cells[0];
    const key = normalizeText(cell?.textContent || "");
    if (head && key && key === headKey) {
      head.rowSpan += 1;
      cell.remove();
      row.classList.add("hu-cont");
    } else {
      head = cell;
      headKey = key;
      if (cell) { cell.rowSpan = 1; cell.classList.add("hu-group"); }
    }
  });
}

// Nota 2.11.1: mientras se genera el PDF, la copia del acta (con los mismos id) vive al final del <body>.
// Por eso las filas se buscan dentro de $("#...Table"), que devuelve la tabla real del formulario.
function makeExportClone() {
  groupRequirementsByHu();
  recalc();
  preparePrint();
  stampSelectValues();
  const clone = $("#qaForm").cloneNode(true);
  clone.classList.add("pdf-document");
  $$(".step-hidden", clone).forEach((section) => section.classList.remove("step-hidden"));
  if ($("#pdfIncludeHistory")?.checked && (currentActa?.history || []).length) {
    const rows = historyEntries().map((item) => `<tr><td>${escapeHtml(formatWhen(item.at))}</td><td>${escapeHtml(HISTORY_LABELS[item.action] || item.action)}</td><td>${escapeHtml(item.by || "")}</td><td>${escapeHtml(item.comment || "")}</td></tr>`).join("");
    const content = $(".content", clone);
    content?.insertAdjacentHTML("beforeend", `<section class="pdf-history"><div class="section-head"><div><h3><span class="sec-num">H</span>Historial de aprobación</h3></div></div>
      <div class="section-body"><div class="table-wrap"><table class="compact-table"><thead><tr><th>Fecha</th><th>Acción</th><th>Por</th><th>Comentario</th></tr></thead><tbody>${rows}</tbody></table></div></div></section>`);
  }
  $$(".no-print, button", clone).forEach((node) => node.remove());
  // Punto 7 sin bugs: el PDF muestra la nota y no la tabla.
  if ($("[name='sin_bugs_aceptados']")?.value === "Si") $("#risksTable", clone)?.closest(".table-wrap")?.remove();
  else $(".no-bugs-note", clone)?.remove();
  $(".state-holder", clone)?.remove();
  $(".concept-emitted", clone)?.remove();
  // Un borrador lleva marca de agua: solo el acta certificada es el documento oficial.
  if (!isCertified()) {
    const mark = document.createElement("div");
    mark.className = "pdf-watermark";
    mark.textContent = "BORRADOR";
    clone.prepend(mark);
  }
  // cloneNode no copia la opcion elegida de los <select>: se usa el valor estampado (puntos 5, 6 y 8).
  const cloneHasValue = (control) => (control.tagName === "SELECT" ? Boolean(control.getAttribute("data-export-value")) : hasUserValue(control));
  $$("tbody tr", clone).forEach((row) => {
    row.dataset.exportKeep = row.closest(".pdf-history") || $$("input, textarea, select", row).some(cloneHasValue) ? "true" : "false";
  });
  $$("input, textarea, select", clone).forEach((field) => {
    const rawValue = exportValue(field);
    const value = String(rawValue || "").trim();
    // Celdas con varios controles (UAT): si el valor esta vacio se quita tambien su etiqueta.
    const pairLabel = field.closest(".detail-pair label");
    if (pairLabel && !value) {
      pairLabel.remove();
      return;
    }
    const replacement = isUrl(value) ? document.createElement("a") : document.createElement("span");
    replacement.className = `pdf-value ${isUrl(value) ? "url" : ""}${field.tagName === "TEXTAREA" ? " long" : ""}`;
    replacement.textContent = field.tagName === "TEXTAREA" ? compactText(value) : value;
    if (isUrl(value)) {
      replacement.href = value;
      replacement.target = "_blank";
      replacement.rel = "noopener noreferrer";
    }
    field.replaceWith(replacement);
  });
  $$(".field", clone).forEach((field) => {
    const value = $(".pdf-value", field)?.textContent.trim() || "";
    if (!value) field.remove();
  });
  $$("tbody tr", clone).forEach((row) => {
    if (row.dataset.exportKeep !== "true") row.remove();
  });
  $$(".fourd-resp", clone).forEach((block) => { if (!$(".field", block)) block.remove(); });
  mergeHuCells(clone);
  packPdfRows(clone);
  splitPdfLines(clone);
  // html2canvas no siempre dibuja un SVG en <img>: el PDF usa la version PNG del logo.
  const pngLogo = $("#pdfLogoPng")?.getAttribute("src");
  if (pngLogo) $$(".hero-logo", clone).forEach((img) => img.setAttribute("src", pngLogo));
  $$("section", clone).forEach((section) => {
    const hasField = $$(".field", section).length > 0;
    const hasRows = $$("tbody tr", section).length > 0;
    const hasCriterion = $$(".criterion", section).length > 0;
    const hasNote = Boolean($(".no-bugs-note", section));
    if (!hasField && !hasRows && !hasCriterion && !hasNote) section.remove();
  });
  return clone;
}


/**
 * 2.9.0: compacta texto pegado (Word, correo, Jira): quita lineas vacias, espacios al inicio y al final
 * de cada linea, tabulaciones y espacios repetidos. Conserva un salto por linea.
 */
function compactText(value) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/\t+/g, " ").replace(/ {2,}/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function autoSizeTextarea(area) {
  if (!area || area.closest(".pdf-document")) return;
  area.style.height = "auto";
  area.style.height = `${Math.min(Math.max(area.scrollHeight + 2, 64), 420)}px`;
}

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

/** Ubica la fila de encabezados (por el texto de su primera celda) y devuelve encabezados normalizados y filas. */
/** Valor de la primera columna cuyo encabezado coincide con alguno de los nombres dados. */
function rebuildDynamicAreas({ requirements = 1, risks = 2 } = {}) {
  $("#requirementsTable tbody").innerHTML = "";
  $("#risksTable tbody").innerHTML = "";
  rowSeq = 0;
  for (let index = 0; index < Math.max(1, requirements); index += 1) addRequirement();
  for (let index = 0; index < Math.max(1, risks); index += 1) addRisk();
  buildDefects();
  buildTestTypes();
  buildEvidence();
}

function formHasUserData() {
  return $$("#qaForm input, #qaForm textarea, #qaForm select").some((control) => {
    if (control.name === "estado_documento") return false;
    return hasUserValue(control);
  });
}

// Punto 9: declaracion final del area de Calidad segun el concepto emitido (o el recomendado).
const CERT_STATEMENTS = {
  "GO": "Dados los resultados de las pruebas ejecutadas, la cobertura obtenida y el alcance definido, se acepta la solución a conformidad, y el área de Calidad certifica su liberación.",
  "GO CONDICIONADO": "Dados los resultados de las pruebas ejecutadas, la cobertura obtenida y el alcance definido, se acepta la solución con las condiciones registradas en esta acta, y el área de Calidad certifica su liberación sujeta al cumplimiento de dichas condiciones.",
  "NO GO": "Dados los resultados de las pruebas ejecutadas, la cobertura obtenida y el alcance definido, la solución no cumple los criterios de salida, por lo que el área de Calidad no certifica su liberación."
};

function updateCertStatement(recommended) {
  const box = $("#certStatement");
  if (!box) return;
  const concept = recommended;
  box.dataset.concept = concept === "NO GO" ? "nogo" : concept === "GO CONDICIONADO" ? "conditional" : "go";
  $("#certStatementText").textContent = CERT_STATEMENTS[concept] || CERT_STATEMENTS.GO;
}

function recalc() {
  // Punto 3: solo cantidad de ciclos y enlace.
  const cycles = numberValue("ciclos_cantidad");
  const cyclesLink = String($("[name='ciclos_link']")?.value || "").trim();

  // Punto 4: un requisito esta cubierto si tiene al menos un caso (manual, automatizado o hibrido).
  let filledRequirements = 0;
  let coveredRequirements = 0;
  let totalCases = 0;
  $$("tbody tr", $("#requirementsTable")).forEach((row) => {
    const reqId = $("input[name^='req_id_']", row).value.trim();
    const hu = $("input[name^='req_hu_']", row).value.trim();
    const cases = requirementCaseTotal(row);
    const filled = Boolean(reqId || hu || cases);
    $("input[name^='req_total_']", row).value = String(cases);
    if (!filled) return;
    filledRequirements += 1;
    totalCases += cases;
    if (cases) coveredRequirements += 1;
  });
  const reqCoverage = filledRequirements ? coveredRequirements / filledRequirements : 0;
  const P = activeParams();
  applyParamsToTestTypes();
  const traceOk = filledRequirements > 0 && Math.round(reqCoverage * 1000) / 10 >= P.coverage;
  const notice = $("#traceNotice");
  if (notice) {
    const missingCases = filledRequirements - coveredRequirements;
    notice.hidden = false;
    notice.className = `trace-notice no-print ${traceOk ? "ok" : "warn"}`;
    notice.textContent = !filledRequirements
      ? "Agrega al menos un requisito con sus casos de prueba: sin trazabilidad el concepto no puede ser GO."
      : traceOk
        ? (missingCases ? `Cobertura ${Math.round(reqCoverage * 100)}%: cumple el mínimo de ${P.coverage}% para GO.` : "Todos los requisitos tienen casos de prueba.")
        : `${missingCases} requisito${missingCases === 1 ? "" : "s"} sin casos de prueba: la cobertura queda en ${Math.round(reqCoverage * 100)}% (mínimo ${P.coverage}%) y el concepto no puede ser GO.`;
  }

  // Punto 6: abiertos = encontrados + reabiertos - cerrados.
  let criticalOpen = 0;
  let highOpen = 0;
  $$("tbody tr", $("#defectsTable")).forEach((row, index) => {
    const found = numberValue(`def_found_${index}`);
    const closed = numberValue(`def_closed_${index}`);
    const reopened = numberValue(`def_reopened_${index}`);
    const open = Math.max(found + reopened - closed, 0);
    $(`[name="def_open_${index}"]`).value = open;
    $(`[name="def_open_${index}"]`).classList.toggle("tag-bad", open > 0 && index < 2);
    if (index === 0) criticalOpen = open;
    if (index === 1) highOpen = open;
  });

  $("#kpiCoverage").textContent = `${Math.round(reqCoverage * 100)}%`;
  $("#kpiRequirements").textContent = `${coveredRequirements}/${filledRequirements}`;
  $("#kpiCases").textContent = String(totalCases);
  $("#kpiCritical").textContent = String(criticalOpen);
  $("#kpiHigh").textContent = String(highOpen);
  $("#kpiCycles").textContent = String(cycles);
  setKpiStatus("#kpiCoverage", traceOk ? "ok" : reqCoverage >= .8 ? "warn" : "bad");
  setKpiStatus("#kpiRequirements", filledRequirements && coveredRequirements === filledRequirements ? "ok" : coveredRequirements ? "warn" : "bad");
  setKpiStatus("#kpiCases", totalCases > 0 ? "ok" : "bad");
  setKpiStatus("#kpiCritical", criticalOpen <= P.maxCritical ? "ok" : "bad");
  setKpiStatus("#kpiHigh", highOpen <= P.maxHigh ? "ok" : "bad");
  setKpiStatus("#kpiCycles", cycles >= Math.max(P.minCycles, 1) ? "ok" : "bad");

  // Punto 8: subtareas Jira. Las obligatorias deben estar Completadas; la opcional no bloquea.
  const evidencePending = EVIDENCE_ARTIFACTS.some((artifact, index) =>
    !artifact.optional && $(`[name="ev_status_${index}"]`)?.value === "Pendiente");
  const requiredSubtasksComplete = EVIDENCE_ARTIFACTS.every((artifact, index) => {
    if (!artifact.required) return true;
    const name = $(`[name="ev_jira_name_${index}"]`)?.value.trim();
    return Boolean(name) && $(`[name="ev_status_${index}"]`)?.value === "Completado";
  });

  // Punto 5: tipos obligatorios y detalle de E2E / UAT.
  const mandatoryTestTypesComplete = TEST_TYPES.every((type, index) => !type.required || $(`[name="test_done_${index}"]`)?.value === "Si");

  // Punto 7: casilla "no hay bugs pendientes, aceptados ni en riesgo" (deja la tabla fuera).
  const noAcceptedBugs = $("[name='sin_bugs_aceptados']")?.value === "Si";
  const noBugsBox = $("#noAcceptedBugs");
  if (noBugsBox) noBugsBox.checked = noAcceptedBugs;
  $("#riesgos")?.classList.toggle("no-bugs", noAcceptedBugs);
  const noBugsNote = $("#noBugsNote");
  if (noBugsNote) noBugsNote.hidden = !noAcceptedBugs;
  // Cada bug aceptado necesita quien lo acepto y la fecha.
  const acceptedWithoutApproval = noAcceptedBugs ? 0 : $$("tbody tr", $("#risksTable")).filter((row) => {
    const hasBug = $("input[name^='risk_id_']", row).value.trim() || $("textarea[name^='risk_desc_']", row).value.trim();
    const approver = $("input[name^='risk_approver_']", row).value.trim();
    const date = $("input[name^='risk_date_']", row).value;
    return hasBug && (!approver || !date);
  }).length;

  const checks = {
    critical: criticalOpen <= P.maxCritical,
    high: highOpen <= P.maxHigh,
    trace: traceOk,
    testTypes: mandatoryTestTypesComplete,
    subtasks: requiredSubtasksComplete,
    accepted: acceptedWithoutApproval === 0
  };

  const reasons = [];
  if (!checks.critical) reasons.push("hay bugs críticos abiertos");
  if (!checks.high) reasons.push("hay bugs altos abiertos");
  if (!checks.trace) {
    reasons.push(filledRequirements
      ? `${filledRequirements - coveredRequirements} requisito(s) sin casos de prueba`
      : "no hay requisitos diligenciados");
  }
  if (!checks.testTypes) reasons.push(`faltan tipos de prueba obligatorios: ${requiredTypeNames()}`);
  if (!checks.subtasks) reasons.push("faltan subtareas Jira obligatorias");
  if (!checks.accepted) reasons.push(`${acceptedWithoutApproval} bug(s) aceptado(s) sin quién lo aceptó o sin fecha`);
  if (evidencePending) reasons.push("hay evidencias pendientes");
  if (cycles < Math.max(P.minCycles, 1)) reasons.push(P.minCycles > 1 ? `se requieren mínimo ${P.minCycles} ciclos` : "falta la cantidad de ciclos");
  if (!cyclesLink) reasons.push("falta el link de los ciclos");

  Object.entries({
    critCritical: checks.critical,
    critHigh: checks.high,
    critTrace: checks.trace,
    critTestTypes: checks.testTypes,
    critSubtasks: checks.subtasks,
    critAccepted: checks.accepted
  }).forEach(([id, ok]) => {
    $(`#${id}`).textContent = ok ? "Sí" : "No";
    setStatus($(`#${id}`).closest(".criterion"), ok);
  });

  let concept = "GO CONDICIONADO";
  lastChecks = { ok: Object.values(checks).filter(Boolean).length, total: Object.keys(checks).length, checks };
  if (Object.values(checks).every(Boolean) && !evidencePending && cycles >= Math.max(P.minCycles, 1) && cyclesLink) {
    concept = "GO";
  }
  if (!checks.critical || !checks.high || !checks.testTypes || !checks.subtasks || !checks.accepted || evidencePending) {
    concept = "NO GO";
  }
  const decision = $("#decision");
  decision.textContent = concept;
  updateCertStatement(concept);
  updateDocState();
  decision.className = `decision ${concept === "GO" ? "go" : concept === "NO GO" ? "nogo" : ""}`;
  const reason = $("#decisionReason");
  reason.textContent = concept === "GO"
    ? "Todos los criterios de salida se encuentran completos."
    : `No se recomienda GO porque ${reasons.join(", ")}.`;
  reason.className = `decision-reason ${concept === "GO" ? "go" : concept === "NO GO" ? "nogo" : "conditional"}`;
  updateSummary();
  if ($$(".required-missing").length) validateRequiredFields({ show: true, focus: false });
  updateSectionNav();
  if (typeof syncDecisionPanel === "function" && currentUser) syncDecisionPanel();
}

/** HU del punto 4 para el encabezado: hasta tres, y "+N" si hay mas. */
function summaryHuText() {
  const hus = [];
  $$("#requirementsTable input[name^='req_hu_']").forEach((input) => {
    const hu = input.value.trim();
    if (hu && !hus.some((item) => normalizeText(item) === normalizeText(hu))) hus.push(hu);
  });
  if (!hus.length) return "Sin HU";
  return hus.length > 3 ? `${hus.slice(0, 3).join(", ")} +${hus.length - 3}` : hus.join(", ");
}

/** Encabezado del acta: resumen gerencial con los datos clave del punto 1. */
function updateSummary() {
  const value = (name) => String($(`[name="${name}"]`)?.value || "").trim();
  const date = value("fecha_certificacion");
  const status = $("[name='estado_documento']");
  $("#summaryRelease").textContent = value("release") || "Nuevo release";
  $("#summaryHu").textContent = summaryHuText();
  $("#summaryTeam").textContent = value("equipo_producto") || "Sin definir";
  $("#summaryPlatform").textContent = value("plataforma_aplicativo") || "Sin definir";
  $("#summaryEnv").textContent = value("ambiente") || "Sin definir";
  $("#summaryDate").textContent = date ? date.split("-").reverse().join("/") : "Sin definir";
  if ($("#summaryStatus")) $("#summaryStatus").textContent = status?.options[status.selectedIndex]?.textContent || "Borrador";
  $("#summaryId").textContent = currentCertificationId;
}

const dynamicScopes = "#requirementsTable, #risksTable";

function editableControls(root) {
  return $$("input, textarea, select", root).filter((control) => control.name && !control.readOnly);
}

// Formato 2: las filas dinamicas se guardan por posicion, no por nombre interno,
// para que el borrador se restaure igual sin importar el orden en que se agregaron filas.
// Formato 3 (1.7.0): campos por nombre y filas dinamicas (requisitos, bugs aceptados) por posicion.
function serialize() {
  const fields = {};
  $$("#qaForm input, #qaForm textarea, #qaForm select").forEach((field) => {
    if (!field.name || field.readOnly || field.closest(dynamicScopes)) return;
    fields[field.name] = field.value;
  });
  return {
    format: 7,
    appVersion: APP_VERSION,
    certificationId: currentCertificationId,
    fields,
    requirements: $$("tbody tr", $("#requirementsTable")).map((row) => editableControls(row).map((control) => control.value)),
    risks: $$("tbody tr", $("#risksTable")).map((row) => editableControls(row).map((control) => control.value))
  };
}

/** Convierte un borrador de 1.6.0 o anterior (formato 2) al formato 3 (indices de tipos de la 2.2.0). */
function migrateDraftV2(data) {
  // Tipos de prueba: indice anterior -> indice actual (Integracion y Datos/Reconciliacion ya no existen).
  const typeIndex = { 0: 0, 2: 1, 3: 2, 4: 3, 9: 4, 5: 5, 6: 6, 7: 7 };
  const fields = {};
  Object.entries(data.fields || {}).forEach(([name, value]) => {
    const match = name.match(/^test_(done|result|obs)_(\d+)$/);
    if (!match) {
      fields[name] = value;
      return;
    }
    const target = typeIndex[match[2]];
    if (target === undefined) return;
    if (match[1] === "obs" && target === E2E_INDEX) fields.test_platforms = value;
    else if (match[1] !== "obs" || ![E2E_INDEX, UAT_INDEX].includes(target)) fields[`test_${match[1]}_${target}`] = value;
  });
  if (data.cycles?.length && !fields.ciclos_cantidad) fields.ciclos_cantidad = String(data.cycles.length);
  return {
    format: 3,
    certificationId: data.certificationId,
    fields,
    // Antes: [id, descripcion, prioridad, casos, ejecutados] -> ahora: [id, HU, IDs de casos].
    requirements: (data.requirements || []).map((values) => [values[0] || "", "", ""]),
    // Antes: [id, ciclo, severidad, descripcion, impacto, probabilidad, mitigacion, responsable, aprobador, fecha].
    risks: (data.risks || []).map((values) => [values[0] || "", values[3] || "", values[4] || "", values[8] || "", values[9] || "", values[6] || ""])
  };
}

/**
 * Convierte un acta de formato 3 (2.2.0 o anterior) al formato 4 (2.3.0):
 * - Punto 5: Automatizacion pasa del indice 4 al 5; los tres No funcionales (5, 6, 7) se unen en uno (6)
 *   y el nuevo OAT ocupa el indice 4.
 * - Punto 8: se elimina "Reporte de defectos Jira" (4); "Aprobacion UAT" pasa del 5 al 4.
 */
function migrateDraftV3(data) {
  const old = data.fields || {};
  const fields = {};
  const nfNames = { 5: "Rendimiento", 6: "Seguridad", 7: "Compatibilidad" };
  Object.entries(old).forEach(([name, value]) => {
    const test = name.match(/^test_(done|result|obs)_(\d+)$/);
    if (test) {
      const index = Number(test[2]);
      if (index <= 3) fields[name] = value;
      else if (index === 4) fields[`test_${test[1]}_5`] = value;
      return;
    }
    const ev = name.match(/^ev_([a-z_]+)_(\d+)$/);
    if (ev) {
      const index = Number(ev[2]);
      if (index <= 3) fields[name] = value;
      else if (index === 5) fields[`ev_${ev[1]}_4`] = value;
      return;
    }
    fields[name] = value;
  });
  const nf = [5, 6, 7];
  const done = nf.map((i) => old[`test_done_${i}`] || "");
  if (done.includes("Si")) fields.test_done_6 = "Si";
  else if (done.includes("No")) fields.test_done_6 = "No";
  else if (done.includes("No aplica")) fields.test_done_6 = "No aplica";
  fields.test_nf_kind = nf.filter((i) => old[`test_done_${i}`] === "Si").map((i) => nfNames[i]).join(", ");
  fields.test_result_6 = nf.map((i) => old[`test_result_${i}`]).filter(Boolean).join(" · ");
  fields.test_obs_6 = nf.map((i) => old[`test_obs_${i}`]).filter(Boolean).join(" · ");
  return { ...data, format: 4, fields };
}

/**
 * Formato 4 (2.3.0) -> 5 (2.4.0): en el punto 4 los IDs de casos se reemplazan por la cantidad
 * de casos manuales, automatizados e hibridos. La cantidad de IDs que habia pasa a Manuales.
 */
function migrateDraftV4(data) {
  const requirements = (data.requirements || []).map((values) => {
    const [id = "", hu = "", cases = "", tags = "", url = ""] = values || [];
    const count = parseCaseIds(cases).length;
    return [id, hu, count ? String(count) : "", "", "", tags, url];
  });
  return { ...data, format: 5, requirements };
}

/**
 * Formato 5 (2.7.0) -> 6 (2.9.0): el punto 4 empieza por la HU (se intercambian HU e ID requisito) y
 * "Analistas de prueba" se une a "Responsables QA" (sin repetir nombres).
 */
function migrateDraftV5(data) {
  const requirements = (data.requirements || []).map((values) => {
    const row = [...(values || [])];
    [row[0], row[1]] = [row[1] ?? "", row[0] ?? ""];
    return row;
  });
  const fields = { ...(data.fields || {}) };
  if (fields.analistas_prueba) {
    const names = `${fields.especialista_qa || ""},${fields.analistas_prueba}`.split(",").map((item) => item.trim()).filter(Boolean);
    fields.especialista_qa = [...new Set(names)].join(", ");
  }
  delete fields.analistas_prueba;
  return { ...data, format: 6, requirements, fields };
}

/** Formato 6 (2.9.0) -> 7 (2.10.0): se eliminan los casos hibridos; se suman a los casos manuales. */
function migrateDraftV6(data) {
  const requirements = (data.requirements || []).map((values) => {
    const [hu = "", id = "", manual = "", auto = "", hybrid = "", tags = "", url = ""] = values || [];
    const sum = (Number(manual) || 0) + (Number(hybrid) || 0);
    return [hu, id, sum ? String(sum) : (manual || ""), auto, tags, url];
  });
  return { ...data, format: 7, requirements };
}

function applyData(data) {
  if (data?.format === 2) data = migrateDraftV2(data);
  if (data?.format === 3) data = migrateDraftV3(data);
  if (data?.format === 4) data = migrateDraftV4(data);
  if (data?.format === 5) data = migrateDraftV5(data);
  if (data?.format === 6) data = migrateDraftV6(data);
  if (!data || data.format !== 7) {
    applyLegacyData(data || {});
    return;
  }
  $("#qaForm").reset();
  rebuildDynamicAreas({
    requirements: data.requirements?.length || 1,
    risks: data.risks?.length || 1
  });
  currentCertificationId = data.certificationId || currentCertificationId;
  Object.entries(data.fields || {}).forEach(([name, value]) => {
    const field = $(`[name="${CSS.escape(name)}"]`);
    if (field) {
      if (field.tagName === "SELECT" && value && ![...field.options].some((option) => option.value === value)) {
        field.insertAdjacentHTML("beforeend", `<option>${escapeHtml(value)}</option>`);
      }
      field.value = value;
    }
  });
  const fillGroup = (containers, groups) => {
    (groups || []).forEach((values, index) => {
      const container = containers[index];
      if (!container) return;
      editableControls(container).forEach((control, controlIndex) => {
        if (values[controlIndex] !== undefined) control.value = values[controlIndex];
      });
    });
  };
  fillGroup($$("tbody tr", $("#requirementsTable")), data.requirements);
  fillGroup($$("tbody tr", $("#risksTable")), data.risks);
  markHuGroups();
  $$("#qaForm textarea").forEach(autoSizeTextarea);
  applyRolePermissions();
  recalc();
}

function applyLegacyData(data) {
  // Formato 1 (versiones muy antiguas): campos sueltos por nombre; se restauran los que aun existen.
  while ($$("tbody tr", $("#requirementsTable")).length < (data.requirements || 1)) addRequirement();
  while ($$("tbody tr", $("#risksTable")).length < (data.risks || 1)) addRisk();
  currentCertificationId = data.certificationId || currentCertificationId;
  Object.entries(data).forEach(([name, value]) => {
    const field = $(`[name="${CSS.escape(name)}"]`);
    if (field && typeof value === "string") field.value = value;
  });
  applyRolePermissions();
  recalc();
}


function collectMetrics() {
  recalc();
  const defectTotals = severity.map((label, index) => ({
    severity: label,
    found: numberValue(`def_found_${index}`),
    closed: numberValue(`def_closed_${index}`),
    reopened: numberValue(`def_reopened_${index}`),
    open: numberValue(`def_open_${index}`),
    accepted: numberValue(`def_accepted_${index}`)
  }));
  const [, stories] = $("#kpiRequirements").textContent.split("/").map(Number);
  const bugsTotal = defectTotals.reduce((total, item) => total + item.found, 0);
  const reopenedTotal = defectTotals.reduce((total, item) => total + item.reopened, 0);
  const status = $("[name='estado_documento']")?.value || "";
  const concept = $("#conceptoEmitido").value || $("#decision").textContent;
  const requirementCoverage = numericPercent($("#kpiCoverage").textContent);
  return {
    status,
    concept,
    // Se conservan los nombres de las claves para no romper la base de estadisticas existente.
    cyclesExecuted: numberValue("ciclos_cantidad"),
    casesExecuted: Number($("#kpiCases").textContent) || 0,
    stories: stories || 0,
    bugsTotal,
    reopenedTotal,
    defectTotals,
    requirementCoverage,
    approvedCoverage: ["Aprobado", "Cerrado"].includes(status) ? requirementCoverage : 0
  };
}

function registerCertification(format, filename) {
  const now = new Date();
  const metrics = collectMetrics();
  const records = statsRecords();
  const existingIndex = records.findIndex((record) => record.id === currentCertificationId);
  const previous = existingIndex >= 0 ? records[existingIndex] : {};
  const formats = new Set([...(previous.formats || []), format]);
  const files = [...(previous.files || []), { format, filename, date: now.toISOString() }];
  const record = {
    id: currentCertificationId,
    createdAt: previous.createdAt || now.toISOString(),
    updatedAt: now.toISOString(),
    user: currentUser?.label || "Sin sesion",
    role: currentUser?.role || "",
    release: $("[name='release']")?.value || "",
    team: $("[name='equipo_producto']")?.value || "",
    formats: [...formats],
    files,
    metrics
  };
  if (existingIndex >= 0) records[existingIndex] = record;
  else records.push(record);
  saveStatsRecords(records);
  storeReady.then(() => Store.pushStat(record)).catch((error) => console.warn("No se pudo enviar la estadistica", error));
}


function outputFileName(extension) {
  const slug = (value) => normalizeText(value).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  const release = slug($("[name='release']")?.value) || "sin_release";
  const date = $("[name='fecha_certificacion']")?.value || new Date().toISOString().slice(0, 10);
  // El PDF oficial es el certificado; un borrador lleva la marca en el nombre del archivo.
  const state = extension === "pdf" && !isCertified() ? "_BORRADOR" : "";
  return `certificacion_${release}_${date}_${slug(currentCertificationId)}${state}.${extension}`;
}


function autosaveKey() {
  return currentUser ? `${autosaveKeyPrefix}:${currentUser.id}` : "";
}

function autosaveNow() {
  clearTimeout(autosaveTimer);
  if (!currentUser || !formHasUserData() || isLocked()) return;
  try {
    localStorage.setItem(autosaveKey(), JSON.stringify({ savedAt: new Date().toISOString(), data: serialize(), acta: currentActa }));
  } catch (error) {
    console.warn("No fue posible autoguardar", error);
  }
}

function scheduleAutosave() {
  if (!currentUser) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(autosaveNow, 1500);
}

function offerAutosaveRecovery() {
  const key = autosaveKey();
  const raw = key && localStorage.getItem(key);
  if (!raw || formHasUserData()) return;
  try {
    const saved = JSON.parse(raw);
    const when = new Date(saved.savedAt).toLocaleString("es-CO");
    if (confirm(`Se encontró un acta autoguardada el ${when}. ¿Desea recuperarla?`)) {
      currentActa = saved.acta || null;
      applyData(saved.data);
      if (!currentActa) currentActa = newActaMeta();
      applyWorkflowState();
      showPopup({ title: "Acta recuperada", message: "Se restauró el trabajo autoguardado.", detail: when });
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    localStorage.removeItem(key);
  }
}

/* ---------- Flujo de aprobacion ---------- */
function newActaMeta() {
  return {
    id: currentCertificationId,
    owner: currentUser ? { id: currentUser.id, label: currentUser.label, role: currentUser.role } : null,
    status: "Borrador",
    history: [],
    params: paramsSnapshot(),
    createdAt: new Date().toISOString()
  };
}

function actaStatus() {
  return currentActa?.status || "Borrador";
}

function isOwner() {
  return !currentActa?.owner || currentActa.owner.id === currentUser?.id;
}

/** Bloqueado: nadie edita un acta aprobada. 2.10.0: sin "Enviar a revision" el analista edita hasta que se aprueba. */
function isLocked() {
  return ["Aprobado", "Cerrado"].includes(actaStatus());
}

/** Acta de otro usuario que el Aprobador QA puede revisar (Borrador o En revision). */
function awaitsMyReview() {
  if (!approvalFlowEnabled()) return false;
  return canApprove() && !isOwner() && ["Borrador", "En revision"].includes(actaStatus());
}

/** 2.6.1: el PDF del acta se puede generar y descargar siempre; el documento muestra su estado. */
function canExportPdf() {
  return Boolean(currentUser);
}

function lastHistory(action) {
  return [...(currentActa?.history || [])].reverse().find((item) => item.action === action);
}

function formatWhen(iso) {
  return iso ? new Date(iso).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short" }) : "";
}

/** Botones, bloqueo y aviso segun el rol y el estado del acta. */
function applyWorkflowState() {
  if (!currentUser) return;
  if (!currentActa) currentActa = newActaMeta();
  const status = actaStatus();
  const locked = isLocked();
  const reviewer = canApprove();
  rebuildStatusOptions();
  $("[name='estado_documento']").value = status;

  $("#btnSave").hidden = locked;
  const flow = approvalFlowEnabled();
  $("#btnApprove").hidden = !flow || !reviewer || ["Aprobado", "Cerrado"].includes(status);
  $("#btnReject").hidden = !flow || !awaitsMyReview();
  // 2.13.0: sin aprobacion, quien diligencia el acta emite la certificacion.
  $("#btnCertify").hidden = flow || !currentUser || ["Aprobado", "Cerrado"].includes(status);
  $("#btnPdf").hidden = !canExportPdf();
  // Boton al final del acta: siempre visible; deshabilitado con explicacion si aun no se puede generar.
  const pdfReady = canExportPdf();
  $("#btnPdfCta").disabled = !pdfReady;
  $("#pdfCta").classList.toggle("ready", pdfReady);
  $("#pdfCtaHint").textContent = ["Aprobado", "Cerrado"].includes(status)
    ? "Genera el documento final en A4 horizontal, con las 9 secciones y la declaración de Calidad, listo para firmar y archivar."
    : "Puedes generarlo y descargarlo en cualquier momento, también mientras el acta está en borrador.";

  document.body.classList.toggle("acta-locked", locked);
  $$("#qaForm input, #qaForm textarea, #qaForm select").forEach((control) => {
    if (control.name === "estado_documento") return;
    if (locked) control.disabled = true;
  });
  if (!locked) {
    $$("#qaForm input, #qaForm textarea, #qaForm select").forEach((control) => {
      if (control.name !== "estado_documento") control.disabled = false;
    });
    setApprovalControls(reviewer);
  }

  const banner = $("#workflowBanner");
  const owner = currentActa.owner?.label || "";
  let html = "";
  let cls = "";
  if (awaitsMyReview()) {
    cls = "review";
    html = `<strong>Pendiente de tu revisión.</strong> Acta de ${escapeHtml(owner)} · Puedes corregirla, aprobarla o rechazarla.`;
  } else if (status === "En revision" && !reviewer) {
    cls = "review";
    html = "<strong>En revisión.</strong> Te avisaremos cuando el Aprobador QA la apruebe o la rechace.";
  } else if (status === "Rechazado") {
    const rejected = lastHistory("rechazada");
    cls = "rejected";
    html = `<strong>Rechazada por ${escapeHtml(rejected?.by || "el revisor")}.</strong> ${rejected?.comment ? `“${escapeHtml(rejected.comment)}”` : ""} ${reviewer ? "" : "Ajústala y guarda: vuelve a quedar lista para revisión."}`;
  } else if (["Aprobado", "Cerrado"].includes(status)) {
    const approved = lastHistory("certificada") || lastHistory("aprobada");
    cls = "approved";
    html = `<strong>Certificada${approved ? ` por ${escapeHtml(approved.by)}` : ""}</strong> el ${escapeHtml(formatWhen(approved?.at))} · El PDF oficial está listo.`;
  } else if (!approvalFlowEnabled()) {
    cls = "draft";
    html = "<strong>Borrador.</strong> Cuando el acta esté completa, genera el PDF del borrador y envíaselo a tu líder para aprobación. Con su aprobación, usa <strong>Emitir certificación</strong> para generar el PDF oficial.";
  } else if (!reviewer) {
    cls = "draft";
    html = "<strong>Borrador.</strong> Guarda tus avances: el Aprobador QA la revisa desde su bandeja.";
  }
  banner.hidden = !html;
  banner.className = `workflow-banner ${cls}`;
  banner.innerHTML = html;
  applyReviewMode();
  renderHistory();
  updateSummary();
}

/* ---------- Revision (Aprobador QA / Administrador): ruta, panel de decision y anotaciones ---------- */
const DECISION_FIELDS = ["concepto_emitido", "aprobador_coordinador", "justificacion"];

function inReviewMode() {
  return Boolean(currentUser && awaitsMyReview());
}

function applyReviewMode() {
  const review = inReviewMode();
  if (!review) correcting = false;
  document.body.classList.toggle("review-mode", review);
  $("#decisionPanel").hidden = !review;
  $("#btnCorrect").hidden = !review;
  $("#btnCorrect").setAttribute("aria-pressed", String(correcting));
  $("#btnCorrect").textContent = correcting ? "Terminar corrección" : "Corregir acta";
  // En revision el acta se lee; "Corregir acta" habilita la edicion. Los campos de la decision siempre quedan activos.
  if (review) {
    $$("#qaForm input, #qaForm textarea, #qaForm select").forEach((control) => {
      if (control.name === "estado_documento") return;
      if (DECISION_FIELDS.includes(control.name)) { control.disabled = false; return; }
      if (!control.classList.contains("readonly")) control.disabled = !correcting;
    });
    $$("#addRequirement, #addHu, #addRisk").forEach((button) => { button.hidden = !correcting; });
  } else {
    $$("#addRequirement, #addHu, #addRisk").forEach((button) => { button.hidden = false; });
  }
  renderAnnotationButtons(review);
  renderReviewRoute(review);
  showStep(currentStep);
  syncDecisionPanel();
}

function renderReviewRoute(review) {
  const route = $("#reviewRoute");
  const sent = lastHistory("enviada");
  const previousReject = lastHistory("rechazada");
  route.hidden = !review;
  if (!review) return;
  route.innerHTML = `
    <li class="done"><span class="route-badge">✓</span><span><strong>Analista · ${escapeHtml(currentActa.owner?.label || "—")}</strong><small>${previousReject ? "Reenvió" : "Envió"} el acta · ${escapeHtml(formatWhen(sent?.at))}</small></span></li>
    <li class="current"><span class="route-badge">2</span><span><strong>Revisión · ${escapeHtml(currentUser.label)}</strong><small>Aprobar o rechazar</small></span></li>
    <li><span class="route-badge">3</span><span><strong>PDF</strong><small>Se habilita al aprobar</small></span></li>`;
}

function renderAnnotationButtons(review) {
  $$(".content > section").forEach((section) => {
    const head = $(".section-head", section);
    let button = $(".annotate-btn", head);
    let box = $(".annotation", section);
    if (!review) {
      button?.remove();
      box?.remove();
      return;
    }
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "btn small annotate-btn no-print";
      button.dataset.section = section.id;
      head.appendChild(button);
    }
    button.textContent = annotations[section.id] ? "Anotación ✓" : "Anotar";
    if (!box && annotations[`open:${section.id}`]) {
      const { num, text } = sectionTitle(section);
      box = document.createElement("div");
      box.className = "annotation no-print";
      box.innerHTML = `<label for="note_${section.id}">Anotación para el analista · Sección ${escapeHtml(num)} ${escapeHtml(text)}</label>
        <textarea id="note_${section.id}" data-annotation="${section.id}" rows="2" placeholder="Qué debe ajustar en esta sección"></textarea>`;
      head.insertAdjacentElement("afterend", box);
      $("textarea", box).value = annotations[section.id] || "";
      $("textarea", box).focus();
    }
  });
}

function annotationsText() {
  return $$(".content > section").filter((section) => (annotations[section.id] || "").trim()).map((section) => {
    const { num, text } = sectionTitle(section);
    return `Sección ${num} ${text}: ${annotations[section.id].trim()}`;
  }).join("\n");
}

function syncDecisionPanel() {
  const panel = $("#decisionPanel");
  if (!panel || panel.hidden) return;
  const decision = $("#decision");
  $("#dpRecommended").textContent = decision.textContent;
  $("#dpRecommended").className = decision.className.replace("decision", "").trim();
  $("#dpReason").textContent = $("#decisionReason").textContent;
  $("#dpCriteria").innerHTML = $$(".criterion").map((item) => {
    const ok = $("strong", item).textContent.trim() === "Sí";
    return `<li class="${ok ? "ok" : "bad"}"><span>${escapeHtml($("span", item).textContent)}</span><strong>${ok ? "Cumple" : "No cumple"}</strong></li>`;
  }).join("");
  if (document.activeElement !== $("#dpCoord")) $("#dpCoord").value = $("[name='aprobador_coordinador']").value;
  if (document.activeElement !== $("#dpJust")) $("#dpJust").value = $("[name='justificacion']").value;
  const approve = decisionChoice === "approve";
  $$(".dp-choice [data-decision]").forEach((button) => button.setAttribute("aria-checked", String(button.dataset.decision === decisionChoice)));
  $(".dp-approve").hidden = !approve;
  $(".dp-reject").hidden = approve;
  $("#dpConfirm").textContent = approve ? "Aprobar acta" : "Rechazar acta";
  $("#dpConfirm").className = `btn dp-confirm ${approve ? "success" : "danger-solid"}`;
  const owner = currentActa?.owner?.label || "el analista";
  $("#dpNote").textContent = approve
    ? `${owner} recibirá la notificación y se le habilitará Generar PDF del acta.`
    : `${owner} recibirá la notificación con tu comentario y podrá ajustar y reenviar.`;
}

function setDecisionField(name, value) {
  const control = name === "concepto_emitido" ? $("#conceptoEmitido") : $(`[name="${name}"]`);
  if (!control) return;
  control.value = value;
  control.dispatchEvent(new Event("input", { bubbles: true }));
  control.dispatchEvent(new Event("change", { bubbles: true }));
}

async function confirmDecision() {
  if (decisionChoice === "approve") {
    await approveActa();
    return;
  }
  const comment = $("#dpComment").value.trim();
  $("#rejectComment").value = comment;
  await confirmReject();
}

/* ---------- Historial del acta ---------- */
const HISTORY_LABELS = { enviada: "Enviada a revisión", aprobada: "Certificada", certificada: "Certificación emitida", rechazada: "Rechazada", creada: "Creada", ajustada: "Ajustada" };

function historyEntries() {
  const items = [...(currentActa?.history || [])];
  if (currentActa?.createdAt && currentActa?.owner) items.unshift({ at: currentActa.createdAt, by: currentActa.owner.label, action: "creada" });
  return items;
}

function renderHistory() {
  const card = $("#historyCard");
  if (!card) return;
  const items = historyEntries();
  card.hidden = !(currentActa?.history || []).length;
  $("#historyList").innerHTML = items.map((item) => `
    <li class="h-${escapeHtml(item.action)}">
      <strong>${escapeHtml(HISTORY_LABELS[item.action] || item.action)}</strong>
      <small>${escapeHtml(item.by || "")} · ${escapeHtml(formatWhen(item.at))}</small>
      ${item.comment ? `<q>${escapeHtml(item.comment)}</q>` : ""}
    </li>`).join("");
}

/* ---------- Catalogos: sugerencias en el acta ---------- */
function fillCatalogLists() {
  const options = (list) => list.filter((item) => item.active).map((item) => `<option value="${escapeHtml(item.name)}"></option>`).join("");
  $("#dlEquipos").innerHTML = options(catalogs.equipos);
  $("#dlAmbientes").innerHTML = options(catalogs.ambientes);
  fillAmbientes();
  fillPeopleLists();
}

/** 2.9.0: Ambiente de pruebas es una lista: QA, PREPRO, PROD y TEST, mas los ambientes activos del catalogo. */
const BASE_AMBIENTES = ["QA", "PREPRO", "PROD", "TEST"];
function fillAmbientes() {
  const control = $("[name='ambiente']");
  if (!control || control.tagName !== "SELECT") return;
  const current = control.value;
  const names = [...BASE_AMBIENTES];
  catalogs.ambientes.filter((item) => item.active).forEach((item) => {
    if (!names.some((name) => normalizeText(name) === normalizeText(item.name))) names.push(item.name);
  });
  if (current && !names.includes(current)) names.push(current);
  control.innerHTML = `<option value="">Selecciona…</option>${names.map((name) => `<option>${escapeHtml(name)}</option>`).join("")}`;
  control.value = current;
}

/**
 * 2.7.0: listas desplegables de personas a partir de los usuarios activos que crea el Administrador.
 * Aprobador QA -> usuarios con rol Aprobador QA o Administrador; Responsable QA y analistas -> Analistas de calidad;
 * responsables de las 4D -> todos. Las cuentas genericas de fabrica (nombre igual al rol) no se listan.
 */
const PEOPLE_FIELDS = {
  aprobador_coordinador: "dlAprobadores",
  especialista_qa: "dlAnalistasMulti",
  resp_4d_discovery: "dlPersonas",
  resp_4d_design: "dlPersonas",
  resp_4d_develop: "dlPersonas",
  resp_4d_delivery: "dlPersonas"
};

function peopleNames(roles) {
  const generic = new Set(Object.values(ROLE_NAMES));
  return [...new Set(activeUsers()
    .filter((user) => !roles || roles.includes(user.role))
    .map((user) => String(user.label || "").trim())
    .filter((name) => name && !generic.has(name)))]
    .sort((a, b) => a.localeCompare(b, "es"));
}

/** Aprobadores: catalogo "Aprobadores" (Catalogos) + usuarios con rol Aprobador QA o Administrador. */
function approverNames() {
  const fromCatalog = (catalogs.aprobadores || []).filter((item) => item.active).map((item) => item.name);
  return [...new Set([...fromCatalog, ...peopleNames(["coordinador", "administrador"])])].sort((a, b) => a.localeCompare(b, "es"));
}

function fillPeopleLists() {
  const options = (names) => names.map((name) => `<option value="${escapeHtml(name)}"></option>`).join("");
  $("#dlAprobadores").innerHTML = options(approverNames());
  $("#dlAnalistas").innerHTML = options(peopleNames(["analista"]));
  $("#dlPersonas").innerHTML = options([...new Set([...peopleNames(), ...approverNames()])].sort((a, b) => a.localeCompare(b, "es")));
  updateAnalystsList();
  // 2.10.0: lista desplegable propia (combo) en lugar del <datalist> del navegador, que solo mostraba
  // coincidencias con lo escrito y no se veia igual en todos los navegadores.
  Object.entries(PEOPLE_FIELDS).forEach(([name, list]) => {
    const control = $(`[name="${name}"]`);
    if (!control) return;
    control.removeAttribute("list");
    control.dataset.combo = list;
    control.setAttribute("autocomplete", "off");
  });
  const dp = $("#dpCoord");
  if (dp) { dp.removeAttribute("list"); dp.dataset.combo = "dlAprobadores"; dp.setAttribute("autocomplete", "off"); }
}

/* ---------- Lista desplegable (combo) ---------- */
const COMBO_MULTI = new Set(["dlAnalistasMulti"]);
let comboInput = null;
let comboIndex = -1;

/** Opciones del combo: las del <datalist> de origen (sin el prefijo de la lista multiple). */
function comboSource(listId) {
  if (listId === "dlAnalistasMulti") return peopleNames(["analista"]);
  return $$(`#${listId} option`).map((option) => option.value).filter(Boolean);
}

function comboToken(input) {
  if (!COMBO_MULTI.has(input.dataset.combo)) return input.value.trim();
  const parts = input.value.split(",");
  return parts[parts.length - 1].trim();
}

function comboOptions(input) {
  const all = comboSource(input.dataset.combo);
  const multi = COMBO_MULTI.has(input.dataset.combo);
  const chosen = multi ? new Set(input.value.split(",").slice(0, -1).map((item) => item.trim()).filter(Boolean)) : new Set();
  const token = normalizeText(comboToken(input));
  const exact = !multi && all.some((name) => normalizeText(name) === token);
  return all.filter((name) => !chosen.has(name) && (exact || !token || normalizeText(name).includes(token)));
}

function openCombo(input) {
  if (input.disabled || input.readOnly) return;
  comboInput = input;
  comboIndex = -1;
  renderCombo();
}

function closeCombo() {
  comboInput = null;
  comboIndex = -1;
  const panel = $("#comboPanel");
  if (panel) panel.hidden = true;
}

function renderCombo() {
  let panel = $("#comboPanel");
  if (!panel) {
    panel = document.createElement("ul");
    panel.id = "comboPanel";
    panel.className = "combo-panel no-print";
    panel.setAttribute("role", "listbox");
    document.body.appendChild(panel);
    panel.addEventListener("mousedown", (event) => {
      const item = event.target.closest("[data-value]");
      if (!item) return;
      event.preventDefault();
      pickCombo(item.dataset.value);
    });
  }
  if (!comboInput) { panel.hidden = true; return; }
  const options = comboOptions(comboInput);
  const empty = !comboSource(comboInput.dataset.combo).length;
  panel.innerHTML = options.length
    ? options.map((name, index) => `<li role="option" data-value="${escapeHtml(name)}" class="${index === comboIndex ? "active" : ""}" aria-selected="${index === comboIndex}">${escapeHtml(name)}</li>`).join("")
    : `<li class="combo-empty">${empty ? "Sin nombres configurados: el Administrador los agrega en Usuarios o Catálogos. Puedes escribirlo." : "Sin coincidencias: puedes escribirlo."}</li>`;
  const rect = comboInput.getBoundingClientRect();
  panel.style.left = `${rect.left + window.scrollX}px`;
  panel.style.top = `${rect.bottom + window.scrollY + 4}px`;
  panel.style.width = `${rect.width}px`;
  panel.hidden = false;
}

function pickCombo(name) {
  if (!comboInput) return;
  if (COMBO_MULTI.has(comboInput.dataset.combo)) {
    const parts = comboInput.value.split(",").slice(0, -1).map((item) => item.trim()).filter(Boolean);
    comboInput.value = [...parts, name].join(", ");
  } else {
    comboInput.value = name;
  }
  const input = comboInput;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  closeCombo();
}

document.addEventListener("focusin", (event) => {
  if (event.target.matches?.("input[data-combo]")) openCombo(event.target);
});
document.addEventListener("click", (event) => {
  if (event.target.matches?.("input[data-combo]")) openCombo(event.target);
});
document.addEventListener("input", (event) => {
  if (event.target === comboInput) { comboIndex = -1; renderCombo(); }
});
document.addEventListener("focusout", (event) => {
  if (event.target === comboInput) setTimeout(() => { if (document.activeElement !== comboInput) closeCombo(); }, 120);
});
document.addEventListener("keydown", (event) => {
  if (!comboInput || event.target !== comboInput) return;
  const options = comboOptions(comboInput);
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!options.length) return;
    comboIndex = event.key === "ArrowDown" ? (comboIndex + 1) % options.length : (comboIndex - 1 + options.length) % options.length;
    renderCombo();
  } else if (event.key === "Enter" && comboIndex >= 0 && options[comboIndex]) {
    event.preventDefault();
    pickCombo(options[comboIndex]);
  } else if (event.key === "Escape") {
    closeCombo();
  }
});
window.addEventListener("resize", () => { if (comboInput) renderCombo(); });
document.addEventListener("scroll", () => { if (comboInput) renderCombo(); }, true);

/** Responsables QA admite varios nombres separados por coma: la lista sugiere el siguiente nombre. */
function updateAnalystsList() {
  const field = $("[name='especialista_qa']");
  const list = $("#dlAnalistasMulti");
  if (!field || !list) return;
  const value = field.value;
  const cut = value.lastIndexOf(",");
  const prefix = cut >= 0 ? `${value.slice(0, cut + 1).trim()} ` : "";
  const chosen = new Set(value.split(",").map((item) => item.trim()).filter(Boolean));
  list.innerHTML = peopleNames(["analista"])
    .filter((name) => !chosen.has(name))
    .map((name) => `<option value="${escapeHtml(prefix + name)}"></option>`).join("");
}

function actaRecord() {
  recalc();
  return {
    ...currentActa,
    id: currentCertificationId,
    status: actaStatus(),
    release: $("[name='release']")?.value.trim() || "",
    team: $("[name='equipo_producto']")?.value.trim() || "",
    concept: $("#conceptoEmitido").value || "",
    recommended: $("#decision").textContent,
    criteria: { ok: lastChecks.ok, total: lastChecks.total },
    updatedAt: new Date().toISOString(),
    updatedBy: currentUser?.label || "",
    data: serialize()
  };
}

async function persistActa({ status, action, comment = "" } = {}) {
  await storeReady;
  if (!currentActa) currentActa = newActaMeta();
  if (status) currentActa.status = status;
  if (action) currentActa.history = [...(currentActa.history || []), { at: new Date().toISOString(), by: currentUser.label, role: currentUser.role, action, comment }];
  const record = actaRecord();
  await Store.saveActa(record);
  const label = record.release ? `${record.id} · ${record.release}` : record.id;
  const auditText = {
    enviada: ["Envió a revisión", `Concepto recomendado: ${record.recommended}`],
    aprobada: ["Aprobó", `Concepto: ${record.concept || record.recommended}`],
    rechazada: ["Rechazó", comment ? `«${comment}»` : ""]
  }[action] || [correcting ? "Corrigió el acta" : "Guardó", ""];
  audit(auditText[0], label, auditText[1], "actas");
  currentActa = { ...record };
  delete currentActa.data;
  localStorage.removeItem(autosaveKey());
  history.replaceState(null, "", `${PAGES.acta}?acta=${encodeURIComponent(record.id)}`);
  applyWorkflowState();
  return record;
}

async function saveActa() {
  try {
    // Un acta rechazada que el analista ajusta y guarda vuelve a quedar lista para revision.
    if (!canApprove() && actaStatus() === "Rechazado") {
      currentActa.status = "Borrador";
      $("[name='estado_documento']").value = "Borrador";
      await persistActa({ status: "Borrador", action: "ajustada" });
    } else {
      await persistActa();
    }
    showPopup({ title: "Acta guardada", message: Store.mode === "servidor" ? "Los cambios quedaron guardados." : "Los cambios quedaron guardados en este navegador.", detail: `ID ${currentCertificationId}` });
  } catch (error) {
    console.error(error);
    showPopup({ type: "error", title: "No se pudo guardar", message: "Revisa la conexión e intenta de nuevo." });
  }
}

async function submitForReview() {
  const previous = actaStatus();
  currentActa.status = "En revision";
  $("[name='estado_documento']").value = "En revision";
  if (!validateRequiredFields({ show: true, focus: false })) {
    const missing = collectMissingFields();
    currentActa.status = previous;
    $("[name='estado_documento']").value = previous;
    openSendModal(missing);
    return;
  }
  try {
    const record = await persistActa({ status: "En revision", action: "enviada" });
    await notify({ to: "revisores", type: "revision", acta: record, message: `${currentUser.label} envió ${record.release || record.id} a revisión` });
    renderSiteNav();
    showPopup({ title: "Enviada a revisión", message: "El aprobador y el administrador recibieron la notificación.", detail: "Te avisaremos cuando sea aprobada o rechazada." });
  } catch (error) {
    console.error(error);
    showPopup({ type: "error", title: "No se pudo enviar", message: "Revisa la conexión e intenta de nuevo." });
  }
}

async function approveActa() {
  const previous = actaStatus();
  $("[name='estado_documento']").value = "Aprobado";
  if (!validateRequiredFields({ show: true })) {
    $("[name='estado_documento']").value = previous;
    showPopup({ type: "error", title: "Faltan campos obligatorios", message: "Completa los campos obligatorios y el Aprobador QA para aprobar.", detail: "El primer campo pendiente quedó resaltado." });
    return;
  }
  // 2.10.0: el concepto que queda en el acta es el recomendado.
  $("#conceptoEmitido").value = $("#decision").textContent.trim();
  try {
    const record = await persistActa({ status: "Aprobado", action: "aprobada" });
    if (record.owner && record.owner.id !== currentUser.id) {
      await notify({ to: record.owner.id, type: "aprobada", acta: record, message: `Tu acta ${record.release || record.id} fue aprobada (${record.concept || record.recommended}). Ya puedes exportar el PDF.` });
    }
    showPopup({ title: "Acta aprobada", message: "Quedó aprobada y el PDF está habilitado.", detail: record.owner && record.owner.id !== currentUser.id ? `Se notificó a ${record.owner.label}.` : "" });
  } catch (error) {
    console.error(error);
    showPopup({ type: "error", title: "No se pudo aprobar", message: "Revisa la conexión e intenta de nuevo." });
  }
}

/** 2.13.0: emite la certificacion (estado Certificado) sin aprobacion. Exige los campos obligatorios. */
async function certifyActa() {
  const previous = actaStatus();
  $("[name='estado_documento']").value = "Aprobado";
  if (!validateRequiredFields({ show: true })) {
    $("[name='estado_documento']").value = previous;
    showPopup({ type: "error", title: "Faltan campos obligatorios", message: "Completa los campos obligatorios para emitir la certificación.", detail: "El primer campo pendiente quedó resaltado." });
    return;
  }
  $("#conceptoEmitido").value = $("#decision").textContent.trim();
  try {
    await persistActa({ status: "Aprobado", action: "certificada" });
    recalc();
    showPopup({
      title: "Certificación emitida",
      message: "El acta quedó en estado Certificado. Ya puedes generar el PDF oficial.",
      detail: "Una acta certificada ya no se edita."
    });
  } catch (error) {
    console.error(error);
    $("[name='estado_documento']").value = previous;
    showPopup({ type: "error", title: "No se pudo emitir", message: "Revisa la conexión e intenta de nuevo." });
  }
}

function openRejectDialog() {
  $("#rejectComment").value = annotationsText();
  $("#rejectError").textContent = "";
  $("#rejectModal").hidden = false;
  $("#rejectComment").focus();
}

async function confirmReject() {
  const comment = $("#rejectComment").value.trim();
  if (comment.length < 5) {
    $("#rejectError").textContent = "Escribe qué debe ajustar el analista.";
    if ($("#rejectModal").hidden) {
      showPopup({ type: "error", title: "Falta el comentario", message: "Escribe qué debe ajustar el analista para rechazar el acta." });
      $("#dpComment").focus();
    }
    return;
  }
  $("#rejectModal").hidden = true;
  try {
    annotations = {};
    const record = await persistActa({ status: "Rechazado", action: "rechazada", comment });
    if (record.owner && record.owner.id !== currentUser.id) {
      await notify({ to: record.owner.id, type: "rechazada", acta: record, message: `Tu acta ${record.release || record.id} fue rechazada`, comment });
    }
    showPopup({ title: "Acta rechazada", message: "Se devolvió al analista con tu comentario." });
  } catch (error) {
    console.error(error);
    showPopup({ type: "error", title: "No se pudo rechazar", message: "Revisa la conexión e intenta de nuevo." });
  }
}

/** Abre el acta de la URL (?acta=ID) o, si no hay, ofrece recuperar el autoguardado. */
async function openInitialActa() {
  const id = new URLSearchParams(window.location.search).get("acta");
  if (!id) {
    currentActa = newActaMeta();
    applyWorkflowState();
    offerAutosaveRecovery();
    return;
  }
  await storeReady;
  const record = await Store.getActa(id);
  if (!record) {
    currentActa = newActaMeta();
    applyWorkflowState();
    showPopup({ type: "error", title: "Acta no encontrada", message: "No existe o no está disponible en este modo." });
    return;
  }
  if (!canApprove() && record.owner && record.owner.id !== currentUser.id) {
    currentActa = newActaMeta();
    applyWorkflowState();
    showPopup({ type: "error", title: "Sin acceso", message: "Esta acta pertenece a otro analista." });
    return;
  }
  applyData(record.data);
  currentActa = { ...record };
  delete currentActa.data;
  currentCertificationId = record.id;
  applyRolePermissions();
  // Desde la bandeja (?pdf=1): abre directo la vista previa del PDF si el acta lo permite.
  if (new URLSearchParams(window.location.search).get("pdf") === "1" && canExportPdf()) openPdfPreview();
}

function resetFormState() {
  clearTimeout(autosaveTimer);
  $("#qaForm").reset();
  rebuildDynamicAreas({ requirements: 1, risks: 1 });
  currentCertificationId = `CERT-${Date.now().toString(36).toUpperCase()}`;
  clearRequiredState();
  recalc();
}

function preparePrint() {
  recalc();
  $$("textarea").forEach((item) => {
    item.style.height = "auto";
    item.style.height = `${Math.max(42, item.scrollHeight)}px`;
  });
}

function openPdfPreview() {
  if (!canExportPdf()) {
    showPopup({ type: "error", title: "PDF no disponible", message: "Ingresa para generar el PDF del acta." });
    return;
  }
  preparePrint();
  if (!ensureRequiredForExport()) return;
  const previewBody = $("#pdfPreviewBody");
  previewBody.innerHTML = "";
  previewBody.appendChild(makeExportClone());
  $("#pdfPreviewModal").hidden = false;
  $("#pdfIncludeHistory").closest(".pdf-option").hidden = !(currentActa?.history || []).length;
}

function closePdfPreview() {
  $("#pdfPreviewModal").hidden = true;
  $("#pdfPreviewBody").innerHTML = "";
}

async function confirmPdfExport() {
  closePdfPreview();
  if (!window.html2pdf) {
    setTimeout(() => window.print(), 80);
    return;
  }
  showPopup({
    type: "info",
    title: "Generando PDF",
    message: "Estamos ajustando el acta al formato A4.",
    loading: true,
    autoClose: 0
  });
  const stage = document.createElement("div");
  stage.className = "export-stage";
  const clone = makeExportClone();
  stage.appendChild(clone);
  document.body.appendChild(stage);
  document.body.classList.add("pdf-export");
  paginatePdf(clone);
  const options = {
    margin: [8, 12, 8, 12],
    filename: outputFileName("pdf"),
    image: { type: "jpeg", quality: 0.96 },
    html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff", width: 1040, windowWidth: 1040 },
    jsPDF: { unit: "mm", format: "a4", orientation: "landscape" },
    // La paginacion la hace paginatePdf(): html2pdf solo corta el lienzo en paginas iguales.
    pagebreak: { mode: [] }
  };
  let saved = false;
  let exportError = null;
  try {
    const blob = await html2pdf().set(options).from(clone).outputPdf("blob");
    downloadBlob(blob, options.filename);
    saved = true;
  } catch (error) {
    exportError = error;
    console.error(error);
  } finally {
    document.body.classList.remove("pdf-export");
    stage.remove();
  }
  if (saved) {
    registerCertification("PDF", options.filename);
    audit("Exportó PDF", currentCertificationId, options.filename, "actas");
    showPopup({
      type: "success",
      title: "PDF generado",
      message: "El documento quedó listo y la certificación se registró en estadísticas.",
      detail: `Descargado desde el navegador: ${options.filename}`
    });
  } else {
    showPopup({
      type: "error",
      title: "No se pudo generar el PDF",
      message: exportError ? "Ocurrio un problema al preparar el documento." : "Revisa los datos del formato y vuelve a intentarlo.",
      detail: "La certificación no se registró en estadísticas."
    });
  }
}

function clearForm() {
  if (formHasUserData() && !isLocked() && !confirm("¿Crear un acta nueva? Los cambios sin guardar de la actual se perderán.")) return;
  resetFormState();
  if (autosaveKey()) localStorage.removeItem(autosaveKey());
  currentActa = newActaMeta();
  history.replaceState(null, "", PAGES.acta);
  currentStep = "general";
  applyRolePermissions();
}

// Punto 7: la casilla escribe en un campo oculto para que se guarde con el acta.
$("#noAcceptedBugs").addEventListener("click", (event) => {
  $("[name='sin_bugs_aceptados']").value = event.target.checked ? "Si" : "";
});
document.addEventListener("input", recalc);
document.addEventListener("change", recalc);
["input", "change"].forEach((type) => document.addEventListener(type, (event) => {
  if (event.target.closest?.("#qaForm")) scheduleAutosave();
}));
["input", "click", "keydown"].forEach((type) => document.addEventListener(type, touchSession, { passive: true }));
setInterval(checkSessionTimeout, 60 * 1000);
window.addEventListener("beforeunload", autosaveNow);
document.addEventListener("click", (event) => {
  if (event.target.matches("[data-add-to-hu]")) {
    addRequirementToHu(event.target.closest("tr"));
    return;
  }
  if (event.target.matches("[data-remove-row]")) {
    const requirementRow = event.target.closest("#requirementsTable tbody tr");
    if (requirementRow && $$("tbody tr", $("#requirementsTable")).length <= 1) {
      showPopup({ type: "error", title: "No se puede eliminar", message: "El acta requiere mínimo un requisito." });
      return;
    }
    event.target.closest("tr").remove();
    recalc();
  }
});
// Punto 4: "+ Requisito" agrega un requisito a la ultima HU; "+ Nueva HU" abre una HU nueva.
$("#addRequirement").addEventListener("click", () => {
  const rows = $$("tbody tr", $("#requirementsTable"));
  const last = [...rows].reverse().find((row) => $("input[name^='req_hu_']", row)?.value.trim());
  if (last) { addRequirementToHu(last); return; }
  const added = addRequirement();
  markHuGroups();
  $("input[name^='req_hu_']", added).focus();
  recalc();
});
$("#addHu").addEventListener("click", () => {
  const added = addRequirement();
  markHuGroups();
  $("input[name^='req_hu_']", added).focus();
  recalc();
});
$("#addRisk").addEventListener("click", addRisk);
$("#btnPdf").addEventListener("click", openPdfPreview);
$("#btnCertify").addEventListener("click", certifyActa);
$("#btnPdfCta").addEventListener("click", openPdfPreview);
$("#btnConfirmPdf").addEventListener("click", confirmPdfExport);
$("#btnCancelPdf").addEventListener("click", closePdfPreview);
$("#pdfPreviewModal").addEventListener("click", (event) => {
  if (event.target.id === "pdfPreviewModal") closePdfPreview();
});
$("#btnSave").addEventListener("click", saveActa);
$("#btnApprove").addEventListener("click", approveActa);
$("#btnReject").addEventListener("click", openRejectDialog);
$("#btnConfirmReject").addEventListener("click", confirmReject);
$("#btnCancelReject").addEventListener("click", () => { $("#rejectModal").hidden = true; });
$("#btnClear").addEventListener("click", clearForm);
$("#feedbackClose").addEventListener("click", hidePopup);
$("#btnLogin").addEventListener("click", login);
$("#roleCards")?.addEventListener("click", (event) => {
  const card = event.target.closest(".role-card");
  if (!card) return;
  $("#loginUser").value = card.dataset.user;
  syncRoleCards();
  $("#loginError").textContent = "";
});
$("#roleCards")?.addEventListener("dblclick", (event) => {
  if (event.target.closest(".role-card")) login();
});
$("#loginUser").addEventListener("change", syncRoleCards);
$("#btnCloseSend").addEventListener("click", closeSendModal);
$("#stepNav").addEventListener("click", (event) => {
  const button = event.target.closest("[data-step]");
  if (button) showStep(button.dataset.step, { scroll: true });
});
$("#btnCorrect").addEventListener("click", () => {
  correcting = !correcting;
  applyReviewMode();
});
$("#qaForm").addEventListener("click", (event) => {
  const button = event.target.closest(".annotate-btn");
  if (!button) return;
  const key = `open:${button.dataset.section}`;
  if (annotations[key]) {
    delete annotations[key];
    $(`#${button.dataset.section} .annotation`)?.remove();
  } else {
    annotations[key] = true;
  }
  renderAnnotationButtons(inReviewMode());
});
$("#qaForm").addEventListener("input", (event) => {
  const area = event.target.closest("[data-annotation]");
  if (!area) return;
  event.stopPropagation();
  annotations[area.dataset.annotation] = area.value;
  $(`#${area.dataset.annotation} .annotate-btn`).textContent = area.value.trim() ? "Anotación ✓" : "Anotar";
  $("#dpComment").value = annotationsText();
}, true);
$(".dp-choice").addEventListener("click", (event) => {
  const button = event.target.closest("[data-decision]");
  if (!button) return;
  decisionChoice = button.dataset.decision;
  if (decisionChoice === "reject" && !$("#dpComment").value.trim()) $("#dpComment").value = annotationsText();
  syncDecisionPanel();
});
$("#dpCoord").addEventListener("input", (event) => setDecisionField("aprobador_coordinador", event.target.value));
$("#dpJust").addEventListener("input", (event) => setDecisionField("justificacion", event.target.value));
$("#dpConfirm").addEventListener("click", confirmDecision);
$("#pdfIncludeHistory").addEventListener("change", () => {
  if ($("#pdfPreviewModal").hidden) return;
  $("#pdfPreviewBody").innerHTML = "";
  $("#pdfPreviewBody").appendChild(makeExportClone());
});
$("#sendModal").addEventListener("click", (event) => {
  if (event.target.id === "sendModal") closeSendModal();
});
// Ventanas (pendientes, rechazo y vista previa del PDF): al abrir, el foco entra a la ventana;
// Escape la cierra y, al cerrarse, el foco vuelve al botón que la abrió (si nadie lo movió a otro campo).
const MODAL_CLOSE = {
  sendModal: () => closeSendModal(),
  rejectModal: () => { $("#rejectModal").hidden = true; },
  pdfPreviewModal: () => closePdfPreview()
};
const modalOpeners = new Map();
let lastFocusOutsideModal = null;
document.addEventListener("focusin", (event) => {
  if (!event.target.closest?.(".modal-backdrop")) lastFocusOutsideModal = event.target;
});
const modalObserver = new MutationObserver((mutations) => {
  mutations.forEach(({ target: modal }) => {
    if (!modal.hidden) {
      modalOpeners.set(modal.id, lastFocusOutsideModal);
      if (!modal.contains(document.activeElement)) {
        $$("button, input, select, textarea, a[href]", modal).find((el) => el.offsetParent !== null && !el.disabled)?.focus();
      }
      return;
    }
    const opener = modalOpeners.get(modal.id);
    modalOpeners.delete(modal.id);
    const focusLost = document.activeElement === document.body || modal.contains(document.activeElement);
    if (focusLost && opener?.isConnected && opener.offsetParent !== null) opener.focus();
  });
});
Object.keys(MODAL_CLOSE).forEach((id) => {
  const modal = document.getElementById(id);
  if (modal) modalObserver.observe(modal, { attributes: true, attributeFilter: ["hidden"] });
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const open = Object.keys(MODAL_CLOSE).find((id) => !document.getElementById(id)?.hidden);
  if (open) MODAL_CLOSE[open]();
});
$("#loginUser").addEventListener("keydown", (event) => {
  if (event.key === "Enter") login();
});
window.addEventListener("beforeprint", preparePrint);

rebuildDynamicAreas({ requirements: 1, risks: 1 });
buildSectionNav();
fillCatalogLists();
$("[name='especialista_qa']").addEventListener("input", updateAnalystsList);
// Punto 4: al salir del campo HU se reagrupan los requisitos.
$("#requirementsTable").addEventListener("change", (event) => {
  if (event.target.matches("input[name^='req_hu_']")) groupRequirementsByHu();
});
$("#requirementsTable").addEventListener("input", (event) => {
  if (event.target.matches("input[name^='req_hu_']")) markHuGroups();
});
// Punto 2 y demas textos largos: al pegar se compacta el texto y el campo crece con su contenido.
$("#qaForm").addEventListener("paste", (event) => {
  const area = event.target.closest?.("textarea");
  if (!area || area.readOnly || area.disabled) return;
  const text = event.clipboardData?.getData("text/plain");
  if (!text) return;
  event.preventDefault();
  const compact = compactText(text);
  const start = area.selectionStart ?? area.value.length;
  const end = area.selectionEnd ?? area.value.length;
  area.value = `${area.value.slice(0, start)}${compact}${area.value.slice(end)}`;
  area.selectionStart = area.selectionEnd = start + compact.length;
  area.dispatchEvent(new Event("input", { bubbles: true }));
});
$("#qaForm").addEventListener("input", (event) => {
  if (event.target.matches?.("textarea")) autoSizeTextarea(event.target);
});
recalc();
restoreSession();
initSiteNav({ page: "actas", onLogout: logout });
// En modo servidor, usuarios, parametros y catalogos llegan del backend: se refresca lo que dependa de ellos.
storeReady.then(() => {
  fillLoginUsers();
  fillCatalogLists();
  if (currentUser) recalc();
});
