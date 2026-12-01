# Despliegue en OpenShift

La aplicación se sirve con la imagen **Red Hat UBI 9 nginx** (`registry.access.redhat.com/ubi9/nginx-124`), en el puerto **8080**, como usuario no root. Es compatible con la SCC `restricted` que OpenShift aplica por defecto.

## Opción A: construir dentro de OpenShift desde GitHub (recomendada)

1. Sube el repositorio a GitHub.
2. `openshift/buildconfig.yaml` ya apunta a `https://github.com/javidez89/certif-qa.git`; cámbiala solo si usas otro repositorio.
3. Si el repositorio es **privado**, crea un token de GitHub con permiso de lectura y el secreto:

   ```bash
   oc create secret generic github-cert-qa \
     --from-literal=username=<usuario-github> \
     --from-literal=password=<token> \
     --type=kubernetes.io/basic-auth
   ```

   Luego descomenta `sourceSecret` en `openshift/buildconfig.yaml`.

4. Despliega:

   ```bash
   oc login <api-del-cluster>
   oc new-project certificacion-qa            # o: oc project <proyecto-existente>
   oc apply -k openshift/
   oc start-build certificacion-qa --follow
   oc rollout status deployment/certificacion-qa
   oc get route certificacion-qa -o jsonpath='{.spec.host}'
   ```

La ruta usa TLS *edge* y redirige HTTP a HTTPS.

### Actualizar la versión

Después de hacer push a `main`:

```bash
oc start-build certificacion-qa --follow
```

El Deployment se actualiza solo cuando termina el build (por el trigger del ImageStream). Para que sea automático en cada push, configura un webhook de GitHub:

```bash
oc describe bc certificacion-qa | grep -A1 -i webhook
```

## Opción B: sin BuildConfig (más rápida para una demo)

```bash
oc new-app https://github.com/javidez89/certif-qa.git \
  --strategy=docker --name=certificacion-qa
oc create route edge certificacion-qa --service=certificacion-qa --insecure-policy=Redirect
```

## Probar la imagen localmente

```bash
docker build -t certificacion-qa .
docker run --rm -p 8080:8080 certificacion-qa
# abrir http://localhost:8080
```

## Recursos

Cada réplica solicita 20m de CPU y 32Mi de memoria (límites: 200m y 128Mi). Por defecto corren 2 réplicas; como la aplicación es estática, no hay estado compartido entre ellas.

## Recomendado para producción

- Poner la ruta detrás de autenticación corporativa (OAuth proxy de OpenShift o Red Hat SSO / Keycloak) y restringir el acceso a la red interna.
- Llevar borradores y estadísticas a un backend con base de datos, para no depender del `localStorage` de cada navegador.
