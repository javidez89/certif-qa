"""Ejecuta las pruebas e2e contra el servidor real (modo compartido con API).

Levanta server/server.mjs en un puerto libre con una carpeta de datos temporal,
corre tests/e2e/test_app.py contra http://localhost:<puerto> y detiene el servidor.

Uso: python3 tests/e2e/server_mode.py
"""
import os, socket, subprocess, sys, tempfile, time, urllib.request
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
    code = subprocess.call([sys.executable, str(ROOT / "tests" / "e2e" / "test_app.py"), f"http://localhost:{port}"])
    stored = sorted(os.listdir(data_dir))
    print(f"Datos guardados por el servidor: {', '.join(stored) or 'ninguno'}")
    if code == 0 and not {"actas.json", "notificaciones.json", "estadisticas.json"} <= set(stored):
        print("FALLA el servidor no guardo actas, notificaciones y estadisticas")
        code = 1
    sys.exit(code)
finally:
    server.terminate()
    server.wait(timeout=10)
