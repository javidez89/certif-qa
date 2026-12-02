"use strict";
/* Paginas informativas (portada y manual): solo inicializan la navegacion comun. */
initSiteNav({ page: document.body.dataset.page });
["click", "keydown"].forEach((type) => document.addEventListener(type, refreshSessionActivity, { passive: true }));

/* Manual: buscador que filtra las secciones y resalta las coincidencias. */
const manualSearch = document.getElementById("manualSearch");
if (manualSearch) {
  const sections = [...document.querySelectorAll(".manual-content section")];
  const originals = new Map(sections.map((section) => [section, section.innerHTML]));
  const normalize = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  manualSearch.addEventListener("input", () => {
    const query = normalize(manualSearch.value.trim());
    let shown = 0;
    sections.forEach((section) => {
      section.innerHTML = originals.get(section);
      const match = !query || normalize(section.textContent).includes(query);
      section.classList.toggle("search-hidden", !match);
      if (match) shown += 1;
      if (match && query) {
        section.querySelectorAll("details").forEach((item) => {
          if (normalize(item.textContent).includes(query)) item.open = true;
        });
        const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        nodes.forEach((node) => {
          const index = normalize(node.nodeValue).indexOf(query);
          if (index < 0) return;
          const mark = document.createElement("mark");
          const middle = node.splitText(index);
          middle.splitText(query.length);
          mark.textContent = middle.nodeValue;
          middle.replaceWith(mark);
        });
      }
    });
    document.querySelectorAll(".manual-toc a").forEach((link) => {
      const target = document.querySelector(link.getAttribute("href"));
      link.hidden = Boolean(target && target.classList.contains("search-hidden"));
    });
    document.getElementById("manualSearchInfo").textContent = query
      ? (shown ? `${shown} sección${shown === 1 ? "" : "es"} con «${manualSearch.value.trim()}»` : "Sin resultados. Prueba con otra palabra.")
      : "";
  });
}
