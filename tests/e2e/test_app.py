"""Pruebas end-to-end del sitio con Playwright (Chromium).

Recibe la carpeta del sitio (con index.html, app.html, estadisticas.html y manual.html):
  python3 tests/e2e/test_app.py dist   # paginas autocontenidas generadas por npm run build
  python3 tests/e2e/test_app.py src    # version web con archivos separados

Variables opcionales:
  CHROME_PATH  ruta a un Chrome/Chromium instalado (por defecto usa el de Playwright)
"""
import asyncio, json, os, sys, tempfile
from pathlib import Path
from playwright.async_api import async_playwright

TARGET = Path(sys.argv[1] if len(sys.argv) > 1 else "dist").resolve()
if TARGET.is_file():
    TARGET = TARGET.parent
def page_url(name):
    return (TARGET / name).as_uri()
URL = page_url("app.html")
SESSION_KEY = "gerencia-tecnologia-certificacion-sesion-v12"
DL = tempfile.mkdtemp(prefix="certqa-")
results = []

def check(name, cond, extra=""):
    results.append(("OK " if cond else "FALLA ") + name + (f"  [{extra}]" if extra else ""))

async def fill_valid(page):
    await page.evaluate("""() => {
      const set = (n, v) => { const el = document.querySelector(`[name="${n}"]`); el.value = v; };
      set('fecha_certificacion','2026-12-01'); set('especialista_qa','Javier'); set('analistas_prueba','Bairon');
      set('equipo_producto','Pagos'); set('release','R 2026.12 Pagos'); set('ambiente','QA'); set('build','a1b2c3');
      set('objetivo','Validar'); set('alcance','Todo'); set('insumos','Datos QA');
      set('ciclos_cantidad','2'); set('ciclos_link','https://jira.example.com/ciclos/R2026');
      const r = document.querySelector('#requirementsTable tbody tr');
      r.querySelector("[name^='req_id_']").value='REQ-1'; r.querySelector("[name^='req_hu_']").value='HU-120';
      r.querySelector("[name^='req_cases_']").value='QA-301, QA-302; QA-303 QA-301';
      [0,1,2].forEach(i => set(`test_done_${i}`,'Si')); set('test_platforms','Web, Switch');
      [0,1,2,3].forEach(i => { set(`ev_jira_name_${i}`,'QA-'+i); set(`ev_status_${i}`,'Completado'); });
      document.dispatchEvent(new Event('input'));
    }""")

async def main():
    async with async_playwright() as p:
        launch = {"args": ["--allow-file-access-from-files"]}
        if os.environ.get("CHROME_PATH"):
            launch["executable_path"] = os.environ["CHROME_PATH"]
        browser = await p.chromium.launch(**launch)
        ctx = await browser.new_context(accept_downloads=True, viewport={"width": 1400, "height": 900})
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        dialogs = []
        async def on_dialog(d):
            dialogs.append(d.message); await d.accept()
        page.on("dialog", on_dialog)
        await page.goto(URL)

        # Login sin clave: solo se elige el usuario
        has_password = await page.evaluate("document.querySelector('#authScreen input[type=password]') !== null")
        check("ingreso sin campo de clave", not has_password)
        await page.select_option("#loginUser", "admin")
        await page.click("#btnLogin")
        check("login admin solo con el usuario", await page.is_hidden("#authScreen"))
        role = await page.evaluate("document.body.dataset.role")
        check("el rol elegido define permisos", role == "administrador", role)

        # Datos validos -> GO
        await fill_valid(page)
        check("concepto GO con datos completos", (await page.text_content("#decision")) == "GO", await page.text_content("#decisionReason"))

        vals = await page.evaluate("""() => ({ n: document.querySelector("[name^='req_count_']").value,
          st: document.querySelector("[name^='req_status_']").value, cases: document.querySelector('#kpiCases').textContent,
          front: !!document.querySelector("[name='version_front']"), label: [...document.querySelectorAll('#general label')].map(l => l.textContent).join('|') })""")
        check("trazabilidad cuenta IDs de casos sin repetir", vals["n"] == "3" and vals["st"] == "Cubierto" and vals["cases"] == "3", json.dumps(vals))
        check("punto 1 sin version front/back y con responsables",
              not vals["front"] and all(x in vals["label"] for x in ["Build / Commit versión aplicativo", "Coordinador", "Product Owner / Líder técnico", "Responsable QA"]), vals["label"])

        head = await page.evaluate("""() => [ '#summaryRelease', '#summaryTeam', '#summaryEnv', '#summaryDate' ].map(s => document.querySelector(s).textContent).join('|')""")
        check("encabezado resume release, equipo, ambiente y fecha", head == "R 2026.12 Pagos|Pagos|QA|01/12/2026", head)
        sel = await page.evaluate("document.querySelector('[name=\"test_done_0\"]').selectedOptions[0].textContent")
        check("listas muestran Sí con tilde (valor interno sin tilde)", sel == "Sí", sel)

        # Requisito sin casos -> GO CONDICIONADO
        await page.click("#addRequirement")
        await page.evaluate("""() => { const rows = document.querySelectorAll('#requirementsTable tbody tr');
          rows[1].querySelector("[name^='req_id_']").value='REQ-2'; document.dispatchEvent(new Event('input')); }""")
        d = await page.text_content("#decision"); k = await page.text_content("#kpiRequirements")
        check("requisito sin casos -> GO CONDICIONADO", d == "GO CONDICIONADO" and k == "1/2", d + " / " + k)
        await page.evaluate("""() => { const rows = document.querySelectorAll('#requirementsTable tbody tr');
          rows[1].querySelector("[name^='req_hu_']").value='HU-121'; rows[1].querySelector("[name^='req_cases_']").value='QA-310';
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

        # UAT ejecutada sin fecha/aprobador -> condicionado
        await page.evaluate("""() => { document.querySelector('[name="test_done_3"]').value='Si'; document.dispatchEvent(new Event('input')); }""")
        r = await page.text_content("#decisionReason")
        check("UAT sin fecha ni aprobador -> GO CONDICIONADO", (await page.text_content("#decision")) == "GO CONDICIONADO" and "UAT" in r, r[:90])
        await page.evaluate("""() => { document.querySelector('[name="test_uat_date"]').value='2026-11-28';
          document.querySelector('[name="test_uat_approver"]').value='Laura PO'; document.dispatchEvent(new Event('input')); }""")
        check("UAT con fecha y aprobador -> GO", (await page.text_content("#decision")) == "GO")

        # Aprobado sin concepto -> bloquea exportacion
        absent = await page.evaluate("['btnExcel','btnImportExcel','btnFolder','btnLoadFolderExcels','excelFileInput'].every(id => !document.getElementById(id)) && !window.XLSX")
        check("sin Excel ni carpeta destino: solo exportacion PDF", absent)
        await page.select_option("[name='estado_documento']", "Aprobado")
        await page.click("#btnPdf")
        await page.wait_for_timeout(400)
        t = await page.text_content("#feedbackTitle")
        check("Aprobado sin concepto/aprobador bloquea export", t == "Faltan campos obligatorios", t)
        await page.click("#feedbackClose")
        await page.select_option("#conceptoEmitido", "GO")
        await page.fill("[name='aprobador_coordinador']", "Coord")
        await page.dispatch_event("[name='aprobador_coordinador']", "input")

        # Agregar bug aceptado y luego requisito (caso que antes perdia datos)
        await page.click("#addRisk")
        await page.click("#addRequirement")
        await page.evaluate("""() => {
          const risks = document.querySelectorAll('#risksTable tbody tr'); risks[1].querySelector("[name^='risk_id_']").value='R-3';
          risks[1].querySelector("[name^='risk_approver_']").value='Ana'; risks[1].querySelector("[name^='risk_date_']").value='2026-11-30';
          const reqs = document.querySelectorAll('#requirementsTable tbody tr'); reqs[2].querySelector("[name^='req_id_']").value='REQ-3';
          reqs[2].querySelector("[name^='req_cases_']").value='QA-320';
          document.dispatchEvent(new Event('input')); }""")

        cert_id = await page.evaluate("currentCertificationId")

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
        
        # Borrador
        await page.click("#btnSave")
        await page.click("#feedbackClose")
        await page.reload()
        await page.wait_for_timeout(500)
        # restoreSession ofrece autoguardado (se acepta)
        check("autoguardado ofrecido al recargar", any("autoguardada" in d for d in dialogs), str(dialogs[-1:]))
        vals = await page.evaluate("""() => ({
          req2: document.querySelectorAll('#requirementsTable tbody tr')[2]?.querySelector("[name^='req_id_']").value,
          risk3: document.querySelectorAll('#risksTable tbody tr')[1]?.querySelector("[name^='risk_id_']").value,
          release: document.querySelector("[name='release']").value, id: currentCertificationId })""")
        check("filas restauradas en orden correcto", vals["req2"] == "REQ-3" and vals["risk3"] == "R-3" and vals["id"] == cert_id, json.dumps(vals))

        # Limpiar y recuperar el borrador guardado
        await page.click("#btnClear")
        n = await page.evaluate("document.querySelectorAll('#requirementsTable tbody tr').length + '/' + document.querySelectorAll('#risksTable tbody tr').length")
        check("Limpiar quita filas extra", n == "1/1", n)
        await page.click("#btnLoad")
        await page.wait_for_timeout(500)
        await page.click("#feedbackClose")
        vals = await page.evaluate("""() => ({ id: currentCertificationId, concept: document.querySelector('#conceptoEmitido').value,
          release: document.querySelector("[name='release']").value, decision: document.querySelector('#decision').textContent,
          cases: document.querySelector("[name^='req_cases_']").value, uat: document.querySelector("[name='test_uat_approver']").value,
          uatDate: document.querySelector("[name='test_uat_date']").value, plat: document.querySelector("[name='test_platforms']").value,
          ciclos: document.querySelector("[name='ciclos_cantidad']").value, coord: document.querySelector("[name='aprobador_coordinador']").value,
          bugDate: document.querySelectorAll("[name^='risk_date_']")[1]?.value })""")
        check("Recuperar borrador conserva ID, concepto emitido y release", vals["id"] == cert_id and vals["concept"] == "GO" and vals["release"] == "R 2026.12 Pagos", json.dumps(vals))
        check("Recuperar borrador trae trazabilidad, UAT, E2E, ciclos, coordinador y bugs aceptados",
              vals["cases"].startswith("QA-301") and vals["uat"] == "Laura PO" and vals["uatDate"] == "2026-11-28" and vals["plat"] == "Web, Switch"
              and vals["ciclos"] == "2" and vals["coord"] == "Coord" and vals["bugDate"] == "2026-11-30" and vals["decision"] == "GO", json.dumps(vals))
        stats = await page.evaluate("JSON.parse(localStorage.getItem('gerencia-tecnologia-certificacion-estadisticas-v12')).length")
        check("estadisticas sin duplicar la misma acta", stats == 1, str(stats))

        # Pagina de estadisticas: la sesion se conserva al navegar desde el menu
        await page.click("#siteNav [data-nav='estadisticas']")
        await page.wait_for_load_state("load")
        visible = await page.is_visible("#statsContent")
        summary = await page.text_content("#statsSummary")
        check("menu lleva a estadisticas con la sesion activa", visible and page.url.endswith("estadisticas.html"), page.url)
        check("estadisticas muestra la certificacion exportada", "Certificaciones1" in summary.replace(" ", ""), summary[:60])
        await page.click("#siteNav [data-nav='acta']")
        await page.wait_for_load_state("load"); await page.wait_for_timeout(500)
        check("volver al acta sin pedir clave", await page.is_hidden("#authScreen"))

        # Logout limpia la pantalla
        await page.click("#navLogout")
        rel = await page.evaluate("document.querySelector(\"[name='release']\").value")
        check("logout limpia el acta en pantalla", rel == "", rel)

        # Sesion forjada expirada
        await page.evaluate("sessionStorage.setItem('gerencia-tecnologia-certificacion-sesion-v12', JSON.stringify({id:'admin'}))")
        await page.reload(); await page.wait_for_timeout(300)
        check("sesion sin actividad valida no entra", await page.is_visible("#authScreen"))

        # Analista: ingresa con Enter y no tiene permisos de aprobacion ni estadisticas
        await page.select_option("#loginUser", "analista")
        await page.press("#loginUser", "Enter")
        await page.wait_for_timeout(300)
        perms = await page.evaluate("""() => ({ ok: document.querySelector('#authScreen').hidden,
          stats: document.querySelector("#siteNav [data-nav='estadisticas']").hidden, concept: document.querySelector('#conceptoEmitido').disabled })""")
        check("analista ingresa con Enter y sin permisos de aprobacion", perms["ok"] and perms["stats"] and perms["concept"], json.dumps(perms))
        await page.click("#navLogout")

        # ---------- Sitio: portada, manual y control de acceso ----------
        site = await ctx.new_page()
        site.on("pageerror", lambda e: errors.append(str(e)))
        site.on("console", lambda m: m.type == "error" and errors.append(m.text))
        site.on("dialog", on_dialog)
        await site.goto(page_url("index.html"))
        links = await site.evaluate("[...document.querySelectorAll('#siteNav [data-nav]')].filter((a) => !a.hidden).map((a) => a.dataset.nav).join(',')")
        check("portada: menu sin Estadisticas cuando no hay sesion", links == "inicio,acta,manual", links)
        await site.click("#ctaIngresar"); await site.wait_for_load_state("load")
        check("portada: boton Ingresar abre el acta", site.url.endswith("app.html") and await site.is_visible("#authScreen"), site.url)
        await site.goto(page_url("manual.html"))
        n = await site.evaluate("document.querySelectorAll('.manual-content section').length")
        check("manual carga sus 9 secciones", n == 9, str(n))

        await site.goto(page_url("estadisticas.html"))
        gate = await site.is_visible("#statsGate") and await site.is_hidden("#statsContent")
        href = await site.get_attribute("#gateAction", "href")
        check("estadisticas sin sesion pide ingresar", gate and href == "app.html?next=estadisticas.html", href)
        await site.click("#gateAction"); await site.wait_for_load_state("load")
        await site.select_option("#loginUser", "coordinador")
        await site.click("#btnLogin"); await site.wait_for_load_state("load"); await site.wait_for_timeout(300)
        check("login con next vuelve a estadisticas", site.url.endswith("estadisticas.html") and await site.is_visible("#statsContent"), site.url)
        rejected = await site.evaluate("[safeNextPage('https://ejemplo.com'), safeNextPage('javascript:alert(1)'), safeNextPage('manual.html')].join('|')")
        check("next solo acepta paginas propias", rejected == "||manual.html", rejected)

        await site.click("#navLogout"); await site.wait_for_load_state("load")
        cleared = await site.evaluate(f"sessionStorage.getItem('{SESSION_KEY}') === null")
        check("Salir desde estadisticas cierra sesion y vuelve a la portada", cleared and site.url.endswith("index.html"), site.url)

        await site.evaluate(f"sessionStorage.setItem('{SESSION_KEY}', JSON.stringify({{id:'analista', lastActivity: Date.now()}}))")
        await site.goto(page_url("estadisticas.html"))
        title = await site.text_content("#gateTitle")
        check("analista no ve estadisticas", await site.is_hidden("#statsContent") and "rol" in title, title)

        check("sin errores de JavaScript", not errors, "; ".join(errors[:3]))
        await browser.close()
    print(f"Objetivo: {TARGET}")
    print("\n".join(results))
    failed = [r for r in results if r.startswith("FALLA")]
    print(f"\n{len(results) - len(failed)}/{len(results)} pruebas OK")
    sys.exit(1 if failed else 0)

asyncio.run(main())
