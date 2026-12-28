# /// script
# requires-python = ">=3.10"
# dependencies = ["pyproj>=3.6"]
# ///
"""Wo Menschen wohnen: Einwohner je Quadratkilometer aus dem Raster von 100 m, als GeoJSON.

Im ZIP mit 4,6 MB steckt eine GML-Datei von 320 MB. Sie wird zeilenweise gelesen und nie ganz geladen.
uv run einwohner.py [Zellgröße in Metern]
"""
import io
import json
import re
import sys
import zipfile
from collections import Counter
from pathlib import Path
from urllib.request import Request, urlopen

from pyproj import Transformer

RASTER = "https://www.statistik.at/gs-inspire/www/inspire2/download/daten/pd_popreg_100m_7767c33f-302c-11e3-beb4-0000c1ab0db6.zip"
GROESSE = int(sys.argv[1]) if len(sys.argv) > 1 else 1000
ZELLE = re.compile(r"CRS3035RES100mN(\d+)E(\d+)")
WERT = re.compile(r"<pd:value>(\d+)</pd:value>")

with urlopen(Request(RASTER, headers={"User-Agent": "karte-bauen-beispiel"}), timeout=180) as antwort:
    archiv = zipfile.ZipFile(io.BytesIO(antwort.read()))

# Die Kennung nennt die Südwestecke der Zelle. Je Zelle steht sie in der Nähe des Werts, die Reihenfolge ist egal.
summe = Counter()
zelle = wert = None
with archiv.open(archiv.namelist()[0]) as datei:
    for zeile in io.TextIOWrapper(datei, "utf-8"):
        if treffer := ZELLE.search(zeile):
            zelle = tuple(int(x) // GROESSE * GROESSE for x in treffer.groups())
        if treffer := WERT.search(zeile):
            wert = int(treffer[1])
        if zelle and wert is not None:
            summe[zelle] += wert
            zelle = wert = None

grad = Transformer.from_crs(3035, 4326, always_xy=True)
flaechen = []
for (nord, ost), menschen in summe.items():
    ecken = [(ost, nord), (ost + GROESSE, nord), (ost + GROESSE, nord + GROESSE), (ost, nord + GROESSE), (ost, nord)]
    ring = [[round(x, 5), round(y, 5)] for x, y in grad.itransform(ecken)]
    flaechen.append({"type": "Feature", "properties": {"einwohner": menschen}, "geometry": {"type": "Polygon", "coordinates": [ring]}})

Path("daten").mkdir(exist_ok=True)
Path("daten/einwohner.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": flaechen}, separators=(",", ":")))
print(f"{len(flaechen)} Zellen mit {sum(summe.values())} Menschen: daten/einwohner.geojson")
