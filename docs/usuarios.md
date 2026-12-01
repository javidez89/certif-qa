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

| Rol | Diligenciar | Estados permitidos | Aprobar / concepto emitido | Estadísticas y carpeta destino | Cargar Excel, borradores, limpiar |
|---|---|---|---|---|---|
| administrador | Sí | Borrador, En revisión, Aprobado, Cerrado | Sí | Sí | Sí |
| coordinador | Sí | Borrador, En revisión, Aprobado, Cerrado | Sí | Sí | Sí |
| analista | Sí | Borrador, En revisión | No | No | No |

## Agregar un usuario

Agrega un objeto a `users` con un `id` único, un `label` (el nombre que aparece en la lista) y uno de los roles existentes (`administrador`, `coordinador`, `analista`). Ejecuta `npm test` y haz commit.

## Importante

Sin clave, cualquier persona que abra el sitio puede elegir cualquier rol. Es adecuado para demos y uso controlado. Para producción se recomienda delegar el ingreso a un SSO corporativo (ver README, "Limitaciones conocidas").
