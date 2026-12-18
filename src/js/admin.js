"use strict";
/*
 * Paginas de administracion (solo Administrador): Usuarios, Parametros, Catalogos y Auditoria.
 * Los datos se guardan con Store: en el servidor (OpenShift) o en este navegador (demo).
 */
const page = document.body.dataset.page;

function adminError(selector, message) {
  const box = $(selector);
  if (box) box.textContent = message || "";
}

/* =========================== Usuarios =========================== */
const ROLE_HELP = {
  analista: "Diligencia sus actas, las envía a revisión y exporta el PDF cuando se aprueban. No ve estadísticas.",
  coordinador: "Revisa las actas, puede corregirlas y las aprueba o rechaza con comentario. Ve estadísticas.",
  administrador: "Lo mismo que el Aprobador QA, más usuarios, parámetros, catálogos y auditoría."
};
let editingUserId = null;

function slugId(text) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, ".").replace(/^\.+|\.+$/g, "").slice(0, 60);
}

function renderUsers() {
  const query = $("#userSearch").value.trim().toLowerCase();
  const role = $("#userRole").value;
  const me = readSession();
  const list = users.filter((user) => (!role || user.role === role)
    && (!query || `${user.label} ${user.email} ${user.team} ${user.id}`.toLowerCase().includes(query)));
  $("#usersTable tbody").innerHTML = list.length ? list.map((user) => `
    <tr class="${user.active ? "" : "inactive"}" data-user="${escapeHtml(user.id)}">
      <td><strong>${escapeHtml(user.label)}</strong><small class="block">${escapeHtml(user.email || user.id)}</small></td>
      <td><span class="role-chip ${escapeHtml(user.role)}">${escapeHtml(ROLE_NAMES[user.role] || user.role)}</span></td>
      <td>${escapeHtml(user.team || "—")}</td>
      <td><button type="button" class="switch" role="switch" aria-checked="${user.active}" aria-label="Activo: ${escapeHtml(user.label)}" data-toggle="${escapeHtml(user.id)}" ${me?.id === user.id ? "disabled title=\"No puedes desactivar tu propio usuario\"" : ""}><span></span></button></td>
      <td><button type="button" class="btn small" data-edit="${escapeHtml(user.id)}">Editar</button></td>
    </tr>`).join("") : `<tr><td colspan="5" class="empty">No hay usuarios con ese filtro.</td></tr>`;
  const count = (r) => users.filter((user) => user.active && user.role === r).length;
  $("#userCounters").innerHTML = [
    ["Usuarios activos", `${users.filter((user) => user.active).length} de ${users.length}`, "review"],
    ["Analistas", count("analista"), "draft"],
    ["Aprobadores", count("coordinador"), "draft"],
    ["Administradores", count("administrador"), "approved"]
  ].map(([label, value, cls]) => `<div class="inbox-counter ${cls}">${label}<strong>${value}</strong></div>`).join("");
}

function fillUserForm(user) {
  editingUserId = user ? user.id : null;
  $("#userFormTitle").textContent = user ? "Editar usuario" : "Nuevo usuario";
  $("#uLabel").value = user?.label || "";
  $("#uId").value = user?.id || "";
  $("#uId").readOnly = Boolean(user);
  $("#uEmail").value = user?.email || "";
  $("#uRole").value = user?.role || "analista";
  $("#uTeam").value = user?.team || "";
  $("#uRoleHelp").textContent = ROLE_HELP[$("#uRole").value];
  adminError("#userError", "");
}

async function saveUserList(list, auditAction, target, detail) {
  if (!list.some((user) => user.active && user.role === "administrador")) {
    throw new Error("Debe quedar al menos un Administrador activo.");
  }
  await storeReady;
  await Store.saveUsers(list);
  setUsers(list);
  localStorage.setItem(USERS_KEY, JSON.stringify(users));
  audit(auditAction, target, detail, "admin");
  renderUsers();
}

async function submitUser(event) {
  event.preventDefault();
  const label = $("#uLabel").value.trim();
  const id = ($("#uId").value.trim() || slugId(label)).toLowerCase();
  const role = $("#uRole").value;
  if (!label) return adminError("#userError", "Escribe el nombre completo.");
  if (!/^[a-z0-9._-]+$/.test(id)) return adminError("#userError", "El usuario solo puede tener minúsculas, números, punto, guion y guion bajo.");
  if (!editingUserId && users.some((user) => user.id === id)) return adminError("#userError", `Ya existe el usuario «${id}».`);
  const me = readSession();
  if (editingUserId === me?.id && role !== "administrador") return adminError("#userError", "No puedes quitarte el rol de Administrador.");
  const record = { id, label, role, email: $("#uEmail").value.trim(), team: $("#uTeam").value.trim(), active: true };
  const list = editingUserId
    ? users.map((user) => (user.id === editingUserId ? { ...user, ...record, active: user.active } : user))
    : [...users, record];
  try {
    await saveUserList(list, editingUserId ? "Editó usuario" : "Creó usuario", label, `${ROLE_NAMES[role]}${record.team ? ` · ${record.team}` : ""}`);
    showPopup({ title: editingUserId ? "Usuario actualizado" : "Usuario creado", message: `${label} (${id}) ya puede ingresar como ${ROLE_NAMES[role]}.` });
    fillUserForm(null);
  } catch (error) {
    adminError("#userError", error.message || "No se pudo guardar.");
  }
}

async function toggleUser(id) {
  const target = users.find((user) => user.id === id);
  if (!target || readSession()?.id === id) return;
  const list = users.map((user) => (user.id === id ? { ...user, active: !user.active } : user));
  try {
    await saveUserList(list, target.active ? "Desactivó usuario" : "Activó usuario", target.label, target.active ? "Ya no puede ingresar; su historial se conserva" : "Puede volver a ingresar");
  } catch (error) {
    showPopup({ type: "error", title: "No se pudo cambiar", message: error.message });
  }
}

function initUsers() {
  $("#dlEquipos").innerHTML = catalogs.equipos.filter((item) => item.active).map((item) => `<option value="${escapeHtml(item.name)}"></option>`).join("");
  renderUsers();
  fillUserForm(null);
  $("#userSearch").addEventListener("input", renderUsers);
  $("#userRole").addEventListener("change", renderUsers);
  $("#btnNewUser").addEventListener("click", () => { fillUserForm(null); $("#uLabel").focus(); });
  $("#btnCancelUser").addEventListener("click", () => fillUserForm(null));
  $("#uRole").addEventListener("change", () => { $("#uRoleHelp").textContent = ROLE_HELP[$("#uRole").value]; });
  $("#uLabel").addEventListener("input", () => { if (!editingUserId) $("#uId").placeholder = slugId($("#uLabel").value) || "se genera del nombre"; });
  $("#userForm").addEventListener("submit", submitUser);
  $("#usersTable").addEventListener("click", (event) => {
    const edit = event.target.closest("[data-edit]");
    if (edit) { fillUserForm(users.find((user) => user.id === edit.dataset.edit)); $("#uLabel").focus(); return; }
    const toggle = event.target.closest("[data-toggle]");
    if (toggle) toggleUser(toggle.dataset.toggle);
  });
}

/* =========================== Parametros =========================== */
const PARAM_ROWS = [
  { key: "coverage", name: "Cobertura de requisitos para GO", help: "Porcentaje de requisitos con al menos un caso de prueba. Si no se alcanza: GO CONDICIONADO.", unit: "%", step: 5, min: 0, max: 100 },
  { key: "minCycles", name: "Ciclos mínimos ejecutados", help: "Además se exige el link de los ciclos en Jira / Xray. Si no se alcanza: GO CONDICIONADO.", unit: "", step: 1, min: 1, max: 10 },
  { key: "maxCritical", name: "Bugs críticos abiertos permitidos", help: "Por encima de este número el concepto es NO GO.", unit: "", step: 1, min: 0, max: 10 },
  { key: "maxHigh", name: "Bugs altos abiertos permitidos", help: "Por encima de este número el concepto es NO GO.", unit: "", step: 1, min: 0, max: 10 }
];
let draftParams = null;

function renderParams() {
  const current = conceptParams;
  $("#paramVersion").textContent = `v${current.version}${current.publishedAt ? ` · ${new Date(current.publishedAt).toLocaleDateString("es-CO")}` : " (fábrica)"}`;
  $("#paramRows").innerHTML = PARAM_ROWS.map((row) => {
    const value = draftParams[row.key];
    const changed = value !== current[row.key];
    return `<div class="param-row">
      <span><strong>${row.name}</strong><small>${row.help}</small></span>
      <span class="stepper">
        <button type="button" data-step="${row.key}" data-dir="-1" aria-label="Disminuir ${row.name}">−</button>
        <output class="${changed ? "changed" : ""}" id="param_${row.key}">${value}${row.unit}</output>
        <button type="button" data-step="${row.key}" data-dir="1" aria-label="Aumentar ${row.name}">+</button>
      </span>
    </div>`;
  }).join("");
  $("#paramTypes").innerHTML = TEST_TYPE_NAMES.map((name, index) => `
    <label><input type="checkbox" data-type="${index}" ${draftParams.requiredTypes.includes(index) ? "checked" : ""}> ${escapeHtml(name)}</label>`).join("");
  const versions = [{ ...current, current: true }, ...[...current.history].reverse()];
  $("#paramHistory").innerHTML = versions.map((item) => `<li class="${item.current ? "h-aprobada" : ""}">
    <strong>v${item.version}${item.current ? " · vigente" : ""}</strong>
    <small>${escapeHtml(item.publishedBy || "")}${item.publishedAt ? ` · ${new Date(item.publishedAt).toLocaleDateString("es-CO")}` : ""}</small>
    <small>Cobertura ${item.coverage}% · ciclos ${item.minCycles} · críticos ${item.maxCritical} · altos ${item.maxHigh} · obligatorios: ${(item.requiredTypes || []).map((i) => TEST_TYPE_NAMES[i]).join(", ") || "ninguno"}</small>
  </li>`).join("");
  $("#btnPublishParams").textContent = `Publicar versión v${current.version + 1}`;
  $("#btnPublishParams").disabled = !paramsChanged();
  simulate();
}

function paramsChanged() {
  return PARAM_ROWS.some((row) => draftParams[row.key] !== conceptParams[row.key])
    || draftParams.requiredTypes.slice().sort().join() !== conceptParams.requiredTypes.slice().sort().join();
}

function simulate() {
  const coverage = Number($("#simCoverage").value) || 0;
  const cycles = Number($("#simCycles").value) || 0;
  const critical = Number($("#simCritical").value) || 0;
  const high = Number($("#simHigh").value) || 0;
  let result = "GO";
  let why = "Cumple todos los parámetros (con el resto de criterios completos).";
  if (critical > draftParams.maxCritical || high > draftParams.maxHigh) {
    result = "NO GO";
    why = critical > draftParams.maxCritical
      ? `Tiene ${critical} bug(s) crítico(s) abierto(s) y se permiten ${draftParams.maxCritical}.`
      : `Tiene ${high} bug(s) alto(s) abierto(s) y se permiten ${draftParams.maxHigh}.`;
  } else if (coverage < draftParams.coverage || cycles < draftParams.minCycles) {
    result = "GO CONDICIONADO";
    why = coverage < draftParams.coverage
      ? `La cobertura (${coverage}%) no alcanza el ${draftParams.coverage}% exigido.`
      : `Tiene ${cycles} ciclo(s) y se exigen ${draftParams.minCycles}.`;
  }
  $("#simResult").textContent = result;
  $("#simResult").className = result === "GO" ? "" : result === "NO GO" ? "nogo" : "conditional";
  $("#simWhy").textContent = why;
}

async function publishParams() {
  if (!paramsChanged()) return;
  const me = readSession();
  const previous = conceptParams;
  const { history, ...previousSnapshot } = previous;
  const next = normalizeParams({
    ...draftParams,
    version: previous.version + 1,
    publishedAt: new Date().toISOString(),
    publishedBy: me?.label || "Administrador",
    history: [...previous.history, previousSnapshot].slice(-50)
  });
  try {
    await storeReady;
    await Store.saveParams(next);
    conceptParams = next;
    localStorage.setItem(PARAMS_KEY, JSON.stringify(next));
    draftParams = { ...next, requiredTypes: [...next.requiredTypes] };
    audit("Publicó parámetros", `Parámetros v${next.version}`,
      `Cobertura ${next.coverage}% · ciclos ${next.minCycles} · críticos ${next.maxCritical} · altos ${next.maxHigh} · obligatorios: ${next.requiredTypes.map((i) => TEST_TYPE_NAMES[i]).join(", ")}`, "admin");
    renderParams();
    showPopup({ title: `Parámetros v${next.version} publicados`, message: "Aplican a las actas que se creen desde ahora." });
  } catch (error) {
    showPopup({ type: "error", title: "No se pudieron publicar", message: "Revisa la conexión e intenta de nuevo." });
  }
}

function initParams() {
  draftParams = { ...conceptParams, requiredTypes: [...conceptParams.requiredTypes] };
  renderParams();
  $("#paramRows").addEventListener("click", (event) => {
    const button = event.target.closest("[data-step]");
    if (!button) return;
    const row = PARAM_ROWS.find((item) => item.key === button.dataset.step);
    const value = draftParams[row.key] + Number(button.dataset.dir) * row.step;
    draftParams[row.key] = Math.min(row.max, Math.max(row.min, value));
    renderParams();
  });
  $("#paramTypes").addEventListener("change", (event) => {
    const box = event.target.closest("[data-type]");
    if (!box) return;
    const index = Number(box.dataset.type);
    draftParams.requiredTypes = box.checked
      ? [...new Set([...draftParams.requiredTypes, index])].sort((a, b) => a - b)
      : draftParams.requiredTypes.filter((item) => item !== index);
    renderParams();
  });
  ["#simCoverage", "#simCycles", "#simCritical", "#simHigh"].forEach((id) => $(id).addEventListener("input", simulate));
  $("#btnDiscardParams").addEventListener("click", () => { draftParams = { ...conceptParams, requiredTypes: [...conceptParams.requiredTypes] }; renderParams(); });
  $("#btnPublishParams").addEventListener("click", publishParams);
}

/* =========================== Catalogos =========================== */
const CATALOG_INFO = {
  equipos: { title: "Equipos / Productos", help: "Sugerencias del campo «Equipo ágil / Producto» (punto 1).", field: "team" },
  ambientes: { title: "Ambientes de prueba", help: "Opciones adicionales de la lista «Ambiente de pruebas» (punto 1). QA, PREPRO, PROD y TEST siempre están.", field: "ambiente" },
  aprobadores: { title: "Aprobadores", help: "Nombres de la lista «Aprobador QA» del acta (punto 1 y panel de aprobación), además de los usuarios con rol Aprobador QA.", field: "approver" }
};
let activeCatalog = "equipos";
let actaSummaries = [];

function usageCount(key, name) {
  const target = name.toLowerCase();
  if (key === "equipos") return actaSummaries.filter((acta) => String(acta.team || "").toLowerCase() === target).length;
  return statsRecords().filter((record) => String(record.ambiente || "").toLowerCase() === target).length;
}

function renderCatalogs() {
  $("#catTabs").innerHTML = Object.entries(CATALOG_INFO).map(([key, info]) => `
    <button type="button" data-cat="${key}" aria-current="${key === activeCatalog}"><span>${info.title}</span><small>${catalogs[key].length}</small></button>`).join("");
  const info = CATALOG_INFO[activeCatalog];
  $("#catTitle").textContent = info.title;
  $("#catHelp").textContent = info.help;
  const list = catalogs[activeCatalog];
  $("#catTable tbody").innerHTML = list.length ? list.map((item, index) => `
    <tr class="${item.active ? "" : "inactive"}">
      <td><strong>${escapeHtml(item.name)}</strong></td>
      <td>${activeCatalog === "equipos" ? `${usageCount(activeCatalog, item.name)} acta(s)` : "—"}</td>
      <td><button type="button" class="switch" role="switch" aria-checked="${item.active}" aria-label="Activo: ${escapeHtml(item.name)}" data-cat-toggle="${index}"><span></span></button></td>
    </tr>`).join("") : `<tr><td colspan="3" class="empty">Aún no hay valores. Agrega el primero.</td></tr>`;
}

async function saveCatalogs(next, action, target) {
  await storeReady;
  await Store.saveCatalogs(next);
  catalogs = normalizeCatalogs(next);
  localStorage.setItem(CATALOGS_KEY, JSON.stringify(catalogs));
  audit(action, target, CATALOG_INFO[activeCatalog].title, "admin");
  renderCatalogs();
}

function initCatalogs() {
  renderCatalogs();
  storeReady.then(async () => {
    actaSummaries = await Store.listActas().catch(() => []);
    renderCatalogs();
  });
  $("#catTabs").addEventListener("click", (event) => {
    const button = event.target.closest("[data-cat]");
    if (!button) return;
    activeCatalog = button.dataset.cat;
    adminError("#catError", "");
    renderCatalogs();
  });
  $("#catForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = $("#catNew").value.trim();
    if (!name) return adminError("#catError", "Escribe el nombre.");
    if (catalogs[activeCatalog].some((item) => item.name.toLowerCase() === name.toLowerCase())) return adminError("#catError", `«${name}» ya está en la lista.`);
    adminError("#catError", "");
    const next = { ...catalogs, [activeCatalog]: [...catalogs[activeCatalog], { name, active: true }] };
    await saveCatalogs(next, "Agregó valor de catálogo", name);
    $("#catNew").value = "";
    $("#catNew").focus();
  });
  $("#catTable").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-cat-toggle]");
    if (!button) return;
    const index = Number(button.dataset.catToggle);
    const item = catalogs[activeCatalog][index];
    const list = catalogs[activeCatalog].map((entry, i) => (i === index ? { ...entry, active: !entry.active } : entry));
    await saveCatalogs({ ...catalogs, [activeCatalog]: list }, item.active ? "Desactivó valor de catálogo" : "Activó valor de catálogo", item.name);
  });
}

/* =========================== Auditoria =========================== */
const AUDIT_PAGE = 25;
let auditRows = [];
let auditPage = 0;

function auditClass(action) {
  if (/Aprobó|Exportó|Activó|Creó usuario/.test(action)) return "ok";
  if (/Rechazó|Desactivó/.test(action)) return "no";
  if (/Envió|Ingresó/.test(action)) return "flow";
  if (/parámetros|catálogo|usuario/i.test(action)) return "admin";
  return "";
}

function filteredAudit() {
  const query = $("#auditSearch").value.trim().toLowerCase();
  const user = $("#auditUser").value;
  const kind = $("#auditKind").value;
  const from = $("#auditFrom").value;
  const to = $("#auditTo").value;
  return auditRows.filter((row) => {
    const day = (row.at || "").slice(0, 10);
    return (!user || row.user === user) && (!kind || row.kind === kind)
      && (!from || day >= from) && (!to || day <= to)
      && (!query || `${row.user} ${row.action} ${row.target} ${row.detail}`.toLowerCase().includes(query));
  });
}

function renderAudit() {
  const rows = filteredAudit();
  const pages = Math.max(1, Math.ceil(rows.length / AUDIT_PAGE));
  auditPage = Math.min(auditPage, pages - 1);
  const slice = rows.slice(auditPage * AUDIT_PAGE, (auditPage + 1) * AUDIT_PAGE);
  $("#auditTable tbody").innerHTML = slice.length ? slice.map((row) => `
    <tr>
      <td>${escapeHtml(new Date(row.at).toLocaleString("es-CO"))}</td>
      <td><strong>${escapeHtml(row.user || "—")}</strong><small class="block">${escapeHtml(ROLE_NAMES[row.role] || row.role || "")}</small></td>
      <td><span class="audit-chip ${auditClass(row.action)}">${escapeHtml(row.action)}</span></td>
      <td>${escapeHtml(row.target || "—")}</td>
      <td>${escapeHtml(row.detail || "")}</td>
    </tr>`).join("") : `<tr><td colspan="5" class="empty">No hay registros con ese filtro.</td></tr>`;
  $("#auditCount").textContent = rows.length
    ? `Mostrando ${auditPage * AUDIT_PAGE + 1}–${auditPage * AUDIT_PAGE + slice.length} de ${rows.length} registros`
    : "0 registros";
  $("#auditPrev").disabled = auditPage === 0;
  $("#auditNext").disabled = auditPage >= pages - 1;
}

function exportAuditCsv() {
  const cell = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  const lines = [["Fecha", "Usuario", "Rol", "Acción", "Objeto", "Detalle", "Tipo"].map(cell).join(";")]
    .concat(filteredAudit().map((row) => [row.at, row.user, ROLE_NAMES[row.role] || row.role, row.action, row.target, row.detail, row.kind].map(cell).join(";")));
  downloadText(lines.join("\r\n"), `auditoria_certificacion_qa_${new Date().toISOString().slice(0, 10)}.csv`);
}

async function initAudit() {
  await storeReady;
  auditRows = (await Store.listAudit().catch(() => [])).slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const names = [...new Set(auditRows.map((row) => row.user).filter(Boolean))].sort();
  $("#auditUser").innerHTML = `<option value="">Todos</option>${names.map((name) => `<option>${escapeHtml(name)}</option>`).join("")}`;
  renderAudit();
  ["#auditSearch", "#auditUser", "#auditKind", "#auditFrom", "#auditTo"].forEach((id) => $(id).addEventListener("input", () => { auditPage = 0; renderAudit(); }));
  $("#auditPrev").addEventListener("click", () => { auditPage -= 1; renderAudit(); });
  $("#auditNext").addEventListener("click", () => { auditPage += 1; renderAudit(); });
  $("#btnAuditCsv").addEventListener("click", exportAuditCsv);
}

/* =========================== Arranque =========================== */
["input", "click", "keydown"].forEach((type) => document.addEventListener(type, refreshSessionActivity, { passive: true }));
$("#feedbackClose").addEventListener("click", hidePopup);
initSiteNav({ page });
storeReady.then(() => {
  renderSiteNav();
  if (!guardAdminPage({ next: PAGES[page] })) return;
  ({ usuarios: initUsers, parametros: initParams, catalogos: initCatalogs, auditoria: initAudit })[page]();
});
setInterval(() => { if (!readSession()) guardAdminPage({ next: PAGES[page] }); }, 60 * 1000);
