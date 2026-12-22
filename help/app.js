// La página funciona sin este archivo: aquí se agregan el buscador, las vistas por tema y el reproductor.
const plain = text => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const IGNORED = new Set("a al como con cual de del el en es la las lo los me mi mis no o para por que se si su un una y yo".split(" "));

const form = document.getElementById("buscador");
const input = document.getElementById("q");
const status = document.getElementById("resultado");
const sections = [...document.querySelectorAll("main > section")];
const questions = [...document.querySelectorAll("main details")].map(node => ({
  node, text: plain(`${node.closest("section").querySelector("h2").textContent} ${node.textContent} ${node.dataset.buscar ?? ""}`),
}));

// "devolver" and "devolución" should meet: long words match by their beginning.
const stem = word => word.length > 5 ? word.slice(0, Math.max(5, word.length - 3)) : word.length === 5 ? word.slice(0, 4) : word;

function search() {
  const typed = plain(input.value).split(/[^a-z0-9ñ]+/).filter(Boolean);
  const words = typed.filter(word => !IGNORED.has(word)).map(stem);
  const active = words.length > 0;
  let found = 0;
  for (const { node, text } of questions) {
    const match = !active || words.every(word => text.includes(word));
    node.hidden = !match;
    if (active && match) found++;
  }
  if (active) {
    document.documentElement.dataset.vista = `${topic ? "tema" : "inicio"} busqueda`;
    for (const section of sections) {
      section.hidden = section.id !== "contacto" && !section.querySelector("details:not([hidden])");
    }
  } else show();
  status.textContent = !active ? "" : found === 0 ? "No hay respuestas con esas palabras. Prueba con otra, por ejemplo «lote» o «carrito»."
    : found === 1 ? "1 respuesta" : `${found} respuestas`;
}

/** Home shows videos and topics; a topic shows only its questions. Without this script the page is one long list. */
const home = { scroll: 0 };
let topic = null;

function show() {
  document.documentElement.dataset.vista = topic ? "tema" : "inicio";
  for (const section of sections) {
    if (section.id !== "contacto") section.hidden = topic ? section !== topic : !("inicio" in section.dataset);
  }
  for (const link of document.querySelectorAll(".lateral a")) {
    if (topic && link.hash === `#${topic.id}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.title = topic ? `${topic.querySelector("h2").textContent} · Ayuda de StockListo` : "Ayuda de StockListo";
}

function route({ focus = true } = {}) {
  const id = decodeURIComponent(location.hash.slice(1));
  if (id === "contenido") return;
  const target = document.getElementById(id);
  if (!topic) home.scroll = lastScroll;
  if (input.value) { input.value = ""; search(); }
  topic = target?.closest("[data-tema]") ?? null;
  show();
  if (!target) scrollTo(0, home.scroll);
  else if (id === "inicio" || target === topic) scrollTo(0, 0);
  else {
    if (target.matches("details")) target.open = true;
    target.scrollIntoView({ block: "start" });
  }
  if (focus && target) (target.querySelector("summary, h2") ?? target).focus({ preventScroll: true });
}

form.hidden = false;
for (const title of document.querySelectorAll("main h2, h1")) title.tabIndex = -1;
input.addEventListener("input", search);

// Touching the empty search box offers the usual tasks; typing replaces them with results.
const box = document.querySelector(".busqueda");
const tasks = [...box.querySelectorAll(".tareas a")];
const offerTasks = open => box.classList.toggle("abierta", open && !input.value);
input.addEventListener("focus", () => offerTasks(true));
input.addEventListener("click", () => offerTasks(true));
input.addEventListener("input", () => offerTasks(true));
box.addEventListener("focusout", event => { if (!box.contains(event.relatedTarget)) offerTasks(false); });
// Safari does not focus a clicked link, so the list would close before the click arrives.
box.querySelector(".tareas").addEventListener("mousedown", event => event.preventDefault());
box.querySelector(".tareas").addEventListener("click", () => offerTasks(false));
box.addEventListener("keydown", event => {
  if (!box.classList.contains("abierta")) return;
  if (event.key === "Escape") { input.focus(); offerTasks(false); }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const next = tasks.indexOf(document.activeElement) + (event.key === "ArrowDown" ? 1 : -1);
  if (next < 0) input.focus(); else tasks[Math.min(next, tasks.length - 1)].focus();
});

form.addEventListener("submit", event => {
  event.preventDefault();
  if (input.value.trim()) status.scrollIntoView({ block: "start" });
});

// The browser moves the page before "hashchange", so the place to come back to is kept while scrolling.
let lastScroll = 0;
history.scrollRestoration = "manual";
document.addEventListener("click", event => {
  lastScroll = scrollY;
  const link = event.target.closest?.('a[href^="#"]');
  if (link && link.hash === location.hash) route();
}, true);
addEventListener("hashchange", () => route());
route({ focus: false });

// Opening a question puts its link in the address bar, ready to share.
document.querySelector("main").addEventListener("click", event => {
  const question = event.target.closest("summary")?.parentElement;
  if (question && !question.open && !input.value) history.replaceState(null, "", `#${question.id}`);
});

// Nothing is requested from YouTube until someone asks for the video.
const player = document.getElementById("reproductor");
const frame = player.querySelector(".marco");
const steps = document.getElementById("video-pasos");
for (const link of document.querySelectorAll("a[data-youtube]")) {
  link.setAttribute("aria-haspopup", "dialog");
  link.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const title = link.querySelector(".titulo").textContent;
    document.getElementById("video-titulo").textContent = title;
    document.getElementById("video-youtube").href = link.href;
    steps.hash = link.dataset.pasos;
    steps.hidden = link.classList.contains("en-linea");
    const video = document.createElement("iframe");
    video.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(link.dataset.youtube)}?autoplay=1&rel=0`;
    video.title = title;
    video.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
    video.allowFullscreen = true;
    video.referrerPolicy = "strict-origin-when-cross-origin";
    frame.replaceChildren(video);
    player.showModal();
  });
}
player.addEventListener("close", () => frame.replaceChildren());
player.addEventListener("click", event => {
  if (event.target === player || event.target.closest("#cerrar, .opciones a")) player.close();
});
