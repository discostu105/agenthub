"""Trinkbrunnen je 10.000 Einwohner in den Wiener Bezirken.

Verbindet drei Dinge: Brunnen und Bezirksgrenzen der Stadt Wien mit den Einwohnerzahlen der Statistik Austria.
Der gemeinsame Schlüssel ist die Gemeindekennziffer, für Wiener Bezirke 90101 bis 92301.
Braucht nur Python ab 3.9, keine weiteren Pakete.   python3 trinkbrunnen.py > trinkbrunnen.csv
"""
import csv
import json
import os
import sys
from urllib.request import Request, urlopen

ORTE = os.environ.get("ORTE_URL", "https://agenthub.at/api/v1/orte.json")
WIEN = ("https://data.wien.gv.at/daten/geo?service=WFS&version=1.1.0&request=GetFeature"
        "&srsName=EPSG:4326&outputFormat=json&typeName=ogdwien:")
# Die Ebene enthält auch Zierbrunnen, Spielbrunnen und Nebelduschen. Hier zählt nur, was als Trinkbrunnen
# oder Trinkhydrant geführt wird. Auslaufbrunnen sind nicht dabei.
ARTEN = {"Trinkbrunnen", "Trinkbrunnen mit Tränke", "Trinkhydrant", "Trinkhydrant mit Tränke",
         "Mobiler Trinkbrunnen mit Sprühnebelfunktion"}


def hole(url):
    with urlopen(Request(url, headers={"User-Agent": "trinkbrunnen-beispiel"}), timeout=60) as antwort:
        return json.load(antwort)


def im_ring(x, y, ring):
    """Strahlverfahren: Wie oft kreuzt eine Linie vom Punkt nach rechts die Grenze?"""
    innen = False
    for (x1, y1, *_), (x2, y2, *_) in zip(ring, ring[1:]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            innen = not innen
    return innen


def flaechen(geometrie):
    """Teilflächen mit ihrem umschließenden Rechteck. Das Rechteck erspart fast alle genauen Prüfungen."""
    teile = geometrie["coordinates"] if geometrie["type"] == "MultiPolygon" else [geometrie["coordinates"]]
    for aussen, *loecher in teile:
        xs, ys = [p[0] for p in aussen], [p[1] for p in aussen]
        yield (min(xs), min(ys), max(xs), max(ys)), aussen, loecher


def in_flaeche(x, y, teile):
    return any(w <= x <= o and s <= y <= n and im_ring(x, y, aussen) and not any(im_ring(x, y, loch) for loch in loecher)
               for (w, s, o, n), aussen, loecher in teile)


einwohner = {o["code"]: o["population"] for o in hole(ORTE)["places"]}
bezirke = hole(WIEN + "BEZIRKSGRENZEOGD")["features"]
brunnen = [b for b in hole(WIEN + "TRINKBRUNNENOGD")["features"] if b["properties"]["BASIS_TYP_TXT"] in ARTEN]
if len(bezirke) != 23 or not brunnen:
    sys.exit(f"Unerwartete Antwort: {len(bezirke)} Bezirke, {len(brunnen)} Brunnen")

namen = {str(b["properties"]["STATAUSTRIA_GEM_CODE"]): b["properties"]["NAMEK_NUM"] for b in bezirke}
grenzen = {str(b["properties"]["STATAUSTRIA_GEM_CODE"]): list(flaechen(b["geometry"])) for b in bezirke}
zahl = dict.fromkeys(grenzen, 0)
ohne_bezirk = 0
for b in brunnen:
    x, y = b["geometry"]["coordinates"][:2]
    code = next((c for c, teile in grenzen.items() if in_flaeche(x, y, teile)), None)
    if code:
        zahl[code] += 1
    else:
        ohne_bezirk += 1

zeilen = [(code, namen[code], n, einwohner[code], round(n / einwohner[code] * 10000, 1)) for code, n in zahl.items()]
zeilen.sort(key=lambda z: -z[4])
aus = csv.writer(sys.stdout, lineterminator="\n")
aus.writerow(["gkz", "bezirk", "trinkbrunnen", "einwohner", "je_10000"])
aus.writerows(zeilen)
print(f"{len(brunnen)} Trinkbrunnen, davon {ohne_bezirk} in keinem Bezirk", file=sys.stderr)
