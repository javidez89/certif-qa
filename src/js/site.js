"use strict";
/* Paginas informativas (portada y manual): solo inicializan la navegacion comun. */
initSiteNav({ page: document.body.dataset.page });
["click", "keydown"].forEach((type) => document.addEventListener(type, refreshSessionActivity, { passive: true }));
