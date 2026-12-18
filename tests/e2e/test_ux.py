"""Pruebas de experiencia de usuario (UX) con Playwright (Chromium).

Cubre lo que las pruebas funcionales (test_app.py) no miran:
  - Accesibilidad WCAG 2.1 A/AA con axe-core en todas las paginas, en el ingreso
    y en cada una de las 9 secciones del acta (para Analista y para Aprobador).
  - Diseno adaptable: sin desplazamiento horizontal a 320, 390, 768 y 1400 px.
  - Teclado: enlace "Saltar al contenido", ingreso solo con teclado, foco visible,
    ventanas que se abren con el foco adentro y se cierran con Escape devolviendo el foco.
  - Menu en celular, tamano minimo de los controles tactiles, titulos e idioma,
    imagenes y enlaces internos, tiempos de carga y errores de JavaScript.

Recibe la carpeta del sitio o la URL del servidor (igual que test_app.py):
  python3 tests/e2e/test_ux.py dist
  python3 tests/e2e/test_ux.py src
  python3 tests/e2e/test_ux.py http://localhost:8080

Variables opcionales:
  CHROME_PATH     ruta a un Chrome/Chromium instalado (por defecto usa el de Playwright)
  ARTIFACTS_DIR   carpeta para capturas y traza (por defecto tests/artifacts; se usa la subcarpeta ux/)
  LOAD_BUDGET_MS  presupuesto de carga por pagina en ms (por defecto 4000)
"""
import asyncio, json, os, sys, time
from pathlib import Path
from playwright.async_api import async_playwright
from helpers import fill_valid, make_guard

ROOT = Path(__file__).resolve().parents[2]
ARG = sys.argv[1] if len(sys.argv) > 1 else "dist"
if ARG.startswith("http"):
    TARGET = ARG.rstrip("/")
    def page_url(name):
        return f"{TARGET}/{name}"
    MODE = "servidor"
else:
    TARGET = Path(ARG).resolve()
    if TARGET.is_file():
        TARGET = TARGET.parent
    def page_url(name):
        return (TARGET / name).as_uri()
    MODE = TARGET.name

SESSION_KEY = "gerencia-tecnologia-certificacion-sesion-v12"
AXE = (ROOT / "tests" / "vendor" / "axe.min.js").read_text(encoding="utf-8")
ART = Path(os.environ.get("ARTIFACTS_DIR", ROOT / "tests" / "artifacts")) / "ux" / MODE
ART.mkdir(parents=True, exist_ok=True)
LOAD_BUDGET_MS = int(os.environ.get("LOAD_BUDGET_MS", "4000"))

PAGES = ["index.html", "app.html", "actas.html", "estadisticas.html", "manual.html",
         "usuarios.html", "parametros.html", "catalogos.html", "auditoria.html"]
VIEWPORTS = {"320": (320, 640), "movil": (390, 844), "tablet": (768, 1024), "portatil": (1024, 768), "escritorio": (1400, 900)}
# Impactos de axe que hacen fallar la prueba; los "minor" se reportan sin fallar.
BLOCKING = {"critical", "serious", "moderate"}

results = []
guard = make_guard(results)

def check(name, cond, extra=""):
    extra = " ".join(str(extra).split())[:200]
    results.append(("OK " if cond else "FALLA ") + name + (f"  [{extra}]" if extra else ""))
    return cond

def session_script(user):
    return f"sessionStorage.setItem('{SESSION_KEY}', JSON.stringify({{id:'{user}', lastActivity: Date.now()}}))"

async def settle(page, ms=400):
    await page.wait_for_load_state("load")
    try:
        await page.wait_for_load_state("networkidle", timeout=3000)
    except Exception:
        pass
    await page.wait_for_timeout(ms)

async def axe(page, context="document"):
    """Corre axe-core (WCAG 2.1 A/AA + buenas practicas) y devuelve (bloqueantes, menores)."""
    if not await page.evaluate("typeof window.axe !== 'undefined'"):
        await page.evaluate(AXE)
    found = await page.evaluate("""async (ctx) => {
      const r = await axe.run(ctx === 'document' ? document : document.querySelector(ctx), {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] },
        resultTypes: ['violations'] });
      return r.violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length,
        where: v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ') }));
    }""", context)
    blocking = [v for v in found if v["impact"] in BLOCKING]
    minor = [v for v in found if v["impact"] not in BLOCKING]
    return blocking, minor

def describe(violations):
    return "; ".join(f"{v['impact']}:{v['id']}x{v['n']} {v['where']}" for v in violations)

async def overflow(page):
    """Ancho que sobra a la derecha (0 = sin scroll horizontal) y el elemento responsable."""
    return await page.evaluate("""() => {
      const extra = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      if (extra <= 1) return [0, ''];
      const culprit = [...document.querySelectorAll('body *')].find(e => {
        const r = e.getBoundingClientRect();
        if (!(r.width > 0 && r.right > innerWidth + 1)) return false;
        for (let a = e.parentElement; a; a = a.parentElement) {
          if (['auto', 'hidden', 'scroll'].includes(getComputedStyle(a).overflowX)) return false;
        }
        return true;
      });
      return [extra, culprit ? culprit.tagName + '#' + culprit.id + '.' + [...culprit.classList].join('.') : '(elemento posicionado)'];
    }""")

TEXT_FIT = """() => {
  // Textos ajustados: nada recortado, fuera de la pantalla, saliendose de su caja ni con letra menor a 10.5 px.
  const out = [];
  const label = (e) => (e.id ? '#' + e.id : e.tagName.toLowerCase() + '.' + [...e.classList].slice(0, 2).join('.')) + ' "' + (e.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 28) + '"';
  for (const e of document.querySelectorAll('body *')) {
    if (e.offsetParent === null || e.closest('.sr-only, [aria-hidden=true], .combo-panel, .table-wrap, .pdf-preview-body, .modal-backdrop[hidden]')) continue;
    const hasText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!hasText) continue;
    const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const s = getComputedStyle(e);
    const clipped = (e.scrollWidth > e.clientWidth + 2 && (['hidden', 'clip'].includes(s.overflowX) || s.textOverflow === 'ellipsis'))
      || (e.scrollHeight > e.clientHeight + 2 && ['hidden', 'clip'].includes(s.overflowY));
    if (clipped && !['INPUT', 'TEXTAREA'].includes(e.tagName)) out.push('recortado ' + label(e));
    if (r.right > innerWidth + 1 || r.left < -1) out.push('fuera de pantalla ' + label(e));
    const p = e.parentElement, pr = p.getBoundingClientRect();
    if (getComputedStyle(p).overflowX === 'visible' && pr.width && (r.right > pr.right + 2 || r.left < pr.left - 2)) out.push('se sale de su caja ' + label(e));
    if (parseFloat(s.fontSize) < 10.5) out.push('letra de ' + s.fontSize + ' ' + label(e));
  }
  return [...new Set(out)];
}"""

FLICKER = """(() => {
  // Registra, cuadro a cuadro, que bloques se ven mientras carga la pagina (para detectar parpadeos).
  const SEL = { ingreso: '#authScreen', bandeja: '#inboxCounters', avisoAdmin: '#adminGate', avisoStats: '#statsGate', botonIngresar: '#navLogin', usuario: '#navUser' };
  const log = []; const t0 = performance.now();
  const vis = (el) => { if (!el || el.closest('[hidden]')) return el ? false : null; const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && parseFloat(s.opacity) > 0.05; };
  const tick = () => { const row = {}; for (const k in SEL) row[k] = vis(document.querySelector(SEL[k])); log.push(row); if (performance.now() - t0 < 2000) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  addEventListener('pagehide', () => { try { const all = JSON.parse(sessionStorage.getItem('__flk') || '[]'); all.push({ url: location.pathname.split('/').pop(), log }); sessionStorage.setItem('__flk', JSON.stringify(all)); } catch (e) {} });
  window.__frames = log;
})();"""

def flashes(log):
    """Bloques que se vieron y luego desaparecieron, o que cambiaron mas de una vez (parpadeo)."""
    out = []
    for key in (log[0].keys() if log else []):
        seq = [row[key] for row in log if row[key] is not None]
        changes = sum(1 for i in range(1, len(seq)) if seq[i] != seq[i - 1])
        if (True in seq and seq[-1] is False) or changes >= 2:
            out.append(key)
    return out

async def visible_section(page):
    return await page.evaluate("[...document.querySelectorAll('.content > section')].filter(s => s.offsetParent !== null).map(s => s.id).join(',')")

async def main():
    async with async_playwright() as p:
        launch = {"args": ["--allow-file-access-from-files"]}
        if os.environ.get("CHROME_PATH"):
            launch["executable_path"] = os.environ["CHROME_PATH"]
        browser = await p.chromium.launch(**launch)
        errors = []

        async def new_context(user=None, viewport=(1400, 900), **extra):
            ctx = await browser.new_context(viewport={"width": viewport[0], "height": viewport[1]}, **extra)
            ctx.set_default_timeout(10000)
            # 2.14.0: en esta fase solo ingresa el Analista; la suite UX recorre todos los roles con el flujo completo.
            await ctx.add_init_script("try { localStorage.setItem('certqa-flujo-aprobacion', 'on'); } catch (e) {}")
            if user:
                await ctx.add_init_script(session_script(user))
            return ctx

        def watch(page, label):
            page.on("pageerror", lambda e: errors.append(f"{label}: {e}"))
            page.on("console", lambda m: m.type == "error" and errors.append(f"{label}: {m.text}"))
            page.on("dialog", lambda d: asyncio.ensure_future(d.accept()))

        tracing_ctx = await new_context("admin")
        await tracing_ctx.tracing.start(screenshots=True, snapshots=True)
        try:
            # ---------- 1. Accesibilidad por pagina (escritorio, Administrador ve todo) ----------
            async with guard("bloque 1: accesibilidad por pagina"):
                page = await tracing_ctx.new_page()
                watch(page, "admin")
                titles = {}
                for name in PAGES:
                    start = time.perf_counter()
                    await page.goto(page_url(name))
                    await page.wait_for_load_state("domcontentloaded")
                    elapsed = (time.perf_counter() - start) * 1000
                    await settle(page)
                    check(f"carga: {name} en menos de {LOAD_BUDGET_MS} ms", elapsed < LOAD_BUDGET_MS, f"{elapsed:.0f} ms")
                    blocking, minor = await axe(page)
                    check(f"accesibilidad: {name} sin fallas WCAG A/AA", not blocking, describe(blocking) or (f"menores: {describe(minor)}" if minor else ""))
                    meta = await page.evaluate("""() => ({ lang: document.documentElement.lang, title: document.title.trim(),
                      h1: document.querySelectorAll('h1').length, main: document.querySelectorAll('main').length,
                      skip: !!document.querySelector('a.skip-link[href="#contenido"]') && !!document.getElementById('contenido') })""")
                    check(f"estructura: {name} con idioma es, titulo, un h1, un main y salto al contenido",
                          meta["lang"].startswith("es") and meta["title"] and meta["h1"] >= 1 and meta["main"] == 1 and meta["skip"], json.dumps(meta))
                    titles[name] = meta["title"]
                    broken = await page.evaluate("[...document.images].filter(i => i.offsetParent !== null && !(i.complete && i.naturalWidth > 0)).map(i => i.getAttribute('src'))")
                    check(f"imagenes: {name} sin imagenes rotas", not broken, ",".join(broken))
                check("titulos de pagina distintos entre si", len(set(titles.values())) == len(titles), json.dumps(titles, ensure_ascii=False))

                # Enlaces internos: todo href a una pagina propia apunta a un archivo que existe.
                linked = set()
                for name in PAGES:
                    await page.goto(page_url(name)); await settle(page, 200)
                    hrefs = await page.evaluate("[...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href'))")
                    linked |= {h.split("#")[0].split("?")[0] for h in hrefs if h and not h.startswith(("http", "mailto:", "#", "javascript:"))}
                missing = sorted(h for h in linked if h and h not in PAGES)
                check("enlaces internos apuntan a paginas existentes", not missing, ",".join(missing))
            # ---------- 2. Acta: accesibilidad de cada seccion y del ingreso ----------
            async with guard("bloque 2: accesibilidad del acta"):
                for user in ["analista", "coordinador"]:
                    ctx = await new_context(user)
                    acta = await ctx.new_page(); watch(acta, user)
                    await acta.goto(page_url("app.html")); await settle(acta, 600)
                    sections = await acta.evaluate("[...document.querySelectorAll('#sectionLinks .section-link')].map(a => a.dataset.section)")
                    failures = []
                    for section in sections:
                        await acta.click(f".section-link[data-section='{section}']")
                        await acta.wait_for_timeout(150)
                        if await visible_section(acta) != section:
                            failures.append(f"{section}: no se muestra")
                            continue
                        blocking, _ = await axe(acta)
                        if blocking:
                            failures.append(f"{section}: {describe(blocking)}")
                    check(f"accesibilidad: las {len(sections)} secciones del acta ({user})", len(sections) == 9 and not failures, "; ".join(failures))
                    unlabeled = await acta.evaluate("""() => [...document.querySelectorAll('.content input, .content select, .content textarea')]
                      .filter(el => el.type !== 'hidden' && !(el.labels && el.labels.length) && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby') && !el.title)
                      .map(el => el.name || el.id)""")
                    check(f"acta: todos los campos tienen etiqueta ({user})", not unlabeled, ",".join(unlabeled[:10]))
                    await ctx.close()

                ctx = await new_context()
                login = await ctx.new_page(); watch(login, "ingreso")
                await login.goto(page_url("app.html")); await settle(login)
                blocking, _ = await axe(login)
                check("accesibilidad: pantalla de ingreso", not blocking, describe(blocking))
            # ---------- 3. Teclado ----------
            async with guard("bloque 3: teclado"):
                await login.keyboard.press("Tab")
                skip = await login.evaluate("""() => { const a = document.activeElement; const r = a.getBoundingClientRect();
                  return [a.classList.contains('skip-link'), r.top >= 0 && r.bottom <= innerHeight].join('|') }""")
                check("teclado: el primer Tab muestra 'Saltar al contenido'", skip == "true|true", skip)

                # Ingreso solo con teclado: Tab hasta la tarjeta de Aprobador, Espacio para elegirla, Enter en Ingresar.
                reached = False
                for _ in range(40):
                    await login.keyboard.press("Tab")
                    if await login.evaluate("document.activeElement?.dataset?.user === 'coordinador'"):
                        reached = True
                        break
                ring = await login.evaluate("""() => { const s = getComputedStyle(document.activeElement);
                  return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== 'none') }""")
                check("teclado: se llega a las tarjetas de rol con Tab y el foco es visible", reached and ring, f"alcanzada={reached} foco={ring}")
                await login.keyboard.press("Space")
                for _ in range(20):
                    if await login.evaluate("document.activeElement?.id === 'btnLogin'"):
                        break
                    await login.keyboard.press("Tab")
                await login.keyboard.press("Enter")
                await settle(login)
                check("teclado: ingreso completo sin mouse (Aprobador)", login.url.endswith("actas.html") and "Aprobador" in (await login.text_content("#navUser") or ""), login.url)
                await ctx.close()

                # Ventanas: el foco entra al abrir, Escape cierra y el foco vuelve al boton que la abrio.
                ctx = await new_context("analista")
                acta = await ctx.new_page(); watch(acta, "ventanas")
                await acta.goto(page_url("app.html")); await settle(acta, 600)
                # 2.11.0: sin "Enviar a revision" (el Aprobador QA revisa los borradores desde la bandeja).
                check("acta sin botón Enviar a revisión", await acta.evaluate("!document.getElementById('btnSubmit')"))

                await fill_valid(acta)
                await acta.focus("#btnPdf"); await acta.keyboard.press("Enter")
                await acta.wait_for_selector("#pdfPreviewModal:not([hidden])")
                inside = await acta.evaluate("document.getElementById('pdfPreviewModal').contains(document.activeElement)")
                await acta.keyboard.press("Escape"); await acta.wait_for_timeout(150)
                back = await acta.evaluate("[document.getElementById('pdfPreviewModal').hidden, document.activeElement?.id].join('|')")
                check("vista previa del PDF: foco adentro, Escape cierra y el foco vuelve", inside and back == "true|btnPdf", f"adentro={inside} {back}")
                await ctx.close()

                ctx = await new_context("coordinador")
                acta = await ctx.new_page(); watch(acta, "rechazo")
                await acta.goto(page_url("app.html")); await settle(acta, 600)
                opened = await acta.evaluate("typeof openRejectDialog === 'function' && (openRejectDialog(), !document.getElementById('rejectModal').hidden)")
                if opened:
                    inside = await acta.evaluate("document.getElementById('rejectModal').contains(document.activeElement)")
                    await acta.keyboard.press("Escape"); await acta.wait_for_timeout(150)
                    closed = await acta.evaluate("document.getElementById('rejectModal').hidden")
                    check("ventana de rechazo: foco en el comentario y Escape la cierra", inside and closed, f"adentro={inside} cerrada={closed}")
                else:
                    check("ventana de rechazo: foco en el comentario y Escape la cierra", False, "no se pudo abrir")
                await ctx.close()
            # ---------- 4. Diseno adaptable ----------
            async with guard("bloque 4: diseno adaptable"):
                for label, size in VIEWPORTS.items():
                    ctx = await new_context("admin", size, is_mobile=size[0] < 800, has_touch=size[0] < 800)
                    pg = await ctx.new_page(); watch(pg, label)
                    wide, unfit = [], []
                    for name in PAGES:
                        await pg.goto(page_url(name)); await settle(pg, 300)
                        extra, culprit = await overflow(pg)
                        if extra:
                            wide.append(f"{name}+{extra}px {culprit}")
                        if name == "app.html":
                            for section in await pg.evaluate("[...document.querySelectorAll('#sectionLinks .section-link')].map(a => a.dataset.section)"):
                                await pg.evaluate(f"showStep('{section}')"); await pg.wait_for_timeout(60)
                                unfit += [f"{name}#{section}: {x}" for x in await pg.evaluate(TEXT_FIT)]
                        else:
                            unfit += [f"{name}: {x}" for x in await pg.evaluate(TEXT_FIT)]
                        if name in ("index.html", "app.html", "actas.html", "estadisticas.html"):
                            await pg.screenshot(path=str(ART / f"{label}-{name.replace('.html', '')}.png"))
                    check(f"adaptable {label} ({size[0]} px): ninguna pagina con scroll horizontal", not wide, "; ".join(wide))
                    check(f"textos ajustados {label} ({size[0]} px): nada recortado ni fuera de su caja (9 paginas y 9 secciones)", not unfit, "; ".join(unfit[:4]))

                    if label == "movil":
                        await pg.goto(page_url("index.html")); await settle(pg, 300)
                        collapsed = await pg.evaluate("[getComputedStyle(document.getElementById('navToggle')).display !== 'none', document.getElementById('navToggle').getAttribute('aria-expanded')].join('|')")
                        await pg.click("#navToggle"); await pg.wait_for_timeout(200)
                        expanded = await pg.evaluate("document.getElementById('navToggle').getAttribute('aria-expanded')")
                        manual_visible = await pg.is_visible("#siteNav [data-nav='manual']")
                        check("celular: boton Menu visible, abre el menu y anuncia aria-expanded", collapsed == "true|false" and expanded == "true" and manual_visible, f"{collapsed} -> {expanded} manual={manual_visible}")
                        await pg.click("#siteNav [data-nav='manual']"); await settle(pg, 200)
                        check("celular: el menu lleva al manual", pg.url.endswith("manual.html"), pg.url)

                        # Controles tactiles de al menos 24x24 px (WCAG 2.2, 2.5.8).
                        small = []
                        for name in ["index.html", "app.html", "actas.html"]:
                            await pg.goto(page_url(name)); await settle(pg, 300)
                            small += await pg.evaluate("""(name) => [...document.querySelectorAll('button, a.btn, .nav-toggle, [role=radio], .section-link')]
                              .filter(e => e.offsetParent !== null).map(e => [e, e.getBoundingClientRect()])
                              .filter(([e, r]) => r.width > 0 && (r.width < 24 || r.height < 24))
                              .map(([e, r]) => name + ':' + (e.id || e.textContent.trim().slice(0, 20)) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height))""", name)
                        check("celular: controles tactiles de al menos 24x24 px", not small, ", ".join(small[:8]))

                        # El acta en celular: las 9 secciones se recorren con Siguiente sin salirse de la pantalla.
                        await pg.goto(page_url("app.html")); await settle(pg, 600)
                        seen, wide_sections = [], []
                        for _ in range(9):
                            seen.append(await visible_section(pg))
                            extra, culprit = await overflow(pg)
                            if extra:
                                wide_sections.append(f"{seen[-1]}+{extra}px {culprit}")
                            if await pg.is_visible("#stepNext") and await pg.is_enabled("#stepNext"):
                                await pg.click("#stepNext"); await pg.wait_for_timeout(150)
                        check("celular: Siguiente recorre las 9 secciones del acta", len(set(seen)) == 9, ",".join(seen))
                        check("celular: ninguna seccion del acta con scroll horizontal", not wide_sections, "; ".join(wide_sections))
                    await ctx.close()
            # ---------- 6. Ingreso a Mis actas y sin parpadeos ----------
            async with guard("bloque 6: ingreso y parpadeos"):
                for user, extra in [("analista", ""), ("coordinador", ""), ("admin", ""), ("coordinador", "?next=estadisticas.html")]:
                    ctx = await new_context()
                    await ctx.add_init_script(FLICKER)
                    pg = await ctx.new_page(); watch(pg, f"ingreso {user}")
                    await pg.goto(page_url("app.html") + extra); await settle(pg, 300)
                    await pg.evaluate("sessionStorage.removeItem('__flk')")
                    await pg.select_option("#loginUser", user)
                    await pg.click("#btnLogin")
                    await pg.wait_for_url("**/actas.html")
                    await pg.wait_for_timeout(2100)
                    docs = await pg.evaluate("JSON.parse(sessionStorage.getItem('__flk') || '[]')") + [{"url": "actas.html", "log": await pg.evaluate("window.__frames")}]
                    blinks = [f"{d['url']}: {', '.join(flashes(d['log']))}" for d in docs if flashes(d["log"])]
                    where = f" desde {extra[6:]}" if extra else ""
                    check(f"ingreso {user}{where}: llega a Mis actas sin parpadeos", pg.url.endswith("actas.html") and await pg.is_visible("#inboxCounters") and not blinks, f"{pg.url.split('/')[-1]} {'; '.join(blinks)}")
                    await ctx.close()
                for user, pages in [("analista", ["app.html", "actas.html", "manual.html", "index.html"]), ("admin", PAGES), (None, ["app.html", "actas.html", "estadisticas.html", "usuarios.html"])]:
                    ctx = await new_context(user)
                    await ctx.add_init_script(FLICKER)
                    pg = await ctx.new_page(); watch(pg, f"carga {user}")
                    blinks = []
                    for name in pages:
                        await pg.goto(page_url(name)); await pg.wait_for_timeout(2100)
                        found = flashes(await pg.evaluate("window.__frames"))
                        if found:
                            blinks.append(f"{name}: {', '.join(found)}")
                    check(f"carga sin parpadeos ({user or 'sin sesion'}, {len(pages)} paginas)", not blinks, "; ".join(blinks))
                    await ctx.close()

            # ---------- 5. Preferencias del usuario ----------
            async with guard("bloque 5: preferencias del usuario"):
                ctx = await new_context("admin", reduced_motion="reduce")
                pg = await ctx.new_page(); watch(pg, "movimiento")
                await pg.goto(page_url("index.html")); await settle(pg, 300)
                long_anim = await pg.evaluate("""() => [...document.querySelectorAll('*')].filter(e => {
                  const s = getComputedStyle(e); const d = parseFloat(s.animationDuration) || 0;
                  return s.animationName !== 'none' && d > 0.01 && s.animationIterationCount === 'infinite' }).map(e => e.className).slice(0, 5)""")
                check("movimiento reducido: sin animaciones infinitas", not long_anim, ",".join(map(str, long_anim)))
                await ctx.close()
            check("sin errores de JavaScript en las pruebas de UX", not errors, " | ".join(errors[:3]))
        finally:
            failed = any(r.startswith("FALLA") for r in results)
            if failed:
                await tracing_ctx.tracing.stop(path=str(ART / "traza-ux.zip"))
            else:
                await tracing_ctx.tracing.stop()
            await tracing_ctx.close()
            await browser.close()

    print(f"Objetivo: {TARGET}")
    print("\n".join(results))
    failed = [r for r in results if r.startswith("FALLA")]
    print(f"\n{len(results) - len(failed)}/{len(results)} pruebas UX OK · capturas en {ART}")
    sys.exit(1 if failed else 0)

asyncio.run(main())
