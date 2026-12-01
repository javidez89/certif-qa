"use strict";
const storageKey = "gerencia-tecnologia-certificacion-software-v12";
const statusOptionsByRole = {
  administrador: ["Borrador", "En revision", "Aprobado", "Cerrado"],
  analista: ["Borrador", "En revision"],
  coordinador: ["Borrador", "En revision", "Aprobado", "Cerrado"]
};
const autosaveKeyPrefix = "gerencia-tecnologia-certificacion-autoguardado-v15";
let rowSeq = 0;

// Punto 5: tipos de prueba. "required" = obligatorio para GO; "detail" define la columna Detalle.
const TEST_TYPES = [
  { label: "Funcionales", required: true },
  { label: "Regresivas", required: true },
  { label: "End to end", required: true, detail: "platforms" },
  { label: "UAT y aceptacion", detail: "uat" },
  { label: "Automatizacion" },
  { label: "No funcionales - Rendimiento" },
  { label: "No funcionales - Seguridad" },
  { label: "No funcionales - Compatibilidad" }
];
const E2E_INDEX = 2;
const UAT_INDEX = 3;
// Nombres usados en Excel de versiones anteriores (hasta 1.6.0) -> nombre actual.
const LEGACY_TEST_TYPE_LABELS = {
  "funcional": "Funcionales",
  "regresion": "Regresivas",
  "end-to-end": "End to end",
  "uat / aceptacion": "UAT y aceptacion",
  "automatizacion": "Automatizacion",
  "rendimiento": "No funcionales - Rendimiento",
  "seguridad": "No funcionales - Seguridad",
  "compatibilidad": "No funcionales - Compatibilidad"
};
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
    // Coordinador y Product Owner son datos del punto 1 y cualquier rol los puede diligenciar.
    "concepto_emitido",
    "justificacion"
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

  const firstRequirement = $("#requirementsTable tbody tr");
  if (firstRequirement) {
    [
      $("input[name^='req_id_']", firstRequirement),
      $("input[name^='req_hu_']", firstRequirement),
      $("input[name^='req_cases_']", firstRequirement)
    ].forEach((control) => requireControl(control, "Requisito obligatorio"));
  }

  TEST_TYPES.forEach((type, index) => {
    if (type.required) requireControl($(`[name="test_done_${index}"]`), "Tipo de prueba obligatorio");
  });
  if ($(`[name="test_done_${E2E_INDEX}"]`)?.value === "Si") {
    requireControl($("[name='test_platforms']"), "Indica las plataformas integradas");
  }
  if ($(`[name="test_done_${UAT_INDEX}"]`)?.value === "Si") {
    requireControl($("[name='test_uat_date']"), "Fecha de aceptacion UAT");
    requireControl($("[name='test_uat_approver']"), "Aprobador UAT");
  }

  // Un acta Aprobada o Cerrada exige concepto emitido, coordinador y justificacion si se aparta del recomendado.
  const documentStatus = $("[name='estado_documento']")?.value || "";
  if (["Aprobado", "Cerrado"].includes(documentStatus)) {
    const concept = $("#conceptoEmitido");
    requireControl(concept, "Concepto emitido obligatorio para aprobar");
    requireControl($("[name='aprobador_coordinador']"), "El coordinador es obligatorio para aprobar");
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

function addRequirement() {
  const id = rowSeq++;
  $("#requirementsTable tbody").insertAdjacentHTML("beforeend", `
    <tr>
      <td>${input(`req_id_${id}`, "text", "placeholder=\"REQ-01\"")}</td>
      <td>${input(`req_hu_${id}`, "text", "placeholder=\"HU-120\"")}</td>
      <td>${input(`req_cases_${id}`, "text", "placeholder=\"QA-301, QA-302\"")}</td>
      <td><input class="readonly" name="req_count_${id}" readonly value="0"></td>
      <td><input class="readonly" name="req_status_${id}" readonly value=""></td>
      <td class="row-actions no-print"><button type="button" class="icon-btn" title="Eliminar requisito" data-remove-row>X</button></td>
    </tr>
  `);
}

/** IDs de casos de prueba escritos separados por coma, punto y coma, espacio o salto de linea (sin repetidos). */
function parseCaseIds(value) {
  return [...new Set(String(value || "").split(/[\s,;]+/).map((item) => item.trim()).filter(Boolean))];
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

function testTypeDetail(type, index) {
  if (type.detail === "platforms") {
    return input("test_platforms", "text", "placeholder=\"Plataformas integradas (ej. Web, App, Switch, Core)\" aria-label=\"Plataformas integradas\"");
  }
  if (type.detail === "uat") {
    return `<div class="detail-pair">
      <label>Fecha ${input("test_uat_date", "date")}</label>
      <label>Aprobador ${input("test_uat_approver", "text", "placeholder=\"Nombre\"")}</label>
    </div>`;
  }
  return input(`test_obs_${index}`, "text", "placeholder=\"Observaciones\" aria-label=\"Observaciones\"");
}

function buildTestTypes() {
  $("#testTypesTable tbody").innerHTML = TEST_TYPES.map((type, index) => `
    <tr${type.required ? " class=\"required-type\"" : ""}>
      <td>${type.label}</td>
      <td>${select(`test_done_${index}`, ["Si", "No", "No aplica"])}</td>
      <td>${input(`test_result_${index}`)}</td>
      <td>${testTypeDetail(type, index)}</td>
    </tr>
  `).join("");
}

function addRisk() {
  const id = rowSeq++;
  $("#risksTable tbody").insertAdjacentHTML("beforeend", `
    <tr>
      <td>${input(`risk_id_${id}`)}</td>
      <td>${textarea(`risk_desc_${id}`)}</td>
      <td>${select(`risk_impact_${id}`, ["Alto", "Medio", "Bajo"])}</td>
      <td>${input(`risk_approver_${id}`)}</td>
      <td>${input(`risk_date_${id}`, "date")}</td>
      <td>${input(`risk_obs_${id}`)}</td>
      <td class="row-actions no-print"><button type="button" class="icon-btn" title="Eliminar bug aceptado" data-remove-row>X</button></td>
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

function fieldRows(sectionId) {
  return $$(".field", document.getElementById(sectionId)).map((field) => {
    const label = $("label", field)?.innerText.trim() || "";
    const control = $("input, textarea, select", field);
    return [label, control?.value || ""];
  }).filter((row) => row[1] !== "");
}

function cellValue(td) {
  const controls = $$("input, textarea, select", td);
  if (!controls.length) return td.innerText.trim();
  if (controls.length === 1) return controls[0].value;
  return controls.map((control) => {
    const label = control.closest("label")?.firstChild?.textContent.trim() || "";
    return control.value ? `${label}: ${control.value}` : "";
  }).filter(Boolean).join(" · ");
}

function tableRows(tableId) {
  const table = document.getElementById(tableId);
  const headers = $$("thead th", table).map((th) => th.innerText.trim()).filter(Boolean);
  const rows = $$("tbody tr", table).map((tr) => $$("td", tr)
    .filter((td) => !td.classList.contains("row-actions"))
    .map(cellValue))
    .filter((_, index) => rowHasUserData($$("tbody tr", table)[index]));
  return [headers, ...rows];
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
  $$("tbody tr", clone).forEach((row) => {
    row.dataset.exportKeep = rowHasUserData(row) ? "true" : "false";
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
  target.push(["Cobertura requisitos", $("#kpiCoverage").textContent, "Requisitos trazados", $("#kpiRequirements").textContent]);
  target.push(["Casos de prueba", $("#kpiCases").textContent, "Ciclos ejecutados", $("#kpiCycles").textContent]);
  target.push(["Bugs criticos abiertos", $("#kpiCritical").textContent, "Bugs altos abiertos", $("#kpiHigh").textContent]);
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

/** Ubica la fila de encabezados (por el texto de su primera celda) y devuelve encabezados normalizados y filas. */
function tableFromSection(rows, firstHeaders) {
  const wanted = firstHeaders.map(normalizeText);
  const headerIndex = rows.findIndex((row) => wanted.includes(normalizeText(row[0])));
  if (headerIndex < 0) return { headers: [], data: [] };
  return {
    headers: rows[headerIndex].map(normalizeText),
    data: rows.slice(headerIndex + 1).filter((row) => row.some((cell) => String(cell || "").trim()))
  };
}

/** Valor de la primera columna cuyo encabezado coincide con alguno de los nombres dados. */
function columnValue(row, headers, names) {
  const index = names.map(normalizeText).map((name) => headers.indexOf(name)).find((item) => item >= 0);
  return index === undefined ? "" : row[index] ?? "";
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

function fillTableByStaticFirstColumn(tableId, rows, fillers) {
  rowsWithoutHeader(rows).forEach((row) => {
    const label = normalizeText(row[0]);
    const tableRow = $$(`#${tableId} tbody tr`).find((item) => normalizeText($$("td", item)[0]?.innerText) === label);
    if (tableRow) fillers(tableRow, row);
  });
}

function importExcelRows(rows) {
  // Se aceptan las etiquetas actuales y las de versiones anteriores (hasta 1.6.0).
  const generalMap = {
    "Fecha de certificacion": "fecha_certificacion",
    "Estado del documento": "estado_documento",
    "Equipo agil / Producto": "equipo_producto",
    "Release / Version produccion": "release",
    "Build / Commit version aplicativo": "build",
    "Build / Commit certificado": "build",
    "Ambiente de pruebas": "ambiente",
    "Coordinador": "aprobador_coordinador",
    "Product Owner / Lider tecnico": "aprobador_po_lider",
    "Responsable QA": "especialista_qa",
    "Especialista responsable": "especialista_qa",
    "Analistas de prueba": "analistas_prueba"
  };
  const alcanceMap = {
    "Objetivo de las pruebas": "objetivo",
    "Alcance funcional y escenarios": "alcance",
    "Canales / componentes": "componentes",
    "Dispositivos / navegadores / terminales": "dispositivos",
    "Insumos y datos de prueba": "insumos"
  };
  const ciclosMap = {
    "Cantidad de ciclos": "ciclos_cantidad",
    "Link de los ciclos (Jira / Xray)": "ciclos_link"
  };
  const riesgoMap = {
    "Link filtro de bugs Jira": "bugs_filter_url"
  };
  const conceptoMap = {
    "Justificacion y observaciones": "justificacion",
    "Coordinador responsable": "aprobador_coordinador",
    "Product Owner / Lider tecnico": "aprobador_po_lider"
  };

  const cycleSection = findSectionRows(rows, "3. Ciclos de prueba");
  const requirements = tableFromSection(findSectionRows(rows, "4. Historias, requisitos y trazabilidad"), ["ID requisito", "ID HU / Req."]);
  const riskSection = findSectionRows(rows, "7. Defectos aceptados y riesgo residual");
  const risks = tableFromSection(riskSection, ["ID bug", "Bug / Riesgo"]);
  $("#qaForm").reset();
  rebuildDynamicAreas({ requirements: requirements.data.length || 1, risks: risks.data.length || 1 });
  const idRow = rows.find((row) => normalizeText(row[0]) === "id certificacion");
  if (idRow && String(idRow[1] || "").trim()) currentCertificationId = String(idRow[1]).trim();
  const conceptRow = rows.find((row) => normalizeText(row[2]) === "concepto emitido");
  if (conceptRow) setControlValue($("#conceptoEmitido"), conceptRow[3]);

  applyFieldRows(findSectionRows(rows, "1. Informacion general"), generalMap);
  applyFieldRows(findSectionRows(rows, "2. Objetivo, alcance y configuracion"), alcanceMap);
  applyFieldRows(riskSection, riesgoMap);
  applyFieldRows(findSectionRows(rows, "9. Criterios de salida y aprobaciones"), conceptoMap);
  // Hasta 1.6.0 el punto 3 era una tabla con una fila por ciclo: se toma la cantidad de filas.
  const legacyCycles = tableFromSection(cycleSection, ["Ciclo"]);
  if (legacyCycles.headers.length) setByName("ciclos_cantidad", legacyCycles.data.length);
  else applyFieldRows(cycleSection, ciclosMap);

  requirements.data.forEach((row, index) => {
    const tableRow = $$("#requirementsTable tbody tr")[index];
    if (!tableRow) return;
    setControlValue($("input[name^='req_id_']", tableRow), columnValue(row, requirements.headers, ["ID requisito", "ID HU / Req."]));
    setControlValue($("input[name^='req_hu_']", tableRow), columnValue(row, requirements.headers, ["HU"]));
    setControlValue($("input[name^='req_cases_']", tableRow), columnValue(row, requirements.headers, ["IDs casos de prueba"]));
  });

  findSectionRows(rows, "5. Tipos de prueba ejecutados").slice(1).forEach((row) => {
    const label = LEGACY_TEST_TYPE_LABELS[normalizeText(row[0])] || row[0];
    const index = TEST_TYPES.findIndex((type) => normalizeText(type.label) === normalizeText(label));
    if (index < 0) return;
    setByName(`test_done_${index}`, row[1]);
    setByName(`test_result_${index}`, row[2]);
    const detail = String(row[3] || "");
    if (TEST_TYPES[index].detail === "uat") {
      setByName("test_uat_date", (detail.match(/Fecha:\s*([0-9-]+)/i) || [])[1] || "");
      setByName("test_uat_approver", (detail.match(/Aprobador:\s*([^·]+)/i) || [])[1] || "");
    } else if (TEST_TYPES[index].detail === "platforms") {
      setByName("test_platforms", detail);
    } else {
      setByName(`test_obs_${index}`, detail);
    }
  });

  fillTableByStaticFirstColumn("defectsTable", findSectionRows(rows, "6. Gestion de defectos"), (tableRow, row) => {
    setControlValue($("input[name^='def_found_']", tableRow), row[1]);
    setControlValue($("input[name^='def_closed_']", tableRow), row[2]);
    setControlValue($("input[name^='def_reopened_']", tableRow), row[3]);
    setControlValue($("input[name^='def_accepted_']", tableRow), row[5]);
    setControlValue($("input[name^='def_obs_']", tableRow), row[6]);
  });

  risks.data.forEach((row, index) => {
    const tableRow = $$("#risksTable tbody tr")[index];
    if (!tableRow) return;
    setControlValue($("input[name^='risk_id_']", tableRow), columnValue(row, risks.headers, ["ID bug", "Bug / Riesgo"]));
    setControlValue($("textarea[name^='risk_desc_']", tableRow), columnValue(row, risks.headers, ["Descripcion"]));
    setControlValue($("select[name^='risk_impact_']", tableRow), columnValue(row, risks.headers, ["Impacto"]));
    setControlValue($("input[name^='risk_approver_']", tableRow), columnValue(row, risks.headers, ["Aceptado por", "Aprobador"]));
    setControlValue($("input[name^='risk_date_']", tableRow), columnValue(row, risks.headers, ["Fecha de aceptacion", "Fecha compromiso"]));
    setControlValue($("input[name^='risk_obs_']", tableRow), columnValue(row, risks.headers, ["Observaciones", "Mitigacion"]));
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
    if (control.name === "estado_documento") return false;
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
  // Punto 3: solo cantidad de ciclos y enlace.
  const cycles = numberValue("ciclos_cantidad");
  const cyclesLink = String($("[name='ciclos_link']")?.value || "").trim();

  // Punto 4: un requisito esta cubierto si tiene al menos un ID de caso de prueba.
  let filledRequirements = 0;
  let coveredRequirements = 0;
  let totalCases = 0;
  $$("#requirementsTable tbody tr").forEach((row) => {
    const reqId = $("input[name^='req_id_']", row).value.trim();
    const hu = $("input[name^='req_hu_']", row).value.trim();
    const caseIds = parseCaseIds($("input[name^='req_cases_']", row).value);
    const filled = Boolean(reqId || hu || caseIds.length);
    $("input[name^='req_count_']", row).value = String(caseIds.length);
    $("input[name^='req_status_']", row).value = filled ? (caseIds.length ? "Cubierto" : "Sin casos") : "";
    if (!filled) return;
    filledRequirements += 1;
    totalCases += caseIds.length;
    if (caseIds.length) coveredRequirements += 1;
  });
  const reqCoverage = filledRequirements ? coveredRequirements / filledRequirements : 0;

  // Punto 6: abiertos = encontrados + reabiertos - cerrados.
  let criticalOpen = 0;
  let highOpen = 0;
  $$("#defectsTable tbody tr").forEach((row, index) => {
    const found = numberValue(`def_found_${index}`);
    const closed = numberValue(`def_closed_${index}`);
    const reopened = numberValue(`def_reopened_${index}`);
    const open = Math.max(found + reopened - closed, 0);
    $(`[name="def_open_${index}"]`).value = open;
    if (index === 0) criticalOpen = open;
    if (index === 1) highOpen = open;
  });

  $("#kpiCoverage").textContent = pct(reqCoverage);
  $("#kpiRequirements").textContent = `${coveredRequirements}/${filledRequirements}`;
  $("#kpiCases").textContent = String(totalCases);
  $("#kpiCritical").textContent = String(criticalOpen);
  $("#kpiHigh").textContent = String(highOpen);
  $("#kpiCycles").textContent = String(cycles);
  setKpiStatus("#kpiCoverage", filledRequirements && reqCoverage >= 1 ? "ok" : reqCoverage >= .8 ? "warn" : "bad");
  setKpiStatus("#kpiRequirements", filledRequirements && coveredRequirements === filledRequirements ? "ok" : coveredRequirements ? "warn" : "bad");
  setKpiStatus("#kpiCases", totalCases > 0 ? "ok" : "bad");
  setKpiStatus("#kpiCritical", criticalOpen === 0 ? "ok" : "bad");
  setKpiStatus("#kpiHigh", highOpen === 0 ? "ok" : "bad");
  setKpiStatus("#kpiCycles", cycles >= 1 ? "ok" : "bad");

  // Punto 8: subtareas Jira. "Documentacion y testware" (indice 3) puede quedar Pendiente o En ejecucion.
  const evidencePending = $$("select[name^='ev_status_']").some((item) => item.name !== "ev_status_3" && item.value === "Pendiente");
  const requiredSubtasksComplete = [0, 1, 2, 3].every((index) => {
    const name = $(`[name="ev_jira_name_${index}"]`)?.value.trim();
    const status = $(`[name="ev_status_${index}"]`)?.value;
    if (index === 3) return Boolean(name) && ["Completado", "En ejecucion", "Pendiente"].includes(status);
    return Boolean(name) && status === "Completado";
  });

  // Punto 5: tipos obligatorios y detalle de E2E / UAT.
  const mandatoryTestTypesComplete = TEST_TYPES.every((type, index) => !type.required || $(`[name="test_done_${index}"]`)?.value === "Si");
  const e2eWithoutPlatforms = $(`[name="test_done_${E2E_INDEX}"]`)?.value === "Si" && !$("[name='test_platforms']")?.value.trim();
  const uatIncomplete = $(`[name="test_done_${UAT_INDEX}"]`)?.value === "Si"
    && (!$("[name='test_uat_date']")?.value || !$("[name='test_uat_approver']")?.value.trim());

  // Punto 7: cada bug aceptado necesita quien lo acepto y la fecha.
  const acceptedWithoutApproval = $$("#risksTable tbody tr").filter((row) => {
    const hasBug = $("input[name^='risk_id_']", row).value.trim() || $("textarea[name^='risk_desc_']", row).value.trim();
    const approver = $("input[name^='risk_approver_']", row).value.trim();
    const date = $("input[name^='risk_date_']", row).value;
    return hasBug && (!approver || !date);
  }).length;

  const checks = {
    critical: criticalOpen <= 0,
    high: highOpen <= 0,
    trace: filledRequirements > 0 && coveredRequirements === filledRequirements,
    testTypes: mandatoryTestTypesComplete,
    subtasks: requiredSubtasksComplete,
    accepted: acceptedWithoutApproval === 0
  };

  const reasons = [];
  if (!checks.critical) reasons.push("existen bugs criticos abiertos");
  if (!checks.high) reasons.push("existen bugs altos abiertos");
  if (!checks.trace) {
    reasons.push(filledRequirements
      ? `${filledRequirements - coveredRequirements} requisito(s) sin casos de prueba asociados`
      : "no hay requisitos diligenciados");
  }
  if (!checks.testTypes) reasons.push("faltan tipos de prueba obligatorios: Funcionales, Regresivas y End to end");
  if (!checks.subtasks) reasons.push("faltan subtareas Jira obligatorias; Documentacion y testware puede quedar Pendiente o En ejecucion");
  if (!checks.accepted) reasons.push(`${acceptedWithoutApproval} bug(s) aceptado(s) sin quien lo acepto o sin fecha`);
  if (evidencePending) reasons.push("hay evidencias pendientes");
  if (cycles < 1) reasons.push("no se registro la cantidad de ciclos");
  if (!cyclesLink) reasons.push("falta el link de los ciclos");
  if (e2eWithoutPlatforms) reasons.push("las pruebas End to end no indican las plataformas integradas");
  if (uatIncomplete) reasons.push("UAT y aceptacion sin fecha o sin aprobador");

  Object.entries({
    critCritical: checks.critical,
    critHigh: checks.high,
    critTrace: checks.trace,
    critTestTypes: checks.testTypes,
    critSubtasks: checks.subtasks,
    critAccepted: checks.accepted
  }).forEach(([id, ok]) => {
    $(`#${id}`).textContent = ok ? "Si" : "No";
    setStatus($(`#${id}`).closest(".criterion"), ok);
  });

  let concept = "GO CONDICIONADO";
  if (Object.values(checks).every(Boolean) && !evidencePending && cycles >= 1 && cyclesLink && !e2eWithoutPlatforms && !uatIncomplete) {
    concept = "GO";
  }
  if (!checks.critical || !checks.high || !checks.testTypes || !checks.subtasks || !checks.accepted || evidencePending) {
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
    format: 3,
    appVersion: APP_VERSION,
    certificationId: currentCertificationId,
    fields,
    requirements: $$("#requirementsTable tbody tr").map((row) => editableControls(row).map((control) => control.value)),
    risks: $$("#risksTable tbody tr").map((row) => editableControls(row).map((control) => control.value))
  };
}

/** Convierte un borrador de 1.6.0 o anterior (formato 2) al formato 3. */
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

function applyData(data) {
  if (data?.format === 2) data = migrateDraftV2(data);
  if (!data || data.format !== 3) {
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
  fillGroup($$("#requirementsTable tbody tr"), data.requirements);
  fillGroup($$("#risksTable tbody tr"), data.risks);
  applyRolePermissions();
  recalc();
}

function applyLegacyData(data) {
  // Formato 1 (versiones muy antiguas): campos sueltos por nombre; se restauran los que aun existen.
  while ($$("#requirementsTable tbody tr").length < (data.requirements || 1)) addRequirement();
  while ($$("#risksTable tbody tr").length < (data.risks || 1)) addRisk();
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
  rebuildDynamicAreas({ requirements: 1, risks: 1 });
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
      <tr><th>Cobertura requisitos</th><td>${$("#kpiCoverage").textContent}</td></tr>
      <tr><th>Requisitos trazados</th><td>${$("#kpiRequirements").textContent}</td></tr>
      <tr><th>Casos de prueba</th><td>${$("#kpiCases").textContent}</td></tr>
      <tr><th>Bugs criticos abiertos</th><td>${$("#kpiCritical").textContent}</td></tr>
      <tr><th>Bugs altos abiertos</th><td>${$("#kpiHigh").textContent}</td></tr>
      <tr><th>Ciclos ejecutados</th><td>${$("#kpiCycles").textContent}</td></tr>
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
    addSectionRows(rows, "3. Ciclos de prueba", fieldGridRows("ciclos"));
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
    pagebreak: { mode: ["css", "legacy"], avoid: ["tr", ".kpi", ".criterion", ".print-note", ".certificate-footer"] }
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
  if (!confirm("Desea limpiar el formulario? Se eliminaran tambien los requisitos y bugs aceptados agregados.")) return;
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

rebuildDynamicAreas({ requirements: 1, risks: 1 });
recalc();
restoreSession();
initSiteNav({ page: "acta", onLogout: logout });
