# Changelog

## [1.6.0] - 2026-12-01
### Agregado
- La herramienta pasa a ser un sitio web con cuatro páginas y una barra de navegación común:
  - **Inicio** (`index.html`): portada con qué hace la herramienta, cómo funciona, roles y acceso al acta.
  - **Acta** (`app.html`): ingreso y acta de certificación (antes era `index.html`).
  - **Estadísticas** (`estadisticas.html`): página propia en lugar de ventana emergente. Sin sesión pide ingresar y regresa a la página después del login; el Analista ve un aviso de que su rol no tiene acceso.
  - **Manual** (`manual.html`): guía de uso con los criterios del concepto GO / GO CONDICIONADO / NO GO.
- La sesión se comparte entre páginas de la misma pestaña. El botón **Salir** está en la barra de navegación.
- Menú adaptable para celular.
- 11 pruebas e2e nuevas (navegación, control de acceso, regreso después del ingreso, cierre de sesión).

### Cambiado
- **El ingreso ya no pide clave**: se elige el usuario y su rol define los permisos. Se eliminan las claves (hash), el bloqueo por intentos fallidos y el script `hash-password`. Se mantienen la expiración de sesión por 30 min de inactividad y la limpieza del acta al salir.
- El código compartido (usuarios, sesión, navegación, base de estadísticas) se mueve a `src/js/core.js`. Los usuarios ahora se editan allí.
- `npm run build` genera `dist/` con cada página autocontenida, en lugar de un único `dist/certificacion-qa.html`.
- Imagen de fondo optimizada (780 KB a 148 KB).
- Publicación automática en GitHub Pages (`.github/workflows/pages.yml`).

### Corregido
- Dockerfile: la configuración de nginx se copiaba con una variable inexistente (`NGINX_DEFAULT_CONF_DIR`) y quedaba fuera de la carpeta que nginx carga; por eso el contenedor no enviaba las cabeceras de seguridad ni de caché. Ahora se copia a `/opt/app-root/etc/nginx.default.d/` y la prueba de humo del CI verifica las cabeceras.
- nginx: todas las páginas HTML, JS y CSS se revalidan en cada visita para que un despliegue nuevo no mezcle archivos viejos en caché.

## [1.5.1] - 2026-12-01
### Cambiado
- Se elimina el usuario y rol **Especialista de calidad** del ingreso. Quedan Administrador, Coordinador y Analista de calidad. El campo de firma "Especialista de calidad" del acta se mantiene.
- El código se organiza como repositorio: fuentes separadas en `src/`, build a un HTML autocontenido, pruebas e2e, Dockerfile, manifiestos de OpenShift y CI de GitHub Actions.

## [1.5.0] - 2026-12-01
### Corregido
- El PDF y el Excel legado perdían el valor de las listas desplegables (estado del documento, prioridad, tipos de prueba, estado de evidencias).
- El indicador de bugs contaba todos los bugs de los ciclos como críticos abiertos y forzaba NO GO; ahora cuenta solo críticos abiertos.
- Las exportaciones usaban siempre el mismo nombre de archivo y se sobrescribían; ahora el nombre es único.
- Al recuperar un borrador se perdían valores si se agregaban riesgos antes que requisitos.
- "Cargar Excel carpeta" reemplazaba el acta en pantalla; ahora se conserva.
- "Importar base" reemplazaba las estadísticas; ahora las fusiona por ID.
- "Limpiar" no quitaba las filas agregadas.
- Se agrega la opción **NO GO** al concepto emitido.

### Agregado
- Validaciones para aprobar: concepto emitido, aprobador (coordinador o especialista) y justificación si el concepto emitido difiere del recomendado.
- Detección de datos inconsistentes en ciclos y requisitos, y de bugs de ciclo sin clasificar por severidad.
- El Excel incluye el ID de certificación y la versión; la reimportación conserva el ID y el concepto emitido.
- Claves almacenadas como hash, bloqueo tras 5 intentos, expiración de sesión por inactividad, limpieza del acta al salir.
- Autoguardado por usuario con recuperación al ingresar.
- Mensajes emergentes en lugar de alertas del navegador.
- La imagen de fondo se embebe una sola vez (archivo 1 MB más liviano).

## [1.4.0]
- Versión base: acta en 9 secciones, concepto automático, exportación PDF y Excel, reimportación de Excel, estadísticas locales y roles.
