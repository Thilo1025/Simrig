"use strict";

const STORAGE_KEY = "simranking:v1";
const TOP_N = 3;
const PLATFORM_LABEL = { pc: "PC", ps: "PlayStation", xbox: "Xbox" };

const chf = new Intl.NumberFormat("de-CH", { maximumFractionDigits: 0 });

// Einstellungen bleiben auf dem Gerät gespeichert (Plattform, Modus, Budgets).
const settings = loadSettings();
let data = null;

function loadSettings() {
  const fallback = { platform: "pc", mode: "performance", budgets: {} };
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
  box.append(el("span", { class: `rank r${position}`, text: String(position) }));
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
    product.url
      ? el("a", { class: "link", href: product.url, target: "_blank", rel: "noopener", text: "Zum Hersteller ↗" })
      : null,
  ]);
  return el("li", { class: "card" }, [thumb(product, position), body]);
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

function render() {
  const main = document.getElementById("list");
  main.replaceChildren(
    ...data.categories.map((category) =>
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
    )
  );
  data.categories.forEach(renderCards);
}

function rerenderCards() {
  if (data) data.categories.forEach(renderCards);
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
  render();
}

init();
