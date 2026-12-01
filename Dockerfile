# Imagen para OpenShift: Node.js 20 de Red Hat UBI 9 (minimal).
# - Sirve el sitio (src/) y la API de actas y notificaciones desde server/server.mjs.
# - Escucha en el puerto 8080 y corre como usuario no root (compatible con la SCC "restricted").
# - Guarda los datos en /data: en OpenShift se monta un volumen persistente (openshift/pvc.yaml).
FROM registry.access.redhat.com/ubi9/nodejs-20-minimal

LABEL name="certificacion-qa" \
      version="1.9.0" \
      summary="Acta de certificacion de software QA - Gerencia de Tecnologia" \
      io.openshift.expose-services="8080:http"

WORKDIR /opt/app-root/src
COPY package.json ./
COPY server/ server/
COPY src/ public/

# /data debe poder escribirlo cualquier UID del grupo root (OpenShift asigna UIDs aleatorios).
USER 0
RUN mkdir -p /data && chgrp -R 0 /data && chmod -R g=u /data
USER 1001

ENV PORT=8080 \
    STATIC_DIR=/opt/app-root/src/public \
    DATA_DIR=/data \
    NODE_ENV=production

EXPOSE 8080
CMD ["node", "server/server.mjs"]
