"""Flujo completo de certificacion y lectura real del PDF generado.

Recorre dos flujos, como lo haria una persona y solo con la interfaz:
  A. Emision (por defecto desde la 2.13.0): el analista crea el acta, genera el PDF de borrador
     (marca de agua BORRADOR) y emite la certificacion; el acta queda Certificada y bloqueada.
  B. Aprobacion (se reactiva con localStorage certqa-flujo-aprobacion = on):
  1. Analista ingresa (debe llegar a Mis actas), crea un acta con 2 HU, tipos de prueba, defectos,
     un bug aceptado, evidencias y responsables de las 4D, la guarda y genera un PDF de borrador.
  2. Aprobador QA ingresa (llega a Mis actas), la ve en Por revisar y la rechaza con comentario.
  3. Analista recibe el aviso, corrige y guarda: vuelve a Borrador.
  4. Aprobador QA la aprueba: queda bloqueada.
  5. Analista genera el certificado (PDF) desde el boton del acta (con historial) y desde la
     bandeja (sin historial). Administrador lo ve en Estadisticas.

Cada PDF se descarga y se LEE: el PDF es una imagen por pagina (html2pdf), asi que se rasteriza
(pdftoppm) y se lee con OCR en espanol (tesseract). Se verifica tamano A4 horizontal, numero de
paginas, que ninguna pagina quede en blanco ni cortada, y que el texto traiga los datos del acta y
no traiga lo que la 2.11 quito (casos hibridos, concepto emitido) ni valores rotos (undefined, NaN).

Uso: python3 tests/e2e/test_flujo_pdf.py dist|src|http://localhost:8080
Requiere: pip install -r tests/requirements.txt; pdftoppm (poppler-utils) y tesseract con idioma spa.
"""
import asyncio, json, os, re, shutil, subprocess, sys, tempfile, unicodedata
from pathlib import Path
from playwright.async_api import async_playwright
from pypdf import PdfReader
from helpers import make_guard

ROOT = Path(__file__).resolve().parents[2]
ARG = sys.argv[1] if len(sys.argv) > 1 else "dist"
if ARG.startswith("http"):
    TARGET, MODE = ARG.rstrip("/"), "servidor"
    def page_url(name):
        return f"{TARGET}/{name}"
else:
    TARGET = Path(ARG).resolve()
    MODE = TARGET.name
    def page_url(name):
        base, _, query = name.partition("?")
        return (TARGET / base).as_uri() + (f"?{query}" if query else "")
BASE_ART = Path(os.environ.get("ARTIFACTS_DIR", ROOT / "tests" / "artifacts")) / "pdf" / MODE
ART = BASE_ART
FLOW = ""
DL = Path(tempfile.mkdtemp(prefix="certqa-pdf-"))
RELEASE = "R-2026.12 Pagos Certificado"
results = []
guard = make_guard(results)

def check(name, cond, extra=""):
    extra = " ".join(str(extra).split())[:220]
    results.append(("OK " if cond else "FALLA ") + (f"[{FLOW}] " if FLOW else "") + name + (f"  [{extra}]" if extra else ""))
    return cond

def norm(text):
    """Minusculas, sin tildes y con espacios simples: el OCR y el HTML se comparan igual."""
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"\s+", " ", text)

def read_pdf(path, label):
    """Devuelve paginas, tamanos, texto OCR por pagina y la fraccion de tinta de cada pagina."""
    reader = PdfReader(str(path))
    sizes = [(round(float(p.mediabox.width)), round(float(p.mediabox.height))) for p in reader.pages]
    out = ART / label
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    subprocess.run(["pdftoppm", "-r", "200", "-gray", "-png", str(path), str(out / "pagina")], check=True)
    pages = sorted(out.glob("pagina-*.png"))
    texts, ink, bottom_ink = [], [], []
    from PIL import Image
    for png in pages:
        # Dos lecturas: --psm 3 (pagina con columnas) y --psm 6 (bloque uniforme, lee mejor las tablas).
        texts.append("\n".join(subprocess.run(["tesseract", str(png), "-", "-l", "spa", "--psm", mode], capture_output=True, text=True).stdout for mode in ("3", "6")))
        img = Image.open(png).convert("L")
        small = img.resize((img.width // 4, img.height // 4))
        data = small.tobytes()
        ink.append(sum(1 for v in data if v < 200) / len(data))
        # Fila cortada: texto oscuro pegado al borde inferior del area util (margen de 8 mm). Una pagina
        # bien paginada deja ahi blanco; la fila partida de la 2.11.0 marcaba ~10 % de la linea.
        edge = int(img.height * (1 - 8 / 210))
        worst = 0
        for y in range(edge - 6, edge + 1):
            line = img.crop((int(img.width * 0.06), y, int(img.width * 0.94), y + 1)).tobytes()
            worst = max(worst, sum(1 for v in line if v < 140) / len(line))
        bottom_ink.append(worst)
    # Marca de agua BORRADOR: texto diagonal #B42318 al 9 % de opacidad (el OCR no lo lee). Se detecta
    # por su tono rosado sobre el fondo blanco; en el certificado debe ser 0.
    subprocess.run(["pdftoppm", "-r", "50", "-png", str(path), str(out / "color")], check=True)
    watermark = []
    for png in sorted(out.glob("color-*.png")):
        px = Image.open(png).convert("RGB").tobytes()
        hits = sum(1 for i in range(0, len(px), 3)
                   if px[i] >= 240 and 7 <= px[i] - px[i + 1] <= 30 and 7 <= px[i] - px[i + 2] <= 30 and abs(px[i + 1] - px[i + 2]) <= 8)
        watermark.append(hits / (len(px) // 3))
    return {"pages": len(reader.pages), "sizes": sizes, "watermark": watermark, "texts": texts, "all": norm(" ".join(texts)), "ink": ink, "bottom": bottom_ink}

async def main(flow):
    global ART, FLOW
    FLOW = flow
    ART = BASE_ART / flow
    ART.mkdir(parents=True, exist_ok=True)
    approval = flow == "aprobacion"
    async with async_playwright() as p:
        launch = {"args": ["--allow-file-access-from-files"]}
        if os.environ.get("CHROME_PATH"):
            launch["executable_path"] = os.environ["CHROME_PATH"]
        browser = await p.chromium.launch(**launch)
        ctx = await browser.new_context(accept_downloads=True, viewport={"width": 1400, "height": 900})
        ctx.set_default_timeout(15000)
        if approval:
            await ctx.add_init_script("try { localStorage.setItem('certqa-flujo-aprobacion', 'on'); } catch (e) {}")
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(f"{e} @ {(e.stack or '').splitlines()[1:2]}"))
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
        acta_id = None

        async def close_popup():
            if await page.is_visible("#feedbackClose"):
                await page.click("#feedbackClose")

        async def login(user, label):
            await page.goto(page_url("app.html")); await page.wait_for_timeout(400)
            if await page.is_visible("#navLogout"):
                await page.click("#navLogout"); await page.wait_for_timeout(300)
                await page.goto(page_url("app.html")); await page.wait_for_timeout(300)
            await page.select_option("#loginUser", user)
            await page.click("#btnLogin")
            await page.wait_for_url("**/actas.html")
            await page.wait_for_timeout(500)
            check(f"{label} ingresa y llega a Mis actas", page.url.endswith("actas.html") and await page.is_visible("#inboxCounters"), page.url)

        async def download_pdf(trigger, label, include_history=True):
            await page.click(trigger)
            await page.wait_for_selector("#pdfPreviewModal:not([hidden])")
            preview = norm(await page.inner_text("#pdfPreviewBody"))
            box = page.locator("#pdfIncludeHistory")
            if await box.is_visible() and await box.is_checked() != include_history:
                await box.click()
                await page.wait_for_timeout(300)
            preview = norm(await page.inner_text("#pdfPreviewBody"))
            async with page.expect_download(timeout=120000) as info:
                await page.click("#btnConfirmPdf")
            download = await info.value
            path = DL / download.suggested_filename
            await download.save_as(path)
            await page.wait_for_timeout(500)
            await close_popup()
            shutil.copy(path, ART / f"{label}.pdf")
            return download.suggested_filename, path, preview

        def check_pdf(label, name, path, pdf, preview, history):
            check(f"{label}: nombre del archivo con release, fecha e ID, sin _BORRADOR", re.fullmatch(r"certificacion_r_2026_12_pagos_certificado_2026-12-15_cert[a-z0-9_]+\.pdf", name) is not None, name)
            check(f"{label}: A4 horizontal en todas las paginas", all(abs(w - 842) <= 2 and abs(h - 595) <= 2 for w, h in pdf["sizes"]), pdf["sizes"])
            check(f"{label}: entre 2 y 4 paginas", 2 <= pdf["pages"] <= 4, pdf["pages"])
            check(f"{label}: sin marca de agua de borrador", all(v < 0.001 for v in pdf["watermark"]), [round(v, 4) for v in pdf["watermark"]])
            check(f"{label}: ninguna pagina en blanco", all(v > 0.01 for v in pdf["ink"]), [round(v, 3) for v in pdf["ink"]])
            check(f"{label}: ninguna fila partida entre paginas", all(v < 0.02 for v in pdf["bottom"]), [round(v, 3) for v in pdf["bottom"]])
            text = pdf["all"]
            must = {
                "titulo del acta": "acta de certificacion",
                "release": "r-2026.12 pagos certificado",
                "equipo": "pagos digitales",
                "ambiente": "prepro",
                "Aprobador QA": "carolina ruiz",
                "Responsables QA": "javier chilatra",
                "HU 1": "hu-101", "HU 2": "hu-102", "requisito 1": "req-1", "requisito 2": "req-2", "requisito 3": "req-3",
                "UAT (Producto)": "uat (producto)", "OAT (Operaciones)": "oat (operaciones)",
                "bug aceptado": "bug-77",
                "evidencias": "planeacion y diseno",
                "responsable 4D": "lucia mendez",
                "objetivo completo (sin recortar)": "conciliacion",
                "concepto GO": "go",
                "estado oficial Certificado": "certificado",
                "ciclo en Zephyr": "r2026.12 regresion pagos",
                "declaracion de Calidad": "conformidad",
            }
            if history:
                must["historial con su accion final"] = "certificada" if approval else "certificacion emitida"
                if approval:
                    must["historial: Rechazada y Ajustada"] = "ajustada"
            missing = [k for k, v in must.items() if v not in text]
            # El estado oficial va en letra clara sobre el encabezado oscuro: el OCR no lo lee bien, asi que se
            # verifica en el texto de la vista previa, que es lo mismo que se pinta en el PDF.
            # Los encabezados de columna (texto blanco sobre verde) tambien se leen mal segun la version de
            # tesseract: se verifican en la vista previa; el OCR se queda con los datos del acta.
            headers = [h for h in ("casos manuales", "casos automatizados", "total casos") if h not in preview]
            check(f"{label}: columnas Casos manuales, Casos automatizados y Total casos", not headers, ", ".join(headers))
            issuer = "aprobado por" if approval else "emitido por"
            check(f"{label}: estado oficial Certificado y '{issuer}' en el encabezado", "certificado" in preview and issuer in preview and "no valido como" not in preview)
            check(f"{label}: el OCR encuentra los datos del acta", not missing, ", ".join(missing))
            banned = {"marca BORRADOR en el certificado": "borrador", "leyenda de no oficial": "no valido como", "casos hibridos": "hibrid", "concepto emitido": "concepto emitido", "undefined": "undefined", "NaN": " nan ", "[object": "[object", "null": " null "}
            found = [k for k, v in banned.items() if v in f" {text} "]
            check(f"{label}: sin campos quitados en 2.11 ni valores rotos", not found, ", ".join(found))
            has_history = "historial" in text
            check(f"{label}: historial {'incluido' if history else 'omitido'} segun la opcion", has_history == history, f"historial en PDF={has_history}")
            # El PDF muestra lo mismo que la vista previa: palabras largas de la vista previa presentes en el OCR.
            words = sorted({w for w in re.findall(r"[a-z]{8,}", preview)})
            seen = [w for w in words if w in text]
            ratio = len(seen) / max(1, len(words))
            check(f"{label}: el texto del PDF coincide con la vista previa (>= 90% de las palabras)", ratio >= 0.9, f"{ratio:.0%} de {len(words)}; faltan {[w for w in words if w not in text][:8]}")

        try:
            # ---------- 1. Analista crea, guarda y genera el PDF del borrador ----------
            async with guard("1. analista crea el acta"):
                await login("analista", "Analista de calidad")
                await page.click("#actasContent .dash-tools a[href='app.html']")
                await page.wait_for_load_state("load"); await page.wait_for_timeout(600)
                await page.evaluate("""() => {
                  const set = (n, v) => { const el = document.querySelector(`[name="${n}"]`); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
                  set('fecha_certificacion', '2026-12-15'); set('release', 'R-2026.12 Pagos Certificado'); set('build', 'a1b2c3d');
                  set('equipo_producto', 'Pagos Digitales'); set('ambiente', 'PREPRO'); set('plataforma_aplicativo', 'Portal Pagos'); set('version_artefactos', 'artefactos-1.4.2');
                  set('especialista_qa', 'Javier Chilatra'); set('aprobador_po_lider', 'Laura Gomez'); set('aprobador_coordinador', 'Carolina Ruiz');
                  set('resp_4d_discovery', 'Lucia Mendez'); set('resp_4d_design', 'Pedro Ruiz'); set('resp_4d_develop', 'Ana Torres'); set('resp_4d_delivery', 'Jorge Diaz');
                  set('objetivo', 'Validar la conciliacion de pagos con tarjeta y la devolucion automatica al cliente. ' + Array.from({length: 14}, (_, i) => `Escenario ${i + 1}: pago aprobado, rechazado por fondos, reverso parcial y reporte diario cuadrado contra el switch y el banco adquirente.`).join(' '));
                  set('alcance', 'Pagos con tarjeta, devoluciones y reportes de conciliacion.'); set('insumos', 'Datos de prueba de QA y ambientes PREPRO.');
                  set('componentes', 'Web, App, Switch'); set('dispositivos', 'Chrome, Android, iOS');
                  set('ciclo_zephyr', 'R2026.12 Regresion Pagos'); set('ciclos_cantidad', '3'); set('ciclos_link', 'https://jira.example.com/ciclos/R2026');
                  ['0','1','3','4'].forEach(i => set(`test_done_${i}`, 'Si'));
                  set('test_platforms', 'Web, App, Switch'); set('test_uat_date', '2026-12-12'); set('test_uat_approver', 'Laura Gomez');
                  set('test_oat_date', '2026-12-13'); set('test_oat_approver', 'Mesa de Operaciones');
                  [0,1,2].forEach(i => { set(`ev_jira_name_${i}`, 'QA-10' + i); set(`ev_status_${i}`, 'Completado'); set(`ev_owner_${i}`, 'Javier Chilatra'); });
                  set('def_found_2', '4'); set('def_closed_2', '3'); set('def_accepted_2', '1');
                }""")
                # Punto 4: dos HU con tres requisitos, usando los botones de la 2.11
                await page.evaluate("showStep('trazabilidad')")
                async def fill_row(i, hu, req, manual, auto):
                    row = page.locator("#requirementsTable tbody tr").nth(i)
                    if hu:
                        await row.locator("[name^='req_hu_']").fill(hu)
                    await row.locator("[name^='req_id_']").fill(req)
                    await row.locator("[name^='req_manual_']").fill(manual)
                    await row.locator("[name^='req_auto_']").fill(auto)
                await fill_row(0, "HU-101", "REQ-1", "3", "2")
                await page.click("#addRequirement"); await fill_row(1, "", "REQ-2", "1", "0")
                await page.click("#addHu"); await fill_row(2, "HU-102", "REQ-3", "0", "4")
                total = await page.evaluate("[...document.querySelectorAll(\"[name^='req_total_']\")].map(x => x.value).join(',')")
                check("punto 4: totales por requisito (manuales + automatizados)", total == "5,1,4", total)
                hybrid = await page.evaluate("document.querySelectorAll(\"[name^='req_hybrid_']\").length")
                check("punto 4: sin columna de casos hibridos", hybrid == 0, hybrid)
                await page.evaluate("showStep('riesgos')")
                await page.evaluate("""() => { const r = document.querySelector('#risksTable tbody tr');
                  const set = (sel, v) => { const el = r.querySelector(sel); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
                  set("[name^='risk_id_']", 'BUG-77'); set("[name^='risk_desc_']", 'Texto del comprobante desalineado en Android 12');
                  set("[name^='risk_impact_']", 'Bajo'); set("[name^='risk_approver_']", 'Laura Gomez'); set("[name^='risk_date_']", '2026-12-14'); }""")
                await page.evaluate("showStep('general')")
                concept = norm(await page.text_content("#decision") or "")
                check("concepto recomendado GO con los datos completos", concept.strip().startswith("go"), concept[:40])
                await page.click("#btnSave"); await page.wait_for_timeout(700)
                acta_id = await page.evaluate("currentCertificationId")
                check("guardar deja el acta en Borrador con su ID en la URL", page.url.endswith(f"?acta={acta_id}") and await page.evaluate("document.querySelector('[name=estado_documento]').value") == "Borrador", page.url)
                await close_popup()
                name, path, preview = await download_pdf("#btnPdf", "borrador")
                pdf = read_pdf(path, "borrador")
                check("PDF del borrador: se descarga y se lee", pdf["pages"] >= 1 and "r-2026.12 pagos certificado" in pdf["all"], f"{pdf['pages']} paginas")
                # 2.12.0: el borrador no es documento oficial: sufijo _BORRADOR, marca de agua y leyenda.
                check("PDF del borrador: el archivo termina en _BORRADOR", name.endswith("_BORRADOR.pdf"), name)
                check("PDF del borrador: marca de agua BORRADOR en todas las paginas", all(v > 0.005 for v in pdf["watermark"]) and "borrador" in pdf["all"], [round(v, 3) for v in pdf["watermark"]])
                check("PDF del borrador: dice que no es valido como certificacion oficial", "no valido como certificacion oficial" in pdf["all"])
                check("PDF del borrador: ninguna fila partida entre paginas", all(v < 0.02 for v in pdf["bottom"]), [round(v, 3) for v in pdf["bottom"]])
                visible = await page.is_visible("#btnCertify")
                check(f"boton Emitir certificacion {'visible' if not approval else 'oculto (flujo de aprobacion)'}", visible != approval, visible)
                if not approval:
                    await page.click("#btnCertify"); await page.wait_for_timeout(800)
                    st = await page.evaluate("[document.querySelector('[name=estado_documento]').value, document.body.classList.contains('acta-locked')].join('|')")
                    check("emitir certificacion deja el acta Certificada y bloqueada", st == "Aprobado|true", st)
                    state_text = norm(await page.text_content(".doc-state") or "")
                    check("el encabezado dice Certificado y Emitido por", "certificado" in state_text and "emitido por" in state_text, state_text[:80])
                    await close_popup()

            if approval:
                # ---------- 2. Aprobador QA rechaza ----------
                async with guard("2. aprobador rechaza"):
                    await login("coordinador", "Aprobador QA")
                    tab = await page.text_content(".status-tab.active")
                    rows = await page.text_content("#actasTable tbody")
                    check("Por revisar muestra el borrador del analista", tab.startswith("Por revisar") and RELEASE in rows, f"{tab} / {rows.strip()[:80]}")
                    await page.click(f"#actasTable tbody tr:has-text('{RELEASE}') a")
                    await page.wait_for_load_state("load"); await page.wait_for_timeout(700)
                    await page.click("#btnReject")
                    await page.fill("#rejectComment", "Agregar la evidencia de regresion en la subtarea QA-101")
                    await page.click("#btnConfirmReject"); await page.wait_for_timeout(700)
                    state = await page.evaluate("document.querySelector('[name=estado_documento]').value")
                    check("el acta queda Rechazada", state == "Rechazado", state)
                    await close_popup()

                # ---------- 3. Analista corrige ----------
                async with guard("3. analista corrige"):
                    await login("analista", "Analista de calidad")
                    attention = await page.text_content("#attentionBox") if await page.is_visible("#attentionBox") else ""
                    check("Mis actas avisa el rechazo con el comentario", "regresion" in norm(attention), attention.strip()[:100])
                    await page.click(f"#actasTable tbody tr:has-text('{RELEASE}') a")
                    await page.wait_for_load_state("load"); await page.wait_for_timeout(700)
                    await page.evaluate("showStep('evidencias')")
                    await page.fill("[name='ev_url_1']", "https://jira.example.com/browse/QA-101")
                    await page.click("#btnSave"); await page.wait_for_timeout(700)
                    state = await page.evaluate("document.querySelector('[name=estado_documento]').value")
                    check("al guardar, el acta corregida vuelve a Borrador", state == "Borrador", state)
                    await close_popup()

                # ---------- 4. Aprobador QA aprueba ----------
                async with guard("4. aprobador aprueba"):
                    await login("coordinador", "Aprobador QA")
                    await page.click(f"#actasTable tbody tr:has-text('{RELEASE}') a")
                    await page.wait_for_load_state("load"); await page.wait_for_timeout(700)
                    await page.evaluate("showStep('general')")
                    await page.fill("[name='aprobador_coordinador']", "Carolina Ruiz")
                    await page.dispatch_event("[name='aprobador_coordinador']", "input")
                    await page.click("#btnApprove"); await page.wait_for_timeout(800)
                    st = await page.evaluate("[document.querySelector('[name=estado_documento]').value, document.body.classList.contains('acta-locked')].join('|')")
                    check("el acta queda Aprobada y bloqueada", st == "Aprobado|true", st)
                    await close_popup()

            # ---------- 5. Analista genera el certificado ----------
            async with guard("5. certificado desde el acta"):
                await login("analista", "Analista de calidad")
                await page.goto(page_url(f"app.html?acta={acta_id}")); await page.wait_for_timeout(800)
                locked = await page.evaluate("document.querySelector('[name=release]').disabled")
                check("el analista ve su acta aprobada en solo lectura", locked is True)
                await page.evaluate("showStep('concepto')")
                name, path, preview = await download_pdf("#btnPdfCta", "certificado-con-historial", include_history=True)
                pdf = read_pdf(path, "certificado-con-historial")
                check_pdf("Certificado con historial", name, path, pdf, preview, history=True)
                (ART / "certificado-con-historial.txt").write_text("\n\n=== PAGINA ===\n\n".join(pdf["texts"]), encoding="utf-8")

            async with guard("5b. certificado desde la bandeja"):
                await page.goto(page_url("actas.html")); await page.wait_for_timeout(600)
                await page.click(f"#actasTable tbody tr:has-text('{RELEASE}') a[href*='pdf=1']")
                await page.wait_for_selector("#pdfPreviewModal:not([hidden])", timeout=10000)
                box = page.locator("#pdfIncludeHistory")
                if await box.is_checked():
                    await box.click()
                await page.wait_for_timeout(300)
                preview = norm(await page.inner_text("#pdfPreviewBody"))
                async with page.expect_download(timeout=120000) as info:
                    await page.click("#btnConfirmPdf")
                download = await info.value
                path = DL / ("bandeja-" + download.suggested_filename)
                await download.save_as(path)
                await page.wait_for_timeout(500); await close_popup()
                shutil.copy(path, ART / "certificado-sin-historial.pdf")
                pdf = read_pdf(path, "certificado-sin-historial")
                check_pdf("Certificado desde la bandeja (sin historial)", download.suggested_filename, path, pdf, preview, history=False)

            # ---------- 6. Estadisticas ----------
            async with guard("6. estadisticas"):
                # 2.14.0: el ingreso solo ofrece al Analista; las estadisticas se consultan con el flujo completo activo.
                await page.evaluate("localStorage.setItem('certqa-flujo-aprobacion', 'on')")
                await login("admin", "Administrador")
                await page.goto(page_url("estadisticas.html")); await page.wait_for_timeout(700)
                summary = norm(await page.text_content("#statsContent"))
                check("Estadisticas incluye la certificacion de Pagos Digitales", "pagos digitales" in summary, summary[:120])

            check("sin errores de JavaScript en el flujo", not errors, " | ".join(errors[:3]))
        finally:
            if any(r.startswith("FALLA") for r in results):
                await page.screenshot(path=str(ART / "falla.png"), full_page=True)
            await browser.close()

async def run_all():
    for flow in ("emision", "aprobacion"):
        await main(flow)
    print(f"Objetivo: {TARGET}")
    print("\n".join(results))
    failed = [r for r in results if r.startswith("FALLA")]
    print(f"\n{len(results) - len(failed)}/{len(results)} pruebas de flujo y PDF OK (emision y aprobacion) · PDF y paginas en {BASE_ART}")
    sys.exit(1 if failed else 0)

asyncio.run(run_all())
