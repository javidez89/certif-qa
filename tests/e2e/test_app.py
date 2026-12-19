"""Pruebas end-to-end del sitio con Playwright (Chromium).

Recibe la carpeta del sitio o la URL del servidor:
  python3 tests/e2e/test_app.py dist                    # paginas autocontenidas (modo demo)
  python3 tests/e2e/test_app.py src                     # version web con archivos separados (modo demo)
  python3 tests/e2e/test_app.py http://localhost:8080   # servidor con API (modo compartido)

Variables opcionales:
  CHROME_PATH    ruta a un Chrome/Chromium instalado (por defecto usa el de Playwright)
  ARTIFACTS_DIR  carpeta donde quedan capturas y traza si algo falla (por defecto tests/artifacts)
"""
import asyncio, json, os, sys, tempfile, traceback
from pathlib import Path
from playwright.async_api import async_playwright
from helpers import fill_valid

ARG = sys.argv[1] if len(sys.argv) > 1 else "dist"
if ARG.startswith("http"):
    # Modo servidor: el sitio lo sirve server/server.mjs (actas y notificaciones en la API).
    TARGET = ARG.rstrip("/")
    def page_url(name):
        return f"{TARGET}/{name}"
else:
    TARGET = Path(ARG).resolve()
    if TARGET.is_file():
        TARGET = TARGET.parent
    def page_url(name):
        return (TARGET / name).as_uri()
URL = page_url("app.html")
SESSION_KEY = "gerencia-tecnologia-certificacion-sesion-v12"
DL = tempfile.mkdtemp(prefix="certqa-")
MODE = "servidor" if ARG.startswith("http") else Path(ARG).resolve().name
ART = Path(os.environ.get("ARTIFACTS_DIR", Path(__file__).resolve().parents[1] / "artifacts")) / "e2e" / MODE
results = []

def check(name, cond, extra=""):
    extra = " ".join(str(extra).split())[:160]
    results.append(("OK " if cond else "FALLA ") + name + (f"  [{extra}]" if extra else ""))

async def main():
    async with async_playwright() as p:
        launch = {"args": ["--allow-file-access-from-files"]}
        if os.environ.get("CHROME_PATH"):
            launch["executable_path"] = os.environ["CHROME_PATH"]
        browser = await p.chromium.launch(**launch)
        ctx = await browser.new_context(accept_downloads=True, viewport={"width": 1400, "height": 900})
        # La suite principal prueba el flujo de aprobacion (apagado por defecto desde la 2.13.0).
        await ctx.add_init_script("try { localStorage.setItem('certqa-flujo-aprobacion', 'on'); } catch (e) {}")
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        dialogs = []
        async def on_dialog(d):
            dialogs.append(d.message); await d.accept()
        page.on("dialog", on_dialog)
        ctx.set_default_timeout(15000)
        await ctx.tracing.start(screenshots=True, snapshots=True)
        try:
            await page.goto(URL)

            # Login sin clave: solo se elige el usuario
            has_password = await page.evaluate("document.querySelector('#authScreen input[type=password]') !== null")
            check("ingreso sin campo de clave", not has_password)
            await page.select_option("#loginUser", "admin")
            await page.click("#btnLogin")
            await page.wait_for_load_state("load"); await page.wait_for_timeout(400)
            check("login lleva al Inicio (bandeja de actas)", page.url.endswith("actas.html") and await page.is_visible("#inboxCounters"), page.url)
            avatar = await page.text_content("#navUser")
            check("barra: avatar con nombre y rol", "AD" in avatar and "Administrador" in avatar, avatar)
            await page.goto(URL); await page.wait_for_timeout(400)
            check("login admin solo con el usuario", await page.is_hidden("#authScreen"))
            role = await page.evaluate("document.body.dataset.role")
            check("el rol elegido define permisos", role == "administrador", role)

            # Datos validos -> GO
            await fill_valid(page)
            check("concepto GO con datos completos", (await page.text_content("#decision")) == "GO", await page.text_content("#decisionReason"))

            vals = await page.evaluate("""() => ({ n: document.querySelector("[name^='req_total_']").value,
              st: !document.querySelector("[name^='req_status_'], [name^='req_cases_'], [name^='req_count_']") && !!document.querySelector("[name^='req_tags_']") && !document.querySelector("[name^='req_hybrid_']") && document.querySelector("[name^='req_url_']").type, cases: document.querySelector('#kpiCases').textContent,
              front: !!document.querySelector("[name='version_front']"), label: [...document.querySelectorAll('#general label')].map(l => l.textContent).join('|') })""")
            check("trazabilidad suma casos manuales y automatizados (sin híbridos)", vals["n"] == "3" and vals["st"] == "url" and vals["cases"] == "3", json.dumps(vals))
            fd = await page.evaluate("['discovery','design','develop','delivery'].every(d => document.querySelector(`[name='resp_4d_${d}']`)) + '|' + (window.ROLE_NAMES || ROLE_NAMES).coordinador")
            check("punto 1 con responsables de las 4D y rol Aprobador QA", fd == "true|Aprobador QA", fd)
            p1 = await page.evaluate("""() => [
              !document.querySelector('[name=analistas_prueba]'),
              document.querySelector('[name=estado_documento]').closest('.field').hidden,
              document.querySelector('[name=release]').closest('.field').querySelector('label').textContent,
              document.querySelector('[name=ambiente]').tagName,
              [...document.querySelector('[name=ambiente]').options].map(o => o.value).filter(Boolean).join(','),
              document.querySelector('[name=especialista_qa]').dataset.combo].join('|')""")
            check("punto 1: sin analistas ni estado, release certificada, ambiente en lista, varios responsables QA",
                  p1 == "true|true|Release versión certificada|SELECT|QA,PREPRO,PROD,TEST|dlAnalistasMulti", p1)
            check("punto 1 sin version front/back y con responsables",
                  not vals["front"] and all(x in vals["label"] for x in ["Build / Commit versión aplicativo", "Aprobador", "Product Owner / Líder técnico", "Responsables QA"]), vals["label"])

            head = await page.evaluate("""() => [ '#summaryHu', '#summaryRelease', '#summaryTeam', '#summaryPlatform', '#summaryEnv', '#summaryDate' ].map(s => document.querySelector(s).textContent).join('|')""")
            check("encabezado: HU con la versión certificada al lado, equipo, plataforma, ambiente y fecha", head.split("|")[1:] == ["R 2026.12 Pagos", "Pagos", "Portal Pagos", "QA", "01/12/2026"] and head.split("|")[0] not in ("", "Sin HU"), head)
            p1b = await page.evaluate("""() => [document.querySelector('[name=plataforma_aplicativo]').dataset.required, document.querySelector('[name=version_artefactos]').dataset.required || 'no'].join('|')""")
            check("punto 1: plataforma o aplicativo obligatoria y versión de artefactos opcional", p1b == "true|no", p1b)
            sel = await page.evaluate("document.querySelector('[name=\"test_done_0\"]').selectedOptions[0].textContent")
            check("listas muestran Sí con tilde (valor interno sin tilde)", sel == "Sí", sel)

            # Requisito sin casos -> GO CONDICIONADO
            await page.evaluate("showStep('trazabilidad')")
            await page.click("#addRequirement")
            await page.evaluate("""() => { const rows = document.querySelectorAll('#requirementsTable tbody tr');
              rows[1].querySelector("[name^='req_id_']").value='REQ-2'; document.dispatchEvent(new Event('input')); }""")
            d = await page.text_content("#decision"); k = await page.text_content("#kpiRequirements")
            check("requisito sin casos -> GO CONDICIONADO", d == "GO CONDICIONADO" and k == "1/2", d + " / " + k)
            tn = await page.evaluate("[document.getElementById('traceNotice').className, document.getElementById('traceNotice').textContent].join('|')")
            check("trazabilidad: aviso del efecto en el concepto", "warn" in tn and "sin casos" in tn, tn)
            await page.evaluate("""() => { const rows = document.querySelectorAll('#requirementsTable tbody tr');
              rows[1].querySelector("[name^='req_hu_']").value='HU-121'; rows[1].querySelector("[name^='req_manual_']").value='1';
              document.dispatchEvent(new Event('input')); }""")
            check("todos los requisitos con casos -> GO", (await page.text_content("#decision")) == "GO", await page.text_content("#decisionReason"))

            # Bugs abiertos y bugs aceptados
            await page.evaluate("""() => { document.querySelector('[name="def_found_1"]').value='1'; document.dispatchEvent(new Event('input')); }""")
            d = await page.text_content("#decision"); k = await page.text_content("#kpiHigh")
            check("bug alto abierto -> NO GO", d == "NO GO" and k == "1", d + " / " + k)
            await page.evaluate("""() => { document.querySelector('[name="def_closed_1"]').value='1'; document.dispatchEvent(new Event('input')); }""")
            await page.evaluate("""() => { const row = document.querySelector('#risksTable tbody tr');
              row.querySelector("[name^='risk_id_']").value='BUG-9'; row.querySelector("[name^='risk_approver_']").value='Ana';
              document.dispatchEvent(new Event('input')); }""")
            check("bug aceptado sin fecha -> NO GO", (await page.text_content("#decision")) == "NO GO", await page.text_content("#decisionReason"))
            await page.evaluate("""() => { const row = document.querySelector('#risksTable tbody tr');
              row.querySelector("[name^='risk_date_']").value='2026-11-30'; row.querySelector("[name^='risk_impact_']").value='Medio';
              document.dispatchEvent(new Event('input')); }""")
            check("bug aceptado con quien y fecha -> GO", (await page.text_content("#decision")) == "GO", await page.text_content("#decisionReason"))

            # Punto 5: obligatorios Funcionales, Regresivas y UAT; el detalle es opcional
            req = await page.evaluate("[...document.querySelectorAll('#testTypesTable tbody tr.required-type td:first-child')].map(td => td.textContent).join('|')")
            check("punto 5: obligatorios Funcionales, Regresivas y UAT", req == "Funcionales|Regresivas|UAT (Producto)", req)
            types = await page.evaluate("[...document.querySelectorAll('#testTypesTable tbody tr td:first-child')].map(td => td.textContent).join('|')")
            check("punto 5: tipos con OAT y un solo No funcionales",
                  types == "Funcionales|Regresivas|End to end|UAT (Producto)|OAT (Operaciones)|Automatización|No funcionales", types)
            await page.evaluate("""() => { ['test_done_2','test_done_4','test_done_6'].forEach(n => document.querySelector(`[name="${n}"]`).value='Si');
              ['test_uat_date','test_uat_approver','test_platforms','test_nf_kind'].forEach(n => document.querySelector(`[name="${n}"]`).value='');
              document.dispatchEvent(new Event('input')); }""")
            check("detalle opcional: UAT, OAT, E2E y No funcionales sin detalle -> GO", (await page.text_content("#decision")) == "GO", await page.text_content("#decisionReason"))
            await page.evaluate("""() => { document.querySelector('[name="test_done_3"]').value='No'; document.dispatchEvent(new Event('input')); }""")
            check("UAT obligatoria sin ejecutar -> NO GO", (await page.text_content("#decision")) == "NO GO", await page.text_content("#decisionReason"))
            await page.evaluate("""() => { document.querySelector('[name="test_done_3"]').value='Si'; document.querySelector('[name="test_done_2"]').value='';
              document.dispatchEvent(new Event('input')); }""")
            check("End to end opcional -> GO", (await page.text_content("#decision")) == "GO", await page.text_content("#decisionReason"))
            await page.evaluate("""() => { document.querySelector('[name="test_uat_date"]').value='2026-11-28'; document.querySelector('[name="test_uat_approver"]').value='Laura PO';
              document.querySelector('[name="test_platforms"]').value='Web, Switch'; document.dispatchEvent(new Event('input')); }""")

            # Punto 7: casilla sin bugs pendientes, aceptados ni en riesgo
            await page.evaluate("showStep('riesgos')")
            await page.click("#noAcceptedBugs")
            nb = await page.evaluate("""() => [document.querySelector('[name="sin_bugs_aceptados"]').value,
              getComputedStyle(document.querySelector('#risksTable').closest('.table-wrap')).display, !document.getElementById('noBugsNote').hidden,
              document.getElementById('decision').textContent].join('|')""")
            check("punto 7: casilla sin bugs oculta la tabla y mantiene GO", nb == "Si|none|true|GO", nb)
            await page.click("#noAcceptedBugs")
            nb = await page.evaluate("[document.querySelector('[name=\"sin_bugs_aceptados\"]').value, getComputedStyle(document.querySelector('#risksTable').closest('.table-wrap')).display].join('|')")
            check("punto 7: al desmarcar vuelve la tabla", nb == "|block", nb)

            # Punto 9: justificacion opcional y declaracion final de Calidad segun el concepto
            st = await page.evaluate("[document.getElementById('certStatement').dataset.concept, document.getElementById('certStatementText').textContent].join('|')")
            check("punto 9: declaración de Calidad con concepto GO", st.startswith("go|Dados los resultados de las pruebas ejecutadas") and "a conformidad" in st, st[:120])
            ds = await page.evaluate("""() => { const c = makeExportClone();
              return [document.getElementById('docState').dataset.state, document.getElementById('docStateTitle').textContent,
                !!c.querySelector('.pdf-watermark'), outputFileName('pdf').endsWith('_BORRADOR.pdf'),
                !!document.querySelector('[name=ciclo_zephyr]') && document.querySelector('[name=ciclo_zephyr]').closest('.section-body').querySelector('.field input').name].join('|'); }""")
            check("estado oficial Borrador: marca de agua y nombre de archivo; ciclo Zephyr antes de la cantidad",
                  ds == "draft|Borrador|true|true|ciclo_zephyr", ds)
            hid = await page.evaluate("[document.querySelector('.concept-emitted').hidden, !document.getElementById('summaryStatus'), !document.getElementById('btnSubmit'), !document.getElementById('dpConcept')].join('|')")
            check("sin concepto emitido, sin estado en el encabezado y sin Enviar a revisión", hid == "true|true|true|true", hid)

            # Punto 8: sin Reporte de defectos Jira y Documentacion opcional
            ev = await page.evaluate("[...document.querySelectorAll('#evidenceTable tbody tr td:first-child')].map(td => td.textContent).join('|')")
            check("punto 8: sin Reporte de defectos Jira", "Reporte de defectos" not in ev and ev.count("|") == 4, ev)
            await page.evaluate("""() => { document.querySelector('[name="ev_status_3"]').value='Pendiente'; document.dispatchEvent(new Event('input')); }""")
            check("Documentación y testware opcional: pendiente no bloquea", (await page.text_content("#decision")) == "GO", await page.text_content("#decisionReason"))
            await page.evaluate("""() => { document.querySelector('[name="ev_status_3"]').value=''; document.dispatchEvent(new Event('input')); }""")

            # Migracion de actas 2.2.0 (formato 3): tipos y subtareas a los nuevos indices
            mig = await page.evaluate("""() => { const d = migrateDraftV3({ format: 3, fields: {
                test_done_4: 'Si', test_done_5: 'Si', test_done_6: 'No', test_done_7: 'Si', test_result_5: 'ok',
                ev_jira_name_4: 'QA-DEF', ev_jira_name_5: 'QA-UAT', ev_status_5: 'Completado' } }).fields;
              return [d.test_done_5, d.test_done_6, d.test_nf_kind, d.test_result_6, d.ev_jira_name_4, d.ev_status_4, d.test_done_4 || ''].join('|'); }""")
            check("migra actas 2.2.0 al nuevo punto 5 y 8", mig == "Si|Si|Rendimiento, Compatibilidad|ok|QA-UAT|Completado|", mig)
            req = await page.evaluate("[normalizeParams({ version: 3, requiredTypes: [0, 4, 6, 7] }).requiredTypes.join(','), normalizeParams({ version: 1, typesSchema: 2, requiredTypes: [0, 1, 2] }).requiredTypes.join(',')].join('|')")
            check("migra tipos obligatorios de parámetros anteriores", req == "0,5,6|0,1,3", req)
            m5 = await page.evaluate("""JSON.stringify(migrateDraftV5({ format: 5, requirements: [['REQ-1', 'HU-1', '2', '', '', 'pagos', 'https://x.co']],
              fields: { especialista_qa: 'Javier', analistas_prueba: 'Bairon, Javier' } }))""")
            check("migra actas 2.7.0: HU primero y analistas a Responsables QA",
                  '"requirements":[["HU-1","REQ-1","2","","","pagos","https://x.co"]]' in m5 and '"especialista_qa":"Javier, Bairon"' in m5 and "analistas_prueba" not in m5, m5)
            m6 = await page.evaluate("JSON.stringify(migrateDraftV6({ format: 6, requirements: [['HU-1', 'REQ-1', '2', '3', '1', 'pagos', 'https://x.co']] }).requirements[0])")
            check("migra actas 2.9.0: híbridos se suman a manuales", m6 == '["HU-1","REQ-1","3","3","pagos","https://x.co"]', m6)
            hd = await page.evaluate("[...document.querySelectorAll('#requirementsTable thead th')].map(t => t.textContent.trim()).slice(0, 7).join('|')")
            check("punto 4: columnas con la palabra casos", hd == "HU|ID requisito|Casos manuales|Casos automatizados|Total casos|Etiqueta Jira|URL filtro Jira", hd)
            combo = await page.evaluate("""() => { const f = document.querySelector('[name=aprobador_coordinador]'); f.value = ''; openCombo(f);
              const items = [...document.querySelectorAll('#comboPanel li[data-value]')].map(li => li.dataset.value);
              pickCombo(items[0]); const v = f.value; f.value = ''; closeCombo(); return [items.length, v].join('|'); }""")
            check("lista desplegable de Aprobador QA muestra todas las opciones y elige una", combo.startswith("3|Didier"), combo)
            nhu = await page.evaluate("""() => { showStep('trazabilidad'); const saved = serialize(); const before = document.querySelectorAll('#requirementsTable tbody tr').length;
              document.getElementById('addHu').click(); const after = document.querySelectorAll('#requirementsTable tbody tr').length;
              const empty = document.activeElement.name.startsWith('req_hu_') && !document.activeElement.value; applyData(saved); return [after - before, empty].join('|'); }""")
            check("punto 4: botón Nueva HU agrega una HU vacía", nhu == "1|true", nhu)
            ct = await page.evaluate("compactText('  Linea 1   con  espacios \\r\\n\\r\\n\\r\\n\\t- item\\t\\n\\n')")
            check("punto 2: el texto pegado se compacta", ct == "Linea 1 con espacios\n- item", repr(ct))
            grp = await page.evaluate("""() => {
              const body = document.querySelector('#requirementsTable tbody');
              const saved = serialize();
              while (body.querySelectorAll('tr').length < 3) document.getElementById('addRequirement').click();
              const rows = body.querySelectorAll('tr');
              [['HU-1','A'],['HU-2','B'],['HU-1','C']].forEach(([hu, id], i) => { rows[i].querySelector("[name^='req_hu_']").value = hu; rows[i].querySelector("[name^='req_id_']").value = id; });
              groupRequirementsByHu();
              const order = [...body.querySelectorAll('tr')].map(r => r.querySelector("[name^='req_id_']").value + (r.classList.contains('hu-cont') ? '*' : '')).join(',');
              addRequirementToHu(body.querySelector('tr'));
              const after = [...body.querySelectorAll('tr')].map(r => r.querySelector("[name^='req_hu_']").value).join(',');
              const clone = makeExportClone();
              const spans = [...clone.querySelectorAll('#requirementsTable tbody td.hu-group')].map(td => td.rowSpan).join(',');
              const types = clone.querySelectorAll('#testTypesTable tbody tr').length;
              applyData(saved);
              return [order, after, spans, types].join('|'); }""")
            check("punto 4: agrupa por HU, agrega a la HU y combina la HU en el PDF; el PDF trae los tipos de prueba",
                  grp.startswith("A,C*,B|HU-1,HU-1,HU-1,HU-2|3,1|") and int(grp.split("|")[3]) >= 3, grp)
            m4 = await page.evaluate("JSON.stringify(migrateDraftV4({ format: 4, requirements: [['REQ-1', 'HU-1', 'QA-1, QA-2; QA-1', 'pagos', 'https://x.co']] }).requirements[0])")
            check("migra requisitos 2.3.0: IDs de casos -> casos manuales", m4 == '["REQ-1","HU-1","2","","","pagos","https://x.co"]', m4)

            # Aprobado sin concepto -> bloquea exportacion
            absent = await page.evaluate("['btnExcel','btnImportExcel','btnFolder','btnLoadFolderExcels','excelFileInput'].every(id => !document.getElementById(id)) && !window.XLSX")
            check("sin Excel ni carpeta destino: solo exportacion PDF", absent)
            # ---------- Acta propia del administrador: guardar, reabrir, aprobar y exportar ----------
            vis = await page.evaluate("['btnSave','btnApprove','btnReject','btnPdf'].map(i => !document.getElementById(i).hidden ? 1 : 0).join('')")
            check("revisor ve Guardar, Aprobar y PDF (no Rechazar en su propia acta)", vis == "1101", vis)
            await page.click("#btnApprove")
            await page.wait_for_timeout(400)
            t = await page.text_content("#feedbackTitle")
            check("Aprobar sin Aprobador QA queda bloqueado", t == "Faltan campos obligatorios", t)
            await page.click("#feedbackClose")
            await page.evaluate("showStep('general')")
            await page.fill("[name='aprobador_coordinador']", "Coord")
            await page.dispatch_event("[name='aprobador_coordinador']", "input")

            # Agregar bug aceptado y luego requisito (caso que antes perdia datos)
            await page.evaluate("showStep('riesgos')")
            await page.click("#addRisk")
            await page.evaluate("showStep('trazabilidad')")
            await page.click("#addRequirement")
            await page.evaluate("""() => {
              const risks = document.querySelectorAll('#risksTable tbody tr'); risks[1].querySelector("[name^='risk_id_']").value='R-3';
              risks[1].querySelector("[name^='risk_approver_']").value='Ana'; risks[1].querySelector("[name^='risk_date_']").value='2026-11-30';
              const reqs = document.querySelectorAll('#requirementsTable tbody tr'); reqs[2].querySelector("[name^='req_id_']").value='REQ-3';
              reqs[2].querySelector("[name^='req_auto_']").value='3';
              document.dispatchEvent(new Event('input')); }""")
            cert_id = await page.evaluate("currentCertificationId")
            await page.click("#btnSave")
            await page.wait_for_timeout(500)
            check("Guardar deja el acta en la URL", page.url.endswith(f"app.html?acta={cert_id}"), page.url)
            await page.click("#feedbackClose")
            await page.reload()
            await page.wait_for_timeout(700)
            vals = await page.evaluate("""() => ({
              req2: document.querySelectorAll('#requirementsTable tbody tr')[2]?.querySelector("[name^='req_id_']").value,
              risk3: document.querySelectorAll('#risksTable tbody tr')[1]?.querySelector("[name^='risk_id_']").value,
              release: document.querySelector("[name='release']").value, id: currentCertificationId })""")
            # Punto 4: orden HU primero y agrupacion por HU
            check("al reabrir el acta las filas vuelven en orden", vals["req2"] == "REQ-3" and vals["risk3"] == "R-3" and vals["id"] == cert_id, json.dumps(vals))

            await page.click("#btnApprove")
            await page.wait_for_timeout(600)
            st = await page.evaluate("[document.querySelector('[name=estado_documento]').value, document.body.classList.contains('acta-locked'), document.getElementById('btnSave').hidden].join('|')")
            check("Aprobar deja el acta Aprobada y bloqueada", st == "Aprobado|true|true", st)
            await page.click("#feedbackClose")

            # Export PDF
            await page.click("#btnPdf")
            await page.wait_for_selector("#pdfPreviewModal:not([hidden])")
            prev = await page.text_content("#pdfPreviewBody")
            check("PDF conserva valores de listas y detalle UAT (estado, impacto, evidencias)",
                  all(x in prev for x in ["Aprobado", "Medio", "Completado", "Laura PO", "Web, Switch"]) and "Borrador" not in prev,
                  "Aprobado" + str("Aprobado" in prev) + " Borrador" + str("Borrador" in prev) + " UAT" + str("Laura PO" in prev))
            async with page.expect_download(timeout=90000) as dl2:
                await page.click("#btnConfirmPdf")
            pdf = await dl2.value
            pdf_path = os.path.join(DL, pdf.suggested_filename); await pdf.save_as(pdf_path)
            check("PDF generado con nombre unico", pdf.suggested_filename.startswith("certificacion_r_2026_12_pagos_2026-12-01_cert")
                  and pdf.suggested_filename.endswith(".pdf") and os.path.getsize(pdf_path) > 20000, f"{pdf.suggested_filename} {os.path.getsize(pdf_path)} bytes")
            stats = await page.evaluate("JSON.parse(localStorage.getItem('gerencia-tecnologia-certificacion-estadisticas-v12')).length")
            check("estadisticas sin duplicar la misma acta", stats == 1, str(stats))

            # Nueva acta y autoguardado
            await page.click("#btnClear")
            n = await page.evaluate("document.querySelectorAll('#requirementsTable tbody tr').length + '/' + document.querySelectorAll('#risksTable tbody tr').length + '/' + document.querySelector('[name=release]').value")
            check("Nueva acta deja el formulario vacio", n == "1/1/", n)
            await page.evaluate("showStep('general')")
            await page.fill("[name='release']", "R borrador sin guardar")
            await page.dispatch_event("[name='release']", "input")
            await page.wait_for_timeout(1800)
            await page.reload()
            await page.wait_for_timeout(600)
            check("autoguardado ofrecido al recargar", any("autoguardada" in d for d in dialogs), str(dialogs[-1:]))
            await page.click("#feedbackClose")
            await page.click("#btnClear")

            # Pagina de estadisticas: la sesion se conserva al navegar desde el menu
            await page.click("#siteNav [data-nav='estadisticas']")
            await page.wait_for_load_state("load")
            await page.wait_for_timeout(300)
            visible = await page.is_visible("#statsContent")
            summary = await page.text_content("#statsSummary")
            check("menu lleva a estadisticas con la sesion activa", visible and page.url.endswith("estadisticas.html"), page.url)
            check("estadisticas muestra la certificacion exportada", "Certificaciones1" in summary.replace(" ", ""), summary[:60])
            team_rows = await page.text_content("#statsTeamTable tbody")
            check("estadisticas: tabla por equipo", "Pagos" in team_rows, team_rows.strip()[:60])

            # Bandeja: el acta aprobada aparece y se reabre con todos sus datos
            await page.click("#siteNav [data-nav='actas']")
            await page.wait_for_load_state("load"); await page.wait_for_timeout(500)
            rows = await page.text_content("#actasTable tbody")
            check("bandeja lista el acta aprobada como Certificado sin pedir clave", "R 2026.12 Pagos" in rows and "Certificado" in rows, rows[:120].strip())
            await page.click("#actasTable tbody a")
            await page.wait_for_load_state("load"); await page.wait_for_timeout(700)
            vals = await page.evaluate("""() => ({ id: currentCertificationId, concept: document.querySelector('#conceptoEmitido').value,
              release: document.querySelector("[name='release']").value, decision: document.querySelector('#decision').textContent,
              cases: document.querySelector("[name^='req_manual_']").value + '/' + document.querySelector("[name^='req_auto_']").value, uat: document.querySelector("[name='test_uat_approver']").value,
              uatDate: document.querySelector("[name='test_uat_date']").value, plat: document.querySelector("[name='test_platforms']").value,
              ciclos: document.querySelector("[name='ciclos_cantidad']").value, coord: document.querySelector("[name='aprobador_coordinador']").value,
              bugDate: document.querySelectorAll("[name^='risk_date_']")[1]?.value })""")
            check("reabrir desde la bandeja conserva ID, concepto (el recomendado al aprobar) y release", vals["id"] == cert_id and vals["concept"] == "GO" and vals["release"] == "R 2026.12 Pagos", json.dumps(vals))
            check("reabrir trae trazabilidad, UAT, E2E, ciclos, coordinador y bugs aceptados",
                  vals["cases"] == "2/1" and vals["uat"] == "Laura PO" and vals["uatDate"] == "2026-11-28" and vals["plat"] == "Web, Switch"
                  and vals["ciclos"] == "2" and vals["coord"] == "Coord" and vals["bugDate"] == "2026-11-30" and vals["decision"] == "GO", json.dumps(vals))
            check("volver al acta sin pedir clave", await page.is_hidden("#authScreen"))

            # ---------- Flujo Analista -> Coordinador -> Analista ----------
            async def login_as(user):
                await page.goto(URL)
                await page.wait_for_timeout(300)
                if await page.is_visible("#navLogout"):
                    await page.click("#navLogout"); await page.wait_for_timeout(200)
                await page.select_option("#loginUser", user)
                await page.click("#btnLogin")
                await page.wait_for_load_state("load"); await page.wait_for_timeout(300)
                await page.goto(URL); await page.wait_for_timeout(600)
                if await page.is_visible("#feedbackClose"):
                    await page.click("#feedbackClose")

            async def buttons():
                return await page.evaluate("['btnSave','btnApprove','btnReject','btnPdf'].map(i => document.getElementById(i).hidden ? 0 : 1).join('')")

            await login_as("analista")
            await fill_valid(page)
            n_links = await page.evaluate("document.querySelectorAll('#sectionLinks .section-link').length")
            check("editor: panel de avance con las 9 secciones", n_links == 9, str(n_links))
            vis = await page.evaluate("[...document.querySelectorAll('.content > section')].filter((x) => x.offsetParent !== null).map((x) => x.id).join(',')")
            check("acta por secciones: se ve una sola seccion a la vez", vis == "general", vis)
            cta = await page.evaluate("[document.getElementById('btnPdfCta').disabled, document.getElementById('pdfCtaHint').textContent.toLowerCase().includes('borrador'), document.querySelector('[name=justificacion]').disabled].join('|')")
            check("analista: Generar PDF habilitado desde el borrador y puede escribir observaciones", cta == "false|true|false", cta)
            await page.click("#stepNext")
            await page.click(".section-link[data-section='evidencias']")
            vis = await page.evaluate("[...document.querySelectorAll('.content > section')].filter((x) => x.offsetParent !== null).map((x) => x.id).join(',')")
            check("acta por secciones: Siguiente y el menu cambian de seccion", vis == "evidencias", vis)
            await page.evaluate("showStep('general')")
            await page.fill("[name='release']", "R Flujo 1")
            await page.dispatch_event("[name='release']", "input")
            b = await buttons()
            check("analista: Guardar y PDF, sin aprobar ni Enviar a revision", b == "1001", b)
            await page.click("#btnSave")
            await page.wait_for_timeout(700)
            if await page.is_visible("#feedbackClose"): await page.click("#feedbackClose")
            flow_id = await page.evaluate("currentCertificationId")
            st = await page.evaluate("[document.querySelector('[name=estado_documento]').value, document.body.classList.contains('acta-locked'), document.querySelector('[name=release]').disabled].join('|')")
            check("guardar deja el acta en Borrador y el analista sigue editando", st == "Borrador|false|false", st)

            await login_as("coordinador")
            await page.goto(page_url("actas.html")); await page.wait_for_timeout(600)
            tab = await page.text_content(".status-tab.active")
            cnt = await page.text_content("#inboxCounters .inbox-counter.review strong")
            check("bandeja: contador Por revisar", int(cnt) >= 1, cnt)
            rows = await page.text_content("#actasTable tbody")
            check("bandeja del coordinador abre en Por revisar con el acta", tab.startswith("Por revisar") and "R Flujo 1" in rows, tab + " / " + rows[:80].strip())
            await page.click("#actasTable tbody a")
            await page.wait_for_load_state("load"); await page.wait_for_timeout(700)
            b = await buttons()
            check("Aprobador QA puede guardar, aprobar, rechazar y exportar un borrador ajeno", b == "1111", b)
            rv = await page.evaluate("[!document.getElementById('decisionPanel').hidden, !document.getElementById('reviewRoute').hidden, document.querySelector('[name=release]').disabled, document.querySelector('[name=aprobador_coordinador]').disabled].join('|')")
            check("revision: panel de decision y ruta; acta en lectura salvo la decision", rv == "true|true|true|false", rv)
            await page.click("#btnCorrect")
            ed = await page.evaluate("document.querySelector('[name=release]').disabled")
            await page.click("#btnCorrect")
            check("revision: Corregir acta habilita la edicion", ed is False)
            await page.click("#trazabilidad .annotate-btn")
            await page.fill("#note_trazabilidad", "Revisar REQ-04")
            await page.click(".dp-choice [data-decision='reject']")
            dp = await page.input_value("#dpComment")
            check("revision: la anotacion pasa al comentario del rechazo", "Sección 4" in dp and "Revisar REQ-04" in dp, dp)
            await page.fill("#note_trazabilidad", "")
            await page.dispatch_event("#note_trazabilidad", "input")
            await page.click(".dp-choice [data-decision='approve']")
            await page.click("#btnReject")
            await page.click("#btnConfirmReject")
            err = await page.text_content("#rejectError")
            check("rechazar exige un comentario", "ajustar" in err, err)
            await page.fill("#rejectComment", "Falta la evidencia de regresion")
            await page.click("#btnConfirmReject")
            await page.wait_for_timeout(700)
            check("acta queda Rechazada", (await page.evaluate("document.querySelector('[name=estado_documento]').value")) == "Rechazado")

            await login_as("analista")
            await page.goto(page_url("actas.html")); await page.wait_for_timeout(500)
            att = await page.text_content("#attentionBox") if await page.is_visible("#attentionBox") else ""
            check("bandeja del analista: aviso Requiere tu atencion con el comentario", "R Flujo 1" in att and "Falta la evidencia de regresion" in att, att.strip()[:100])
            act = await page.evaluate("[document.querySelector('#actasTable tbody a').textContent.trim(), document.querySelectorAll('#activityList li').length].join('|')")
            check("bandeja: accion por fila y panel de notificaciones", act.startswith("Ajustar|") and int(act.split("|")[1]) >= 1, act)
            await page.click("#navBell")
            panel = await page.text_content("#bellList")
            check("analista recibe el rechazo con el comentario", "rechazada" in panel and "Falta la evidencia de regresion" in panel, panel.strip()[:120])
            await page.click("#bellList .bell-item.rechazada")
            await page.wait_for_load_state("load"); await page.wait_for_timeout(700)
            banner = await page.text_content("#workflowBanner")
            b = await buttons()
            check("acta rechazada vuelve editable y se guarda de nuevo", "Falta la evidencia" in banner and b == "1001"
                  and not await page.evaluate("document.querySelector('[name=release]').disabled"), b + " / " + banner[:60])
            await page.click("#btnSave")
            await page.wait_for_timeout(700)
            check("al guardar el acta rechazada vuelve a Borrador", (await page.evaluate("document.querySelector('[name=estado_documento]').value")) == "Borrador")

            await login_as("coordinador")
            await page.goto(f"{page_url('app.html')}?acta={flow_id}"); await page.wait_for_timeout(700)
            await page.fill("[name='aprobador_coordinador']", "Carolina Ruiz")
            await page.dispatch_event("[name='aprobador_coordinador']", "input")
            await page.click("#btnApprove")
            await page.wait_for_timeout(700)
            check("coordinador aprueba despues de corregir", (await page.evaluate("document.querySelector('[name=estado_documento]').value")) == "Aprobado")

            await login_as("analista")
            await page.click("#navBell")
            panel = await page.text_content("#bellList")
            check("analista recibe la aprobacion", "aprobada" in panel and "R Flujo 1" in panel, panel.strip()[:120])
            await page.click("#bellList .bell-item.aprobada")
            await page.wait_for_load_state("load"); await page.wait_for_timeout(700)
            b = await buttons()
            check("acta aprobada: el analista ya puede exportar el PDF (y no editar)", b == "0001", b)
            cs = await page.evaluate("""() => { const c = makeExportClone();
              return [document.getElementById('docStateTitle').textContent, !!c.querySelector('.pdf-watermark'), outputFileName('pdf').includes('BORRADOR'),
                document.getElementById('docStateDetail').textContent.startsWith('Aprobado por')].join('|'); }""")
            check("acta certificada: PDF oficial sin marca de borrador", cs == "Certificado|false|false|true", cs)
            await page.click("#btnPdf")
            await page.wait_for_selector("#pdfPreviewModal:not([hidden])")
            check("analista abre la vista previa del PDF de su acta aprobada", "R Flujo 1" in await page.text_content("#pdfPreviewBody"))
            hist = await page.evaluate("[document.querySelectorAll('#historyList li').length, !!document.querySelector('#pdfPreviewBody .pdf-history'), document.getElementById('pdfIncludeHistory').checked].join('|')")
            check("historial del acta y opcion de incluirlo en el PDF", int(hist.split("|")[0]) >= 4 and hist.endswith("true|true"), hist)
            await page.click("#btnCancelPdf")
            await page.goto(page_url("actas.html")); await page.wait_for_timeout(500)
            rows = await page.text_content("#actasTable tbody")
            check("el analista solo ve sus actas", "R Flujo 1" in rows and "R 2026.12 Pagos" not in rows, rows[:100].strip())
            link = await page.evaluate("[...document.querySelectorAll('#actasTable tbody a')].map(x => x.textContent + ' ' + x.getAttribute('href')).join('|')")
            check("bandeja: acta aprobada con Generar PDF", "Generar PDF" in link and "pdf=1" in link, link[:120])
            await page.click("#actasTable tbody a[href*='pdf=1']")
            await page.wait_for_selector("#pdfPreviewModal:not([hidden])", timeout=8000)
            check("Generar PDF desde la bandeja abre la vista previa", "R Flujo 1" in await page.text_content("#pdfPreviewBody"))
            await page.click("#btnCancelPdf")
            await page.evaluate("showStep('concepto')")
            cta = await page.evaluate("[document.getElementById('btnPdfCta').disabled, document.getElementById('pdfCta').classList.contains('ready')].join('|')")
            check("botón Generar PDF del acta de certificación habilitado al aprobar", cta == "false|true", cta)
            await login_as("admin")

            # Logout limpia la pantalla
            await page.click("#navLogout")
            rel = await page.evaluate("document.querySelector(\"[name='release']\").value")
            check("logout limpia el acta en pantalla", rel == "", rel)

            # Sesion forjada expirada
            await page.evaluate("sessionStorage.setItem('gerencia-tecnologia-certificacion-sesion-v12', JSON.stringify({id:'admin'}))")
            await page.reload(); await page.wait_for_timeout(300)
            check("sesion sin actividad valida no entra", await page.is_visible("#authScreen"))

            # Ingreso: las tarjetas de rol y la lista de usuarios quedan sincronizadas
            await page.click(".role-card[data-user='coordinador']")
            sync = await page.evaluate("[document.getElementById('loginUser').value, document.querySelector(\".role-card[data-user='coordinador']\").getAttribute('aria-checked')].join('|')")
            check("ingreso: la tarjeta de rol elige el usuario", sync == "coordinador|true", sync)

            # Analista: ingresa con Enter y no tiene permisos de aprobacion ni estadisticas
            await page.select_option("#loginUser", "analista")
            await page.press("#loginUser", "Enter")
            await page.wait_for_load_state("load"); await page.wait_for_timeout(300)
            await page.goto(URL); await page.wait_for_timeout(400)
            perms = await page.evaluate("""() => ({ ok: document.querySelector('#authScreen').hidden,
              stats: document.querySelector("#siteNav [data-nav='estadisticas']").hidden, concept: document.getElementById('btnApprove').hidden })""")
            check("analista ingresa con Enter y sin permisos de aprobacion", perms["ok"] and perms["stats"] and perms["concept"], json.dumps(perms))
            await page.click("#navLogout")

            # ---------- Sitio: portada, manual y control de acceso ----------
            site = await ctx.new_page()
            site.on("pageerror", lambda e: errors.append(str(e)))
            site.on("console", lambda m: m.type == "error" and errors.append(m.text))
            site.on("dialog", on_dialog)
            await site.goto(page_url("index.html"))
            links = await site.evaluate("[...document.querySelectorAll('#siteNav [data-nav]')].filter((a) => !a.hidden).map((a) => a.dataset.nav).join(',')")
            check("portada: menu sin Estadisticas cuando no hay sesion", links == "inicio,actas,manual", links)
            fourd = await site.evaluate("[...document.querySelectorAll('#marco-4d .fourd-card h3')].map(h => h.textContent).join(',')")
            check("portada: marco de las 4D con sus cuatro etapas", fourd == "Discovery,Design,Develop,Delivery", fourd)
            await site.click("#ctaIngresar"); await site.wait_for_load_state("load")
            check("portada: boton Ingresar abre el acta", site.url.endswith("app.html") and await site.is_visible("#authScreen"), site.url)
            await site.goto(page_url("manual.html"))
            n = await site.evaluate("document.querySelectorAll('.manual-content section').length")
            check("manual del analista carga sus 10 secciones", n == 10, str(n))
            await site.fill("#manualSearch", "borrador")
            ms = await site.evaluate("[document.querySelectorAll('.manual-content section.search-hidden').length, document.querySelectorAll('.manual-content mark').length].join('|')")
            check("manual: el buscador filtra y resalta", int(ms.split("|")[0]) > 0 and int(ms.split("|")[1]) > 0, ms)

            await site.goto(page_url("estadisticas.html"))
            gate = await site.is_visible("#statsGate") and await site.is_hidden("#statsContent")
            href = await site.get_attribute("#gateAction", "href")
            check("estadisticas sin sesion pide ingresar", gate and href == "app.html?next=estadisticas.html", href)
            await site.click("#gateAction"); await site.wait_for_load_state("load")
            await site.select_option("#loginUser", "coordinador")
            await site.click("#btnLogin"); await site.wait_for_url("**/actas.html"); await site.wait_for_timeout(300)
            # 2.11.1: todo ingreso termina en Mis actas, también el que viene desde Estadísticas.
            check("ingreso desde estadisticas tambien lleva a Mis actas", site.url.endswith("actas.html") and await site.is_visible("#inboxCounters"), site.url)
            await site.click("#siteNav [data-nav='estadisticas']"); await site.wait_for_load_state("load"); await site.wait_for_timeout(300)
            check("despues del ingreso el menu lleva a estadisticas", site.url.endswith("estadisticas.html") and await site.is_visible("#statsContent"), site.url)
            rejected = await site.evaluate("[safeNextPage('https://ejemplo.com'), safeNextPage('javascript:alert(1)'), safeNextPage('manual.html')].join('|')")
            check("next solo acepta paginas propias", rejected == "||manual.html", rejected)

            await site.click("#navLogout"); await site.wait_for_load_state("load")
            cleared = await site.evaluate(f"sessionStorage.getItem('{SESSION_KEY}') === null")
            check("Salir desde estadisticas cierra sesion y vuelve a la portada", cleared and site.url.endswith("index.html"), site.url)

            await site.evaluate(f"sessionStorage.setItem('{SESSION_KEY}', JSON.stringify({{id:'analista', lastActivity: Date.now()}}))")
            await site.goto(page_url("estadisticas.html"))
            title = await site.text_content("#gateTitle")
            check("analista no ve estadisticas", await site.is_hidden("#statsContent") and "rol" in title, title)

            # Administracion (solo Administrador)
            await site.goto(page_url("usuarios.html")); await site.wait_for_timeout(500)
            check("administracion: el analista no entra", await site.is_visible("#adminGate") and await site.is_hidden("#adminContent"))
            await site.evaluate(f"sessionStorage.setItem('{SESSION_KEY}', JSON.stringify({{id:'admin', lastActivity: Date.now()}}))")
            await site.goto(page_url("usuarios.html")); await site.wait_for_timeout(600)
            nav = await site.evaluate("[...document.querySelectorAll('#siteNav [data-nav]')].filter((a) => !a.hidden).map((a) => a.dataset.nav).join(',')")
            check("administrador ve Usuarios, Parametros, Catalogos y Auditoria en el menu", all(k in nav for k in ["usuarios", "parametros", "catalogos", "auditoria"]), nav)
            await site.fill("#uLabel", "Laura Gomez"); await site.select_option("#uRole", "analista"); await site.fill("#uTeam", "Pagos")
            await site.click("#btnSaveUser"); await site.wait_for_timeout(600)
            rows = await site.text_content("#usersTable tbody")
            check("usuarios: el administrador crea un usuario", "Laura Gomez" in rows, rows.strip()[:80])
            for name, role in [("Pedro Ruiz", "coordinador"), ("Diana Perez", "analista")]:
                if await site.is_visible("#btnNewUser"): await site.click("#btnNewUser")
                await site.fill("#uLabel", name); await site.select_option("#uRole", role)
                await site.click("#btnSaveUser"); await site.wait_for_timeout(500)
            await site.click("#usersTable [data-toggle='laura.gomez']"); await site.wait_for_timeout(500)
            await site.goto(page_url("app.html")); await site.wait_for_timeout(500)
            opts = await site.evaluate("[...document.querySelectorAll('#loginUser option')].map((o) => o.value).join(',')") if await site.is_visible("#authScreen") else await site.evaluate("activeUsers().map((u) => u.id).join(',')")
            check("usuario desactivado no aparece para ingresar", "laura.gomez" not in opts and "admin" in opts, opts)

            await site.goto(page_url("catalogos.html")); await site.wait_for_timeout(500)
            await site.fill("#catNew", "Pagos digitales"); await site.click("#btnAddCat"); await site.wait_for_timeout(500)
            check("catalogos: agrega un equipo", "Pagos digitales" in await site.text_content("#catTable tbody"))

            await site.goto(page_url("parametros.html")); await site.wait_for_timeout(500)
            await site.click("[data-step='maxHigh'][data-dir='1']")
            await site.click("#btnPublishParams"); await site.wait_for_timeout(600)
            ver = await site.text_content("#paramVersion")
            check("parametros: publica una version nueva", ver.startswith("v2"), ver)

            await site.goto(page_url("app.html")); await site.wait_for_timeout(600)
            if await site.is_visible("#feedbackClose"): await site.click("#feedbackClose")
            await site.click("#btnClear"); await site.wait_for_timeout(400)
            await fill_valid(site)
            await site.evaluate("showStep('defectos')")
            await site.fill("[name='def_found_1']", "1"); await site.dispatch_event("[name='def_found_1']", "input")
            d = await site.text_content("#decision")
            dl = await site.evaluate("[...document.querySelectorAll('#dlEquipos option')].map((o) => o.value).join(',')")
            check("acta nueva usa los parametros vigentes (1 alto abierto permitido)", d != "NO GO", d)
            check("el acta sugiere los equipos del catalogo", "Pagos digitales" in dl, dl)
            people = await site.evaluate("""() => { const o = (id) => [...document.querySelectorAll(`#${id} option`)].map((x) => x.value).join(',');
              const f = document.querySelector('[name=especialista_qa]'); f.value = 'Diana Perez, '; f.dispatchEvent(new Event('input', { bubbles: true }));
              return [o('dlAprobadores'), o('dlAnalistas'), o('dlPersonas'), document.querySelector('[name=resp_4d_design]').dataset.combo,
                document.querySelector('[name=especialista_qa]').dataset.combo, o('dlAnalistasMulti')].join('|'); }""")
            check("listas de personas: aprobadores (catálogo + usuarios), analistas y 4D",
                  people == "Didier Jair Gaitán Morales,Moisés Felipe Rodríguez,Pedro Ruiz,Yuliette Liliana Peña|Diana Perez|Diana Perez,Didier Jair Gaitán Morales,Moisés Felipe Rodríguez,Pedro Ruiz,Yuliette Liliana Peña|dlPersonas|dlAnalistasMulti|", people)

            await site.goto(page_url("auditoria.html")); await site.wait_for_timeout(700)
            log = await site.text_content("#auditTable tbody")
            check("auditoria registra ingresos, flujo y administracion", all(k in log for k in ["Publicó parámetros", "Creó usuario", "Agregó valor de catálogo"]), log.strip()[:120])
            await site.fill("#auditSearch", "Rechazó")
            try:  # espera activa (en CI la tabla puede tardar en refiltrar); antes eran 200 ms fijos
                await site.wait_for_function("document.querySelector('#auditTable tbody').textContent.includes('Rechazó')", timeout=5000)
            except Exception:
                pass
            found = "Rechazó" in await site.text_content("#auditTable tbody")
            actions = await site.evaluate("(() => { try { return [...new Set(JSON.parse(localStorage.getItem('certqa-auditoria-v1') || '[]').map((a) => a.action))].join(', ') } catch (e) { return String(e) } })()")
            check("auditoria: el filtro encuentra el rechazo", found, "" if found else f"acciones registradas: {actions}")

            # 2.13.0: sin flujo de aprobacion, el analista emite la certificacion y genera el PDF oficial.
            solo = await browser.new_context(accept_downloads=True, viewport={"width": 1400, "height": 900})
            an = await solo.new_page()
            an.on("pageerror", lambda e: errors.append(str(e)))
            await an.goto(URL); await an.wait_for_timeout(400)
            only = await an.evaluate("[...document.querySelectorAll('#loginUser option')].map(o => (users.find(u => u.id === o.value) || {}).role).join(',') + '|' + document.querySelectorAll('#roleCards .role-card').length + '|' + document.querySelector('#loginUser option[value=analista]')?.value")
            roles, ncards, has = only.split("|")
            check("fase 1: el ingreso solo ofrece usuarios Analista de calidad", set(roles.split(",")) == {"analista"} and int(ncards) == len(roles.split(",")) and has == "analista", only)
            await an.select_option("#loginUser", "analista"); await an.click("#btnLogin")
            await an.wait_for_load_state("load"); await an.wait_for_timeout(400)
            tabs = await an.evaluate("[...document.querySelectorAll('#inboxCounters [data-tab], #inboxCounters button')].map(b => b.textContent.replace(/\\d+/g, '').trim()).join('|')")
            check("sin aprobación: la bandeja solo cuenta Borradores y Certificadas", "Rechazadas" not in tabs and "revisión" not in tabs, tabs)
            await an.goto(URL); await an.wait_for_timeout(600)
            if await an.is_visible("#feedbackClose"): await an.click("#feedbackClose")
            bt = await an.evaluate("['btnSave','btnApprove','btnReject','btnCertify','btnPdf'].map(i => document.getElementById(i).hidden ? 0 : 1).join('')")
            check("sin aprobación: el analista ve Emitir certificación (sin Aprobar ni Rechazar)", bt == "10011", bt)
            await an.click("#btnCertify"); await an.wait_for_timeout(500)
            msg = await an.text_content("#feedbackTitle")
            check("emitir con campos vacíos queda bloqueado", msg == "Faltan campos obligatorios", msg)
            await an.click("#feedbackClose")
            await fill_valid(an)
            await an.click("#btnCertify"); await an.wait_for_timeout(900)
            msg = await an.text_content("#feedbackTitle")
            if await an.is_visible("#feedbackClose"): await an.click("#feedbackClose")
            st = await an.evaluate("""() => [document.querySelector('[name=estado_documento]').value, document.getElementById('docStateTitle').textContent,
              document.getElementById('docStateDetail').textContent.startsWith('Emitido por'), document.body.classList.contains('acta-locked'),
              !!makeExportClone().querySelector('.pdf-watermark'), outputFileName('pdf').includes('BORRADOR'), document.getElementById('btnCertify').hidden].join('|')""")
            check("el analista emite la certificación: Certificado, sin marca de borrador y bloqueada", msg == "Certificación emitida" and st == "Aprobado|Certificado|true|true|false|false|true", msg + " / " + st)
            await solo.close()

            check("sin errores de JavaScript", not errors, "; ".join(errors[:3]))
        except Exception as error:  # una excepcion no corta el reporte: queda como FALLA con su traza
            line = [f.lineno for f in traceback.extract_tb(error.__traceback__) if f.filename == __file__][-1]
            results.append(f"FALLA la suite se detuvo en la linea {line}  [{str(error).splitlines()[0][:200] if str(error) else type(error).__name__}]")
        finally:
            if any(r.startswith("FALLA") for r in results):
                ART.mkdir(parents=True, exist_ok=True)
                for n, open_page in enumerate(ctx.pages):
                    try:
                        await open_page.screenshot(path=str(ART / f"falla-pagina-{n}.png"), full_page=True)
                    except Exception:
                        pass
                await ctx.tracing.stop(path=str(ART / "traza-e2e.zip"))
                print(f"Capturas y traza de la falla en {ART} (abre la traza con: playwright show-trace)")
            else:
                await ctx.tracing.stop()
            await browser.close()
    print(f"Objetivo: {TARGET}")
    print("\n".join(results))
    failed = [r for r in results if r.startswith("FALLA")]
    print(f"\n{len(results) - len(failed)}/{len(results)} pruebas OK")
    sys.exit(1 if failed else 0)

asyncio.run(main())
