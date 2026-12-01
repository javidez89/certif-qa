# Imagen para OpenShift: nginx de Red Hat UBI 9.
# - Escucha en el puerto 8080 y corre como usuario no root (compatible con la SCC "restricted" de OpenShift).
# - Sirve el sitio desde src/: portada (index.html), acta (app.html), estadisticas y manual.
#   Los archivos van separados para que el navegador cachee CSS, JS e imagenes.
FROM registry.access.redhat.com/ubi9/nginx-124

LABEL name="certificacion-qa" \
      version="1.6.0" \
      summary="Acta de certificacion de software QA - Gerencia de Tecnologia" \
      io.openshift.expose-services="8080:http"

# Cabeceras de seguridad y cache (se incluyen dentro del bloque server por defecto).
# Ruta fija (la imagen la define como NGINX_DEFAULT_CONF_PATH): si la variable no existiera,
# el archivo terminaria en "/" y nginx no lo cargaria. La prueba de humo del CI lo verifica.
COPY deploy/nginx/security-headers.conf /opt/app-root/etc/nginx.default.d/security-headers.conf

# Contenido estatico de la aplicacion.
COPY src/ .

EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
