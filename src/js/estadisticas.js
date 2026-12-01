"use strict";
/* Pagina de estadisticas: solo Administrador y Coordinador. Usa la base local (localStorage). */

function folderSummary() {
  try {
    const data = JSON.parse(sessionStorage.getItem(folderSummaryKey) || "null");
    return data && typeof data === "object" ? data : { excel: 0, pdf: 0, total: 0 };
  } catch {
    return { excel: 0, pdf: 0, total: 0 };
  }
}

/** Muestra el contenido segun la sesion: sin sesion -> invita a ingresar; analista -> sin permiso. */
function guardStatsPage() {
  const user = readSession();
  const content = $("#statsContent");
  const gate = $("#statsGate");
  if (user && roleCanViewStats(user.role)) {
    gate.hidden = true;
    content.hidden = false;
    $("#statsUser").textContent = user.label;
    return true;
  }
  content.hidden = true;
  gate.hidden = false;
  if (user) {
    $("#gateTitle").textContent = "Tu rol no tiene acceso a estadisticas";
    $("#gateMessage").textContent = `Ingresaste como ${user.label}. Las estadisticas son para Administrador y Coordinador.`;
    $("#gateAction").textContent = "Volver al acta";
    $("#gateAction").href = PAGES.acta;
  } else {
    $("#gateTitle").textContent = "Ingresa para ver las estadisticas";
    $("#gateMessage").textContent = "Esta seccion esta disponible para Administrador y Coordinador.";
    $("#gateAction").textContent = "Ingresar";
    $("#gateAction").href = `${PAGES.acta}?next=${PAGES.estadisticas}`;
  }
  return false;
}

function renderStats() {
  const period = $("#statsPeriod")?.value || "month";
  const { records, buckets, severityTotals } = summarizeStats(period);
  const processedFiles = new Set(records.flatMap((record) => (record.files || []).map((file) => `${record.id}:${file.filename || file.name || ""}`))).size;
  const totals = buckets.reduce((acc, item) => {
    acc.certifications += item.certifications;
    acc.approved += item.approved;
    acc.cycles += item.cycles;
    acc.cases += item.cases;
    acc.stories += item.stories;
    acc.bugs += item.bugs;
    acc.reopened += item.reopened;
    acc.coverageSum += item.approvedCoverageSum;
    acc.coverageCount += item.approvedCoverageCount;
    return acc;
  }, { certifications: 0, approved: 0, cycles: 0, cases: 0, stories: 0, bugs: 0, reopened: 0, coverageSum: 0, coverageCount: 0 });
  const folder = folderSummary();
  const avgCoverage = totals.coverageCount ? totals.coverageSum / totals.coverageCount : 0;
  $("#statsCount").textContent = `${records.length} certificaciones · ${processedFiles} archivos`;
  $("#statsSummary").innerHTML = [
    ["Certificaciones", totals.certifications],
    ["Aprobadas", totals.approved],
    ["Archivos procesados", processedFiles],
    ["Archivos carpeta", folder.total ? `${folder.excel} Excel / ${folder.pdf} PDF` : "Sin carpeta"],
    ["Casos ejecutados", totals.cases],
    ["Cobertura aprobada prom.", `${avgCoverage.toFixed(1)}%`],
    ["Ciclos ejecutados", totals.cycles],
    ["Historias / requisitos", totals.stories],
    ["Bugs encontrados", totals.bugs],
    ["Incidentes reabiertos", totals.reopened]
  ].map(([label, value]) => `<div class="stat-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(formatNumber(value))}</strong></div>`).join("");
  const maxCases = Math.max(1, ...buckets.map((item) => item.cases));
  $("#statsChart").innerHTML = buckets.length
    ? buckets.map((item) => {
      const coverage = item.approvedCoverageCount ? item.approvedCoverageSum / item.approvedCoverageCount : 0;
      return `<div class="chart-row"><span>${escapeHtml(item.period)}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.max(5, item.cases / maxCases * 100)}%"></div></div><strong>${formatNumber(item.cases)} casos / ${coverage.toFixed(1)}%</strong></div>`;
    }).join("")
    : "<p>No hay estadisticas registradas todavia.</p>";
  $("#statsPivotTable tbody").innerHTML = buckets.map((item) => {
    const coverage = item.approvedCoverageCount ? item.approvedCoverageSum / item.approvedCoverageCount : 0;
    return `<tr><td>${escapeHtml(item.period)}</td><td>${item.certifications}</td><td>${item.approved}</td><td>${item.cycles}</td><td>${item.cases}</td><td>${item.stories}</td><td>${item.bugs}</td><td>${item.reopened}</td><td>${coverage.toFixed(1)}%</td></tr>`;
  }).join("");
  $("#statsSeverityTable tbody").innerHTML = severityTotals.map((item) => (
    `<tr><td>${escapeHtml(item.severity)}</td><td>${item.found}</td><td>${item.closed}</td><td>${item.reopened}</td><td>${item.open}</td><td>${item.accepted}</td></tr>`
  )).join("");
}

function exportStatsDatabase() {
  const blob = new Blob([JSON.stringify(statsRecords(), null, 2)], { type: "application/json" });
  downloadBlob(blob, `base_estadisticas_certificacion_${new Date().toISOString().slice(0, 10)}.json`);
}

async function importStatsDatabase(file) {
  if (!file) return;
  try {
    const incoming = JSON.parse(await file.text());
    if (!Array.isArray(incoming)) throw new Error("Formato invalido");
    // v1.5: se fusiona con la base actual (por ID) en lugar de reemplazarla.
    const byId = new Map(statsRecords().map((record) => [record.id, record]));
    let added = 0;
    let updated = 0;
    incoming.forEach((record) => {
      if (!record || !record.id) return;
      const previous = byId.get(record.id);
      if (!previous) {
        byId.set(record.id, record);
        added += 1;
      } else if (String(record.updatedAt || "") > String(previous.updatedAt || "")) {
        byId.set(record.id, record);
        updated += 1;
      }
    });
    saveStatsRecords([...byId.values()]);
    renderStats();
    showPopup({ title: "Base de estadisticas fusionada", message: `${added} certificaciones nuevas y ${updated} actualizadas.`, detail: `Total en la base: ${byId.size}` });
  } catch {
    showPopup({ type: "error", title: "No fue posible cargar la base", message: "Usa un JSON exportado desde esta herramienta." });
  } finally {
    $("#statsFileInput").value = "";
  }
}

function clearStatsDatabase() {
  if (!confirm("Desea limpiar las estadisticas locales?")) return;
  saveStatsRecords([]);
  renderStats();
}

["input", "click", "keydown"].forEach((type) => document.addEventListener(type, refreshSessionActivity, { passive: true }));
setInterval(() => { if (!readSession()) { guardStatsPage(); renderSiteNav(); } }, 60 * 1000);
$("#feedbackClose").addEventListener("click", hidePopup);
$("#statsPeriod").addEventListener("change", renderStats);
$("#btnExportStats").addEventListener("click", exportStatsDatabase);
$("#btnImportStats").addEventListener("click", () => $("#statsFileInput").click());
$("#statsFileInput").addEventListener("change", (event) => importStatsDatabase(event.target.files[0]));
$("#btnClearStats").addEventListener("click", clearStatsDatabase);

initSiteNav({ page: "estadisticas" });
if (guardStatsPage()) renderStats();
