"""Utilidades compartidas por las suites e2e (test_app.py y test_ux.py)."""
import contextlib, traceback

async def fill_valid(page):
    """Llena el acta con datos validos que dan concepto GO."""
    await page.evaluate("""() => {
      const set = (n, v) => { const el = document.querySelector(`[name="${n}"]`); el.value = v; };
      set('fecha_certificacion','2026-12-01'); set('especialista_qa','Javier');
      set('equipo_producto','Pagos'); set('release','R 2026.12 Pagos'); set('ambiente','QA'); set('build','a1b2c3'); set('plataforma_aplicativo','Portal Pagos');
      set('objetivo','Validar'); set('alcance','Todo'); set('insumos','Datos QA');
      set('ciclos_cantidad','2'); set('ciclos_link','https://jira.example.com/ciclos/R2026');
      const r = document.querySelector('#requirementsTable tbody tr');
      r.querySelector("[name^='req_id_']").value='REQ-1'; r.querySelector("[name^='req_hu_']").value='HU-120';
      r.querySelector("[name^='req_manual_']").value='2'; r.querySelector("[name^='req_auto_']").value='1';
      [0,1,3].forEach(i => set(`test_done_${i}`,'Si'));
      [0,1,2].forEach(i => { set(`ev_jira_name_${i}`,'QA-'+i); set(`ev_status_${i}`,'Completado'); });
      document.dispatchEvent(new Event('input'));
    }""")

def make_guard(results):
    """Bloque protegido: si algo lanza una excepcion, se registra como FALLA y la suite continua."""
    @contextlib.asynccontextmanager
    async def guard(name):
        try:
            yield
        except Exception as error:  # noqa: BLE001 - se reporta cualquier error del bloque
            frames = traceback.extract_tb(error.__traceback__)
            line = next((f for f in reversed(frames) if "site-packages" not in f.filename and f.filename != __file__), frames[-1])
            message = str(error).splitlines()[0] if str(error) else type(error).__name__
            results.append(f"FALLA {name} (excepcion en la linea {line.lineno})  [{message[:200]}]")
    return guard
