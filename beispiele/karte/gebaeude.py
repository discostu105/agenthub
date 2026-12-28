"""Gebäude einer Gemeinde mit Höhe aus OpenStreetMap als GeoJSON.

Braucht nur Python ab 3.9.   python3 gebaeude.py Hallstatt
Für ganze Bundesländer nicht die Overpass-API fragen, sondern https://download.geofabrik.de/europe/austria.html laden.
"""
import json
import re
import sys
from pathlib import Path
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

KOPF = {"User-Agent": "karte-bauen-beispiel"}


def hole(url, daten=None):
    with urlopen(Request(url, daten, KOPF), timeout=120) as antwort:
        return json.load(antwort)


def zahl(text):
    treffer = re.match(r"\d+(?:\.\d+)?", text or "")
    return float(treffer[0]) if treffer else None


name = " ".join(sys.argv[1:]) or "Hallstatt"
ort = hole("https://agenthub.at/api/v1/ort?q=" + quote(name))
if not ort["unique"]:
    sys.exit(f"„{name}“ ist nicht eindeutig: " + ", ".join(f"{o['name']} ({o['state']})" for o in ort["matches"]))
code = ort["matches"][0]["code"]

# Die Gemeindekennziffer steht in OpenStreetMap als ref:at:gkz an der Grenze. So kommen nur Gebäude der Gemeinde.
frage = f'[out:json][timeout:90];area["ref:at:gkz"="{code}"];way[building](area);out tags geom;'
wege = hole("https://overpass-api.de/api/interpreter", urlencode({"data": frage}).encode())["elements"]

flaechen, geschaetzt = [], 0
for weg in wege:
    ring = [[p["lon"], p["lat"]] for p in weg["geometry"]]
    if len(ring) < 4 or ring[0] != ring[-1]:
        continue
    hoehe = zahl(weg["tags"].get("height"))
    if hoehe is None:
        # Die Höhe fehlt meistens. Drei Meter je Geschoß sind eine Schätzung, ohne Geschoße gelten sechs Meter.
        hoehe = 3 * (zahl(weg["tags"].get("building:levels")) or 2)
        geschaetzt += 1
    flaechen.append({"type": "Feature", "properties": {"hoehe": hoehe}, "geometry": {"type": "Polygon", "coordinates": [ring]}})

if not flaechen:
    sys.exit(f"Keine Gebäude für {code} gefunden.")
Path("daten").mkdir(exist_ok=True)
Path("daten/gebaeude.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": flaechen}))
print(f"{len(flaechen)} Gebäude, bei {geschaetzt} ist die Höhe geschätzt: daten/gebaeude.geojson")
