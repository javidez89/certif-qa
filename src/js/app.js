"use strict";
const storageKey = "gerencia-tecnologia-certificacion-software-v12";
const statusOptionsByRole = {
  administrador: ["Borrador", "En revision", "Aprobado", "Cerrado"],
  analista: ["Borrador", "En revision"],
  coordinador: ["Borrador", "En revision", "Aprobado", "Cerrado"]
};
const autosaveKeyPrefix = "gerencia-tecnologia-certificacion-autoguardado-v15";
let rowSeq = 0;
let cycleSeq = 0;
let currentUser = null;
let directoryHandle = null;
let currentCertificationId = `CERT-${Date.now().toString(36).toUpperCase()}`;
let folderFileSummary = { excel: 0, pdf: 0, total: 0 };
let lastSessionTouch = 0;
let autosaveTimer = null;

function canApprove() {
  return ["administrador", "coordinador"].includes(currentUser?.role);
}

function canViewStats() {
  return roleCanViewStats(currentUser?.role);
}


function rebuildStatusOptions() {
  const control = $("[name='estado_documento']");
  if (!control || !currentUser) return;
  const current = control.value;
  const allowed = statusOptionsByRole[currentUser.role] || statusOptionsByRole.analista;
  control.innerHTML = allowed.map((item) => `<option>${item}</option>`).join("");
  control.value = allowed.includes(current) ? current : allowed[0];
}

function setApprovalControls(enabled) {
  [
    "concepto_emitido",
    "justificacion",
    "aprobador_coordinador",
    "aprobador_especialista",
    "aprobador_analista_calidad",
    "aprobador_po_lider"
  ].forEach((name) => {
    const control = $(`[name="${name}"]`);
    if (control) control.disabled = !enabled;
  });
}

function applyRolePermissions() {
  if (!currentUser) return;
  document.body.dataset.role = currentUser.role;
  $("#roleBadge").textContent = currentUser.label;
  $("#btnStats").hidden = !canViewStats();
  $("#btnFolder").hidden = !canViewStats();
  $("#btnLoadFolderExcels").hidden = !canViewStats();
  const analystOnly = currentUser.role === "analista";
  ["btnImportExcel", "btnSave", "btnLoad", "btnClear"].forEach((id) => {
    const control = $(`#${id}`);
    if (control) control.hidden = analystOnly;
  });
  rebuildStatusOptions();

  const approving = canApprove();
  setApprovalControls(approving);

  if (currentUser.role === "analista") {
    $("#permissionSummary").textContent = "Puede diligenciar el formato, dejarlo en Borrador o En revision, y exportar PDF/Excel para entrega.";
  } else if (currentUser.role === "coordinador") {
    $("#permissionSummary").textContent = "Puede crear, editar, aprobar, cerrar, exportar y consultar estadisticas locales.";
  } else {
    $("#permissionSummary").textContent = "Puede diligenciar, aprobar, exportar y consultar estadisticas.";
  }
  $$("#qaForm input, #qaForm textarea, #qaForm select").forEach((control) => {
    control.disabled = false;
  });
  setApprovalControls(approving);
  recalc();
}

function fillLoginUsers() {
  $("#loginUser").innerHTML = users.map((user) => `<option value="${user.id}">${user.label}</option>`).join("");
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
      title: "Sesion expirada",
      message: "La sesion se cerro por 30 minutos de inactividad.",
      detail: "Tu trabajo quedo autoguardado; al ingresar podras recuperarlo.",
      autoClose: 0
    });
  }
}

function login() {
  const selectedUser = users.find((user) => user.id === $("#loginUser").value);
  if (!selectedUser) {
    $("#loginError").textContent = "Selecciona un usuario.";
    return;
  }
  currentUser = { id: selectedUser.id, label: selectedUser.label, role: selectedUser.role };
  writeSession();
  $("#authScreen").hidden = true;
  $("#loginError").textContent = "";
  applyRolePermissions();
  renderSiteNav();
  const next = safeNextPage(new URLSearchParams(window.location.search).get("next"));
  if (next && next !== PAGES.acta) {
    window.location.href = next;
    return;
  }
  offerAutosaveRecovery();
}

function logout() {
  autosaveNow();
  resetFormState();
  sessionStorage.removeItem(sessionStorageKey);
  currentUser = null;
  $("#authScreen").hidden = false;
  $("#roleBadge").textContent = "Sin sesion";
  $("#permissionSummary").textContent = "Ingresa para habilitar el formato.";
  renderSiteNav();
  $("#loginUser").focus();
}

function restoreSession() {
  fillLoginUsers();
  const raw = sessionStorage.getItem(sessionStorageKey);
  if (!raw) {
    $("#authScreen").hidden = false;
    return;
  }
  try {
    const session = JSON.parse(raw);
    const user = users.find((item) => item.id === session.id);
    if (!user) throw new Error("Sesion invalida");
    if (Date.now() - Number(session.lastActivity || 0) > SESSION_TIMEOUT_MS) throw new Error("Sesion expirada");
    currentUser = { id: user.id, label: user.label, role: user.role };
    writeSession();
    $("#authScreen").hidden = true;
    applyRolePermissions();
    offerAutosaveRecovery();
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

function select(name, values, attrs = "") {
  return `<select name="${name}" ${attrs}><option value=""></option>${values.map((value) => `<option>${value}</option>`).join("")}</select>`;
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

function validateRequiredFields({ show = false } = {}) {
  clearRequiredState();
  const missing = [];
  const requireControl = (control, message = "Campo obligatorio") => {
    if (!control || String(control.value || "").trim()) return;
    missing.push(control);
    if (show) markRequired(control, message);
  };
  $$("[data-required='true']").forEach((control) => requireControl(control));

  $$(".cycle-card").slice(0, 2).forEach((card, index) => {
    const id = card.dataset.cycle;
    [
      `cycle_name_${id}`,
      `cycle_start_${id}`,
      `cycle_end_${id}`,
      `cycle_build_${id}`,
      `cycle_planned_${id}`,
      `cycle_executed_${id}`,
      `cycle_passed_${id}`
    ].forEach((name) => requireControl($(`[name="${name}"]`), `Ciclo ${index + 1} obligatorio`));
  });

  const firstRequirement = $("#requirementsTable tbody tr");
  if (firstRequirement) {
    [
      $("input[name^='req_id_']", firstRequirement),
      $("textarea[name^='req_desc_']", firstRequirement),
      $("select[name^='req_priority_']", firstRequirement),
      $("input[name^='req_cases_']", firstRequirement),
      $("input[name^='req_executed_']", firstRequirement)
    ].forEach((control) => requireControl(control, "Historia obligatoria"));
  }

  $$("#testTypesTable tbody tr").slice(0, 3).forEach((row) => {
    requireControl($("select[name^='test_done_']", row), "Tipo de prueba obligatorio");
  });

  // Un acta Aprobada o Cerrada exige concepto emitido, aprobador y justificacion si se aparta del recomendado.
  const documentStatus = $("[name='estado_documento']")?.value || "";
  if (["Aprobado", "Cerrado"].includes(documentStatus)) {
    const concept = $("#conceptoEmitido");
    requireControl(concept, "Concepto emitido obligatorio para aprobar");
    const coordinator = $("[name='aprobador_coordinador']");
    const specialist = $("[name='aprobador_especialista']");
    if (coordinator && specialist && !coordinator.value.trim() && !specialist.value.trim()) {
      missing.push(coordinator);
      if (show) {
        markRequired(coordinator, "Se requiere coordinador o especialista aprobador");
        markRequired(specialist, "Se requiere coordinador o especialista aprobador");
      }
    }
    if (concept?.value && concept.value !== $("#decision").textContent.trim()) {
      requireControl($("[name='justificacion']"), "Justifica por que el concepto emitido difiere del recomendado");
    }
  }

  if (show && missing.length) {
    missing[0].scrollIntoView({ behavior: "smooth", block: "center" });
    missing[0].focus({ preventScroll: true });
  }
  return missing.length === 0;
}

function ensureRequiredForExport() {
  const valid = validateRequiredFields({ show: true });
  if (!valid) {
    showPopup({
      type: "error",
      title: "Faltan campos obligatorios",
      message: "Completa los campos marcados antes de generar el documento.",
      detail: "El primer campo pendiente quedo resaltado en el formato."
    });
  }
  return valid;
}

function addCycle(data = {}) {
  if ($$(".cycle-card").length >= 3) return;
  const id = cycleSeq++;
  const number = $$(".cycle-card").length + 1;
  $("#cycles").insertAdjacentHTML("beforeend", `
    <div class="cycle-card" data-cycle="${id}">
      <div class="cycle-top">
        <strong>Ciclo ${number}</strong>
        <button type="button" class="icon-btn no-print" title="Eliminar ciclo" data-remove-cycle>X</button>
      </div>
      <div class="grid">
        <div class="field"><label>Nombre del ciclo</label>${input(`cycle_name_${id}`, "text", `value="${data.name || `Ciclo ${number}`}"`)}</div>
        <div class="field"><label>Fecha inicio</label>${input(`cycle_start_${id}`, "date")}</div>
        <div class="field"><label>Fecha fin</label>${input(`cycle_end_${id}`, "date")}</div>
        <div class="field"><label>Build probado</label>${input(`cycle_build_${id}`)}</div>
      </div>
      <div class="table-wrap">
        <table class="compact-table">
          <thead>
            <tr>
              <th>Planeados</th>
              <th>Ejecutados</th>
              <th>Aprobados</th>
              <th>Fallidos</th>
              <th>Bloqueados</th>
              <th>Bugs</th>
              <th>Ejecucion</th>
              <th>Exito</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>${input(`cycle_planned_${id}`, "number", "min=\"0\"")}</td>
              <td>${input(`cycle_executed_${id}`, "number", "min=\"0\"")}</td>
              <td>${input(`cycle_passed_${id}`, "number", "min=\"0\"")}</td>
              <td>${input(`cycle_failed_${id}`, "number", "min=\"0\"")}</td>
              <td>${input(`cycle_blocked_${id}`, "number", "min=\"0\"")}</td>
              <td>${input(`cycle_bugs_${id}`, "number", "min=\"0\"")}</td>
              <td><input class="readonly" name="cycle_execution_${id}" readonly value="0.0%"></td>
              <td><input class="readonly" name="cycle_success_${id}" readonly value="0.0%"></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="field"><label>Observaciones del ciclo</label>${textarea(`cycle_notes_${id}`)}</div>
    </div>
  `);
  const card = $(`[data-cycle="${id}"]`);
  card.addEventListener("click", (event) => {
    if (event.target.matches("[data-remove-cycle]")) {
      if ($$(".cycle-card").length <= 2) {
        showPopup({ type: "error", title: "No se puede eliminar", message: "El formato requiere minimo dos ciclos de prueba." });
        return;
      }
      card.remove();
      renumberCycles();
      recalc();
    }
  });
  renumberCycles();
  recalc();
}

function renumberCycles() {
  $$(".cycle-card").forEach((card, index) => {
    $("strong", card).textContent = `Ciclo ${index + 1}`;
  });
}

function addRequirement() {
  const id = rowSeq++;
  $("#requirementsTable tbody").insertAdjacentHTML("beforeend", `
    <tr>
      <td>${input(`req_id_${id}`)}</td>
      <td>${textarea(`req_desc_${id}`)}</td>
      <td>${select(`req_priority_${id}`, ["Alta", "Media", "Baja"])}</td>
      <td>${input(`req_cases_${id}`, "number", "min=\"0\"")}</td>
      <td>${input(`req_executed_${id}`, "number", "min=\"0\"")}</td>
      <td><input class="readonly" name="req_coverage_${id}" readonly value="0.0%"></td>
      <td class="row-actions no-print"><button type="button" class="icon-btn" title="Eliminar requisito" data-remove-row>X</button></td>
    </tr>
  `);
}

function buildDefects() {
  $("#defectsTable tbody").innerHTML = severity.map((level, index) => `
    <tr data-severity="${level}">
      <td><strong>${level}</strong></td>
      <td>${input(`def_found_${index}`, "number", "min=\"0\"")}</td>
      <td>${input(`def_closed_${index}`, "number", "min=\"0\"")}</td>
      <td>${input(`def_reopened_${index}`, "number", "min=\"0\"")}</td>
      <td><input class="readonly" name="def_open_${index}" readonly value="0"></td>
      <td>${input(`def_accepted_${index}`, "number", "min=\"0\"")}</td>
      <td>${input(`def_obs_${index}`)}</td>
    </tr>
  `).join("");
}

function buildTestTypes() {
  const types = [
    "Funcional",
    "Integracion",
    "Regresion",
    "End-to-end",
    "UAT / Aceptacion",
    "Rendimiento",
    "Seguridad",
    "Compatibilidad",
    "Datos / Reconciliacion",
    "Automatizacion"
  ];
  $("#testTypesTable tbody").innerHTML = types.map((type, index) => `
    <tr>
      <td>${type}</td>
      <td>${select(`test_done_${index}`, ["Si", "No", "No aplica"])}</td>
      <td>${input(`test_result_${index}`)}</td>
      <td>${input(`test_obs_${index}`)}</td>
    </tr>
  `).join("");
}

function addRisk() {
  const id = rowSeq++;
  $("#risksTable tbody").insertAdjacentHTML("beforeend", `
    <tr>
      <td>${input(`risk_id_${id}`)}</td>
      <td>${select(`risk_cycle_${id}`, ["Ciclo 1", "Ciclo 2", "Ciclo 3"])}</td>
      <td>${select(`risk_severity_${id}`, ["Critica", "Alta", "Media", "Baja"])}</td>
      <td>${textarea(`risk_desc_${id}`)}</td>
      <td>${select(`risk_impact_${id}`, ["Alto", "Medio", "Bajo"])}</td>
      <td>${select(`risk_prob_${id}`, ["Alta", "Media", "Baja"])}</td>
      <td>${textarea(`risk_mitigation_${id}`)}</td>
      <td>${input(`risk_owner_${id}`)}</td>
      <td>${input(`risk_approver_${id}`)}</td>
      <td>${input(`risk_due_${id}`, "date")}</td>
      <td class="row-actions no-print"><button type="button" class="icon-btn" title="Eliminar riesgo" data-remove-row>X</button></td>
    </tr>
  `);
}

function buildEvidence() {
  const artifacts = [
    "Planeacion y diseno",
    "Ejecucion de pruebas",
    "Certificacion y evidencias",
    "Documentacion y testware",
    "Reporte de defectos Jira",
    "Aprobacion UAT"
  ];
  $("#evidenceTable tbody").innerHTML = artifacts.map((artifact, index) => `
    <tr>
      <td>${artifact}</td>
      <td>${input(`ev_jira_name_${index}`)}</td>
      <td>${input(`ev_url_${index}`, "url")}</td>
      <td>${select(`ev_status_${index}`, ["Completado", "En ejecucion", "Pendiente", "No aplica"])}</td>
      <td>${input(`ev_owner_${index}`)}</td>
      <td>${input(`ev_date_${index}`, "date")}</td>
      <td>${input(`ev_obs_${index}`)}</td>
    </tr>
  `).join("");
}

function hasUserValue(control) {
  const value = String(control.value || "").trim();
  if (!value) return false;
  if (control.classList.contains("readonly")) return false;
  if (control.type === "number" && Number(value) === 0) return false;
  return true;
}

function rowHasUserData(row) {
  return $$("input, textarea, select", row).some(hasUserValue);
}

function cycleHasUserData(card) {
  return $$("input, textarea, select", card).some((control) => {
    if (/^cycle_name_/.test(control.name || "")) return false;
    return hasUserValue(control);
  });
}

function fieldRows(sectionId) {
  return $$(".field", document.getElementById(sectionId)).map((field) => {
    const label = $("label", field)?.innerText.trim() || "";
    const control = $("input, textarea, select", field);
    return [label, control?.value || ""];
  }).filter((row) => row[1] !== "");
}

function tableRows(tableId) {
  const table = document.getElementById(tableId);
  const headers = $$("thead th", table).map((th) => th.innerText.trim()).filter(Boolean);
  const rows = $$("tbody tr", table).map((tr) => {
    const values = $$("td", tr).map((td) => {
      if (td.classList.contains("row-actions")) return null;
      const control = $("input, textarea, select", td);
      return control ? control.value : td.innerText.trim();
    }).filter((value) => value !== null);
    return values;
  }).filter((_, index) => rowHasUserData($$("tbody tr", table)[index]));
  return [headers, ...rows];
}

function cycleRows() {
  const rows = [["Ciclo", "Nombre", "Fecha inicio", "Fecha fin", "Build probado", "Planeados", "Ejecutados", "Aprobados", "Fallidos", "Bloqueados", "Bugs", "Ejecucion", "Exito", "Observaciones"]];
  $$(".cycle-card").forEach((card, index) => {
    const id = card.dataset.cycle;
    const row = [
      `Ciclo ${index + 1}`,
      $(`[name="cycle_name_${id}"]`)?.value || "",
      $(`[name="cycle_start_${id}"]`)?.value || "",
      $(`[name="cycle_end_${id}"]`)?.value || "",
      $(`[name="cycle_build_${id}"]`)?.value || "",
      numberValue(`cycle_planned_${id}`),
      numberValue(`cycle_executed_${id}`),
      numberValue(`cycle_passed_${id}`),
      numberValue(`cycle_failed_${id}`),
      numberValue(`cycle_blocked_${id}`),
      numberValue(`cycle_bugs_${id}`),
      $(`[name="cycle_execution_${id}"]`)?.value || "",
      $(`[name="cycle_success_${id}"]`)?.value || "",
      $(`[name="cycle_notes_${id}"]`)?.value || ""
    ];
    if (row.some((value, valueIndex) => valueIndex > 1 && String(value || "").trim() !== "" && value !== 0 && value !== "0.0%")) rows.push(row);
  });
  return rows;
}

function isUrl(value) {
  return /^https?:\/\//i.test(String(value || "").trim());
}

// cloneNode no copia la opcion seleccionada de un <select>; se guarda el valor antes de clonar.
function stampSelectValues() {
  $$("#qaForm select").forEach((control) => control.setAttribute("data-export-value", control.value));
}

function exportValue(field) {
  return field.tagName === "SELECT" ? (field.getAttribute("data-export-value") ?? field.value) : field.value;
}

function makeExportClone() {
  recalc();
  preparePrint();
  stampSelectValues();
  const clone = $("#qaForm").cloneNode(true);
  clone.classList.add("pdf-document");
  $$(".no-print, button", clone).forEach((node) => node.remove());
  $$(".cycle-card", clone).forEach((card) => {
    card.dataset.exportKeep = cycleHasUserData(card) ? "true" : "false";
  });
  $$("tbody tr", clone).forEach((row) => {
    row.dataset.exportKeep = rowHasUserData(row) ? "true" : "false";
  });
  $$("input, textarea, select", clone).forEach((field) => {
    const rawValue = exportValue(field);
    const value = String(rawValue || "").trim();
    const replacement = isUrl(value) ? document.createElement("a") : document.createElement("span");
    replacement.className = `pdf-value ${isUrl(value) ? "url" : ""}`;
    replacement.textContent = value;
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
  $$(".cycle-card", clone).forEach((card) => {
    if (card.dataset.exportKeep !== "true") card.remove();
  });
  $$("tbody tr", clone).forEach((row) => {
    if (row.dataset.exportKeep !== "true") row.remove();
  });
  $$("section", clone).forEach((section) => {
    const hasField = $$(".field", section).length > 0;
    const hasRows = $$("tbody tr", section).length > 0;
    const hasCriterion = $$(".criterion", section).length > 0;
    if (!hasField && !hasRows && !hasCriterion) section.remove();
  });
  return clone;
}

function addRows(target, sectionTitle, rows) {
  if (!rows.length || (rows.length === 1 && rows[0].every((value) => !String(value || "").trim()))) return;
  target.push([sectionTitle]);
  rows.forEach((row) => target.push(row));
  target.push([]);
}

function fieldGridRows(sectionId) {
  const fields = fieldRows(sectionId);
  if (!fields.length) return [];
  const rows = [["Campo", "Valor", "Campo", "Valor"]];
  for (let index = 0; index < fields.length; index += 2) {
    const left = fields[index] || ["", ""];
    const right = fields[index + 1] || ["", ""];
    rows.push([left[0], left[1], right[0], right[1]]);
  }
  return rows;
}

function addSectionRows(target, sectionTitle, rows) {
  if (!rows.length || rows.every((row) => row.every((value) => !String(value || "").trim()))) return;
  target.push([]);
  target.push([sectionTitle]);
  rows.forEach((row) => target.push(row));
}

function addDashboardRows(target) {
  target.push(["Certificacion de software - Gerencia de Tecnologia", "", "", ""]);
  target.push(["Concepto recomendado", $("#decision").textContent, "Concepto emitido", $("#conceptoEmitido").value]);
  target.push(["Motivo del concepto", $("#decisionReason").textContent, "", ""]);
  target.push(["Ejecucion total", $("#kpiExecution").textContent, "Exito total", $("#kpiSuccess").textContent]);
  target.push(["Cobertura pruebas", $("#kpiTestCoverage").textContent, "Cobertura requisitos", $("#kpiCoverage").textContent]);
  target.push(["Bugs criticos abiertos", $("#kpiCritical").textContent, "Ciclos cerrados", $("#kpiCycles").textContent]);
  target.push(["ID certificacion", currentCertificationId, "Version herramienta", APP_VERSION]);
}

function addFooterRows(target) {
  target.push([]);
  target.push([`Version ${APP_VERSION} - Desarrollado por Javier Chilatra, especialista en control de calidad.`, "", "", ""]);
}

function riskSectionRows() {
  const rows = [];
  const fields = fieldGridRows("riesgos");
  const table = tableRows("risksTable");
  if (fields.length) rows.push(...fields);
  if (fields.length && table.length > 1) rows.push([]);
  if (table.length > 1) rows.push(...table);
  return rows;
}

const excelSectionTitles = [
  "1. Informacion general",
  "2. Objetivo, alcance y configuracion",
  "3. Ciclos de prueba",
  "4. Historias, requisitos y trazabilidad",
  "5. Tipos de prueba ejecutados",
  "6. Gestion de defectos",
  "7. Defectos aceptados y riesgo residual",
  "8. Evidencias y subtareas Jira",
  "9. Criterios de salida y aprobaciones"
];

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function setControlValue(control, value) {
  if (!control) return;
  const cleanValue = String(value ?? "").trim();
  if (control.tagName === "SELECT") {
    const option = [...control.options].find((item) => normalizeText(item.value || item.textContent) === normalizeText(cleanValue));
    control.value = option ? option.value : "";
    return;
  }
  control.value = cleanValue;
}

function setByName(name, value) {
  setControlValue($(`[name="${CSS.escape(name)}"]`), value);
}

function findSectionRows(rows, title) {
  const normalizedTitles = excelSectionTitles.map(normalizeText);
  const start = rows.findIndex((row) => normalizeText(row[0]) === normalizeText(title));
  if (start < 0) return [];
  const section = [];
  for (let index = start + 1; index < rows.length; index += 1) {
    if (normalizedTitles.includes(normalizeText(rows[index][0]))) break;
    if (rows[index].some((cell) => String(cell || "").trim())) section.push(rows[index]);
  }
  return section;
}

function rowsWithoutHeader(rows) {
  return rows.filter((row, index) => index > 0 && row.some((cell) => String(cell || "").trim()));
}

function tableDataFromSection(rows, headerLabel) {
  const headerIndex = rows.findIndex((row) => normalizeText(row[0]) === normalizeText(headerLabel));
  if (headerIndex < 0) return [];
  return rows.slice(headerIndex + 1).filter((row) => row.some((cell) => String(cell || "").trim()));
}

function applyFieldRows(rows, mapping) {
  rows.forEach((row) => {
    [[row[0], row[1]], [row[2], row[3]]].forEach(([label, value]) => {
      const key = normalizeText(label);
      if (!key || key === "campo") return;
      const target = Object.entries(mapping).find(([mapLabel]) => normalizeText(mapLabel) === key)?.[1];
      if (target) setByName(target, value);
    });
  });
}

function rebuildDynamicAreas({ cycles = 2, requirements = 5, risks = 2 } = {}) {
  $("#cycles").innerHTML = "";
  $("#requirementsTable tbody").innerHTML = "";
  $("#risksTable tbody").innerHTML = "";
  cycleSeq = 0;
  rowSeq = 0;
  for (let index = 0; index < Math.max(2, cycles); index += 1) addCycle();
  for (let index = 0; index < Math.max(1, requirements); index += 1) addRequirement();
  for (let index = 0; index < Math.max(2, risks); index += 1) addRisk();
  buildDefects();
  buildTestTypes();
  buildEvidence();
}

function fillTableByStaticFirstColumn(tableId, rows, fillers) {
  rowsWithoutHeader(rows).forEach((row) => {
    const label = normalizeText(row[0]);
    const tableRow = $$(`#${tableId} tbody tr`).find((item) => normalizeText($$("td", item)[0]?.innerText) === label);
    if (tableRow) fillers(tableRow, row);
  });
}

function importExcelRows(rows) {
  const generalMap = {
    "Fecha de certificacion": "fecha_certificacion",
    "Estado del documento": "estado_documento",
    "Especialista responsable": "especialista_qa",
    "Analistas de prueba": "analistas_prueba",
    "Equipo agil / Producto": "equipo_producto",
    "Release / Version produccion": "release",
    "Build / Commit certificado": "build",
    "Ambiente de pruebas": "ambiente",
    "Version Front probada": "version_front",
    "Version Back probada": "version_back"
  };
  const alcanceMap = {
    "Objetivo de las pruebas": "objetivo",
    "Alcance funcional y escenarios": "alcance",
    "Canales / componentes": "componentes",
    "Dispositivos / navegadores / terminales": "dispositivos",
    "Insumos y datos de prueba": "insumos"
  };
  const riesgoMap = {
    "Link filtro de bugs Jira": "bugs_filter_url"
  };
  const conceptoMap = {
    "Justificacion y observaciones": "justificacion",
    "Coordinador responsable": "aprobador_coordinador",
    "Especialista de calidad": "aprobador_especialista",
    "Analista de calidad": "aprobador_analista_calidad",
    "Product Owner / Lider tecnico": "aprobador_po_lider"
  };

  const cycleData = rowsWithoutHeader(findSectionRows(rows, "3. Ciclos de prueba"));
  const requirementData = rowsWithoutHeader(findSectionRows(rows, "4. Historias, requisitos y trazabilidad"));
  const riskSection = findSectionRows(rows, "7. Defectos aceptados y riesgo residual");
  const riskData = tableDataFromSection(riskSection, "Bug / Riesgo");
  $("#qaForm").reset();
  rebuildDynamicAreas({
    cycles: cycleData.length || 2,
    requirements: requirementData.length || 5,
    risks: riskData.length || 2
  });
  const idRow = rows.find((row) => normalizeText(row[0]) === "id certificacion");
  if (idRow && String(idRow[1] || "").trim()) currentCertificationId = String(idRow[1]).trim();
  const conceptRow = rows.find((row) => normalizeText(row[2]) === "concepto emitido");
  if (conceptRow) setControlValue($("#conceptoEmitido"), conceptRow[3]);

  applyFieldRows(findSectionRows(rows, "1. Informacion general"), generalMap);
  applyFieldRows(findSectionRows(rows, "2. Objetivo, alcance y configuracion"), alcanceMap);
  applyFieldRows(riskSection, riesgoMap);
  applyFieldRows(findSectionRows(rows, "9. Criterios de salida y aprobaciones"), conceptoMap);

  cycleData.forEach((row, index) => {
    const card = $$(".cycle-card")[index];
    if (!card) return;
    const id = card.dataset.cycle;
    setByName(`cycle_name_${id}`, row[1]);
    setByName(`cycle_start_${id}`, row[2]);
    setByName(`cycle_end_${id}`, row[3]);
    setByName(`cycle_build_${id}`, row[4]);
    setByName(`cycle_planned_${id}`, row[5]);
    setByName(`cycle_executed_${id}`, row[6]);
    setByName(`cycle_passed_${id}`, row[7]);
    setByName(`cycle_failed_${id}`, row[8]);
    setByName(`cycle_blocked_${id}`, row[9]);
    setByName(`cycle_bugs_${id}`, row[10]);
    setByName(`cycle_notes_${id}`, row[13]);
  });

  requirementData.forEach((row, index) => {
    const tableRow = $$("#requirementsTable tbody tr")[index];
    if (!tableRow) return;
    setControlValue($("input[name^='req_id_']", tableRow), row[0]);
    setControlValue($("textarea[name^='req_desc_']", tableRow), row[1]);
    setControlValue($("select[name^='req_priority_']", tableRow), row[2]);
    setControlValue($("input[name^='req_cases_']", tableRow), row[3]);
    setControlValue($("input[name^='req_executed_']", tableRow), row[4]);
  });

  fillTableByStaticFirstColumn("testTypesTable", findSectionRows(rows, "5. Tipos de prueba ejecutados"), (tableRow, row) => {
    setControlValue($("select[name^='test_done_']", tableRow), row[1]);
    setControlValue($("input[name^='test_result_']", tableRow), row[2]);
    setControlValue($("input[name^='test_obs_']", tableRow), row[3]);
  });

  fillTableByStaticFirstColumn("defectsTable", findSectionRows(rows, "6. Gestion de defectos"), (tableRow, row) => {
    setControlValue($("input[name^='def_found_']", tableRow), row[1]);
    setControlValue($("input[name^='def_closed_']", tableRow), row[2]);
    setControlValue($("input[name^='def_reopened_']", tableRow), row[3]);
    setControlValue($("input[name^='def_accepted_']", tableRow), row[5]);
    setControlValue($("input[name^='def_obs_']", tableRow), row[6]);
  });

  riskData.forEach((row, index) => {
    const tableRow = $$("#risksTable tbody tr")[index];
    if (!tableRow) return;
    setControlValue($("input[name^='risk_id_']", tableRow), row[0]);
    setControlValue($("select[name^='risk_cycle_']", tableRow), row[1]);
    setControlValue($("select[name^='risk_severity_']", tableRow), row[2]);
    setControlValue($("textarea[name^='risk_desc_']", tableRow), row[3]);
    setControlValue($("select[name^='risk_impact_']", tableRow), row[4]);
    setControlValue($("select[name^='risk_prob_']", tableRow), row[5]);
    setControlValue($("textarea[name^='risk_mitigation_']", tableRow), row[6]);
    setControlValue($("input[name^='risk_owner_']", tableRow), row[7]);
    setControlValue($("input[name^='risk_approver_']", tableRow), row[8]);
    setControlValue($("input[name^='risk_due_']", tableRow), row[9]);
  });

  fillTableByStaticFirstColumn("evidenceTable", findSectionRows(rows, "8. Evidencias y subtareas Jira"), (tableRow, row) => {
    setControlValue($("input[name^='ev_jira_name_']", tableRow), row[1]);
    setControlValue($("input[name^='ev_url_']", tableRow), row[2]);
    setControlValue($("select[name^='ev_status_']", tableRow), row[3]);
    setControlValue($("input[name^='ev_owner_']", tableRow), row[4]);
    setControlValue($("input[name^='ev_date_']", tableRow), row[5]);
    setControlValue($("input[name^='ev_obs_']", tableRow), row[6]);
  });

  recalc();
}

function certificationIdFromFile(file) {
  return `IMPORT-${file.name}-${file.size}-${file.lastModified}`.replace(/[^A-Za-z0-9_-]/g, "_");
}

async function excelRowsFromFile(file) {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: "array", cellDates: false });
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils.sheet_to_json(firstSheet, { header: 1, raw: false, defval: "", blankrows: false })
    .map((row) => row.map((cell) => String(cell || "").trim()));
}

function formHasUserData() {
  return $$("#qaForm input, #qaForm textarea, #qaForm select").some((control) => {
    if (/^cycle_name_/.test(control.name || "") || control.name === "estado_documento") return false;
    return hasUserValue(control);
  });
}

async function importExcelFiles(files, { preserveCurrent = false } = {}) {
  const excelFiles = [...(files || [])].filter((file) => /\.(xlsx|xls)$/i.test(file.name));
  if (!excelFiles.length) return;
  const bulk = preserveCurrent || excelFiles.length > 1;
  if (!bulk && formHasUserData() && !confirm("Cargar este Excel reemplazara el acta que esta en pantalla. Desea continuar?")) {
    $("#excelFileInput").value = "";
    return;
  }
  // En cargas masivas (estadisticas) se conserva el acta en pantalla y se restaura al final.
  const snapshot = bulk ? serialize() : null;
  if (!window.XLSX) {
    showPopup({
      type: "error",
      title: "No se pudo cargar Excel",
      message: "No fue posible activar la libreria de Excel.",
      detail: "Vuelve a abrir el HTML final y reintenta."
    });
    return;
  }
  showPopup({
    type: "info",
    title: excelFiles.length > 1 ? "Cargando archivos Excel" : "Cargando Excel",
    message: excelFiles.length > 1 ? "Estamos leyendo los archivos y actualizando estadisticas." : "Estamos leyendo el archivo y reconstruyendo el acta.",
    loading: true,
    autoClose: 0
  });
  let loaded = 0;
  const failed = [];
  try {
    for (const file of excelFiles) {
      try {
        currentCertificationId = certificationIdFromFile(file);
        const rows = await excelRowsFromFile(file);
        importExcelRows(rows);
        if (canViewStats()) registerCertification("Excel cargado", file.name);
        loaded += 1;
      } catch (error) {
        console.error(error);
        failed.push(file.name);
      }
    }
    if (snapshot) applyData(snapshot);
    applyRolePermissions();
    showPopup({
      type: loaded ? "success" : "error",
      title: loaded === 1 ? "Excel cargado correctamente" : `${loaded} Excel cargados`,
      message: bulk ? "Las certificaciones fueron registradas en estadisticas. El acta en pantalla no se modifico." : "El acta fue reconstruida y ya puedes ajustar los datos.",
      detail: failed.length ? `No se pudieron cargar: ${failed.join(", ")}` : `${loaded} archivo${loaded === 1 ? "" : "s"} procesado${loaded === 1 ? "" : "s"}.`
    });
  } catch (error) {
    console.error(error);
    showPopup({
      type: "error",
      title: "No fue posible cargar Excel",
      message: "Usa archivos generados desde esta herramienta para recuperar las actas.",
      detail: "No se registraron estadisticas."
    });
  } finally {
    $("#excelFileInput").value = "";
  }
}

function recalc() {
  let planned = 0;
  let executed = 0;
  let passed = 0;
  let closedCycles = 0;
  let cycleBugsTotal = 0;
  const inconsistentCycles = [];
  const totalCycles = $$(".cycle-card").length;

  $$(".cycle-card").forEach((card, cycleIndex) => {
    const id = card.dataset.cycle;
    const cyclePlanned = numberValue(`cycle_planned_${id}`);
    const cycleExecuted = numberValue(`cycle_executed_${id}`);
    const cyclePassed = numberValue(`cycle_passed_${id}`);
    const cycleFailed = numberValue(`cycle_failed_${id}`);
    cycleBugsTotal += numberValue(`cycle_bugs_${id}`);
    if (cycleExecuted > cyclePlanned || cyclePassed + cycleFailed > cycleExecuted) inconsistentCycles.push(cycleIndex + 1);
    planned += cyclePlanned;
    executed += cycleExecuted;
    passed += cyclePassed;
    const execution = cyclePlanned ? cycleExecuted / cyclePlanned : 0;
    const success = cycleExecuted ? cyclePassed / cycleExecuted : 0;
    $(`[name="cycle_execution_${id}"]`).value = pct(execution);
    $(`[name="cycle_success_${id}"]`).value = pct(success);
    if ($(`[name="cycle_end_${id}"]`).value) closedCycles += 1;
  });

  const requirementRows = $$("#requirementsTable tbody tr");
  let filledRequirements = 0;
  let requirementCases = 0;
  let requirementExecuted = 0;
  let inconsistentRequirements = 0;
  requirementRows.forEach((row) => {
    const idInput = $("input[name^='req_id_']", row);
    const casesInput = $("input[name^='req_cases_']", row);
    const executedInput = $("input[name^='req_executed_']", row);
    const coverageInput = $("input[name^='req_coverage_']", row);
    const cases = Number(casesInput.value || 0);
    const reqExecuted = Number(executedInput.value || 0);
    if (reqExecuted > cases) inconsistentRequirements += 1;
    coverageInput.value = pct(cases ? reqExecuted / cases : 0);
    if (idInput.value.trim() || cases > 0 || reqExecuted > 0) {
      filledRequirements += 1;
      requirementCases += cases;
      requirementExecuted += reqExecuted;
    }
  });
  const reqCoverage = requirementCases ? requirementExecuted / requirementCases : 0;

  let criticalOpen = 0;
  let highOpen = 0;
  let classifiedBugs = 0;
  $$("#defectsTable tbody tr").forEach((row, index) => {
    const found = numberValue(`def_found_${index}`);
    const closed = numberValue(`def_closed_${index}`);
    const reopened = numberValue(`def_reopened_${index}`);
    const open = Math.max(found + reopened - closed, 0);
    classifiedBugs += found;
    $(`[name="def_open_${index}"]`).value = open;
    if (index === 0) criticalOpen = open;
    if (index === 1) highOpen = open;
  });
  // v1.5: los bugs de los ciclos ya no se cuentan como criticos; solo se exige que esten clasificados en la seccion 6.
  const unclassifiedBugs = cycleBugsTotal > classifiedBugs;

  const executionRate = planned ? executed / planned : 0;
  const successRate = executed ? passed / executed : 0;
  const testCoverage = planned ? requirementCases / planned : 0;
  $("#kpiExecution").textContent = pct(executionRate);
  $("#kpiSuccess").textContent = pct(successRate);
  $("#kpiTestCoverage").textContent = pct(testCoverage);
  $("#kpiCoverage").textContent = pct(reqCoverage);
  $("#kpiCritical").textContent = String(criticalOpen);
  $("#kpiCycles").textContent = `${closedCycles}/${totalCycles}`;
  setKpiStatus("#kpiExecution", executionRate >= 1 ? "ok" : executionRate >= .95 ? "warn" : "bad");
  setKpiStatus("#kpiSuccess", successRate >= .95 ? "ok" : successRate > 0 ? "warn" : "bad");
  setKpiStatus("#kpiTestCoverage", testCoverage >= 1 ? "ok" : testCoverage >= .95 ? "warn" : "bad");
  setKpiStatus("#kpiCoverage", reqCoverage >= 1 ? "ok" : reqCoverage >= .95 ? "warn" : "bad");
  setKpiStatus("#kpiCritical", criticalOpen === 0 ? "ok" : "bad");
  setKpiStatus("#kpiCycles", closedCycles === totalCycles ? "ok" : closedCycles > 0 ? "warn" : "bad");

  const evidencePending = $$("select[name^='ev_status_']").some((item) => item.name !== "ev_status_3" && item.value === "Pendiente");
  const requiredSubtasksComplete = [0, 1, 2, 3].every((index) => {
    const name = $(`[name="ev_jira_name_${index}"]`)?.value.trim();
    const status = $(`[name="ev_status_${index}"]`)?.value;
    if (index === 3) return Boolean(name) && ["Completado", "En ejecucion", "Pendiente"].includes(status);
    return Boolean(name) && status === "Completado";
  });
  const mandatoryTestTypesComplete = $$("#testTypesTable tbody tr").slice(0, 3).every((row) => $("select[name^='test_done_']", row)?.value === "Si");
  const riskWithoutApprover = $$("#risksTable tbody tr").some((row) => {
    const hasRisk = $("input[name^='risk_id_']", row).value.trim() || $("textarea[name^='risk_desc_']", row).value.trim();
    const approver = $("input[name^='risk_approver_']", row).value.trim();
    return hasRisk && !approver;
  });

  const checks = {
    execution: executionRate >= 1,
    success: successRate >= .95,
    critical: criticalOpen <= 0,
    high: highOpen <= 0,
    trace: reqCoverage >= .95 && filledRequirements > 0,
    subtasks: requiredSubtasksComplete,
    testTypes: mandatoryTestTypesComplete
  };

  const reasons = [];
  if (!checks.execution) reasons.push("ejecucion de pruebas menor al 100%");
  if (!checks.success) reasons.push("tasa de exito menor al 95%");
  if (!checks.critical) reasons.push("existen bugs criticos abiertos");
  if (!checks.high) reasons.push("existen defectos altos abiertos");
  if (!checks.trace) reasons.push("cobertura de requisitos menor al 95% o sin requisitos diligenciados");
  if (!checks.subtasks) reasons.push("faltan subtareas Jira obligatorias; Documentacion y testware puede quedar Pendiente o En ejecucion");
  if (!checks.testTypes) reasons.push("faltan tipos de prueba obligatorios: Funcional, Integracion y Regresion");
  if (closedCycles !== totalCycles) reasons.push("hay ciclos sin fecha fin");
  if (evidencePending) reasons.push("hay evidencias pendientes");
  if (riskWithoutApprover) reasons.push("hay riesgos o defectos aceptados sin aprobador");
  if (unclassifiedBugs) reasons.push(`los ciclos reportan ${cycleBugsTotal} bugs pero la seccion 6 solo clasifica ${classifiedBugs}`);
  if (inconsistentCycles.length) reasons.push(`datos inconsistentes en ciclo ${inconsistentCycles.join(", ")} (ejecutados mayor a planeados o aprobados + fallidos mayor a ejecutados)`);
  if (inconsistentRequirements) reasons.push(`${inconsistentRequirements} requisito(s) con mas casos ejecutados que disenados`);

  $("#critExecution").textContent = checks.execution ? "Si" : "No";
  $("#critSuccess").textContent = checks.success ? "Si" : "No";
  $("#critCritical").textContent = checks.critical ? "Si" : "No";
  $("#critHigh").textContent = checks.high ? "Si" : "No";
  $("#critTrace").textContent = checks.trace ? "Si" : "No";
  $("#critSubtasks").textContent = checks.subtasks ? "Si" : "No";
  Object.entries({
    critExecution: checks.execution,
    critSuccess: checks.success,
    critCritical: checks.critical,
    critHigh: checks.high,
    critTrace: checks.trace,
    critSubtasks: checks.subtasks
  }).forEach(([id, ok]) => setStatus($(`#${id}`).closest(".criterion"), ok));

  let concept = "GO CONDICIONADO";
  if (checks.execution && checks.success && checks.critical && checks.high && checks.trace && checks.subtasks && checks.testTypes && closedCycles === totalCycles && !evidencePending && !riskWithoutApprover && !unclassifiedBugs && !inconsistentCycles.length && !inconsistentRequirements) {
    concept = "GO";
  }
  if (!checks.critical || !checks.high || evidencePending || !checks.subtasks || !checks.testTypes || riskWithoutApprover) {
    concept = "NO GO";
  }
  const decision = $("#decision");
  decision.textContent = concept;
  decision.className = `decision ${concept === "GO" ? "go" : concept === "NO GO" ? "nogo" : ""}`;
  const reason = $("#decisionReason");
  reason.textContent = concept === "GO"
    ? "Todos los criterios de salida se encuentran completos."
    : `No se recomienda GO porque ${reasons.join(", ")}.`;
  reason.className = `decision-reason ${concept === "GO" ? "go" : concept === "NO GO" ? "nogo" : "conditional"}`;
  if ($$(".required-missing").length) validateRequiredFields({ show: true });
}

const dynamicScopes = ".cycle-card, #requirementsTable, #risksTable";

function editableControls(root) {
  return $$("input, textarea, select", root).filter((control) => control.name && !control.readOnly);
}

// Formato 2: las filas dinamicas se guardan por posicion, no por nombre interno,
// para que el borrador se restaure igual sin importar el orden en que se agregaron filas.
function serialize() {
  const fields = {};
  $$("#qaForm input, #qaForm textarea, #qaForm select").forEach((field) => {
    if (!field.name || field.readOnly || field.closest(dynamicScopes)) return;
    fields[field.name] = field.value;
  });
  return {
    format: 2,
    appVersion: APP_VERSION,
    certificationId: currentCertificationId,
    fields,
    cycles: $$(".cycle-card").map((card) => editableControls(card).map((control) => control.value)),
    requirements: $$("#requirementsTable tbody tr").map((row) => editableControls(row).map((control) => control.value)),
    risks: $$("#risksTable tbody tr").map((row) => editableControls(row).map((control) => control.value))
  };
}

function applyData(data) {
  if (!data || data.format !== 2) {
    applyLegacyData(data || {});
    return;
  }
  $("#qaForm").reset();
  rebuildDynamicAreas({
    cycles: data.cycles?.length || 2,
    requirements: data.requirements?.length || 1,
    risks: data.risks?.length || 2
  });
  currentCertificationId = data.certificationId || currentCertificationId;
  Object.entries(data.fields || {}).forEach(([name, value]) => {
    const field = $(`[name="${CSS.escape(name)}"]`);
    if (field) field.value = value;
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
  fillGroup($$(".cycle-card"), data.cycles);
  fillGroup($$("#requirementsTable tbody tr"), data.requirements);
  fillGroup($$("#risksTable tbody tr"), data.risks);
  applyRolePermissions();
  recalc();
}

function applyLegacyData(data) {
  while ($$(".cycle-card").length < (data.cycles || 2)) addCycle();
  while ($$("#requirementsTable tbody tr").length < (data.requirements || 1)) addRequirement();
  while ($$("#risksTable tbody tr").length < (data.risks || 2)) addRisk();
  currentCertificationId = data.certificationId || currentCertificationId;
  Object.entries(data).forEach(([name, value]) => {
    const field = $(`[name="${CSS.escape(name)}"]`);
    if (field) field.value = value;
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
  const cyclesExecuted = $$(".cycle-card").filter((card) => numberValue(`cycle_executed_${card.dataset.cycle}`) > 0).length;
  const casesExecuted = $$(".cycle-card").reduce((total, card) => total + numberValue(`cycle_executed_${card.dataset.cycle}`), 0);
  const stories = $$("#requirementsTable tbody tr").filter((row) => {
    const id = $("input[name^='req_id_']", row)?.value.trim();
    const desc = $("textarea[name^='req_desc_']", row)?.value.trim();
    return id || desc;
  }).length;
  const bugsTotal = defectTotals.reduce((total, item) => total + item.found, 0);
  const reopenedTotal = defectTotals.reduce((total, item) => total + item.reopened, 0);
  const status = $("[name='estado_documento']")?.value || "";
  const concept = $("#conceptoEmitido").value || $("#decision").textContent;
  const requirementCoverage = numericPercent($("#kpiCoverage").textContent);
  return {
    status,
    concept,
    cyclesExecuted,
    casesExecuted,
    stories,
    bugsTotal,
    reopenedTotal,
    defectTotals,
    executionCoverage: numericPercent($("#kpiExecution").textContent),
    successCoverage: numericPercent($("#kpiSuccess").textContent),
    testCoverage: numericPercent($("#kpiTestCoverage").textContent),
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
}


function outputFileName(extension) {
  const slug = (value) => normalizeText(value).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  const release = slug($("[name='release']")?.value) || "sin_release";
  const date = $("[name='fecha_certificacion']")?.value || new Date().toISOString().slice(0, 10);
  return `certificacion_${release}_${date}_${slug(currentCertificationId)}.${extension}`;
}


async function saveOutputBlob(blob, filename) {
  if (directoryHandle) {
    try {
      const fileHandle = await directoryHandle.getFileHandle(filename, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { savedToFolder: true };
    } catch (error) {
      console.warn(error);
      showPopup({
        type: "error",
        title: "Carpeta no disponible",
        message: "No fue posible guardar en la carpeta seleccionada.",
        detail: "El archivo se descargara desde el navegador."
      });
    }
  }
  downloadBlob(blob, filename);
  return { savedToFolder: false };
}

async function scanOutputFolder() {
  if (!directoryHandle || !directoryHandle.values) return folderFileSummary;
  const summary = { excel: 0, pdf: 0, total: 0 };
  for await (const entry of directoryHandle.values()) {
    if (entry.kind !== "file") continue;
    summary.total += 1;
    if (/\.(xlsx|xls)$/i.test(entry.name)) summary.excel += 1;
    if (/\.pdf$/i.test(entry.name)) summary.pdf += 1;
  }
  folderFileSummary = summary;
  $("#folderStatus").textContent = `Carpeta destino: ${directoryHandle.name} · ${summary.excel} Excel · ${summary.pdf} PDF`;
  // La pagina de estadisticas muestra este resumen (la carpeta solo se puede elegir desde el acta).
  sessionStorage.setItem(folderSummaryKey, JSON.stringify({ ...summary, name: directoryHandle.name }));
  return summary;
}

async function importFolderExcels() {
  if (!directoryHandle || !directoryHandle.values) {
    showPopup({
      type: "error",
      title: "Selecciona una carpeta",
      message: "Primero configura la carpeta destino.",
      detail: "Luego podras cargar todos los Excel encontrados en esa carpeta."
    });
    return;
  }
  showPopup({
    type: "info",
    title: "Leyendo carpeta",
    message: "Estamos buscando archivos Excel para alimentar estadisticas.",
    loading: true,
    autoClose: 0
  });
  const files = [];
  for await (const entry of directoryHandle.values()) {
    if (entry.kind === "file" && /\.(xlsx|xls)$/i.test(entry.name)) {
      files.push(await entry.getFile());
    }
  }
  await scanOutputFolder();
  if (!files.length) {
    showPopup({
      type: "error",
      title: "No hay Excel en la carpeta",
      message: "La carpeta seleccionada no contiene archivos Excel.",
      detail: directoryHandle.name
    });
    return;
  }
  await importExcelFiles(files, { preserveCurrent: true });
}

async function chooseOutputFolder() {
  if (!window.showDirectoryPicker) {
    showPopup({
      type: "error",
      title: "Carpeta destino no disponible",
      message: "Este navegador no permite seleccionar carpeta desde HTML local.",
      detail: "Se usara la carpeta de descargas del navegador."
    });
    return;
  }
  try {
    directoryHandle = await window.showDirectoryPicker({ mode: "readwrite" });
    const summary = await scanOutputFolder();
    showPopup({
      type: "success",
      title: "Carpeta destino configurada",
      message: "Las certificaciones se intentaran guardar en la carpeta seleccionada.",
      detail: `${directoryHandle.name} · ${summary.excel} Excel · ${summary.pdf} PDF`
    });
  } catch {
    $("#folderStatus").textContent = "Descargas por navegador";
  }
}

function saveLocal() {
  localStorage.setItem(storageKey, JSON.stringify({ ...serialize(), savedAt: new Date().toISOString() }));
  showPopup({ title: "Borrador guardado", message: "El borrador quedo guardado en este navegador.", detail: `ID ${currentCertificationId}` });
}

function loadLocal() {
  const raw = localStorage.getItem(storageKey);
  if (!raw) {
    showPopup({ type: "error", title: "Sin borrador", message: "No hay borrador guardado en este navegador." });
    return;
  }
  if (formHasUserData() && !confirm("Recuperar el borrador reemplazara el acta que esta en pantalla. Desea continuar?")) return;
  try {
    const data = JSON.parse(raw);
    applyData(data);
    showPopup({ title: "Borrador recuperado", message: "El acta fue restaurada.", detail: data.savedAt ? `Guardado el ${new Date(data.savedAt).toLocaleString("es-CO")}` : "" });
  } catch (error) {
    console.error(error);
    showPopup({ type: "error", title: "Borrador danado", message: "No fue posible leer el borrador guardado." });
  }
}

function autosaveKey() {
  return currentUser ? `${autosaveKeyPrefix}:${currentUser.id}` : "";
}

function autosaveNow() {
  clearTimeout(autosaveTimer);
  if (!currentUser || !formHasUserData()) return;
  try {
    localStorage.setItem(autosaveKey(), JSON.stringify({ savedAt: new Date().toISOString(), data: serialize() }));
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
    if (confirm(`Se encontro un acta autoguardada el ${when}. Desea recuperarla?`)) {
      applyData(saved.data);
      showPopup({ title: "Acta recuperada", message: "Se restauro el trabajo autoguardado.", detail: when });
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    localStorage.removeItem(key);
  }
}

function resetFormState() {
  clearTimeout(autosaveTimer);
  $("#qaForm").reset();
  rebuildDynamicAreas({ cycles: 2, requirements: 1, risks: 2 });
  currentCertificationId = `CERT-${Date.now().toString(36).toUpperCase()}`;
  clearRequiredState();
  recalc();
}

function exportLegacyExcel() {
  recalc();
  const html = `
    <html><head><meta charset="utf-8"><style>
      body{font-family:Arial,sans-serif;color:#17202a}
      h1{background:#073763;color:white;padding:12px}
      h2{background:#0f5d9a;color:white;padding:8px}
      table{border-collapse:collapse;width:100%;margin-bottom:16px}
      th{background:#0f5d9a;color:white}
      th,td{border:1px solid #c9d5e2;padding:6px;vertical-align:top}
      .kpi{font-size:18px;font-weight:bold;color:#073763}
    </style></head><body>
    <h1>Certificacion de software - Gerencia de Tecnologia</h1>
    <table>
      <tr><th>Concepto recomendado</th><td class="kpi">${$("#decision").textContent}</td></tr>
      <tr><th>Ejecucion total</th><td>${$("#kpiExecution").textContent}</td></tr>
      <tr><th>Exito total</th><td>${$("#kpiSuccess").textContent}</td></tr>
      <tr><th>Cobertura pruebas</th><td>${$("#kpiTestCoverage").textContent}</td></tr>
      <tr><th>Cobertura requisitos</th><td>${$("#kpiCoverage").textContent}</td></tr>
      <tr><th>Bugs</th><td>${$("#kpiCritical").textContent}</td></tr>
    </table>
    ${(stampSelectValues(), ["general","alcance","ciclos","trazabilidad","tipos","defectos","riesgos","evidencias","concepto"]).map((id) => {
      const section = document.getElementById(id).cloneNode(true);
      $$(".no-print, button", section).forEach((node) => node.remove());
      $$("input, textarea, select", section).forEach((field) => {
        const value = exportValue(field);
        const span = document.createElement("span");
        span.textContent = value;
        field.replaceWith(span);
      });
      return section.outerHTML;
    }).join("")}
    </body></html>`;
  const blob = new Blob([html], { type: "application/vnd.ms-excel;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = outputFileName("xls");
  link.click();
  URL.revokeObjectURL(link.href);
}

function sheetFromRows(rows) {
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  const maxCols = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const sectionKeys = excelSectionTitles.map(normalizeText);
  const titleStyle = {
    font: { bold: true, color: { rgb: "FFFFFF" }, sz: 16 },
    fill: { fgColor: { rgb: "0E2841" } },
    alignment: { horizontal: "center", vertical: "center", wrapText: true }
  };
  const sectionStyle = {
    font: { bold: true, color: { rgb: "FFFFFF" }, sz: 12 },
    fill: { fgColor: { rgb: "156082" } },
    alignment: { horizontal: "left", vertical: "center", wrapText: true }
  };
  const headerStyle = {
    font: { bold: true, color: { rgb: "FFFFFF" } },
    fill: { fgColor: { rgb: "00AFAA" } },
    alignment: { horizontal: "center", vertical: "center", wrapText: true },
    border: {
      top: { style: "thin", color: { rgb: "B7C9D6" } },
      bottom: { style: "thin", color: { rgb: "B7C9D6" } },
      left: { style: "thin", color: { rgb: "B7C9D6" } },
      right: { style: "thin", color: { rgb: "B7C9D6" } }
    }
  };
  const labelStyle = {
    font: { bold: true, color: { rgb: "0E2841" } },
    fill: { fgColor: { rgb: "F3F7FB" } },
    alignment: { vertical: "top", wrapText: true },
    border: {
      top: { style: "thin", color: { rgb: "D8E0EA" } },
      bottom: { style: "thin", color: { rgb: "D8E0EA" } },
      left: { style: "thin", color: { rgb: "D8E0EA" } },
      right: { style: "thin", color: { rgb: "D8E0EA" } }
    }
  };
  const valueStyle = {
    fill: { fgColor: { rgb: "FFFFFF" } },
    alignment: { vertical: "top", wrapText: true },
    border: {
      top: { style: "thin", color: { rgb: "D8E0EA" } },
      bottom: { style: "thin", color: { rgb: "D8E0EA" } },
      left: { style: "thin", color: { rgb: "D8E0EA" } },
      right: { style: "thin", color: { rgb: "D8E0EA" } }
    }
  };
  const normalStyle = {
    alignment: { vertical: "top", wrapText: true },
    border: {
      top: { style: "thin", color: { rgb: "D8E0EA" } },
      bottom: { style: "thin", color: { rgb: "D8E0EA" } },
      left: { style: "thin", color: { rgb: "D8E0EA" } },
      right: { style: "thin", color: { rgb: "D8E0EA" } }
    }
  };
  const linkStyle = {
    font: { color: { rgb: "156082" }, underline: true },
    alignment: { vertical: "top", wrapText: true },
    border: normalStyle.border
  };
  const footerStyle = {
    font: { italic: true, color: { rgb: "5F6B7A" } },
    fill: { fgColor: { rgb: "F6F9FC" } },
    alignment: { horizontal: "center", vertical: "center", wrapText: true }
  };
  worksheet["!cols"] = Array.from({ length: maxCols }, (_, index) => ({
    wch: Math.min(index === 1 || index === 3 ? 58 : 28, Math.max(index === 1 || index === 3 ? 24 : 14, ...rows.map((row) => String(row[index] ?? "").length + 2)))
  }));
  worksheet["!merges"] = rows.reduce((merges, row, index) => {
    const firstCell = normalizeText(row[0]);
    if (index === 0 || sectionKeys.includes(firstCell) || firstCell.startsWith("version 1.")) {
      merges.push({ s: { r: index, c: 0 }, e: { r: index, c: Math.max(3, maxCols - 1) } });
    }
    if (firstCell === "motivo del concepto") {
      merges.push({ s: { r: index, c: 1 }, e: { r: index, c: Math.max(3, maxCols - 1) } });
    }
    return merges;
  }, []);
  worksheet["!rows"] = rows.map((row) => ({
    hpt: row.some((cell) => String(cell || "").length > 80) ? 44 : 22
  }));
  let activeFieldGrid = false;
  rows.forEach((row, rowIndex) => {
    const firstCell = normalizeText(row[0]);
    const isTitle = rowIndex === 0;
    const isSection = sectionKeys.includes(firstCell);
    const isFooter = firstCell.startsWith("version 1.");
    const isHeader = firstCell === "campo" || (rowIndex > 0 && sectionKeys.includes(normalizeText(rows[rowIndex - 1]?.[0])));
    if (isSection) activeFieldGrid = false;
    if (isHeader) activeFieldGrid = firstCell === "campo";
    for (let colIndex = 0; colIndex < maxCols; colIndex += 1) {
      const address = XLSX.utils.encode_cell({ r: rowIndex, c: colIndex });
      if (!worksheet[address]) worksheet[address] = { t: "s", v: "" };
      if (isTitle) worksheet[address].s = titleStyle;
      else if (isSection) worksheet[address].s = sectionStyle;
      else if (isFooter) worksheet[address].s = footerStyle;
      else if (isHeader) worksheet[address].s = headerStyle;
      else if (activeFieldGrid && (colIndex === 0 || colIndex === 2)) worksheet[address].s = labelStyle;
      else worksheet[address].s = isUrl(worksheet[address].v) ? linkStyle : valueStyle;
    }
  });
  return worksheet;
}

async function exportExcel() {
  recalc();
  if (!ensureRequiredForExport()) return;
  if (!window.XLSX) {
    exportLegacyExcel();
    return;
  }
  showPopup({
    type: "info",
    title: "Generando Excel",
    message: "Estamos preparando el formato organizado en una sola hoja.",
    loading: true,
    autoClose: 0
  });
  try {
    const workbook = XLSX.utils.book_new();
    workbook.Props = {
      Title: "Certificacion de software",
      Subject: "Gerencia de Tecnologia",
      Company: "Credibanco"
    };
    const rows = [];
    addDashboardRows(rows);
    addSectionRows(rows, "1. Informacion general", fieldGridRows("general"));
    addSectionRows(rows, "2. Objetivo, alcance y configuracion", fieldGridRows("alcance"));
    addSectionRows(rows, "3. Ciclos de prueba", cycleRows());
    addSectionRows(rows, "4. Historias, requisitos y trazabilidad", tableRows("requirementsTable"));
    addSectionRows(rows, "5. Tipos de prueba ejecutados", tableRows("testTypesTable"));
    addSectionRows(rows, "6. Gestion de defectos", tableRows("defectsTable"));
    addSectionRows(rows, "7. Defectos aceptados y riesgo residual", riskSectionRows());
    addSectionRows(rows, "8. Evidencias y subtareas Jira", tableRows("evidenceTable"));
    addSectionRows(rows, "9. Criterios de salida y aprobaciones", fieldGridRows("concepto"));
    addFooterRows(rows);
    const worksheet = sheetFromRows(rows);
    Object.keys(worksheet).forEach((address) => {
      if (!address.startsWith("!")) {
        const cell = worksheet[address];
        if (cell && isUrl(cell.v)) cell.l = { Target: cell.v, Tooltip: cell.v };
      }
    });
    XLSX.utils.book_append_sheet(workbook, worksheet, "Certificacion");
    const filename = outputFileName("xlsx");
    const output = XLSX.write(workbook, { bookType: "xlsx", type: "array", compression: true });
    const blob = new Blob([output], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const result = await saveOutputBlob(blob, filename);
    registerCertification("Excel", filename);
    showPopup({
      type: "success",
      title: "Excel generado",
      message: "El formato quedo listo y la certificacion fue registrada en estadisticas.",
      detail: result.savedToFolder ? `Guardado en carpeta destino: ${filename}` : `Descargado desde el navegador: ${filename}`
    });
  } catch (error) {
    console.error(error);
    showPopup({
      type: "error",
      title: "No se pudo generar el Excel",
      message: "Revisa los datos del formato y vuelve a intentarlo.",
      detail: "La certificacion no fue registrada en estadisticas."
    });
  }
}

function preparePrint() {
  recalc();
  $$("textarea").forEach((item) => {
    item.style.height = "auto";
    item.style.height = `${Math.max(42, item.scrollHeight)}px`;
  });
}

function openPdfPreview() {
  preparePrint();
  if (!ensureRequiredForExport()) return;
  const previewBody = $("#pdfPreviewBody");
  previewBody.innerHTML = "";
  previewBody.appendChild(makeExportClone());
  $("#pdfPreviewModal").hidden = false;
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
    message: "Estamos ajustando el acta al formato A4 para evitar cortes de texto.",
    loading: true,
    autoClose: 0
  });
  const stage = document.createElement("div");
  stage.className = "export-stage";
  const clone = makeExportClone();
  stage.appendChild(clone);
  document.body.appendChild(stage);
  document.body.classList.add("pdf-export");
  const options = {
    margin: [8, 12, 8, 12],
    filename: outputFileName("pdf"),
    image: { type: "jpeg", quality: 0.96 },
    html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff", width: 1040, windowWidth: 1040 },
    jsPDF: { unit: "mm", format: "a4", orientation: "landscape" },
    pagebreak: { mode: ["css", "legacy"], avoid: ["tr", ".cycle-card", ".kpi", ".criterion", ".print-note", ".certificate-footer"] }
  };
  let saved = false;
  let result = { savedToFolder: false };
  let exportError = null;
  try {
    const blob = await html2pdf().set(options).from(clone).outputPdf("blob");
    result = await saveOutputBlob(blob, options.filename);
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
    showPopup({
      type: "success",
      title: "PDF generado",
      message: "El documento quedo listo y la certificacion fue registrada en estadisticas.",
      detail: result.savedToFolder ? `Guardado en carpeta destino: ${options.filename}` : `Descargado desde el navegador: ${options.filename}`
    });
  } else {
    showPopup({
      type: "error",
      title: "No se pudo generar el PDF",
      message: exportError ? "Ocurrio un problema al preparar el documento." : "Revisa los datos del formato y vuelve a intentarlo.",
      detail: "La certificacion no fue registrada en estadisticas."
    });
  }
}

function clearForm() {
  if (!confirm("Desea limpiar el formulario? Se eliminaran tambien los ciclos, requisitos y riesgos agregados.")) return;
  resetFormState();
  if (autosaveKey()) localStorage.removeItem(autosaveKey());
  applyRolePermissions();
}

document.addEventListener("input", recalc);
document.addEventListener("change", recalc);
["input", "change"].forEach((type) => document.addEventListener(type, (event) => {
  if (event.target.closest?.("#qaForm")) scheduleAutosave();
}));
["input", "click", "keydown"].forEach((type) => document.addEventListener(type, touchSession, { passive: true }));
setInterval(checkSessionTimeout, 60 * 1000);
window.addEventListener("beforeunload", autosaveNow);
document.addEventListener("click", (event) => {
  if (event.target.matches("[data-remove-row]")) {
    const requirementRow = event.target.closest("#requirementsTable tbody tr");
    if (requirementRow && $$("#requirementsTable tbody tr").length <= 1) {
      showPopup({ type: "error", title: "No se puede eliminar", message: "El formato requiere minimo una historia o requisito." });
      return;
    }
    event.target.closest("tr").remove();
    recalc();
  }
});
$("#addCycle").addEventListener("click", () => addCycle());
$("#addRequirement").addEventListener("click", addRequirement);
$("#addRisk").addEventListener("click", addRisk);
$("#btnPdf").addEventListener("click", openPdfPreview);
$("#btnConfirmPdf").addEventListener("click", confirmPdfExport);
$("#btnCancelPdf").addEventListener("click", closePdfPreview);
$("#pdfPreviewModal").addEventListener("click", (event) => {
  if (event.target.id === "pdfPreviewModal") closePdfPreview();
});
$("#btnExcel").addEventListener("click", exportExcel);
$("#btnFolder").addEventListener("click", chooseOutputFolder);
$("#btnLoadFolderExcels").addEventListener("click", importFolderExcels);
$("#btnImportExcel").addEventListener("click", () => $("#excelFileInput").click());
$("#excelFileInput").addEventListener("change", (event) => importExcelFiles(event.target.files));
$("#btnSave").addEventListener("click", saveLocal);
$("#btnLoad").addEventListener("click", loadLocal);
$("#btnClear").addEventListener("click", clearForm);
$("#feedbackClose").addEventListener("click", hidePopup);
$("#btnLogin").addEventListener("click", login);
$("#loginUser").addEventListener("keydown", (event) => {
  if (event.key === "Enter") login();
});
window.addEventListener("beforeprint", preparePrint);

addCycle({ status: "Cerrado" });
addCycle({ status: "En ejecucion" });
addRequirement();
buildTestTypes();
buildDefects();
for (let i = 0; i < 2; i += 1) addRisk();
buildEvidence();
recalc();
restoreSession();
initSiteNav({ page: "acta", onLogout: logout });
