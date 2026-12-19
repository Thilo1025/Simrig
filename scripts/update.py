#!/usr/bin/env python3
"""Aktualisiert data.json für die Sim-Ranking-App.

1. KI-Recherche (nur wenn ANTHROPIC_API_KEY gesetzt ist): Claude recherchiert pro
   Kategorie im Web den aktuellen Markt und liefert eine neue Produktliste.
   Schlägt eine Kategorie fehl, bleibt ihre bisherige Liste unverändert.
2. Produktbilder: Für Produkte ohne Feld "image" wird das Vorschaubild (og:image)
   der Herstellerseite gesucht. Ein leerer String bedeutet "kein Bild".

Aufruf: python scripts/update.py
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import sys
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin

DATA_FILE = Path(__file__).resolve().parent.parent / "data.json"

# Modell und Aufwand lassen sich im Workflow per Umgebungsvariable ändern.
MODEL = os.environ.get("SIMRANKING_MODEL") or "claude-opus-5-5"
EFFORT = os.environ.get("SIMRANKING_EFFORT") or "medium"
FALLBACK_BETA = "server-side-fallback-2026-07-01"

PLATFORMS = ("pc", "ps", "xbox")
MIN_PRODUCTS = 3
MAX_REQUESTS_PER_CATEGORY = 8
USER_AGENT = "Mozilla/5.0 (compatible; SimRanking/1.0)"

CATEGORY_RULES = {
    "simrig": "Nur vollwertige Cockpits/Rigs (Alu-Profil, Rohrrahmen usw.). Keine klappbaren Wheel Stands für Schreibtisch oder Stuhl.",
    "wheelbase": "Direct-Drive-Wheelbases. Preis für die Basis allein, ausser das Produkt wird nur mit Lenkrad verkauft (dann in den Daten erwähnen).",
    "wheel-formula": "Formel-Lenkräder (Open-Wheeler, Prototypen). Kompatibilität zur Basis in den Daten nennen, wenn sie eingeschränkt ist.",
    "wheel-gt": "GT-, D-förmige und runde Lenkräder. Keine Formel-Lenkräder.",
    "pedals": "Pedalsets (Load Cell, Hydraulik, aktive Pedale). Preis für das übliche Set; wenn pro Pedal verkauft, das in den Daten klar sagen.",
    "seat": "Schalensitze (Bucket Seats) zum Montieren auf ein Rig. Keine Gaming- oder Bürostühle, keine kompletten Cockpits.",
    "shifter": "H-Schaltungen und sequenzielle Shifter. Keine Handbremsen.",
    "handbrake": "Handbremsen für Rally und Drift.",
    "bundle": "Komplettsets, die mindestens Wheelbase, Lenkrad und Pedale enthalten.",
}

SYSTEM_PROMPT = """Du recherchierst für die App "Sim Ranking", die Sim-Racer in der Schweiz zeigt, welche Produkte gerade die besten auf dem Markt sind. Die App zeigt pro Kategorie die Top 3, wahlweise nach Performance oder nach Preis-Leistung, gefiltert nach Plattform (PC, PlayStation, Xbox) und nach Budget.

Arbeitsweise:
- Recherchiere mit web_search den aktuellen Stand: Neuheiten, Tests und Preise der letzten Monate. Neuere Quellen haben Vorrang. Prüfe wichtige Herstellerseiten mit web_fetch.
- Nimm nur Produkte auf, die heute neu kaufbar sind. Keine eingestellten Produkte und keine nur angekündigten Produkte ohne Liefertermin.
- Liefere 6 bis 10 Produkte, verteilt vom Einstieg bis zum High-End, damit der Budgetfilter sinnvoll funktioniert. Wo es Produkte für PlayStation und Xbox gibt, nimm auch solche auf.
- Preise: in CHF inkl. MwSt. für die Schweiz. Nimm bevorzugt Preise von Schweizer Händlern (z. B. digitec.ch, galaxus.ch, brack.ch, alltron.ch, toppreise.ch) oder aus dem Schweizer Shop des Herstellers. Wenn es keinen CHF-Preis gibt, rechne den Euro-Preis realistisch um. Ganze Zahl.
- platforms: nur Plattformen, auf denen das Produkt offiziell funktioniert ("pc", "ps", "xbox"). Wenn es auf Konsole nur über eine Basis derselben Marke oder nur mit einem bestimmten Lenkrad geht, nimm die Plattform auf und nenne die Bedingung in specs. Rigs und Sitze funktionieren überall.
- performance (0-100): absolute Qualität in der Kategorie (Force Feedback, Präzision, Verarbeitung, Steifigkeit usw.). Das beste Produkt am Markt liegt nahe 100.
- value (0-100): Preis-Leistung innerhalb der Kategorie. Hoch, wenn man für den Preis ungewöhnlich viel bekommt.
- why_performance und why_value: je 1-2 kurze, konkrete Sätze auf Deutsch (Schweizer Schreibweise, also "ss" statt "ß"), warum das Produkt bei Performance bzw. Preis-Leistung so eingestuft ist.
- specs: 2-4 kurze Stichworte auf Deutsch mit den wichtigsten Daten (z. B. Drehmoment, Load Cell, Plattform-Bedingungen).
- url: offizielle Produktseite des Herstellers. Nur wenn es keine gibt, die Startseite des Herstellers.
- brand und name getrennt angeben, z. B. brand "Simucube", name "Simucube 3 Pro".

Wenn du fertig bist, rufe genau einmal das Tool submit_products mit der vollständigen Liste auf."""

SUBMIT_TOOL = {
    "name": "submit_products",
    "description": "Übermittelt die fertige, vollständige Produktliste dieser Kategorie. Genau einmal aufrufen, wenn die Recherche abgeschlossen ist.",
    "eager_input_streaming": True,
    "input_schema": {
        "type": "object",
        "properties": {
            "products": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "brand": {"type": "string"},
                        "name": {"type": "string"},
                        "price": {"type": "number", "description": "Preis in CHF inkl. MwSt."},
                        "platforms": {"type": "array", "items": {"type": "string", "enum": list(PLATFORMS)}},
                        "performance": {"type": "integer", "description": "0-100"},
                        "value": {"type": "integer", "description": "0-100"},
                        "why_performance": {"type": "string"},
                        "why_value": {"type": "string"},
                        "specs": {"type": "array", "items": {"type": "string"}},
                        "url": {"type": "string"},
                    },
                    "required": [
                        "brand", "name", "price", "platforms", "performance", "value",
                        "why_performance", "why_value", "specs", "url",
                    ],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["products"],
        "additionalProperties": False,
    },
}

TOOLS = [
    {"type": "web_search_20260318", "name": "web_search", "max_uses": 8},
    {"type": "web_fetch_20260318", "name": "web_fetch", "max_uses": 8},
    SUBMIT_TOOL,
]


class InvalidProducts(ValueError):
    """Die Produktliste der KI hat die Prüfung nicht bestanden."""


# --------------------------------------------------------------------------
# Prüfen und Aufbereiten der KI-Ergebnisse
# --------------------------------------------------------------------------

def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def clean_text(value, field: str, index: int) -> str:
    if not isinstance(value, str) or not value.strip():
        raise InvalidProducts(f"Produkt {index + 1}: Feld '{field}' fehlt oder ist leer")
    return value.strip().replace("ß", "ss")


def validate_products(raw) -> list[dict]:
    if not isinstance(raw, dict) or not isinstance(raw.get("products"), list):
        raise InvalidProducts("Es fehlt die Liste 'products'")
    products, seen = [], set()
    for i, item in enumerate(raw["products"]):
        if not isinstance(item, dict):
            raise InvalidProducts(f"Produkt {i + 1} ist kein Objekt")
        brand = clean_text(item.get("brand"), "brand", i)
        name = clean_text(item.get("name"), "name", i)
        price = item.get("price")
        if isinstance(price, bool) or not isinstance(price, (int, float)) or not 0 < price < 100000:
            raise InvalidProducts(f"Produkt {i + 1}: ungültiger Preis {price!r}")
        platforms = item.get("platforms")
        if not isinstance(platforms, list) or not platforms or not set(platforms) <= set(PLATFORMS):
            raise InvalidProducts(f"Produkt {i + 1}: ungültige Plattformen {platforms!r}")
        scores = {}
        for key in ("performance", "value"):
            score = item.get(key)
            if isinstance(score, bool) or not isinstance(score, (int, float)):
                raise InvalidProducts(f"Produkt {i + 1}: ungültiger Wert für '{key}'")
            scores[key] = max(0, min(100, round(score)))
        specs = item.get("specs")
        if not isinstance(specs, list) or not all(isinstance(s, str) for s in specs):
            raise InvalidProducts(f"Produkt {i + 1}: 'specs' ist keine Textliste")
        url = clean_text(item.get("url"), "url", i)
        if not url.startswith("https://"):
            raise InvalidProducts(f"Produkt {i + 1}: URL muss mit https:// beginnen")

        product_id = slugify(f"{brand} {name}")
        if product_id in seen:
            continue
        seen.add(product_id)
        products.append({
            "id": product_id,
            "brand": brand,
            "name": name,
            "price": round(price),
            "platforms": [p for p in PLATFORMS if p in platforms],
            "performance": scores["performance"],
            "value": scores["value"],
            "why_performance": clean_text(item.get("why_performance"), "why_performance", i),
            "why_value": clean_text(item.get("why_value"), "why_value", i),
            "specs": [s.strip().replace("ß", "ss") for s in specs if s.strip()][:4],
            "url": url,
        })
    if len(products) < MIN_PRODUCTS:
        raise InvalidProducts(f"Nur {len(products)} gültige Produkte, mindestens {MIN_PRODUCTS} nötig")
    return products


# --------------------------------------------------------------------------
# KI-Recherche
# --------------------------------------------------------------------------

def category_prompt(category: dict, today: str) -> str:
    current = [
        {k: p.get(k) for k in ("brand", "name", "price", "platforms", "performance", "value", "specs", "url")}
        for p in category["products"]
    ]
    return (
        f"Heute ist der {today}.\n\n"
        f"Kategorie: {category['name']} ({category['description']})\n"
        f"Regel für diese Kategorie: {CATEGORY_RULES.get(category['id'], category['description'])}\n\n"
        "Bisherige Liste der App (kann veraltet sein; prüfen, aktualisieren, Neuheiten ergänzen, "
        "nicht mehr erhältliche Produkte entfernen):\n"
        f"{json.dumps(current, ensure_ascii=False, indent=1)}"
    )


def research_category(client, anthropic, category: dict, today: str) -> list[dict]:
    messages = [{"role": "user", "content": category_prompt(category, today)}]
    container_id = None

    for _ in range(MAX_REQUESTS_PER_CATEGORY):
        request = dict(
            model=MODEL,
            max_tokens=32000,
            system=SYSTEM_PROMPT,
            tools=TOOLS,
            messages=messages,
            output_config={"effort": EFFORT},
            betas=[FALLBACK_BETA],
            fallbacks="default",
        )
        if container_id:
            request["container"] = container_id
        try:
            with client.beta.messages.stream(**request) as stream:
                response = stream.get_final_message()
        except anthropic.APIError:
            raise
        except ValueError as error:
            # Tool-Eingabe war kein gültiges JSON: Anfrage neu stellen.
            print(f"    Ungültiges JSON im Stream ({error}), neuer Versuch")
            continue

        if getattr(response, "container", None):
            container_id = response.container.id
        if response.stop_reason == "refusal":
            raise RuntimeError("Anfrage wurde abgelehnt (refusal)")
        if response.stop_reason == "max_tokens":
            raise RuntimeError("Antwort zu lang (max_tokens erreicht)")

        submit = next(
            (b for b in response.content if b.type == "tool_use" and b.name == "submit_products"),
            None,
        )
        if submit is not None:
            try:
                return validate_products(submit.input)
            except InvalidProducts as error:
                print(f"    Ergebnis ungültig ({error}), Claude soll korrigieren")
                messages.append({"role": "assistant", "content": response.content})
                messages.append({"role": "user", "content": [{
                    "type": "tool_result",
                    "tool_use_id": submit.id,
                    "is_error": True,
                    "content": json.dumps({"INVALID_INPUT": str(error)}, ensure_ascii=False),
                }]})
                continue

        messages.append({"role": "assistant", "content": response.content})
        if response.stop_reason == "pause_turn":
            continue  # Server setzt die Websuche fort, keine neue Nachricht nötig.
        messages.append({
            "role": "user",
            "content": "Bitte übermittle das Ergebnis jetzt mit dem Tool submit_products.",
        })

    raise RuntimeError("Kein gültiges Ergebnis nach mehreren Anfragen")


def run_research(data: dict, today: str) -> bool:
    import anthropic

    client = anthropic.Anthropic()
    print(f"KI-Recherche mit {MODEL} (effort {EFFORT})")
    updated = 0
    for category in data["categories"]:
        print(f"- {category['name']} …")
        try:
            products = research_category(client, anthropic, category, today)
        except anthropic.AuthenticationError:
            print("FEHLER: Der API-Key ist ungültig. Bitte das Secret ANTHROPIC_API_KEY prüfen.")
            sys.exit(1)
        except anthropic.PermissionDeniedError as error:
            print(f"FEHLER: Keine Berechtigung ({error.message}). Ist im Konto Guthaben vorhanden?")
            sys.exit(1)
        except Exception as error:  # noqa: BLE001 - eine Kategorie darf den Rest nicht stoppen
            print(f"    Übersprungen, alte Liste bleibt: {error}")
            continue

        old_images = {p["url"]: p["image"] for p in category["products"] if "image" in p}
        for product in products:
            if product["url"] in old_images:
                product["image"] = old_images[product["url"]]
        category["products"] = products
        updated += 1
        print(f"    {len(products)} Produkte übernommen")

    if updated == 0:
        print("FEHLER: Keine Kategorie konnte aktualisiert werden.")
        sys.exit(1)
    data["updated"] = today
    data["source"] = f"Automatische KI-Recherche ({MODEL}), {updated} von {len(data['categories'])} Kategorien aktualisiert."
    return True


# --------------------------------------------------------------------------
# Produktbilder (og:image der Herstellerseite)
# --------------------------------------------------------------------------

class MetaImageParser(HTMLParser):
    KEYS = ("og:image:secure_url", "og:image", "twitter:image", "twitter:image:src")

    def __init__(self):
        super().__init__()
        self.found: dict[str, str] = {}

    def handle_starttag(self, tag, attrs):
        if tag != "meta":
            return
        attrs = dict(attrs)
        key = (attrs.get("property") or attrs.get("name") or "").lower()
        if key in self.KEYS and attrs.get("content") and key not in self.found:
            self.found[key] = attrs["content"].strip()

    def best(self) -> str | None:
        return next((self.found[k] for k in self.KEYS if k in self.found), None)


def find_image(url: str) -> str:
    try:
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html"})
        with urllib.request.urlopen(request, timeout=15) as response:
            html = response.read(800_000).decode(response.headers.get_content_charset() or "utf-8", "replace")
            final_url = response.geturl()
    except Exception as error:  # noqa: BLE001
        print(f"    kein Bild für {url}: {error}")
        return ""
    parser = MetaImageParser()
    try:
        parser.feed(html)
    except Exception:  # noqa: BLE001 - kaputtes HTML
        pass
    image = parser.best()
    if not image:
        return ""
    image = urljoin(final_url, image.replace("&amp;", "&"))
    if image.startswith("http://"):
        image = "https://" + image[len("http://"):]
    return image if image.startswith("https://") else ""


def resolve_images(data: dict) -> int:
    todo = [p for c in data["categories"] for p in c["products"] if "image" not in p and p.get("url")]
    if not todo:
        return 0
    print(f"Suche Bilder für {len(todo)} Produkte …")
    with ThreadPoolExecutor(max_workers=8) as pool:
        for product, image in zip(todo, pool.map(lambda p: find_image(p["url"]), todo)):
            product["image"] = image
    found = sum(1 for p in todo if p["image"])
    print(f"    {found} Bilder gefunden")
    return len(todo)


# --------------------------------------------------------------------------

def main() -> None:
    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=1))).date().isoformat()

    if os.environ.get("ANTHROPIC_API_KEY"):
        run_research(data, today)
    else:
        print("Kein ANTHROPIC_API_KEY gesetzt: KI-Recherche übersprungen, nur Bilder werden geprüft.")

    resolve_images(data)

    tmp = DATA_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(DATA_FILE)
    print("data.json gespeichert.")


if __name__ == "__main__":
    main()
