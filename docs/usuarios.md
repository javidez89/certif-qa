# Usuarios

El ingreso **no pide clave**: en la pantalla de ingreso se elige el usuario (con las tarjetas de rol o la lista) y su rol define los permisos.

## Gestionar usuarios (desde la 2.0.0)

El **Administrador** gestiona los usuarios en la página **Usuarios** (`usuarios.html`):

- **Nuevo usuario:** nombre, usuario (ID: minúsculas, números, punto, guion), correo, rol y equipo. El ID se genera del nombre si se deja vacío.
- **Editar:** cambia nombre, correo, rol o equipo. El ID no cambia.
- **Activo:** desactivar impide ingresar, pero conserva su historial y sus actas. Nadie puede desactivarse a sí mismo y siempre debe quedar al menos un Administrador activo.
- Cada cambio queda en **Auditoría**.

Dónde se guardan: en OpenShift, en el servidor (`/api/usuarios`, archivo `usuarios.json` del volumen); en la demo, en el navegador.

Los usuarios de fábrica están en `src/js/core.js` (`DEFAULT_USERS`) y en `server/server.mjs`; se usan mientras el Administrador no guarde otros:

```js
const DEFAULT_USERS = [
  { id: "admin", label: "Administrador", role: "administrador" },
  { id: "analista", label: "Analista de calidad", role: "analista" },
  { id: "coordinador", label: "Coordinador", role: "coordinador" }
];
```

## Permisos por rol

| Rol | Diligenciar y guardar | Enviar a revisión | Revisar, aprobar o rechazar | Exportar PDF | Estadísticas | Administración |
|---|---|---|---|---|---|---|
| administrador | Sí | No lo necesita | Sí | Siempre | Sí | Sí |
| coordinador | Sí | No lo necesita | Sí | Siempre | Sí | No |
| analista | Sí (sus actas) | Sí | No | Cuando su acta está aprobada | No | No |

Las notificaciones de "acta por revisar" llegan a todos los usuarios con rol administrador o coordinador; las de "aprobada" o "rechazada", al analista dueño del acta.

## Importante

Sin clave, cualquier persona que abra el sitio puede elegir cualquier usuario. La API solo comprueba que el usuario que envía el navegador (encabezado `X-User`) sea Administrador para los cambios de administración: evita errores de uso, no es seguridad. Es adecuado para demos y uso controlado. Para producción se recomienda delegar el ingreso a un SSO corporativo (ver README, "Limitaciones conocidas").
