# /// script
# requires-python = ">=3.10"
# dependencies = ["pyproj>=3.6", "shapely>=2.1"]
# ///
"""Gemeindegrenzen samt Einwohnerzahl als GeoJSON.

Die Grenzen sind eine große Datei und werden hier vereinfacht. Benachbarte Gemeinden behalten dabei ihre gemeinsame Linie,
jede einzeln vereinfacht ergäbe Lücken.   uv run grenzen.py
"""
import json
from pathlib import Path
from urllib.request import Request, urlopen

import shapely
from pyproj import Transformer
from shapely.geometry import shape

STAND = "20260101"  # Gebietsstand. Kennziffern ändern sich, also denselben Stand nehmen wie bei den Werten
# In Metern (EPSG:31287). In Grad rundet der Dienst auf vier Stellen, rund zehn Meter, und kleine Flächen gehen kaputt.
GRENZEN = (
    "https://www.statistik.at/gs-open/GEODATA/ows?service=WFS&version=2.0.0&request=GetFeature"
    f"&typeNames=GEODATA:STATISTIK_AUSTRIA_GEM_{STAND}&outputFormat=application/json&srsName=EPSG:31287"
)
ORTE = "https://agenthub.at/api/v1/orte.json"


def hole(url):
    with urlopen(Request(url, headers={"User-Agent": "karte-bauen-beispiel"}), timeout=180) as antwort:
        return json.load(antwort)


gemeinden = hole(GRENZEN)["features"]
einwohner = {o["code"]: o["population"] for o in hole(ORTE)["places"]}

# Erst vereinfachen, dann in Grad umrechnen. 50 Meter genügen für eine Übersichtskarte.
flaechen = shapely.coverage_simplify([shape(g["geometry"]) for g in gemeinden], 50)
grad = Transformer.from_crs(31287, 4326, always_xy=True)
# Fünf Stellen sind rund ein Meter. Gerundet wird jeder Punkt für sich, gemeinsame Punkte bleiben also gemeinsam.
flaechen = shapely.transform(flaechen, lambda x, y: [w.round(5) for w in grad.transform(x, y)], interleaved=False)

ausgabe = []
ohne = []
for gemeinde, flaeche in zip(gemeinden, flaechen):
    code, name = gemeinde["properties"]["g_id"], gemeinde["properties"]["g_name"]
    zahl = einwohner.get(code)
    if zahl is None:
        ohne.append(f"{code} {name}")
    ausgabe.append(
        {
            "type": "Feature",
            "id": int(code),
            "properties": {"code": code, "name": name, "einwohner": zahl},
            "geometry": shapely.geometry.mapping(flaeche),
        }
    )

Path("daten").mkdir(exist_ok=True)
ziel = Path("daten/gemeinden.geojson")
ziel.write_text(json.dumps({"type": "FeatureCollection", "features": ausgabe}, ensure_ascii=False, separators=(",", ":")), "utf-8")
print(f"{len(ausgabe)} Flächen, {ziel.stat().st_size / 1e6:.1f} MB: {ziel}")
if ohne:
    print("Ohne Einwohnerzahl:", ", ".join(ohne))
