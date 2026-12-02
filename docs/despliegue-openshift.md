# Despliegue en OpenShift

Desde la versión 1.9.0 la aplicación incluye un **servidor** (`server/server.mjs`, Node.js sin dependencias externas) que sirve el sitio y una **API** para compartir actas, notificaciones, estadísticas, usuarios, parámetros, catálogos y auditoría entre usuarios. Corre con la imagen **Red Hat UBI 9 Node.js 20** (`registry.access.redhat.com/ubi9/nodejs-20-minimal`), en el puerto **8080**, como usuario no root (SCC `restricted`).

Los datos se guardan como archivos JSON en `/data`, montado sobre un **volumen persistente** (`openshift/pvc.yaml`, 1 GiB, ReadWriteOnce). Por eso el Deployment corre **una réplica** con estrategia `Recreate`.

## Opción A: construir dentro de OpenShift desde GitHub (recomendada)

1. `openshift/buildconfig.yaml` ya apunta a `https://github.com/javidez89/certif-qa.git`; cámbiala solo si usas otro repositorio.
2. Si el repositorio es **privado**, crea un token de GitHub con permiso de lectura y el secreto:

   ```bash
   oc create secret generic github-cert-qa \
     --from-literal=username=<usuario-github> \
     --from-literal=password=<token> \
     --type=kubernetes.io/basic-auth
   ```

   Luego descomenta `sourceSecret` en `openshift/buildconfig.yaml`.

3. Despliega:

   ```bash
   oc login <api-del-cluster>
   oc new-project certificacion-qa            # o: oc project <proyecto-existente>
   oc apply -k openshift/
   oc start-build certificacion-qa --follow
   oc rollout status deployment/certificacion-qa
   oc get route certificacion-qa -o jsonpath='{.spec.host}'
   ```

La ruta usa TLS *edge* y redirige HTTP a HTTPS. El sitio detecta el servidor solo (consulta `/api/health`) y pasa a modo compartido.

### Actualizar la versión

Después de hacer push a `main`:

```bash
oc start-build certificacion-qa --follow
```

El Deployment se actualiza cuando termina el build (trigger del ImageStream). Los datos del volumen se conservan. Para que sea automático en cada push, configura el webhook de GitHub:

```bash
oc describe bc certificacion-qa | grep -A1 -i webhook
```

## Opción B: sin BuildConfig (más rápida para una demo)

```bash
oc new-app https://github.com/javidez89/certif-qa.git --strategy=docker --name=certificacion-qa
oc set volume deployment/certificacion-qa --add --name=data --type=pvc --claim-size=1Gi --mount-path=/data
oc create route edge certificacion-qa --service=certificacion-qa --insecure-policy=Redirect
```

## Probar localmente

Sin Docker (requiere Node.js 18 o superior):

```bash
npm start                    # http://localhost:8080 · datos en ./data
```

Con Docker:

```bash
docker build -t certificacion-qa .
docker run --rm -p 8080:8080 -v certqa-data:/data certificacion-qa
```

## API

| Método | Ruta | Uso |
|---|---|---|
| GET | `/api/health` | Estado y versión |
| GET | `/api/actas` | Resumen de las actas |
| GET / PUT | `/api/actas/:id` | Leer o guardar un acta |
| GET / POST | `/api/notificaciones` | Listar o crear notificaciones |
| POST | `/api/notificaciones/leidas` | Marcar como leídas `{ ids, user }` |
| GET | `/api/estadisticas` | Base de estadísticas |
| PUT | `/api/estadisticas/:id` | Guardar un registro |
| GET / PUT | `/api/usuarios` | Usuarios (PUT solo Administrador; debe quedar un Administrador activo) |
| GET / PUT | `/api/parametros` | Parámetros del concepto y su historial de versiones (PUT solo Administrador) |
| GET / PUT | `/api/catalogos` | Equipos y ambientes (PUT solo Administrador) |
| GET / POST | `/api/auditoria` | Registro de acciones (GET solo Administrador; no se edita ni se borra) |

## Respaldo de datos

```bash
POD=$(oc get pod -l app=certificacion-qa -o name | head -1)
oc rsync $POD:/data ./respaldo-certqa
```

## Recomendado para producción

- **Autenticación:** el ingreso no pide clave y la API confía en el usuario que envía el navegador. Pon la ruta detrás de autenticación corporativa (OAuth proxy de OpenShift o Red Hat SSO / Keycloak) y restringe el acceso a la red interna.
- **Escalar:** para varias réplicas o mucho volumen, cambia el almacenamiento en archivos por una base de datos (por ejemplo PostgreSQL) manteniendo la misma API.
- **Correo:** si más adelante se quieren avisos por correo, se agregan en el servidor con el SMTP de la empresa.
