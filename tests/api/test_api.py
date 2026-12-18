"""Pruebas de contrato de la API y del servidor (server/server.mjs), sin navegador.

Levanta el servidor en un puerto libre con una carpeta de datos temporal y verifica:
  - Contrato de cada recurso: codigos de estado, validaciones, permisos y formato de respuesta.
  - Entradas hostiles: JSON invalido o vacio, cuerpos de mas de 5 MB, IDs especiales
    (__proto__, constructor), rutas mal codificadas y recorrido de carpetas.
  - Archivos estaticos: cabeceras de seguridad, cache, ETag/304, HEAD y 404.
  - Robustez: escrituras concurrentes, persistencia tras reiniciar, cierre ordenado con SIGTERM
    y recuperacion de un archivo de datos corrupto.

Uso: python3 tests/api/test_api.py
"""
import concurrent.futures, http.client, json, os, signal, socket, subprocess, sys, tempfile, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
results = []

def check(name, cond, extra=""):
    extra = " ".join(str(extra).split())[:200]
    results.append(("OK " if cond else "FALLA ") + name + (f"  [{extra}]" if extra else ""))
    return cond

def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]

class Server:
    """Servidor real en un proceso aparte; se puede reiniciar sobre la misma carpeta de datos."""
    def __init__(self, data_dir):
        self.data_dir = data_dir
        self.port = free_port()
        self.proc = None

    def start(self):
        env = {**os.environ, "PORT": str(self.port), "DATA_DIR": self.data_dir}
        self.proc = subprocess.Popen(["node", str(ROOT / "server" / "server.mjs")], env=env,
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        for _ in range(100):
            try:
                if self.request("GET", "/api/health")[0] == 200:
                    return self
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("El servidor no respondio en /api/health")

    def stop(self, sig=signal.SIGTERM):
        if self.proc and self.proc.poll() is None:
            self.proc.send_signal(sig)
            try:
                return self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                return self.proc.wait()
        return self.proc.returncode if self.proc else None

    def request(self, method, path, body=None, user="", raw=None, headers=None):
        """Devuelve (estado, cabeceras, cuerpo). `path` se envia tal cual (sin volver a codificar)."""
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        hdrs = {"Content-Type": "application/json", "X-User": user, **(headers or {})}
        try:
            conn.request(method, path, body=data, headers=hdrs)
            response = conn.getresponse()
            return response.status, {k.lower(): v for k, v in response.getheaders()}, response.read()
        finally:
            conn.close()

    def json(self, method, path, body=None, user=""):
        status, _, payload = self.request(method, path, body, user)
        try:
            return status, json.loads(payload or b"null")
        except ValueError:
            return status, payload.decode("utf-8", "replace")

def main():
    data_dir = tempfile.mkdtemp(prefix="certqa-api-")
    srv = Server(data_dir).start()
    try:
        # ---------- Salud ----------
        status, headers, body = srv.request("GET", "/api/health")
        payload = json.loads(body)
        check("health: 200 con ok y la version de package.json", status == 200 and payload == {"ok": True, "version": VERSION}, payload)
        check("API: responde JSON sin cache", headers.get("content-type", "").startswith("application/json") and headers.get("cache-control") == "no-store", headers.get("cache-control"))
        sec = {k: headers.get(k) for k in ["x-content-type-options", "x-frame-options", "referrer-policy", "permissions-policy"]}
        check("API: cabeceras de seguridad", sec["x-content-type-options"] == "nosniff" and sec["x-frame-options"] == "SAMEORIGIN" and all(sec.values()), sec)

        # ---------- Actas ----------
        acta = {"id": "CERT-API-1", "status": "Borrador", "release": "R API", "data": {"fields": {"release": "R API"}}}
        status, saved = srv.json("PUT", "/api/actas/CERT-API-1", acta)
        check("actas: PUT crea el acta y agrega serverUpdatedAt", status == 200 and saved.get("serverUpdatedAt") and saved["release"] == "R API", status)
        status, got = srv.json("GET", "/api/actas/CERT-API-1")
        check("actas: GET por ID devuelve el contenido completo", status == 200 and got["data"]["fields"]["release"] == "R API", status)
        status, listing = srv.json("GET", "/api/actas")
        check("actas: el listado es un resumen sin el formulario", status == 200 and any(a["id"] == "CERT-API-1" and "data" not in a for a in listing), listing)
        check("actas: ID del cuerpo distinto al de la ruta -> 400", srv.json("PUT", "/api/actas/OTRA", acta)[0] == 400)
        check("actas: cuerpo que no es objeto -> 400", srv.json("PUT", "/api/actas/X", ["X"])[0] == 400)
        check("actas: JSON invalido -> 400", srv.request("PUT", "/api/actas/X", raw=b"{no es json")[0] == 400)
        check("actas: inexistente -> 404", srv.json("GET", "/api/actas/NO-EXISTE")[0] == 404)
        for key in ["constructor", "toString", "hasOwnProperty", "__proto__"]:
            status, body = srv.json("GET", f"/api/actas/{key}")
            check(f"actas: el ID '{key}' no expone propiedades internas (404)", status == 404, f"{status} {str(body)[:60]}")
        status, _ = srv.json("PUT", "/api/actas/__proto__", {"id": "__proto__", "status": "x"})
        _, listing_after = srv.json("GET", "/api/actas")
        check("actas: el ID '__proto__' se rechaza y no altera el almacen", status == 400 and isinstance(listing_after, list) and len(listing_after) == len(listing), f"{status} {len(listing_after)}")
        uid = "CERT ÁÉ ñ/1"
        enc = "CERT%20%C3%81%C3%89%20%C3%B1%2F1"
        status, _ = srv.json("PUT", f"/api/actas/{enc}", {"id": uid, "status": "Borrador"})
        check("actas: IDs con espacios, tildes y / codificados ida y vuelta", status == 200 and srv.json("GET", f"/api/actas/{enc}")[1].get("id") == uid, status)
        big = b'{"id":"BIG","data":"' + b"x" * (5 * 1024 * 1024 + 10) + b'"}'
        try:
            status = srv.request("PUT", "/api/actas/BIG", raw=big)[0]
        except (ConnectionError, OSError):
            status = 413  # el servidor corta la conexion despues de responder 413
        check("actas: cuerpo de mas de 5 MB -> 413 y el servidor sigue arriba", status == 413 and srv.request("GET", "/api/health")[0] == 200, status)

        # ---------- Notificaciones ----------
        check("notificaciones: sin id o destinatario -> 400", srv.json("POST", "/api/notificaciones", {"message": "x"})[0] == 400)
        status, _ = srv.json("POST", "/api/notificaciones", {"id": "N-1", "to": "analista", "type": "aprobada", "message": "m" * 900, "extra": "ignorado"})
        _, notes = srv.json("GET", "/api/notificaciones")
        note = next((n for n in notes if n["id"] == "N-1"), {})
        check("notificaciones: POST 201, recorta el mensaje y descarta campos extra", status == 201 and len(note.get("message", "")) == 500 and "extra" not in note and note.get("readBy") == [], f"{status} {len(note.get('message', ''))}")
        srv.json("POST", "/api/notificaciones/leidas", {"ids": ["N-1"], "user": "analista"})
        srv.json("POST", "/api/notificaciones/leidas", {"ids": ["N-1"], "user": "analista"})
        _, notes = srv.json("GET", "/api/notificaciones")
        check("notificaciones: marcar leidas no repite al usuario", next(n for n in notes if n["id"] == "N-1")["readBy"] == ["analista"])
        for raw, label in [(b"null", "null"), (b"[]", "una lista"), (b'"texto"', "un texto")]:
            status = srv.request("POST", "/api/notificaciones/leidas", raw=raw)[0]
            check(f"notificaciones: leidas con {label} -> 400 (no 500)", status == 400, status)

        # ---------- Estadisticas ----------
        check("estadisticas: ID distinto -> 400", srv.json("PUT", "/api/estadisticas/E-1", {"id": "E-2"})[0] == 400)
        srv.json("PUT", "/api/estadisticas/E-1", {"id": "E-1", "concept": "GO"})
        srv.json("PUT", "/api/estadisticas/E-1", {"id": "E-1", "concept": "NO GO"})
        _, stats = srv.json("GET", "/api/estadisticas")
        mine = [s for s in stats if s["id"] == "E-1"]
        check("estadisticas: PUT repetido actualiza sin duplicar", len(mine) == 1 and mine[0]["concept"] == "NO GO", mine)
        check("estadisticas: cuerpo null -> 400 (no 500)", srv.request("PUT", "/api/estadisticas/E-1", raw=b"null")[0] == 400)

        # ---------- Usuarios ----------
        status, users = srv.json("GET", "/api/usuarios")
        check("usuarios: GET trae los 3 usuarios de fabrica", status == 200 and {u["id"] for u in users} == {"admin", "analista", "coordinador"}, [u["id"] for u in users])
        base = [{"id": "admin", "label": "Admin", "role": "administrador"}, {"id": "ana", "label": "Ana", "role": "analista"}]
        check("usuarios: sin X-User de Administrador -> 403", srv.json("PUT", "/api/usuarios", base)[0] == 403)
        check("usuarios: X-User inexistente -> 403", srv.json("PUT", "/api/usuarios", base, "nadie")[0] == 403)
        check("usuarios: rol invalido -> 400", srv.json("PUT", "/api/usuarios", base + [{"id": "x", "role": "root"}], "admin")[0] == 400)
        check("usuarios: IDs repetidos -> 400", srv.json("PUT", "/api/usuarios", base + [base[1]], "admin")[0] == 400)
        check("usuarios: lista vacia -> 400", srv.json("PUT", "/api/usuarios", [], "admin")[0] == 400)
        check("usuarios: sin Administrador activo -> 400", srv.json("PUT", "/api/usuarios", [{**base[0], "active": False}, base[1]], "admin")[0] == 400)
        status, saved = srv.json("PUT", "/api/usuarios", base + [{"id": "  luis ", "label": "", "role": "coordinador", "email": "e" * 300}], "admin")
        luis = next((u for u in saved if u["id"] == "luis"), {}) if status == 200 else {}
        check("usuarios: PUT valido normaliza ID, nombre y longitudes", status == 200 and luis.get("label") == "luis" and len(luis.get("email", "")) == 160 and luis.get("active") is True, luis)
        srv.json("PUT", "/api/usuarios", [base[0], {**base[1], "role": "administrador", "active": False}], "admin")
        check("usuarios: un Administrador desactivado no tiene permisos", srv.json("PUT", "/api/catalogos", {"equipos": []}, "ana")[0] == 403)

        # ---------- Parametros y catalogos ----------
        for resource in ["parametros", "catalogos"]:
            check(f"{resource}: el analista no publica (403)", srv.json("PUT", f"/api/{resource}", {"version": 2}, "analista")[0] == 403)
            check(f"{resource}: lista en lugar de objeto -> 400", srv.json("PUT", f"/api/{resource}", [1, 2], "admin")[0] == 400)
            body = {"version": 7, "valores": {"a": 1}}
            status, _ = srv.json("PUT", f"/api/{resource}", body, "admin")
            check(f"{resource}: el Administrador publica y GET lo devuelve", status == 200 and srv.json("GET", f"/api/{resource}")[1] == body, status)

        # ---------- Auditoria ----------
        check("auditoria: el analista no la consulta (403)", srv.json("GET", "/api/auditoria", user="analista")[0] == 403)
        check("auditoria: sin accion -> 400", srv.json("POST", "/api/auditoria", {"target": "x"})[0] == 400)
        srv.json("POST", "/api/auditoria", {"action": "Probó", "target": "API", "at": "1999-01-01"}, "analista")
        _, log = srv.json("GET", "/api/auditoria", user="admin")
        entry = log[-1] if log else {}
        check("auditoria: guarda quien (X-User) y la hora del servidor, no la del cliente", entry.get("userId") == "analista" and not entry.get("at", "").startswith("1999"), entry)
        check("auditoria: no se puede borrar ni editar (405)", srv.request("DELETE", "/api/auditoria")[0] == 405 and srv.request("PUT", "/api/auditoria", raw=b"[]", user="admin")[0] == 405)

        # ---------- Rutas ----------
        check("rutas: recurso desconocido -> 405", srv.request("GET", "/api/nada")[0] == 405)
        check("rutas: DELETE de un acta -> 405", srv.request("DELETE", "/api/actas/CERT-API-1")[0] == 405)
        check("rutas: ruta demasiado larga -> 404", srv.request("GET", "/api/actas/a/b")[0] == 404)
        for path in ["/%E0%A4%A", "/api/actas/%E0%A4%A", "/api/actas/%"]:
            status = srv.request("GET", path)[0]
            check(f"rutas: codificacion invalida {path} -> 400 (no 500)", status == 400, status)

        # ---------- Archivos estaticos ----------
        status, headers, body = srv.request("GET", "/")
        check("estatico: / sirve la portada con nosniff y SAMEORIGIN", status == 200 and b"<html" in body.lower() and headers.get("x-frame-options") == "SAMEORIGIN", status)
        status, headers, _ = srv.request("GET", "/app.html")
        etag = headers.get("etag")
        check("estatico: HTML con no-cache y ETag", status == 200 and headers.get("cache-control") == "no-cache" and etag, headers.get("cache-control"))
        check("estatico: If-None-Match devuelve 304", srv.request("GET", "/app.html", headers={"If-None-Match": etag})[0] == 304)
        status, headers, body = srv.request("HEAD", "/app.html")
        check("estatico: HEAD sin cuerpo y con Content-Length", status == 200 and body == b"" and int(headers.get("content-length", 0)) > 0, headers.get("content-length"))
        status, headers, _ = srv.request("GET", "/assets/img/logo.svg")
        check("estatico: imagenes con cache de 7 dias y su tipo MIME", status == 200 and "max-age=604800" in headers.get("cache-control", "") and headers.get("content-type") == "image/svg+xml", headers.get("cache-control"))
        status, headers, _ = srv.request("GET", "/no-existe.html")
        check("estatico: pagina inexistente -> 404 en HTML", status == 404 and headers.get("content-type", "").startswith("text/html"), status)
        check("estatico: POST a una pagina -> 405", srv.request("POST", "/index.html", raw=b"x")[0] == 405)
        leaks = []
        for path in ["/../server/server.mjs", "/..%2fserver%2fserver.mjs", "/%2e%2e/package.json", "/js/../../package.json", "/..%5cpackage.json"]:
            status, _, body = srv.request("GET", path)
            if status == 200 or b'"version"' in body or b"createServer" in body:
                leaks.append(f"{path}={status}")
        check("estatico: no se puede salir de la carpeta del sitio", not leaks, leaks)

        # ---------- Concurrencia y persistencia ----------
        def put(i):
            return srv.json("PUT", f"/api/actas/CONC-{i}", {"id": f"CONC-{i}", "status": "Borrador", "n": i})[0]
        def post(i):
            return srv.json("POST", "/api/notificaciones", {"id": f"NC-{i}", "to": "revisores", "message": str(i)})[0]
        with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
            codes = list(pool.map(put, range(40))) + list(pool.map(post, range(40)))
        check("concurrencia: 40 actas y 40 notificaciones en paralelo sin errores", all(c in (200, 201) for c in codes), sorted(set(codes)))
        on_disk = json.loads(Path(data_dir, "actas.json").read_text(encoding="utf-8"))
        check("concurrencia: el archivo de actas queda como JSON valido y completo", all(f"CONC-{i}" in on_disk for i in range(40)), len(on_disk))
        leftovers = [f for f in os.listdir(data_dir) if f.endswith(".tmp")]
        check("concurrencia: no quedan archivos temporales", not leftovers, leftovers)

        code = srv.stop(signal.SIGTERM)
        check("cierre: SIGTERM termina el proceso con codigo 0", code == 0, code)
        srv.start()
        _, listing = srv.json("GET", "/api/actas")
        _, notes = srv.json("GET", "/api/notificaciones")
        ids = {a["id"] for a in listing}
        check("persistencia: tras reiniciar siguen actas, notificaciones y usuarios",
              {"CERT-API-1", "CONC-39"} <= ids and any(n["id"] == "NC-39" for n in notes) and any(u["id"] == "ana" for u in srv.json("GET", "/api/usuarios")[1]), len(ids))
        srv.stop()

        # ---------- Recuperacion de datos corruptos ----------
        Path(data_dir, "notificaciones.json").write_text("{corrupto", encoding="utf-8")
        srv.start()
        status, notes = srv.json("GET", "/api/notificaciones")
        backups = [f for f in os.listdir(data_dir) if f.startswith("notificaciones.json.corrupto-")]
        check("recuperacion: un archivo corrupto se aparta y el servidor arranca vacio", status == 200 and notes == [] and len(backups) == 1, backups)
        check("recuperacion: las demas colecciones no se pierden", srv.json("GET", "/api/actas/CERT-API-1")[0] == 200)
    finally:
        srv.stop()
        out = srv.proc.stdout.read() if srv.proc and srv.proc.stdout else ""
        unexpected = [line for line in out.splitlines() if ("Error" in line or "error" in line) and "corrupto" not in line and "No se pudo leer" not in line]
        if unexpected:
            results.append("FALLA el servidor registro errores inesperados  [" + " | ".join(unexpected[:3])[:200] + "]")

    print("\n".join(results))
    failed = [r for r in results if r.startswith("FALLA")]
    print(f"\n{len(results) - len(failed)}/{len(results)} pruebas de API OK")
    sys.exit(1 if failed else 0)

main()
