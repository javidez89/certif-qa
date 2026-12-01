# Usuarios

El ingreso **no pide clave**: en la pantalla de ingreso se elige el usuario y su rol define los permisos.

Los usuarios se definen en `src/js/core.js`, en la constante `users`:

```js
const users = [
  { id: "admin", label: "Administrador", role: "administrador" },
  { id: "analista", label: "Analista de calidad", role: "analista" },
  { id: "coordinador", label: "Coordinador", role: "coordinador" }
];
```

## Permisos por rol

| Rol | Diligenciar y guardar | Enviar a revisión | Revisar, aprobar o rechazar | Exportar PDF | Estadísticas |
|---|---|---|---|---|---|
| administrador | Sí | No lo necesita | Sí | Siempre | Sí |
| coordinador | Sí | No lo necesita | Sí | Siempre | Sí |
| analista | Sí (sus actas) | Sí | No | Cuando su acta está aprobada | No |

Las notificaciones de "acta por revisar" llegan a todos los usuarios con rol administrador o coordinador; las de "aprobada" o "rechazada", al analista dueño del acta.

## Agregar un usuario

Agrega un objeto a `users` con un `id` único, un `label` (el nombre que aparece en la lista) y uno de los roles existentes (`administrador`, `coordinador`, `analista`). Ejecuta `npm test` y haz commit.

## Importante

Sin clave, cualquier persona que abra el sitio puede elegir cualquier rol. Es adecuado para demos y uso controlado. Para producción se recomienda delegar el ingreso a un SSO corporativo (ver README, "Limitaciones conocidas").
