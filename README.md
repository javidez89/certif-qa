# Certificación de software QA

**Certificación de software QA** de la Dirección de QA y Automatización (Credibanco): acta de certificación de software con concepto GO / GO CONDICIONADO / NO GO. Formaliza el cierre de pruebas de un release (cobertura, defectos, riesgo residual y aprobaciones) y calcula automáticamente el concepto **GO / GO CONDICIONADO / NO GO**.

Incluye un **flujo de aprobación**: el analista envía el acta a revisión, el Aprobador QA o el Administrador la revisa, la aprueba o la rechaza con comentario, y el analista recibe la notificación. El PDF del analista se habilita cuando su acta está aprobada.

Funciona en dos modos, que se detectan solos:

| Modo | Dónde | Datos |
|---|---|---|
| **Compartido** | OpenShift (servidor `server/server.mjs` + API) | Actas, notificaciones, estadísticas, usuarios, parámetros, catálogos y auditoría en el servidor, para todo el equipo. |
| **Demo** | GitHub Pages o archivos HTML | En el navegador: el flujo se prueba entre usuarios del mismo navegador (por ejemplo, con dos pestañas). |

> Versión actual: **2.14.0** · Desarrollado por Javier Chilatra, especialista en control de calidad.
>
> **Ver en línea:** https://javidez89.github.io/certif-qa/ (se actualiza con cada push a `main`).
> **Repositorio:** https://github.com/javidez89/certif-qa

---

## Páginas del sitio

| Página | Archivo | Acceso |
|---|---|---|
| **Inicio** | `index.html` | Público. Portada: qué hace la herramienta, cómo funciona, roles y botón **Ingresar al acta**. |
| **Acta** | `app.html` | Ingreso eligiendo el usuario (sin clave); luego el acta. `app.html?acta=<ID>` abre un acta guardada. |
| **Actas** | `actas.html` | Bandeja: el analista ve sus actas; Aprobador QA y Administrador, las que están por revisar y todas las demás. |
| **Estadísticas** | `estadisticas.html` | Administrador y Aprobador QA. Sin sesión pide ingresar y vuelve a esta página después del login. |
| **Manual** | `manual.html` | Público. Guía de uso por temas, con buscador. |
| **Usuarios** | `usuarios.html` | Solo Administrador. Crear, editar y desactivar usuarios (rol, equipo, correo). |
| **Parámetros** | `parametros.html` | Solo Administrador. Umbrales del concepto y tipos de prueba obligatorios, publicados por versiones, con simulador. |
| **Catálogos** | `catalogos.html` | Solo Administrador. Equipos y ambientes que el acta sugiere al escribir. |
| **Auditoría** | `auditoria.html` | Solo Administrador. Registro de ingresos, acciones sobre las actas y cambios de administración; filtros y CSV. |

Todas comparten la misma barra de navegación. La sesión vale para la pestaña del navegador, así que se puede pasar entre páginas sin volver a ingresar.

## Funcionalidades

| Área | Qué hace |
|---|---|
| **Acta de certificación** | 9 secciones: información general y responsables, alcance, ciclos de prueba (cantidad y link), trazabilidad de requisitos (ID, HU e IDs de casos), tipos de prueba, defectos por severidad, bugs aceptados, evidencias Jira y criterios de salida. |
| **Concepto automático** | Calcula cobertura de requisitos, casos de prueba trazados y bugs críticos y altos abiertos; revisa tipos de prueba obligatorios, subtareas Jira y bugs aceptados. Recomienda GO / GO CONDICIONADO / NO GO y explica el motivo. |
| **Exportación** | Solo PDF (A4 horizontal, con vista previa). Nombre de archivo único: `certificacion_<release>_<fecha>_<ID>.pdf`. |
| **Flujo de aprobación** | Borrador → En revisión → Aprobado o Rechazado (con comentario). Notificaciones en la campana del menú y en la bandeja. El analista no edita mientras está en revisión y exporta el PDF cuando se aprueba. |
| **Revisión** | Ruta del acta, panel de decisión (concepto recomendado, criterios, Aprobar / Rechazar, concepto emitido, aprobador, justificación), acta en lectura con **Corregir acta** y **Anotar** por sección (las anotaciones se suman al comentario del rechazo). |
| **Historial** | Cada acta muestra su historial (creada, enviada, rechazada, aprobada) y el PDF puede incluirlo. |
| **Administración** | Usuarios, parámetros del concepto versionados (cada acta se evalúa con la versión vigente cuando se creó), catálogos y auditoría. |
| **Bandeja** | Actas filtradas por estado; Aprobador QA y Administrador abren directamente en "Por revisar". |
| **Estadísticas** | Página propia. Por mes, semestre o año: certificaciones, aprobadas, casos, historias, bugs por severidad. Base exportable/importable en JSON (la importación fusiona). |
| **Roles** | Administrador, Aprobador QA y Analista de calidad (el analista no aprueba ni ve estadísticas). |
| **Continuidad** | Guardar en la bandeja, autoguardado por usuario y recuperación al volver a ingresar. Acepta borradores de la versión 1.6.0. |
| **Sesión** | Ingreso sin clave eligiendo el usuario, cierre de sesión por 30 min de inactividad, limpieza del acta al salir. |

## Estructura del repositorio

```
certificacion-qa/
├── server/server.mjs          Servidor para OpenShift: sitio + API (actas, notificaciones, estadísticas, administración)
├── src/                       Sitio web
│   ├── index.html             Portada
│   ├── app.html               Ingreso + acta de certificación
│   ├── actas.html             Bandeja de actas
│   ├── estadisticas.html      Estadísticas (Administrador y Aprobador QA)
│   ├── manual.html            Manual de uso
│   ├── usuarios.html          Administración: usuarios y roles
│   ├── parametros.html        Administración: parámetros del concepto
│   ├── catalogos.html         Administración: catálogos
│   ├── auditoria.html         Administración: auditoría
│   ├── css/styles.css         Estilos del acta
│   ├── css/site.css           Navegación, portada, manual, estadísticas
│   ├── css/ui.css             Interfaz v2: tokens visuales y componentes (ingreso, avance, revisión, bandeja, administración)
│   ├── js/core.js             Compartido: usuarios, parámetros, catálogos, sesión, navegación, datos (API o navegador), notificaciones y auditoría
│   ├── js/app.js              Lógica del acta y del flujo de aprobación
│   ├── js/actas.js            Bandeja de actas
│   ├── js/estadisticas.js     Lógica de la página de estadísticas
│   ├── js/site.js             Portada y manual (buscador)
│   ├── js/admin.js            Páginas de administración
│   ├── assets/img/            Logo e imagen de fondo
│   └── vendor/                Librería de terceros para el PDF (html2pdf)
├── scripts/
│   └── build.mjs              Genera dist/ con cada página autocontenida
├── tests/e2e/test_app.py      118 pruebas funcionales end-to-end con Playwright
├── tests/e2e/test_ux.py       73 pruebas de UX: accesibilidad, celular, teclado, textos ajustados y parpadeos
├── tests/e2e/test_flujo_pdf.py 90 pruebas: flujos de emisión y aprobación y lectura del certificado PDF con OCR
├── tests/api/test_api.py      66 pruebas de contrato de la API y del servidor (sin navegador)
├── tests/e2e/server_mode.py   Corre las suites funcional y UX contra el servidor real
├── tests/README.md            Guía de las pruebas: qué cubre cada suite y cómo leer una falla
├── openshift/                 Manifiestos (BuildConfig, Deployment, PVC, Service, Route)
├── docs/                      Guías de despliegue y de usuarios
├── Dockerfile                 Imagen UBI 9 Node.js 20, puerto 8080, no root, datos en /data
├── .github/workflows/ci.yml   Build + pruebas + imagen en cada push
└── .github/workflows/estabilidad.yml  Repite la suite completa cada noche para detectar pruebas inestables
```

## Uso rápido

**Con servidor (modo compartido):** `npm start` y abre http://localhost:8080 (datos en `./data`).

**Sin instalar nada (modo demo):** abre `src/index.html` en Chrome o Edge.

**Generar la versión para demo o entrega:**

```bash
npm run build
# -> dist/index.html, app.html, estadisticas.html, manual.html  (≈2,5 MB en total, funciona sin internet)
```

Cada página de `dist/` lleva embebidos su CSS, JavaScript e imágenes. Se entrega la carpeta `dist/` completa y se abre `index.html`.

Requiere Node.js 18 o superior. El proyecto no tiene dependencias npm.

## Usuarios

El Administrador gestiona los usuarios en la página **Usuarios** (los de fábrica están en `DEFAULT_USERS`, `src/js/core.js`). El ingreso **no pide clave**: se elige el usuario y su rol define los permisos. Ver [docs/usuarios.md](docs/usuarios.md).

## Pruebas

```bash
pip install -r tests/requirements.txt
python -m playwright install chromium
npm test
```

`npm test` genera el build y ejecuta **cinco suites** (913 verificaciones en total):

| Suite | Comando | Qué garantiza |
|---|---|---|
| Contrato de la API | `npm run test:api` | 66 pruebas: códigos de estado, validaciones, permisos, entradas hostiles, cabeceras de seguridad, concurrencia, persistencia y recuperación de datos. |
| Funcional e2e | `npm run test:e2e` | 120 pruebas en `dist/` y `src/`: ingreso por rol, concepto GO / NO GO, flujo Analista → Aprobador QA, PDF, bandeja, estadísticas y administración. |
| UX | `npm run test:ux` | 73 pruebas en `dist/` y `src/`: WCAG 2.1 AA con axe-core en todas las páginas y en las 9 secciones del acta, sin scroll horizontal y con textos ajustados de 320 a 1400 px (incluido 1024), ingreso a Mis actas sin parpadeos, teclado, foco en ventanas y Escape, menú en celular. |
| Flujo y PDF | `npm run test:pdf` | 90 pruebas en `dist/` y `src/` (45 por flujo): emisión por el analista y flujo de aprobación con rechazo; descarga el certificado PDF y lo lee con OCR (páginas, A4, filas partidas, datos del acta, historial). |
| Servidor | `npm run test:server` | Las suites funcional, UX y de flujo/PDF contra el servidor real con API. |

Si algo falla, la suite sigue y deja capturas y una traza de Playwright en `tests/artifacts/`; en GitHub se descargan desde el resumen de la corrida. Detalle en [tests/README.md](tests/README.md).

## Despliegue en OpenShift

```bash
oc new-project certificacion-qa
oc apply -k openshift/          # incluye el volumen persistente para los datos
oc start-build certificacion-qa --follow
oc get route certificacion-qa
```

Detalle completo, repositorio privado y alternativas en [docs/despliegue-openshift.md](docs/despliegue-openshift.md).

## Integración continua

En cada push a `main` o pull request, GitHub Actions:

1. verifica la sintaxis de los archivos JavaScript,
2. genera `dist/` y lo publica como artefacto descargable,
3. ejecuta las pruebas de API, funcionales, de UX y contra el servidor, y guarda las capturas y trazas como artefacto,
4. construye la imagen Docker y hace una prueba de humo.

Además, el flujo **Estabilidad** repite la suite completa tres veces en paralelo cada noche (y a mano desde *Actions*) para detectar pruebas que pasan a veces y fallan otras.

Al crear un tag `v*` (por ejemplo `v1.6.0`), el sitio autocontenido se adjunta al release de GitHub como `certificacion-qa-web.zip`.

## Publicación en GitHub Pages

`.github/workflows/pages.yml` genera `dist/` y lo publica en GitHub Pages con cada push a `main`. Se activa una sola vez en **Settings → Pages → Source: GitHub Actions**.

## Limitaciones conocidas

- **El ingreso no pide clave.** Cualquier persona que abra el sitio puede elegir cualquier rol, incluido Administrador. Sirve para demos y uso controlado. Para producción se recomienda poner el sitio detrás de un SSO (por ejemplo Keycloak / Red Hat SSO u OAuth proxy de OpenShift) y validar los roles en un backend.
- **La API confía en el usuario que envía el navegador** (no hay clave). En producción, la ruta debe ir detrás de autenticación corporativa.
- **Modo demo:** en GitHub Pages los datos viven en el navegador (`localStorage`); el flujo solo se comparte entre usuarios del mismo navegador.
- **Una réplica:** el servidor guarda en archivos JSON sobre un volumen ReadWriteOnce. Para escalar, migrar a una base de datos.

Ver [CHANGELOG.md](CHANGELOG.md) para el historial de versiones.

## Licencia y marca

Uso interno. El logo y la imagen corporativa pertenecen a su titular. Si el repositorio se publica como **público**, reemplaza los archivos de `src/assets/img/` y las menciones de marca. Las librerías de terceros conservan sus licencias: ver [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
