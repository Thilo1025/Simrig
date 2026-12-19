"use strict";

const STORAGE_KEY = "simranking:v1";
const TOP_N = 3;
const MAX_COMPARE = 3;
const PLATFORM_LABEL = { pc: "PC", ps: "PlayStation", xbox: "Xbox" };

const chf = new Intl.NumberFormat("de-CH", { maximumFractionDigits: 0 });

// Einstellungen bleiben auf dem Gerät gespeichert (Plattform, Modus, Budgets).
const settings = loadSettings();
let data = null;
// Zusätzliche Produkte nur für den Vergleich (vergleich.json), z. B. das eigene Lenkrad.
let extras = {};
// Ids der Produkte im Vergleich, immer aus der gewählten Kategorie.
let compare = [];

function loadSettings() {
  const fallback = { platform: "pc", mode: "performance", category: null, budgets: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return saved ? { ...fallback, ...saved, budgets: saved.budgets || {} } : fallback;
  } catch {
    return fallback;
  }
}

function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Privater Modus o. Ä.: dann eben ohne Speichern.
  }
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue;
    if (key === "text") node.textContent = value;
    else if (key === "class") node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child) node.append(child);
  }
  return node;
}

function rank(products, categoryId) {
  const budget = settings.budgets[categoryId];
  const primary = settings.mode;
  const secondary = primary === "value" ? "performance" : "value";
  return products
    .filter((p) => p.platforms.includes(settings.platform))
    .filter((p) => !budget || p.price <= budget)
    .sort((a, b) => b[primary] - a[primary] || b[secondary] - a[secondary] || a.price - b.price)
    .slice(0, TOP_N);
}

function placeholder(product) {
  return el("div", { class: "ph", text: product.brand });
}

function currentCategory() {
  return data.categories.find((c) => c.id === settings.category) || data.categories[0];
}

// Alle Produkte, die man in dieser Kategorie vergleichen kann: die Rangliste plus vergleich.json.
function comparable(category) {
  return [...category.products, ...(extras[category.id] || []).map((p) => ({ ...p, extra: true }))];
}

function thumb(product, position) {
  const box = el("div", { class: "thumb" });
  if (product.image) {
    const img = el("img", {
      src: product.image,
      alt: `${product.brand} ${product.name}`,
      loading: "lazy",
      referrerpolicy: "no-referrer",
    });
    img.addEventListener("error", () => img.replaceWith(placeholder(product)));
    box.append(img);
  } else {
    box.append(placeholder(product));
  }
  if (position) box.append(el("span", { class: `rank r${position}`, text: String(position) }));
  return box;
}

function card(product, position) {
  const why = settings.mode === "value" ? product.why_value : product.why_performance;
  const specs = (product.specs || []).map((s) => el("li", { text: s }));
  const body = el("div", { class: "body" }, [
    el("div", { class: "brand", text: product.brand }),
    el("div", { class: "name-row" }, [
      el("h3", { text: product.name }),
      el("span", { class: "price", text: `ca. CHF ${chf.format(product.price)}` }),
    ]),
    el("p", { class: "why", text: why }),
    specs.length ? el("ul", { class: "specs" }, specs) : null,
    el("div", { class: "actions" }, [
      product.url
        ? el("a", { class: "link", href: product.url, target: "_blank", rel: "noopener", text: "Zum Hersteller ↗" })
        : el("span"),
      compareButton(product),
    ]),
  ]);
  return el("li", { class: "card" }, [thumb(product, position), body]);
}

function compareButton(product) {
  const chosen = compare.includes(product.id);
  const button = el("button", {
    type: "button",
    class: "cmp-btn",
    "aria-pressed": String(chosen),
    disabled: !chosen && compare.length >= MAX_COMPARE ? "" : null,
    text: chosen ? "✓ Im Vergleich" : "Vergleichen",
  });
  button.addEventListener("click", () => {
    compare = chosen ? compare.filter((id) => id !== product.id) : [...compare, product.id].slice(0, MAX_COMPARE);
    renderCards(currentCategory());
    renderCompareBar();
  });
  return button;
}

function renderCompareBar() {
  document.getElementById("cmpbar").hidden = compare.length === 0;
  document.body.classList.toggle("has-bar", compare.length > 0);
  document.getElementById("cmpcount").textContent = `${compare.length} von ${MAX_COMPARE} ausgewählt`;
}

function scoreCell(score) {
  return el("div", { class: "score" }, [el("span", { text: `${score}/100` }), el("i", { style: `width:${score}%` })]);
}

// Suchfeld im Vergleich: findet jedes Produkt der Kategorie, nicht nur die Top 3.
function searchBox(category) {
  const input = el("input", {
    type: "search",
    placeholder: "Produkt suchen, z. B. Moza R9",
    "aria-label": "Produkt zum Vergleich suchen",
    autocomplete: "off",
  });
  const results = el("ul", { class: "hits" });
  const show = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = comparable(category)
      .filter((p) => !compare.includes(p.id))
      .filter((p) => words.every((w) => `${p.brand} ${p.name}`.toLowerCase().includes(w)))
      .sort((a, b) => b[settings.mode] - a[settings.mode])
      .slice(0, 6);
    results.replaceChildren(
      ...hits.map((p) => {
        const hit = el("button", { type: "button", class: "hit" }, [
          el("span", { text: `${p.brand} ${p.name}` }),
          el("span", { class: "hit-meta", text: p.extra ? "nur Vergleich" : `ca. CHF ${chf.format(p.price)}` }),
        ]);
        hit.addEventListener("click", () => {
          compare = [...compare, p.id].slice(0, MAX_COMPARE);
          renderCompare();
        });
        return el("li", {}, hit);
      }),
      ...(hits.length
        ? []
        : [
            el("li", {
              class: "hit-none",
              text:
                `„${input.value.trim()}“ ist nicht in der Liste. Bitte Claude in einer Session: ` +
                `„Füge ${input.value.trim()} zum Vergleich in Sim Ranking hinzu“.`,
            }),
          ])
    );
  };
  input.addEventListener("input", show);
  show();
  return el("div", { class: "search" }, [el("div", { class: "cmp-label", text: "Produkt hinzufügen" }), input, results]);
}

function renderCompare() {
  const category = currentCategory();
  const pool = comparable(category);
  const products = compare.map((id) => pool.find((p) => p.id === id)).filter(Boolean);
  const cols = `grid-template-columns: repeat(${Math.max(products.length, 1)}, minmax(0, 1fr))`;
  const cells = (make) => el("div", { class: "cmp-cells", style: cols }, products.map((p) => el("div", { class: "cmp-cell" }, make(p))));

  const detailKeys = [...new Set(products.flatMap((p) => Object.keys(p.details || {})))];
  const rows = [
    ["Preis", (p) => `ca. CHF ${chf.format(p.price)}`],
    ["Plattformen", (p) => p.platforms.map((x) => PLATFORM_LABEL[x]).join(", ")],
    ["Performance", (p) => scoreCell(p.performance)],
    ["Preis-Leistung", (p) => scoreCell(p.value)],
    ...detailKeys.map((key) => [key, (p) => (p.details && p.details[key]) || "–"]),
    ["Stichworte", (p) => (p.specs || []).join(" · ") || "–"],
  ];

  const head = cells((p) => [
    thumb(p),
    el("div", { class: "brand", text: p.extra ? `${p.brand} · nur Vergleich` : p.brand }),
    el("div", { class: "cmp-name", text: p.name }),
    p.url ? el("a", { class: "link", href: p.url, target: "_blank", rel: "noopener", text: "Hersteller ↗" }) : null,
    (() => {
      const remove = el("button", { type: "button", class: "cmp-remove", text: "Entfernen" });
      remove.addEventListener("click", () => {
        compare = compare.filter((id) => id !== p.id);
        renderCompare();
      });
      return remove;
    })(),
  ]);

  const close = el("button", { type: "button", class: "sheet-close", text: "Fertig" });
  close.addEventListener("click", closeCompare);

  document.getElementById("sheet").replaceChildren(
    el("div", { class: "sheet-top" }, [el("h2", { id: "sheet-title", text: `Vergleich: ${category.name}` }), close]),
    el("div", { class: "sheet-body" }, [
      products.length ? head : el("p", { class: "state", text: "Wähle bis zu drei Produkte zum Vergleichen." }),
      ...(products.length
        ? rows.map(([label, value]) =>
            el("div", { class: "cmp-row" }, [el("div", { class: "cmp-label", text: label }), cells((p) => value(p))])
          )
        : []),
      products.length < MAX_COMPARE ? searchBox(category) : null,
    ])
  );
}

function openCompare() {
  const sheet = document.getElementById("sheet");
  sheet.hidden = false;
  document.body.classList.add("sheet-open");
  renderCompare();
  sheet.scrollTop = 0;
}

function closeCompare() {
  document.getElementById("sheet").hidden = true;
  document.body.classList.remove("sheet-open");
  renderCards(currentCategory());
  renderCompareBar();
}

function budgetInput(category) {
  const input = el("input", {
    type: "text",
    inputmode: "numeric",
    pattern: "[0-9]*",
    placeholder: "alle",
    "aria-label": `Maximalbudget ${category.name} in CHF`,
  });
  const current = settings.budgets[category.id];
  if (current) input.value = String(current);

  input.addEventListener("input", () => {
    const digits = input.value.replace(/\D/g, "");
    if (digits !== input.value) input.value = digits;
    const amount = parseInt(digits, 10);
    if (amount > 0) settings.budgets[category.id] = amount;
    else delete settings.budgets[category.id];
    saveSettings();
    renderCards(category);
  });
  return el("label", { class: "budget" }, ["max. CHF", input]);
}

function emptyText(category) {
  const budget = settings.budgets[category.id];
  const platform = PLATFORM_LABEL[settings.platform];
  return budget
    ? `Nichts für ${platform} bis CHF ${chf.format(budget)}. Erhöhe das Budget.`
    : `Aktuell nichts für ${platform} in dieser Kategorie.`;
}

function renderCards(category) {
  const list = document.getElementById(`cards-${category.id}`);
  const top = rank(category.products, category.id);
  list.replaceChildren(
    ...(top.length ? top.map((p, i) => card(p, i + 1)) : [el("li", { class: "empty", text: emptyText(category) })])
  );
}

// Es wird nur die oben gewählte Kategorie angezeigt.
function render() {
  const category = currentCategory();
  document.getElementById("list").replaceChildren(
    el("section", { class: "cat" }, [
      el("div", { class: "cat-head" }, [
        el("div", {}, [
          el("h2", { text: category.name }),
          el("p", { class: "cat-desc", text: category.description }),
        ]),
        budgetInput(category),
      ]),
      el("ol", { class: "cards", id: `cards-${category.id}` }),
    ])
  );
  renderCards(category);
}

function rerenderCards() {
  if (data) renderCards(currentCategory());
}

function setupCategory() {
  const select = document.getElementById("category");
  select.replaceChildren(...data.categories.map((c) => el("option", { value: c.id, text: c.name })));
  if (!data.categories.some((c) => c.id === settings.category)) settings.category = data.categories[0].id;
  select.value = settings.category;
  select.addEventListener("change", () => {
    settings.category = select.value;
    saveSettings();
    compare = [];
    renderCompareBar();
    render();
    window.scrollTo(0, 0);
  });
}

function setupSegment(id, key) {
  const group = document.getElementById(id);
  const buttons = [...group.querySelectorAll("button")];
  const sync = () => buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === settings[key])));
  buttons.forEach((button) =>
    button.addEventListener("click", () => {
      settings[key] = button.dataset.value;
      saveSettings();
      sync();
      rerenderCards();
    })
  );
  sync();
}

function formatDate(iso) {
  // "2026-12-19T13:05:00Z" zeigt Datum und Uhrzeit (Schweizer Zeit), "2026-12-19" nur das Datum.
  const hasTime = String(iso).includes("T");
  const date = new Date(hasTime ? iso : `${iso}T12:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  const options = { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Zurich" };
  if (hasTime) Object.assign(options, { hour: "2-digit", minute: "2-digit" });
  return new Intl.DateTimeFormat("de-CH", options).format(date);
}

async function init() {
  setupSegment("platform", "platform");
  setupSegment("mode", "mode");
  try {
    // no-store: nach jedem wöchentlichen Update sofort die neue Liste zeigen.
    const response = await fetch("data.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
    // Freiwillig: fehlt vergleich.json, gibt es eben keine Zusatzprodukte.
    const more = await fetch("vergleich.json", { cache: "no-store" }).catch(() => null);
    if (more && more.ok) extras = (await more.json().catch(() => ({}))).categories || {};
  } catch (error) {
    document.getElementById("list").replaceChildren(
      el("p", { class: "state", text: "Daten konnten nicht geladen werden. Prüfe die Internetverbindung." })
    );
    return;
  }
  document.getElementById("updated").textContent = `Stand ${formatDate(data.updated)}`;
  document.getElementById("foot").textContent =
    "Preise sind ca.-Angaben in CHF und können je nach Händler abweichen. " +
    "Die Liste wird jede Woche automatisch neu recherchiert.";
  setupCategory();
  document.getElementById("cmpclear").addEventListener("click", () => {
    compare = [];
    renderCards(currentCategory());
    renderCompareBar();
  });
  document.getElementById("cmpopen").addEventListener("click", openCompare);
  render();
}

init();
