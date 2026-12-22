// La página funciona sin este archivo: aquí solo se agregan el buscador y los videos.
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
  for (const section of sections) {
    section.hidden = active && section.id !== "contacto"
      && ("fueraDeBusqueda" in section.dataset || !section.querySelector("details:not([hidden])"));
  }
  status.textContent = !active ? "" : found === 0 ? "No hay respuestas con esas palabras. Prueba con otra, por ejemplo «lote» o «carrito»."
    : found === 1 ? "1 respuesta" : `${found} respuestas`;
}

form.hidden = false;
input.addEventListener("input", search);
form.addEventListener("submit", event => {
  event.preventDefault();
  if (input.value.trim()) status.scrollIntoView({ block: "start" });
});

/** Links open their question and end the search, which could be hiding it. */
function openTarget() {
  const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (!target) return;
  if (input.value) { input.value = ""; search(); }
  if (target.matches("details")) target.open = true;
  target.scrollIntoView({ block: "start" });
}
addEventListener("hashchange", openTarget);
document.addEventListener("click", event => {
  const link = event.target.closest?.('a[href^="#"]');
  if (link && link.hash === location.hash) openTarget();
});
if (location.hash) openTarget();

// Nothing is requested from YouTube until someone asks for the video.
for (const item of document.querySelectorAll(".videos li")) {
  const id = item.dataset.youtube.trim();
  const title = item.querySelector("h3").textContent;
  const frame = document.createElement(id ? "button" : "div");
  frame.className = "marco";
  frame.textContent = id ? "Ver video" : "En preparación";
  if (id) {
    const direct = document.createElement("a");
    direct.href = `https://youtu.be/${encodeURIComponent(id)}`;
    direct.textContent = "Ver en YouTube";
    direct.setAttribute("aria-label", `Ver en YouTube: ${title}`);
    item.append(direct);
    frame.type = "button";
    frame.setAttribute("aria-label", `Ver video: ${title}`);
    frame.addEventListener("click", () => {
      const player = document.createElement("iframe");
      player.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;
      player.title = title;
      player.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
      player.allowFullscreen = true;
      player.referrerPolicy = "strict-origin-when-cross-origin";
      const holder = document.createElement("div");
      holder.className = "marco";
      holder.append(player);
      frame.replaceWith(holder);
      player.focus();
    });
  }
  item.prepend(frame);
}
