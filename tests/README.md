# Pruebas de Certificación QA

Cuatro suites protegen la plataforma. Todas corren con `npm test` y en cada push o Pull Request (GitHub Actions).

```bash
pip install -r tests/requirements.txt
python -m playwright install chromium
sudo apt-get install poppler-utils tesseract-ocr tesseract-ocr-spa   # para leer el PDF
npm test                 # todo: build + API + e2e + UX + servidor
npm run test:api         # solo la API (rápida, sin navegador)
npm run test:e2e         # funcional en dist/ y src/
npm run test:ux          # UX en dist/ y src/
npm run test:pdf         # flujo completo y lectura del PDF en dist/ y src/
npm run test:server      # funcional + UX contra el servidor real
```

Cada script también acepta un objetivo propio: `python3 tests/e2e/test_ux.py http://localhost:8080`.

## Qué cubre cada suite

| Archivo | Pruebas | Cubre |
|---|---|---|
| `api/test_api.py` | 66 | Contrato de cada recurso (`/api/actas`, `notificaciones`, `estadisticas`, `usuarios`, `parametros`, `catalogos`, `auditoria`): códigos 200/201/400/403/404/405/413, validaciones y recortes de longitud. Entradas hostiles: JSON inválido, `null`, cuerpos de más de 5 MB, IDs `__proto__` y `constructor`, rutas mal codificadas, recorrido de carpetas. Estáticos: cabeceras de seguridad, caché, ETag/304, HEAD, 404. Robustez: 80 escrituras en paralelo, archivo JSON siempre válido, cierre con SIGTERM, persistencia al reiniciar y recuperación de un archivo corrupto. |
| `e2e/test_app.py` | 111 | Funcional: ingreso por rol, concepto GO / GO CONDICIONADO / NO GO, cada punto del acta, migraciones de actas antiguas, flujo Analista → Aprobador → Analista, PDF, bandeja, estadísticas, manual y administración. |
| `e2e/test_ux.py` | 73 | Accesibilidad WCAG 2.1 A/AA con axe-core en las 9 páginas, en el ingreso y en las 9 secciones del acta (Analista y Aprobador); todos los campos con etiqueta. Diseño adaptable sin scroll horizontal a 320, 390, 768, 1024 y 1400 px, con textos ajustados (nada recortado, fuera de pantalla ni saliéndose de su caja) en las 9 páginas y las 9 secciones del acta. Ingreso a Mis actas para cada rol y ausencia de parpadeos, medidos cuadro a cuadro. Teclado: «Saltar al contenido», ingreso sin mouse, foco visible, ventanas con el foco adentro que se cierran con Escape y devuelven el foco. Celular: menú, controles de 24×24 px o más, recorrido del acta. Títulos, idioma, imágenes, enlaces internos, tiempo de carga y movimiento reducido. |
| `e2e/test_flujo_pdf.py` | 90 | Dos flujos con datos reales (2 HU, tipos de prueba, defectos, bug aceptado, evidencias, objetivo largo): **emisión** (Analista guarda, genera el borrador y emite la certificación) y **aprobación** (con `certqa-flujo-aprobacion=on`: Aprobador QA rechaza, Analista corrige, Aprobador QA aprueba). Descarga el certificado PDF desde el acta y desde la bandeja y lo **lee**: el PDF es una imagen por página, así que se rasteriza (`pdftoppm`) y se lee con OCR en español (`tesseract`). Revisa A4 horizontal, número de páginas, páginas en blanco, filas partidas entre páginas, datos del acta, coincidencia con la vista previa e historial. Los PDF y las páginas leídas quedan en `tests/artifacts/pdf/`. |
| `e2e/server_mode.py` | 4 + funcional + UX + PDF | Levanta el servidor con datos temporales, verifica permisos de la API y corre las suites funcional y UX contra él. La UX corre después de la funcional, así que también revisa pantallas con datos (campana con contador, usuarios desactivados). |

## Cómo leer una falla

- Cada línea empieza con `OK` o `FALLA`, seguida del nombre de la prueba y, entre corchetes, el dato que la explica (por ejemplo, la regla de accesibilidad y el elemento: `serious:color-contrast x1 .section-link small`).
- Si una prueba lanza un error, la suite **no se corta**: lo registra como `FALLA ... (excepción en la línea N)` y sigue con el resto.
- Cuando algo falla quedan en `tests/artifacts/` las capturas de pantalla y una traza de Playwright (`traza-e2e.zip`, `traza-ux.zip`). Se abren con `python -m playwright show-trace tests/artifacts/e2e/dist/traza-e2e.zip` o en https://trace.playwright.dev.
- La suite UX guarda siempre capturas de portada, acta, bandeja y estadísticas en cada tamaño de pantalla (`tests/artifacts/ux/<modo>/`), útiles para revisar el diseño en un PR.
- En GitHub: pestaña **Actions** → la corrida → **Artifacts** → `pruebas-capturas-y-trazas`.

## Estabilidad

- `.github/workflows/estabilidad.yml` repite la suite completa tres veces en paralelo cada noche (2:17 a. m. hora Colombia) y se puede lanzar a mano. Si una prueba falla solo en una de las corridas, es inestable: hay que corregir la prueba, no reintentarla.
- Las suites usan tiempos de espera acotados (10 a 15 s por acción) para que un bloqueo falle rápido en lugar de colgar el CI, y el CI corta a los 30 minutos.
- Al agregar una funcionalidad, agrega su prueba en la suite que corresponda; si cambia la interfaz, la suite UX la revisa sola en todas las páginas y tamaños.

## Variables opcionales

| Variable | Uso |
|---|---|
| `CHROME_PATH` | Ruta a un Chrome/Chromium instalado (por defecto, el de Playwright). |
| `ARTIFACTS_DIR` | Carpeta para capturas y trazas (por defecto `tests/artifacts`). |
| `LOAD_BUDGET_MS` | Presupuesto de carga por página en la suite UX (por defecto 4000 ms). |

`tests/vendor/axe.min.js` es axe-core 4.14.1 (MPL-2.0), solo para pruebas; no se publica en el sitio ni entra en la imagen Docker.
