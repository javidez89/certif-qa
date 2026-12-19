# Changelog

## [2.14.0] - 2026-12-18
- **Encabezado del acta y del PDF:** el título muestra la **HU** del punto 4 (hasta tres, con «+N» si hay más) y, al lado, la **versión certificada** (Release). Junto a Equipo / Producto aparece **Plataforma / Aplicativo**.
- **Punto 1:** nuevo campo **Plataforma o aplicativo** (obligatorio) y **Versión de artefactos** (opcional).
- Las actas anteriores no tienen plataforma: hay que diligenciarla antes de emitir la certificación.
- **Manual de uso** reescrito para el **Analista de calidad** y la fase actual: crear el acta, guardarla como borrador, emitir la certificación y generar el PDF oficial (sin revisión ni aprobación). Incluye las 9 secciones al día, la bandeja con Borradores y Certificadas y preguntas frecuentes.
- **PDF:** el pie del acta ya no queda solo en una página extra. La paginación usa el alto exacto de página de A4 (antes restaba 2 px por página y desde la tercera página los bloques quedaban corridos) y, si el pie no cabe, pasa a la página siguiente junto con la última sección cuando es corta (por ejemplo el historial).
- **Fase 1 en producción: solo ingresa el Analista de calidad.** El ingreso muestra solo su tarjeta (sin lista de usuarios) y la portada, el ingreso y el manual describen su flujo: crear, borrador, emitir la certificación y PDF oficial. Los roles Aprobador QA y Administrador y el flujo de aprobación quedan guardados para una fase posterior (se reactivan con `certqa-flujo-aprobacion = on`).
- **Logo de Credibanco** en la barra de todas las páginas, la portada, el ingreso, el encabezado del acta y el PDF, junto a «Dirección de QA y Automatización».
- **Punto 4:** el **Total casos** se ve completo con 4 o más cifras (antes heredaba el espacio del ícono y se cortaba).
- **Aprobación del líder (fuera de la plataforma):** el manual, la portada, el ingreso y el aviso del acta indican que el analista envía el PDF del borrador a su líder y, con su aprobación, emite la certificación.
- **Manual con imágenes:** cada paso tiene una captura de la pantalla (ingreso, bandeja, acta nueva, puntos 1 y 4, borrador, PDF del borrador, certificación emitida, PDF certificado y bandeja).
- **Bandeja:** sin el panel de Notificaciones en la fase 1; la tabla de actas usa todo el ancho y «Generar PDF» queda en una línea.
- **Más ancho:** las páginas usan hasta 1480 px (antes 1240), con menos espacio vacío a los lados.
- **Portada:** el logo y «Dirección de QA y Automatización» ya no se tocan.
- **Acta certificada:** los casos manuales y automatizados conservan un solo ícono y se leen bien (antes el ícono se repetía y tapaba el número).
- La vista previa del PDF y los avisos quedan encima de la barra superior.
- Sin textos de «modo demo»: si la plataforma no tiene servidor, solo se indica que las actas se guardan en el navegador.
- Integra la 2.13.1 (validación end to end, suite de PDF con OCR, ajustes de pantallas); la suite de flujo y PDF diligencia la plataforma o aplicativo y la versión de artefactos.

## [2.13.1] - 2026-12-18
Validación end to end de la 2.11.0 a la 2.13.0: flujo completo, certificado PDF leído con OCR y revisión pantalla por pantalla. Lo que encontraron las pruebas queda corregido.

**Ingreso y parpadeos**
- Todo ingreso termina en **Mis actas**, también el que llega desde Estadísticas u otra página (antes volvía a esa página).
- Sin parpadeos al cargar: el menú ya no muestra «Ingresar» un instante antes del usuario; el acta con sesión abierta ya no muestra la pantalla de ingreso; al pulsar Ingresar ya no se alcanza a ver el acta en blanco.

**Certificado PDF**
- Encabezado «Casos automatizados» en una sola línea; los requisitos de una misma HU con el mismo peso de letra; el historial muestra «Ajustada» con mayúscula.
- Al generar el PDF se lanzaba un error de JavaScript (la copia del acta repite los id y el recálculo recorría sus filas). Las filas se buscan solo en el formulario.
- Las filas partidas entre páginas y los títulos solos al pie que se encontraron en la 2.11.0 quedan resueltos por la paginación propia de la 2.13.0; la suite de PDF lo verifica en cada corrida.

**Pantallas y textos**
- El menú del Administrador (8 enlaces) nunca cabía en la barra: se salía 67 px de su contenedor y, a 1024 px (portátil o tablet horizontal), de la pantalla. Ahora la barra se ajusta sola: primero se compacta (sin subtítulo de la marca) y, si aun así no cabe, pasa a «Menú». El Administrador ve todos sus enlaces desde 1180 px; el Analista, en cualquier escritorio.
- A 320 px el acta se cortaba a la derecha; en Usuarios «Administradores» se salía de su tarjeta; en el Manual la ruta del PDF se salía de la pantalla.
- El título del Manual era verde sobre la franja verde (casi ilegible): vuelve a blanco.
- Botones Anterior / Siguiente: en pantallas de hasta 900 px dicen «Anterior» / «Siguiente» (el nombre de la sección queda para lectores de pantalla) y la flecha no queda sola en otra línea.
- Textos que contradecían la 2.11.0: el rol Analista ya no «envía a revisión» (ahora emite la certificación); el recuadro del PDF ya no dice que el PDF indica el estado; la descripción del Administrador ya no habla de «coordinador»; el buscador del Manual ya no corta su ejemplo.

**Pruebas**
- Nueva suite `tests/e2e/test_flujo_pdf.py` (45 pruebas por flujo): emisión por el analista (2.13.0) y flujo de aprobación (Analista → Aprobador QA rechaza → Analista corrige → aprueba), con 2 HU, tipos de prueba, defectos, bug aceptado y evidencias; descarga el PDF desde el acta y desde la bandeja y lo **lee**: A4 horizontal, páginas, sin páginas en blanco, sin filas partidas, datos del acta por OCR, coincidencia con la vista previa e historial según la opción; en el borrador, marca de agua BORRADOR en cada página, leyenda de no oficial y sufijo `_BORRADOR`; en el certificado, estado Certificado, «Aprobado por», ciclo de Zephyr y ninguna marca de borrador.
- Suite UX (73): ingreso a Mis actas y ausencia de parpadeos medidos cuadro a cuadro; textos ajustados en las 9 páginas y las 9 secciones del acta a 320, 390, 768, **1024** y 1400 px.
- CI y flujo de estabilidad instalan poppler y tesseract (español) para leer el PDF.
- La prueba «auditoría: el filtro encuentra el rechazo», que fallaba en el CI de main desde la 2.13.0, espera activamente el filtro (antes 200 ms fijos) y, si falla, reporta las acciones registradas.

## [2.13.0] - 2026-12-18
**El analista emite la certificación (sin aprobación en esta fase)**
- Nuevo botón **Emitir certificación**: valida los campos obligatorios, deja el acta en estado **Certificado** («Emitido por … el …») y el PDF sale como documento oficial, sin marca de borrador. Un acta certificada ya no se edita.
- Se ocultan **Aprobar**, **Rechazar**, el modo de revisión y los filtros *Por revisar*, *En revisión* y *Rechazadas*; la bandeja cuenta **Borradores** y **Certificadas**. El Aprobador QA del punto 1 queda como dato informativo.
- El flujo de aprobación no se borra: se reactiva con la clave `certqa-flujo-aprobacion` = `on` en el navegador (la suite e2e lo prueba así).

**PDF con textos largos (punto 2 y demás)**
- Paginación propia: ningún bloque queda partido entre dos páginas y los textos largos (objetivo, alcance, insumos, justificación) pasan de página línea por línea, sin huecos en blanco ni campos corridos de columna.
- Un texto de más de ~5 líneas ocupa todo el ancho; los cortos siguen en media fila. El rótulo de un campo y los títulos de sección no quedan solos al final de una página.

## [2.12.0] - 2026-12-18
**Estado oficial del acta: Borrador o Certificado**
- El encabezado del acta y el PDF muestran un solo estado oficial: **Certificado** cuando el Aprobador QA aprobó el acta («Aprobado por … el …») o **Borrador** en cualquier otro caso («No válido como certificación oficial hasta que el Aprobador QA lo apruebe»).
- El PDF de un borrador lleva marca de agua **BORRADOR** y el sufijo `_BORRADOR` en el nombre del archivo; el PDF certificado sale limpio y es el documento oficial.
- En la bandeja, el historial y las estadísticas, «Aprobado» se muestra como **Certificado** (filtro **Certificadas**). Los estados internos no cambian, así que las actas existentes siguen igual.

**Punto 3 · Ciclos de prueba**
- Nuevo campo **Nombre del ciclo en Zephyr**, antes de la cantidad de ciclos (opcional). Sale en el PDF cuando se diligencia.

## [2.11.0] - 2026-12-18
**Flujo**
- Se quita el botón **Enviar a revisión**. El analista guarda el acta y el **Aprobador QA** la ve en **Actas → Por revisar** (borradores de otros usuarios), donde puede corregirla, aprobarla o rechazarla. Una acta rechazada que el analista ajusta y guarda vuelve a Borrador, lista para revisión. Solo un acta aprobada queda bloqueada.
- Se quita **Concepto emitido** del encabezado, del panel de aprobación y del PDF: al aprobar queda guardado el concepto recomendado. Se quita **Estado** del encabezado del acta y del PDF (sigue en la bandeja).
- «Aprobador» pasa a **Aprobador QA** (rol, campo del punto 1 y panel de aprobación).

**Listas desplegables**
- Aprobador QA, Responsables QA, responsables de las 4D y Equipo / Producto usan una lista desplegable propia: muestra todas las opciones al hacer clic, filtra al escribir, se maneja con el teclado y en Responsables QA permite elegir varios nombres. Si no hay nombres configurados lo indica y deja escribir.

**Punto 4**
- Botones **+ Nueva HU** y **+ Requisito** (a la última HU), además del **+** de cada fila; los requisitos siguen agrupados por HU.
- Se eliminan los **casos híbridos**; en actas anteriores se suman a los manuales.
- Columnas **Casos manuales** (amarillo, icono de persona), **Casos automatizados** (turquesa, icono de robot) y **Total casos** (verde), también en el PDF.

**Otros**
- **UAT y aceptación** → **UAT (Producto)**; **OAT (aceptación operativa)** → **OAT (Operaciones)**.
- «Documentación y testware» sin la palabra «(opcional)» (sigue siendo opcional).
- PDF: sin saltos de página forzados por secciones; el acta de ejemplo queda en 3 páginas sin espacios en blanco intermedios.

## [2.10.0] - 2026-12-18
Pruebas de UX, de API y de estabilidad. Las nuevas pruebas encontraron fallas reales, que quedan corregidas.

**Pruebas**
- Nueva suite **UX** (`tests/e2e/test_ux.py`, 60 pruebas): accesibilidad WCAG 2.1 AA con axe-core en todas las páginas y en las 9 secciones del acta, diseño adaptable de 320 a 1400 px, ingreso solo con teclado, foco y Escape en las ventanas, menú y controles táctiles en celular, títulos, enlaces, imágenes y tiempo de carga.
- Nueva suite de **contrato de la API** (`tests/api/test_api.py`, 66 pruebas): validaciones, permisos, entradas hostiles, cabeceras, concurrencia, persistencia, cierre ordenado y recuperación de datos corruptos.
- La suite funcional y la UX ya no se detienen ante un error: lo registran como FALLA y dejan capturas y una traza de Playwright en `tests/artifacts/`.
- El modo servidor corre también la suite UX, con datos cargados.
- CI: corre las cuatro suites, publica capturas y trazas como artefacto y cancela corridas viejas del mismo PR. Nuevo flujo **Estabilidad**: repite la suite completa tres veces cada noche para detectar pruebas inestables.
- Scripts: `npm run test:api`, `test:e2e`, `test:ux`, `test:server`.

**Accesibilidad y diseño adaptable**
- Todos los campos del acta tienen etiqueta para lectores de pantalla: punto 1, alcance, ciclos y las tablas de tipos de prueba, defectos, bugs aceptados y evidencias.
- Contraste AA: el texto «Design» de las 4D, el estado de cada sección en el panel de avance y las filas de usuarios desactivados.
- Contraste AA del tema Credibanco (2.9.0): los rótulos e íconos turquesa usan `#007570` para texto (el `#007F7B` de marca quedaba en 4.49:1), el avatar del Analista pasa a un turquesa claro y los rótulos del simulador de Parámetros a gris claro. Fondos y acentos de marca no cambian.
- Ventanas de pendientes, rechazo y vista previa del PDF: el foco entra al abrirlas, **Escape** las cierra y el foco vuelve al botón que las abrió (antes Escape solo cerraba la de pendientes).
- La campana anuncia cuántas notificaciones hay sin leer.
- Celular: la tabla de Usuarios ensanchaba la página; la portada y Catálogos se salían de la pantalla a 320 px.
- Manual con un solo encabezado de sitio y contenido principal marcado; la bandeja nombra la columna de acciones; el acta y el ingreso tienen su título y región.

**Servidor**
- Un acta con ID `__proto__`, `constructor` o `prototype` alteraba el almacén de actas o respondía 200: ahora se rechaza (400) o responde 404.
- Una ruta mal codificada (por ejemplo `%E0%A4%A`) respondía 500: ahora 400.
- Marcar notificaciones leídas con un cuerpo `null`, lista o texto respondía 500 o se aceptaba: ahora 400.

## [2.9.0] - 2026-12-18
**Tema visual de la propuesta «Flujo UX/UI (paleta Credibanco)».** Solo cambia la apariencia: el flujo, los datos, las reglas del concepto y el PDF siguen igual.
- Paleta: verde oscuro `#124734` (barra, encabezados y títulos), turquesa `#007F7B` / `#00AFAA` (acentos, enlaces y estados), amarillo `#FFC600` (acción principal, con texto verde oscuro) y grises neutros (`#F6F6F6`, `#E0DEDE`, `#4D4851`).
- Barra superior verde sólida; avatar amarillo; botón «Siguiente sección» en verde; encabezados de tabla en verde; sección de las 4D y banda final sobre verde.
- Textos de marca: «Dirección de QA y Automatización» bajo el nombre del producto y en el pie; etiqueta «Credibanco · Dirección de QA y Automatización» en la portada y en el ingreso.
- Logo: escudo blanco con check amarillo sobre verde (SVG y PNG para el PDF).

## [2.8.0] - 2026-12-18
**Punto 1 · Información general**
- Se quita **Analistas de prueba**. **Responsables QA** acepta varios nombres separados por coma, con lista desplegable de Analistas de calidad que sugiere los que faltan. Las actas anteriores unen los analistas a Responsables QA sin repetir nombres.
- **Release / Versión producción** pasa a **Release versión certificada**.
- **Ambiente de pruebas** es una lista desplegable con **QA, PREPRO, PROD y TEST** (más los ambientes activos del catálogo). Un valor anterior que no esté en la lista se conserva al abrir el acta.
- **Aprobador**: lista con el nuevo catálogo **Aprobadores** (Catálogos), que trae de fábrica a Didier Jair Gaitán Morales, Moisés Felipe Rodríguez y Yuliette Liliana Peña, más los usuarios con rol Aprobador o Administrador.
- Se quita **Estado del documento** del punto 1; el estado sigue visible en el encabezado del acta, en la bandeja y en el PDF.

**Punto 2 · Objetivo y alcance**
- Al pegar texto se compacta: sin líneas vacías, espacios al inicio o al final ni tabulaciones. Los campos de texto crecen con su contenido y el PDF muestra el texto compacto.

**Punto 4 · Trazabilidad**
- Columnas en este orden: **HU, ID requisito, Manuales, Automatizados, Híbridos, Total casos, Etiqueta Jira, URL filtro Jira**.
- Los requisitos se **agrupan por HU**: al escribir la HU las filas se reordenan, las filas siguientes del grupo no repiten la HU y el botón **+** agrega otro requisito a la misma HU. En el PDF la HU es una celda combinada por grupo.

**PDF**
- Diseño compacto: campos en cuatro columnas (los textos largos en media fila), encabezados y tablas más pequeños, sin forzar el punto 9 a una página nueva y sin cortar un campo entre dos páginas. El acta de ejemplo pasó de 5 a 3 páginas.
- Corrección: el punto 5 (tipos de prueba) y los demás valores de listas desplegables no salían en el PDF.
- El logo del encabezado se dibuja en el PDF (versión PNG).

## [2.7.0] - 2026-12-17
- **Listas desplegables de personas en el acta:** los usuarios activos que el Administrador crea en **Usuarios** aparecen como opciones:
  - **Aprobador** (punto 1 y panel de decisión): usuarios con rol Aprobador o Administrador.
  - **Responsable QA** y **Analistas de prueba**: usuarios con rol Analista de calidad. En Analistas de prueba se pueden elegir varios, separados por coma; la lista sugiere los que faltan.
  - **Responsables de las 4D**: todos los usuarios activos.
- Los campos siguen aceptando texto libre. Las cuentas genéricas de fábrica (Administrador, Aprobador, Analista de calidad) no se listan, y los usuarios desactivados dejan de aparecer.

## [2.6.1] - 2026-12-17
- **Corrección:** el campo **Justificación y observaciones** del punto 9 quedaba bloqueado para el Analista de calidad. Ahora cualquier rol que pueda editar el acta lo diligencia.
- **PDF siempre habilitado:** todos los roles pueden generar y descargar el PDF del acta en cualquier momento (Borrador, En revisión, Rechazado o Aprobado). El documento muestra su estado en el punto 1, así que un borrador no se confunde con el acta aprobada.

## [2.6.0] - 2026-12-17
- **Generar PDF del acta de certificación:** nuevo botón destacado al final del acta (después de la declaración de Calidad). Siempre está visible: mientras el acta no esté aprobada aparece deshabilitado y explica que se habilita cuando el Aprobador la aprueba; el Aprobador y el Administrador pueden generarlo en cualquier momento.
- El botón de la barra superior pasa a llamarse **Generar PDF del acta**.
- En la bandeja, las actas aprobadas tienen la acción **Generar PDF**, que abre el acta directo en la vista previa del PDF.

## [2.5.0] - 2026-12-17
- **Punto 9 (criterios de salida):** el campo **Justificación y observaciones** es opcional, también al aprobar con un concepto distinto del recomendado.
- Al final del punto 9 se muestra la **Declaración del área de Calidad**, que también sale en el PDF y se ajusta al concepto emitido (o al recomendado si aún no se emite):
  - **GO:** «Dados los resultados de las pruebas ejecutadas, la cobertura obtenida y el alcance definido, se acepta la solución a conformidad, y el área de Calidad certifica su liberación.»
  - **GO CONDICIONADO:** se acepta con las condiciones registradas en el acta y la certificación queda sujeta a su cumplimiento.
  - **NO GO:** la solución no cumple los criterios de salida y el área de Calidad no certifica su liberación.

## [2.4.0] - 2026-12-17
Segundo ajuste al contenido del acta.
- **Punto 4 (trazabilidad):** se quitan las columnas IDs de casos de prueba y N.º casos. Por cada requisito se indica cuántos casos son **manuales**, **automatizados** e **híbridos** (se pueden combinar) y el **total** se calcula solo. Un requisito está cubierto si su total es mayor que cero. El indicador Casos de prueba suma los totales.
- **Punto 5 (tipos de prueba):** los obligatorios de fábrica pasan a ser **Funcionales, Regresivas y UAT y aceptación**; End to end, OAT, Automatización y No funcionales son opcionales. La columna **Detalle** es opcional: plataformas, fecha y aprobador de UAT/OAT y el tipo de no funcional ya no condicionan el concepto. Si el Administrador ya publicó parámetros propios, se conservan.
- **Punto 7 (bugs aceptados):** nueva casilla **No hay bugs pendientes, aceptados ni en riesgo**. Al marcarla la tabla se oculta, no afecta el concepto y el PDF muestra la nota en lugar de la tabla.
- **Aprobador:** el rol Coordinador pasa a llamarse **Aprobador** en todo el flujo de certificación (ingreso, acta, revisión, bandeja, usuarios, estadísticas, portada y manual). El identificador interno del rol no cambia, así que los usuarios y las actas existentes siguen funcionando.
- **Marco de las 4D:** la portada tiene una nueva sección visual con las cuatro etapas (**Discovery, Design, Develop y Delivery**), el objetivo y las etapas clave de cada una, lo que entrega cada fase y dónde entra la certificación QA (entre Develop y Delivery). En el punto 1 del acta se registra, de forma opcional, el **responsable de cada D**; el PDF lo incluye cuando está diligenciado.
- **Compatibilidad:** las actas de la 2.3.0 se convierten al abrirlas (formato 5): la cantidad de IDs de casos que tenía cada requisito pasa a Casos manuales.

## [2.3.0] - 2026-12-17
Ajustes al contenido del acta.
- **Punto 4 (trazabilidad):** se elimina la columna Estado (Cubierto / Sin casos). Cada requisito tiene ahora **Etiquetas** (texto libre, separadas por coma) y una **URL** de referencia. La cobertura y el concepto se siguen calculando igual.
- **Punto 5 (tipos de prueba):** se agrega **OAT (aceptación operativa)** con las mismas opciones de UAT (fecha y aprobador). Los tres tipos No funcionales (rendimiento, seguridad y compatibilidad) se reemplazan por uno solo, **No funcionales**, en el que se escribe qué pruebas se hicieron. Si OAT se marca ejecutada sin fecha o aprobador, o No funcionales sin indicar cuáles, el concepto queda GO CONDICIONADO.
- **Punto 8 (evidencias y subtareas):** se elimina **Reporte de defectos Jira**. **Documentación y testware** pasa a ser opcional: puede quedar vacía o en cualquier estado sin afectar el concepto. Planeación y diseño, Ejecución de pruebas y Certificación y evidencias siguen siendo obligatorias.
- **Compatibilidad:** las actas guardadas con la 2.2.0 o anteriores se convierten al abrirlas (formato 4): Automatización y Aprobación UAT conservan sus datos, y los No funcionales marcados se unen en el nuevo campo. Los tipos obligatorios de los parámetros publicados también se ajustan a los nuevos índices.

## [2.2.0] - 2026-12-02
### Marca neutra
- Se retiran el logo y los colores de Credibanco. El portal usa una **marca propia**: un icono de escudo con check (`src/assets/img/logo.svg`, también como favicon) y la paleta **grafito + índigo** (barra #1F2937, acción #4F46E5, acento #A5B4FC, fondo #F5F6FA). Los grises dejan de ser azulados. Los colores de estado (verde, ámbar y rojo) no cambian.
- Se elimina `assets/img/logo.png`; el CI verifica ahora `logo.svg`.
- **Plataforma estándar de QA:** se retiran las referencias a la Gerencia de Tecnología (menú, pie, portada, título, encabezado del acta y del PDF, README, Dockerfile y etiqueta de OpenShift). Las claves internas de almacenamiento no cambian, para no perder los datos guardados.

## [2.1.0] - 2026-12-01
Ajustes de la revisión página por página y rol por rol contra el diseño UX/UI v2.
- **Acta por secciones:** el acta se diligencia una sección a la vez (como en el diseño), con el panel **Avance del acta** y botones de sección anterior y siguiente. La revisión del Coordinador muestra todas las secciones juntas, y el PDF y la impresión incluyen siempre las 9.
- **Inicio:** al ingresar se llega a la bandeja de actas (contadores, avisos y notificaciones) y no directo a un acta vacía. Si el enlace pide un acta o una página, se abre esa.
- **Barra:** avatar con iniciales, nombre y rol.
- **Encabezado del acta:** bloque compacto en azul oscuro, sin foto de fondo.
- 4 pruebas e2e nuevas (87 en total).

## [2.0.0] - 2026-12-01
Completa la integración del documento de UX/UI v2 (fases 2 y 3).

### Revisión, exportación y bandeja (fase 2)
- **Revisión:** cuando el Coordinador o el Administrador abre un acta en revisión ve la **ruta del acta** y un **panel de decisión**: concepto recomendado con su motivo, criterios de salida, Aprobar / Rechazar, concepto emitido, coordinador que aprueba y justificación. El acta se muestra en lectura; **Corregir acta** habilita la edición. **Anotar** deja una nota por sección que se suma al comentario del rechazo.
- **Historial del acta** (creada, enviada, rechazada, aprobada) al final del acta; la vista previa del PDF puede **incluir el historial de aprobación**.
- **Bandeja:** la acción de cada fila según el estado (Continuar, Ajustar y reenviar, Ver, Revisar, Exportar PDF), antigüedad de las actas en revisión, criterios cumplidos y panel de **notificaciones**.
- **Trazabilidad:** aviso que explica el efecto de los requisitos sin casos en el concepto.
- **Bugs aceptados** como tarjetas en pantalla (el PDF conserva la tabla).
- **Estadísticas:** filtro y tabla **por equipo**.
- **Manual:** buscador que filtra y resalta, y sección nueva de Administración.
- **Portada:** imagen a la derecha con la tarjeta del concepto.
- **Contraste:** el cian ya no se usa como texto sobre fondos claros.

### Administración (fase 3, solo Administrador)
- **Usuarios** (`usuarios.html`): crear, editar y desactivar usuarios con rol, equipo y correo. Los usuarios desactivados no pueden ingresar. Siempre queda al menos un Administrador activo.
- **Parámetros** (`parametros.html`): cobertura mínima de requisitos, ciclos mínimos, bugs críticos y altos permitidos, y tipos de prueba obligatorios. Se publican como versiones; cada acta se evalúa con la versión vigente cuando se creó. Incluye un simulador. Los valores de fábrica son las reglas de la 1.9.0.
- **Catálogos** (`catalogos.html`): equipos y ambientes que el acta sugiere al escribir.
- **Auditoría** (`auditoria.html`): ingresos, guardados, envíos, aprobaciones, rechazos, exportaciones y cambios de administración, con filtros, paginación y CSV.
- **API nueva** en `server/server.mjs`: `/api/usuarios`, `/api/parametros`, `/api/catalogos` y `/api/auditoria`, con verificación de rol Administrador para los cambios.

### Pruebas
- 18 pruebas e2e nuevas (83 en total) en los tres modos, más 4 verificaciones de permisos de la API en modo servidor.

## [1.10.0] - 2026-12-01
### Interfaz (UX/UI v2, fase 1)
- **Sistema visual v2** (`src/css/ui.css`): paleta con contraste AA (texto secundario #4D5D70), fondo plano, tarjetas con radio de 14 px, botones de 44 px con una sola acción principal sólida, foco visible y chips de estado con color y texto (Borrador, En revisión, Rechazado, Aprobado). Tipografía Inter / Plus Jakarta Sans si están instaladas, con respaldo Segoe UI y Arial (el sitio sigue funcionando sin internet).
- **Ingreso por rol:** tarjetas por usuario con lo que puede hacer cada rol; la lista de usuarios se mantiene y queda sincronizada con las tarjetas.
- **Editor del acta:** panel lateral **Avance del acta** con las 9 secciones, su estado (completa, obligatorios pendientes, sin iniciar), barra de avance y salto directo a cada sección. No aparece en el PDF ni al imprimir.
- **Enviar a revisión:** si faltan obligatorios, en vez de un aviso genérico se abre una ventana que lista cada campo pendiente con su sección y un botón **Ir** que lleva al campo.
- **Bandeja de actas:** contadores por estado que filtran la tabla y, para el analista, el aviso **Requiere tu atención** con las actas rechazadas, el comentario del revisor y el botón **Ajustar y reenviar**.
- Manual actualizado con el panel de avance y la ventana de pendientes.
- Pruebas e2e nuevas para las tarjetas de rol, el panel de avance, la ventana de pendientes y los contadores de la bandeja.

## [1.9.0] - 2026-12-01
### Agregado
- **Flujo de aprobación:** Borrador → En revisión → Aprobado o Rechazado.
  - El analista guarda y **envía a revisión** (exige los campos obligatorios); mientras está en revisión no puede editar.
  - El Coordinador o el Administrador recibe la notificación, abre el acta, puede corregirla y la **aprueba** (concepto emitido, coordinador y justificación si difiere) o la **rechaza** con un comentario obligatorio.
  - El analista recibe la notificación de aprobada o rechazada (con el comentario). Si fue rechazada, la ajusta y la reenvía; si fue aprobada, se habilita **Exportar PDF**.
  - Un acta aprobada queda bloqueada. El estado ya no se elige a mano.
- **Campana de notificaciones** en el menú, con contador de no leídas.
- **Bandeja de actas** (`actas.html`): el analista ve sus actas; Coordinador y Administrador abren en "Por revisar". Filtros por estado.
- **Servidor para OpenShift** (`server/server.mjs`, Node.js sin dependencias): sirve el sitio y una API de actas, notificaciones y estadísticas, guardadas en un volumen persistente. El sitio detecta el servidor solo; en GitHub Pages funciona en modo demo dentro del navegador.
- Pruebas: el flujo completo se prueba en modo demo y contra el servidor real (59 pruebas en cada modo).

### Cambiado
- La imagen pasa de nginx a **UBI 9 Node.js 20**; el Deployment usa un volumen persistente (`openshift/pvc.yaml`), una réplica y sondas en `/api/health`. Se retira `deploy/nginx/`.
- "Guardar borrador" y "Recuperar borrador" se reemplazan por **Guardar** (a la bandeja) y la página **Actas**; "Limpiar" pasa a **Nueva acta**.
- El menú cambia "Acta" por **Actas**.

## [1.8.0] - 2026-12-01
### Interfaz (UX/UI)
- **Acta:** el encabezado pasa a ser un resumen gerencial que se actualiza mientras se escribe (release, equipo, ambiente, fecha, estado e ID) junto al concepto recomendado y el concepto emitido.
- Barra de acciones más simple: Exportar PDF como acción principal, Guardar / Recuperar borrador y Limpiar discreto; se quita el botón Estadísticas duplicado (está en el menú).
- Secciones numeradas, subtítulos más cortos, textos con tildes en toda la interfaz (los valores internos no cambian, así que borradores y estadísticas siguen siendo compatibles).
- Tablas con anchos de columna fijos; los valores calculados se ven como texto o etiqueta de color (Cubierto / Sin casos, abiertos críticos o altos).
- PDF: los valores se leen más grandes que las etiquetas y el concepto emitido aparece en el encabezado.
- **Estadísticas:** tablero gerencial con certificaciones, tasa de aprobación, casos de prueba y bugs; distribución del concepto emitido (GO / GO CONDICIONADO / NO GO) y certificaciones por periodo con las aprobadas resaltadas.
- Celular: indicadores en dos columnas, Exportar PDF a todo el ancho y sin desbordes horizontales en estadísticas.
- Portada y manual con textos más cortos y actualizados (herramienta en línea).

## [1.7.0] - 2026-12-01
### Cambiado (formato de certificación)
- **Punto 1:** se eliminan "Versión Front probada" y "Versión Back probada"; "Build / Commit certificado" pasa a "Build / Commit versión aplicativo". Se agregan Coordinador, Product Owner / Líder técnico y Responsable QA (antes "Especialista responsable").
- **Punto 3:** ya no se registra el detalle por ciclo; solo la cantidad de ciclos y el link (Jira / Xray).
- **Punto 4:** cada requisito lleva ID, HU e IDs de casos de prueba. El número de casos y el estado (Cubierto / Sin casos) se calculan. Se eliminan descripción, prioridad y ejecutados.
- **Punto 5:** tipos de prueba: Funcionales, Regresivas y End to end (obligatorios), UAT y aceptación, Automatización y No funcionales (rendimiento, seguridad y compatibilidad). End to end pide las plataformas integradas y UAT la fecha y el aprobador. Se eliminan Integración y Datos / Reconciliación.
- **Punto 7:** columnas ID bug, descripción, impacto, aceptado por, fecha de aceptación y observaciones.
- **Punto 9:** las firmas pasan al punto 1; queda la justificación. Para aprobar se exige el Coordinador.
- **Concepto GO / NO GO:** ya no usa ejecución ni éxito. Indicadores: cobertura de requisitos, requisitos trazados, casos de prueba, bugs críticos y altos abiertos y ciclos ejecutados. Bugs aceptados sin quién o sin fecha dan NO GO.
- Estadísticas: "Casos ejecutados" pasa a "Casos de prueba" (IDs trazados en el punto 4).

### Eliminado
- Exportar Excel, Cargar Excel, Cargar Excel carpeta y Carpeta destino: la herramienta queda en la nube y solo exporta el PDF. Se retira la librería xlsx-js-style (el sitio pesa cerca de 1 MB menos).
- Tarjeta "Archivos carpeta" en estadísticas.

### Compatibilidad
- Los borradores de la versión 1.6.0 se cargan en el nuevo formato; los datos que ya no existen se descartan.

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
