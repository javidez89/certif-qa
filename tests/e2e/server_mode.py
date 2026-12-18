"""Ejecuta las pruebas e2e contra el servidor real (modo compartido con API).

Levanta server/server.mjs en un puerto libre con una carpeta de datos temporal,
corre tests/e2e/test_app.py (funcional) y tests/e2e/test_ux.py (UX) contra
http://localhost:<puerto> y detiene el servidor.

Uso: python3 tests/e2e/server_mode.py
"""
import os, socket, subprocess, sys, tempfile, time, urllib.request, urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]

port = free_port()
data_dir = tempfile.mkdtemp(prefix="certqa-data-")
env = {**os.environ, "PORT": str(port), "DATA_DIR": data_dir}
server = subprocess.Popen(["node", str(ROOT / "server" / "server.mjs")], env=env)
try:
    for _ in range(50):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1) as response:
                if response.status == 200:
                    break
        except OSError:
            time.sleep(0.2)
    else:
        sys.exit("El servidor no respondio en /api/health")
    # API de administracion: solo el Administrador cambia usuarios/parametros/catalogos y lee la auditoria.
    import json
    def call(method, path, body=None, user=""):
        req = urllib.request.Request(f"http://127.0.0.1:{port}/api/{path}", method=method,
                                     data=json.dumps(body).encode() if body is not None else None,
                                     headers={"Content-Type": "application/json", "X-User": user})
        try:
            with urllib.request.urlopen(req, timeout=3) as response:
                return response.status
        except urllib.error.HTTPError as error:
            return error.code
    api_checks = {
        "analista no puede cambiar usuarios (403)": call("PUT", "usuarios", [{"id": "x", "label": "X", "role": "analista"}], "analista") == 403,
        "analista no puede leer la auditoria (403)": call("GET", "auditoria", None, "analista") == 403,
        "no se puede dejar sin Administrador activo (400)": call("PUT", "usuarios", [{"id": "admin", "label": "A", "role": "analista"}], "admin") == 400,
        "analista no puede publicar parametros (403)": call("PUT", "parametros", {"version": 9}, "analista") == 403,
    }
    for name, ok in api_checks.items():
        print(("OK " if ok else "FALLA ") + "API: " + name)
    code = subprocess.call([sys.executable, str(ROOT / "tests" / "e2e" / "test_app.py"), f"http://localhost:{port}"])
    # La suite UX corre despues de la funcional: el servidor ya tiene actas, usuarios y auditoria con datos.
    ux_code = subprocess.call([sys.executable, str(ROOT / "tests" / "e2e" / "test_ux.py"), f"http://localhost:{port}"])
    # Flujo completo con el PDF descargado y leido por OCR, contra el servidor real.
    pdf_code = subprocess.call([sys.executable, str(ROOT / "tests" / "e2e" / "test_flujo_pdf.py"), f"http://localhost:{port}"])
    code = code or ux_code or pdf_code
    if not all(api_checks.values()):
        code = 1
    stored = sorted(os.listdir(data_dir))
    print(f"Datos guardados por el servidor: {', '.join(stored) or 'ninguno'}")
    if code == 0 and not {"actas.json", "notificaciones.json", "estadisticas.json", "usuarios.json", "parametros.json", "catalogos.json", "auditoria.json"} <= set(stored):
        print("FALLA el servidor no guardo actas, notificaciones, estadisticas, usuarios, parametros, catalogos y auditoria")
        code = 1
    sys.exit(code)
finally:
    server.terminate()
    server.wait(timeout=10)
