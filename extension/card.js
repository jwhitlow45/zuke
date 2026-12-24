/** Draws what the page's script found out about a word. It asks for nothing by itself, so a page that opens it on its own gets an empty card. */
const card = document.getElementById("card");
const ICONS = { save: "M7 4h10a1 1 0 0 1 1 1v15l-6-4.4L6 20V5a1 1 0 0 1 1-1z", check: "M5 12.5l4.5 4.5L19 7.5" };

/** An element with children, which are other elements or text. Never HTML, since captions and dictionaries are other people's text. */
function el(tag, { lang, className, ...rest } = {}, ...children) {
  const made = Object.assign(document.createElement(tag), rest);
  if (className) made.className = className;
  if (lang) made.lang = lang;
  made.append(...children.filter((c) => c !== null && c !== undefined && c !== ""));
  return made;
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

let port = null, buttons = [], below = null;

/** Each button shows one of these. Removing a word also removes its card, so that takes a second click. */
const LOOKS = { off: ["Save", "save", false], busy: ["Saving", "save busy", false], on: ["Saved", "save", true], done: ["Saved", "save done", true], sure: ["Remove?", "save sure", true] };
function set(i, look) {
  const button = buttons[i], [name, className, pressed] = LOOKS[look];
  if (!button) return;
  Object.assign(button, { className, title: name, ariaLabel: name, ariaPressed: String(pressed) });
  button.dataset.look = look;
  button.replaceChildren(icon(look === "sure" ? "check" : "save"));
}

function press(i) {
  const { look } = buttons[i].dataset;
  if (look === "busy") return;
  say(null);
  if (look === "off") { set(i, "busy"); port.postMessage({ save: i }); }
  else if (look === "sure") port.postMessage({ remove: i });
  else set(i, "sure");
}

function say(text, className = "") {
  below?.remove();
  below = text && el("p", { className: `note below ${className}`, role: "status" }, text);
  if (below) card.append(below);
}

function drawWord(r, i, language) {
  const save = el("button", { type: "button", onclick: () => press(i) });
  buttons[i] = save;
  set(i, r.saved.length ? "on" : "off");
  return el("li", { className: "word" },
    el("div", { className: "head" }, el("h2", { lang: language }, r.word, r.reading && el("small", {}, r.reading)), save),
    r.pieces ? el("p", { className: "pieces" }, ...r.pieces.map((p) => el("span", {}, el("b", { lang: language }, p.text), el("small", {}, p.name ?? "\u00a0"))))
      : r.steps.length ? el("p", { className: "steps" }, el("span", { lang: language }, r.matched), `: ${r.steps.join(", ")}`) : null,
    el("ol", { className: "senses" }, ...r.senses.map((s) => el("li", { className: s.here ? "here" : "" }, `${s.text} `, s.about && el("small", {}, s.about)))),
    r.parts && el("dl", { className: "parts" }, ...r.parts.flatMap((p) => [
      el("dt", { lang: language }, p.text),
      el("dd", {}, p.word !== p.text ? el("span", { lang: language }, `${p.word}, `) : null, p.gloss, p.steps.length ? ` (${p.steps.join(", ")})` : null),
    ])),
  );
}

function drawDecks(decks) {
  document.querySelector(".deck")?.remove();
  if (!decks || !buttons.length) return;
  const { apps, chosen } = decks;
  const option = (a, d) => el("option", { value: `${a.connection}\n${d.id}`, selected: `${a.connection}\n${d.id}` === chosen }, d.name.split("::").join(" \u203a "));
  const all = apps.map((a) => (apps.length === 1 ? a.decks.map((d) => option(a, d)) : [el("optgroup", { label: a.app }, ...a.decks.map((d) => option(a, d)))])).flat();
  // Under the words, because it can come later than they do.
  card.append(el("label", { className: "deck" }, "Save\u00a0to", el("select", { onchange: (e) => port.postMessage({ deck: e.target.value }) }, ...all)));
}

function draw(found) {
  buttons = [];
  below = null;
  const { problem, language, ready, results } = found;
  const instead = problem ?? (!language ? "This is in none of the languages you learn." : !ready ? "The dictionary is still downloading. It takes about a minute the first time." : results.length === 0 ? "Not in the dictionary. Names often are not." : null);
  if (instead) card.replaceChildren(el("p", { className: problem ? "note wrong" : "note" }, instead));
  else card.replaceChildren(el("ol", {}, ...results.map((r, i) => drawWord(r, i, language))));
  card.scrollTop = 0;
}

addEventListener("message", ({ ports: [given] }) => {
  if (port || !given) return;
  port = given;
  port.onmessage = ({ data: { card: found, decks, recording, saved, on, problem } }) => {
    if (found) draw(found);
    if (decks !== undefined) drawDecks(decks);
    if (recording !== undefined) say("Recording this line for the card", "live");
    if (saved !== undefined) { say(null); set(saved, on ? "done" : "off"); }
    if (problem) { say(problem, "wrong"); buttons.forEach((b, i) => { if (b.dataset.look === "busy" || b.dataset.look === "sure") set(i, b.dataset.look === "busy" ? "off" : "on"); }); }
  };
  new ResizeObserver(() => port.postMessage({ height: Math.ceil(card.getBoundingClientRect().height) })).observe(card);
});
addEventListener("keydown", (e) => { if (e.key === "Escape") port?.postMessage({ close: true }); });
