"use strict";
/* Pagina de estadisticas: solo Administrador y Aprobador QA. Usa la base local (localStorage). */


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
    $("#gateTitle").textContent = "Tu rol no tiene acceso a estadísticas";
    $("#gateMessage").textContent = `Ingresaste como ${user.label}. Las estadísticas son para Administrador y Aprobador QA.`;
    $("#gateAction").textContent = "Volver al acta";
    $("#gateAction").href = PAGES.acta;
  } else {
    $("#gateTitle").textContent = "Ingresa para ver las estadísticas";
    $("#gateMessage").textContent = "Esta sección está disponible para Administrador y Aprobador QA.";
    $("#gateAction").textContent = "Ingresar";
    $("#gateAction").href = `${PAGES.acta}?next=${PAGES.estadisticas}`;
  }
  return false;
}

const SEVERITY_LABELS = { Critica: "Crítica" };
const CONCEPTS = [
  { key: "GO", cls: "go" },
  { key: "GO CONDICIONADO", cls: "conditional" },
  { key: "NO GO", cls: "nogo" }
];

function statCard(label, value, note = "", cls = "") {
  return `<div class="stat-card ${cls}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong>${note ? `<small>${escapeHtml(note)}</small>` : ""}</div>`;
}

function renderStats() {
  const period = $("#statsPeriod")?.value || "month";
  fillTeamFilter();
  const team = $("#statsTeam")?.value || "";
  const { records, buckets, severityTotals } = summarizeStats(period, team);
  renderTeamTable();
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
  const avgCoverage = totals.coverageCount ? totals.coverageSum / totals.coverageCount : 0;
  const approvalRate = totals.certifications ? Math.round(totals.approved / totals.certifications * 100) : 0;
  const openCriticalHigh = severityTotals.slice(0, 2).reduce((sum, item) => sum + item.open, 0);
  $("#statsCount").textContent = `${records.length} certificaci${records.length === 1 ? "ón" : "ones"}`;

  $("#statsSummary").innerHTML = [
    statCard("Certificaciones", formatNumber(totals.certifications), `${formatNumber(totals.approved)} aprobadas`),
    statCard("Tasa de aprobación", `${approvalRate}%`, "Actas certificadas", approvalRate >= 80 ? "ok" : approvalRate ? "warn" : ""),
    statCard("Casos de prueba", formatNumber(totals.cases), `${formatNumber(totals.stories)} requisitos trazados`),
    statCard("Bugs encontrados", formatNumber(totals.bugs), `${formatNumber(openCriticalHigh)} críticos o altos abiertos`, openCriticalHigh ? "bad" : "")
  ].join("");
  $("#statsSecondary").innerHTML = [
    ["Cobertura promedio aprobadas", `${avgCoverage.toFixed(0)}%`],
    ["Ciclos ejecutados", formatNumber(totals.cycles)],
    ["Bugs reabiertos", formatNumber(totals.reopened)]
  ].map(([label, value]) => `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("");

  const maxCerts = Math.max(1, ...buckets.map((item) => item.certifications));
  $("#statsChart").innerHTML = buckets.length
    ? buckets.map((item) => `
      <div class="chart-row">
        <span>${escapeHtml(item.period)}</span>
        <div class="bar-track" title="${item.certifications} certificaciones, ${item.approved} aprobadas">
          <div class="bar-fill total" style="width:${item.certifications / maxCerts * 100}%"></div>
          <div class="bar-fill approved" style="width:${item.approved / maxCerts * 100}%"></div>
        </div>
        <strong>${formatNumber(item.certifications)} <small>· ${formatNumber(item.approved)} aprob.</small></strong>
      </div>`).join("")
    : `<p class="empty">Aún no hay certificaciones. Se registran al exportar el PDF de un acta.</p>`;

  const conceptCounts = CONCEPTS.map((concept) => ({
    ...concept,
    count: records.filter((record) => (record.metrics?.concept || "") === concept.key).length
  }));
  const conceptTotal = Math.max(1, records.length);
  $("#statsConcepts").innerHTML = records.length
    ? conceptCounts.map((item) => `
      <div class="concept-row ${item.cls}">
        <span>${item.key}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${item.count / conceptTotal * 100}%"></div></div>
        <strong>${item.count} <small>· ${Math.round(item.count / conceptTotal * 100)}%</small></strong>
      </div>`).join("")
    : `<p class="empty">Sin datos todavía.</p>`;

  $("#statsPivotTable tbody").innerHTML = buckets.length ? buckets.map((item) => {
    const coverage = item.approvedCoverageCount ? item.approvedCoverageSum / item.approvedCoverageCount : 0;
    return `<tr><td>${escapeHtml(item.period)}</td><td>${item.certifications}</td><td>${item.approved}</td><td>${item.cycles}</td><td>${item.cases}</td><td>${item.stories}</td><td>${item.bugs}</td><td>${item.reopened}</td><td>${coverage.toFixed(0)}%</td></tr>`;
  }).join("") : `<tr><td colspan="9" class="empty">Sin certificaciones registradas.</td></tr>`;
  $("#statsSeverityTable tbody").innerHTML = severityTotals.map((item) => (
    `<tr><td>${escapeHtml(SEVERITY_LABELS[item.severity] || item.severity)}</td><td>${item.found}</td><td>${item.closed}</td><td>${item.reopened}</td><td class="${item.open ? "open" : ""}">${item.open}</td><td>${item.accepted}</td></tr>`
  )).join("");
}

function teamOf(record) {
  return String(record.team || "").trim() || "Sin equipo";
}

function fillTeamFilter() {
  const select = $("#statsTeam");
  if (!select) return;
  const current = select.value;
  const teams = [...new Set(statsRecords().map(teamOf))].sort((a, b) => a.localeCompare(b, "es"));
  select.innerHTML = `<option value="">Todos los equipos</option>${teams.map((team) => `<option>${escapeHtml(team)}</option>`).join("")}`;
  select.value = teams.includes(current) ? current : "";
}

/** Tabla por equipo: siempre sobre todas las certificaciones, para comparar equipos. */
function renderTeamTable() {
  const groups = new Map();
  statsRecords().forEach((record) => {
    const key = teamOf(record);
    if (!groups.has(key)) groups.set(key, { team: key, certs: 0, approved: 0, go: 0, cases: 0, bugs: 0, covSum: 0, covCount: 0 });
    const group = groups.get(key);
    const metrics = record.metrics || {};
    group.certs += 1;
    group.cases += Number(metrics.casesExecuted || 0);
    group.bugs += Number(metrics.bugsTotal || 0);
    if (metrics.concept === "GO") group.go += 1;
    if (["Aprobado", "Cerrado"].includes(metrics.status)) {
      group.approved += 1;
      group.covSum += Number(metrics.approvedCoverage || metrics.requirementCoverage || 0);
      group.covCount += 1;
    }
  });
  const rows = [...groups.values()].sort((a, b) => b.certs - a.certs);
  $("#statsTeamTable tbody").innerHTML = rows.length
    ? rows.map((row) => `<tr><td>${escapeHtml(row.team)}</td><td>${row.certs}</td><td>${row.approved}</td><td>${row.go}</td><td>${formatNumber(row.cases)}</td><td>${row.bugs}</td><td>${row.covCount ? (row.covSum / row.covCount).toFixed(0) : 0}%</td></tr>`).join("")
    : `<tr><td colspan="7" class="empty">Sin certificaciones registradas.</td></tr>`;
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
    showPopup({ title: "Base de estadísticas fusionada", message: `${added} certificaciones nuevas y ${updated} actualizadas.`, detail: `Total en la base: ${byId.size}` });
  } catch {
    showPopup({ type: "error", title: "No fue posible cargar la base", message: "Usa un JSON exportado desde esta herramienta." });
  } finally {
    $("#statsFileInput").value = "";
  }
}

function clearStatsDatabase() {
  if (!confirm("¿Desea borrar las estadísticas guardadas en este navegador?")) return;
  saveStatsRecords([]);
  renderStats();
}

["input", "click", "keydown"].forEach((type) => document.addEventListener(type, refreshSessionActivity, { passive: true }));
setInterval(() => { if (!readSession()) { guardStatsPage(); renderSiteNav(); } }, 60 * 1000);
$("#feedbackClose").addEventListener("click", hidePopup);
$("#statsPeriod").addEventListener("change", renderStats);
$("#statsTeam").addEventListener("change", renderStats);
$("#btnExportStats").addEventListener("click", exportStatsDatabase);
$("#btnImportStats").addEventListener("click", () => $("#statsFileInput").click());
$("#statsFileInput").addEventListener("change", (event) => importStatsDatabase(event.target.files[0]));
$("#btnClearStats").addEventListener("click", clearStatsDatabase);

initSiteNav({ page: "estadisticas" });
if (guardStatsPage()) {
  renderStats();
  // En modo servidor la base de estadisticas es compartida: se trae del backend.
  storeReady.then(async () => {
    if (Store.mode !== "servidor") return;
    $("#btnImportStats").hidden = true;
    $("#btnClearStats").hidden = true;
    await Store.pullStats().catch(() => null);
    renderStats();
  });
}
