# Certificación de software QA

Acta de certificación de software de la **Gerencia de Tecnología**. Formaliza el cierre de pruebas de un release (cobertura, defectos, riesgo residual y aprobaciones) y calcula automáticamente el concepto **GO / GO CONDICIONADO / NO GO**.

Es un sitio web estático: no necesita servidor de aplicaciones ni base de datos, y se puede entregar como **una carpeta de páginas HTML autocontenidas** que abre sin internet.

> Versión actual: **1.7.0** · Desarrollado por Javier Chilatra, especialista en control de calidad.
>
> **Ver en línea:** https://javidez89.github.io/certif-qa/ (se actualiza con cada push a `main`).
> **Repositorio:** https://github.com/javidez89/certif-qa

---

## Páginas del sitio

| Página | Archivo | Acceso |
|---|---|---|
| **Inicio** | `index.html` | Público. Portada: qué hace la herramienta, cómo funciona, roles y botón **Ingresar al acta**. |
| **Acta** | `app.html` | Ingreso eligiendo el usuario (sin clave); luego el acta de certificación. |
| **Estadísticas** | `estadisticas.html` | Administrador y Coordinador. Sin sesión pide ingresar y vuelve a esta página después del login. |
| **Manual** | `manual.html` | Público. Guía de uso por secciones. |

Todas comparten la misma barra de navegación. La sesión vale para la pestaña del navegador, así que se puede pasar entre páginas sin volver a ingresar.

## Funcionalidades

| Área | Qué hace |
|---|---|
| **Acta de certificación** | 9 secciones: información general y responsables, alcance, ciclos de prueba (cantidad y link), trazabilidad de requisitos (ID, HU e IDs de casos), tipos de prueba, defectos por severidad, bugs aceptados, evidencias Jira y criterios de salida. |
| **Concepto automático** | Calcula cobertura de requisitos, casos de prueba trazados y bugs críticos y altos abiertos; revisa tipos de prueba obligatorios, subtareas Jira y bugs aceptados. Recomienda GO / GO CONDICIONADO / NO GO y explica el motivo. |
| **Exportación** | PDF (A4 horizontal, con vista previa) y Excel con formato. Nombre de archivo único: `certificacion_<release>_<fecha>_<ID>`. |
| **Reimportación** | Un Excel generado por la herramienta se puede volver a cargar para reconstruir el acta (conserva el ID de certificación). También acepta Excel y borradores de la versión 1.6.0. |
| **Estadísticas** | Página propia. Por mes, semestre o año: certificaciones, aprobadas, casos, historias, bugs por severidad. Base exportable/importable en JSON (la importación fusiona). |
| **Roles** | Administrador, Coordinador y Analista de calidad (el analista no aprueba ni ve estadísticas). |
| **Continuidad** | Borrador manual, autoguardado por usuario y recuperación al volver a ingresar. |
| **Sesión** | Ingreso sin clave eligiendo el usuario, cierre de sesión por 30 min de inactividad, limpieza del acta al salir. |

## Estructura del repositorio

```
certificacion-qa/
├── src/                       Sitio web (lo que sirve nginx)
│   ├── index.html             Portada
│   ├── app.html               Ingreso + acta de certificación
│   ├── estadisticas.html      Estadísticas (Administrador y Coordinador)
│   ├── manual.html            Manual de uso
│   ├── css/styles.css         Estilos del acta
│   ├── css/site.css           Navegación, portada, manual, estadísticas
│   ├── js/core.js             Compartido: usuarios, sesión, navegación, base de estadísticas
│   ├── js/app.js              Lógica del acta
│   ├── js/estadisticas.js     Lógica de la página de estadísticas
│   ├── js/site.js             Portada y manual
│   ├── assets/img/            Logo e imagen de fondo
│   └── vendor/                Librerías de terceros (html2pdf, xlsx-js-style)
├── scripts/
│   └── build.mjs              Genera dist/ con cada página autocontenida
├── tests/e2e/test_app.py      38 pruebas end-to-end con Playwright
├── deploy/nginx/              Cabeceras de seguridad y caché para nginx
├── openshift/                 Manifiestos (BuildConfig, Deployment, Service, Route)
├── docs/                      Guías de despliegue y de usuarios
├── Dockerfile                 Imagen UBI 9 nginx, puerto 8080, no root
└── .github/workflows/ci.yml   Build + pruebas + imagen en cada push
```

## Uso rápido

**Sin instalar nada:** abre `src/index.html` en Chrome o Edge.

**Generar la versión para demo o entrega:**

```bash
npm run build
# -> dist/index.html, app.html, estadisticas.html, manual.html  (≈2,5 MB en total, funciona sin internet)
```

Cada página de `dist/` lleva embebidos su CSS, JavaScript e imágenes. Se entrega la carpeta `dist/` completa y se abre `index.html`.

Requiere Node.js 18 o superior. El proyecto no tiene dependencias npm.

> La opción **Carpeta destino** usa la File System Access API, disponible en Chrome y Edge. En otros navegadores los archivos se descargan a la carpeta de descargas.

## Usuarios

Los usuarios están definidos en `src/js/core.js` (constante `users`). El ingreso **no pide clave**: se elige el usuario y su rol define los permisos. Ver [docs/usuarios.md](docs/usuarios.md) para agregar usuarios.

## Pruebas

```bash
pip install -r tests/requirements.txt
python -m playwright install chromium
npm test
```

`npm test` genera el build y ejecuta las 38 pruebas contra el sitio autocontenido (`dist/`) y contra la versión web (`src/`): ingreso por rol, cálculo del concepto, reglas de aprobación, exportación Excel y PDF, reimportación, borradores, autoguardado, limpieza, estadísticas, navegación entre páginas, control de acceso por rol y regreso a la página pedida después del ingreso.

## Despliegue en OpenShift

```bash
oc new-project certificacion-qa
# Editar openshift/buildconfig.yaml con la URL del repositorio
oc apply -k openshift/
oc start-build certificacion-qa --follow
oc get route certificacion-qa
```

Detalle completo, repositorio privado y alternativas en [docs/despliegue-openshift.md](docs/despliegue-openshift.md).

## Integración continua

En cada push a `main` o pull request, GitHub Actions:

1. verifica la sintaxis de los archivos JavaScript,
2. genera `dist/` y lo publica como artefacto descargable,
3. ejecuta las pruebas e2e,
4. construye la imagen Docker y hace una prueba de humo.

Al crear un tag `v*` (por ejemplo `v1.6.0`), el sitio autocontenido se adjunta al release de GitHub como `certificacion-qa-web.zip`.

## Publicación en GitHub Pages

`.github/workflows/pages.yml` genera `dist/` y lo publica en GitHub Pages con cada push a `main`. Se activa una sola vez en **Settings → Pages → Source: GitHub Actions**.

## Limitaciones conocidas

- **El ingreso no pide clave.** Cualquier persona que abra el sitio puede elegir cualquier rol, incluido Administrador. Sirve para demos y uso controlado. Para producción se recomienda poner el sitio detrás de un SSO (por ejemplo Keycloak / Red Hat SSO u OAuth proxy de OpenShift) y validar los roles en un backend.
- **Los datos (borradores y estadísticas) viven en el navegador** (`localStorage`). Cambiar de equipo o borrar la caché los pierde; usa "Exportar base" para respaldar estadísticas.

Ver [CHANGELOG.md](CHANGELOG.md) para el historial de versiones.

## Licencia y marca

Uso interno. El logo y la imagen corporativa pertenecen a su titular. Si el repositorio se publica como **público**, reemplaza los archivos de `src/assets/img/` y las menciones de marca. Las librerías de terceros conservan sus licencias: ver [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
