# /// script
# requires-python = ">=3.10"
# dependencies = ["rasterio>=1.3"]
# ///
"""Höhen aus dem Laserscan des BEV für eine Gemeinde, als kleines GeoTIFF.

Eine Kachel hat rund 2 GB. Gelesen werden nur die Teile, die den Ausschnitt abdecken, in der gewünschten Auflösung.
uv run gelaende.py Hallstatt [Meter je Bildpunkt]
"""
import json
import sys
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen

import rasterio
from rasterio.merge import merge
from rasterio.warp import transform_bounds

STICHTAG = "20250915"
KACHEL = "/vsicurl/https://data.bev.gv.at/download/ALS/DTM/{s}/ALS_DTM_CRS3035RES50000mN{n}E{e}.tif"

name = sys.argv[1] if len(sys.argv) > 1 else "Hallstatt"
meter = float(sys.argv[2]) if len(sys.argv) > 2 else 20
with urlopen(Request("https://agenthub.at/api/v1/ort?q=" + quote(name), headers={"User-Agent": "karte-bauen-beispiel"}), timeout=60) as a:
    ort = json.load(a)
if not ort["unique"]:
    sys.exit(f"„{name}“ ist nicht eindeutig: " + ", ".join(f"{o['name']} ({o['state']})" for o in ort["matches"]))

west, sued, ost, nord = transform_bounds("EPSG:4326", "EPSG:3035", *ort["matches"][0]["bbox"])
kacheln = [
    KACHEL.format(s=STICHTAG, n=n, e=e)
    for n in range(int(sued) // 50000 * 50000, int(nord) + 1, 50000)
    for e in range(int(west) // 50000 * 50000, int(ost) + 1, 50000)
]
Path("daten").mkdir(exist_ok=True)
# Ohne diese Einstellung fragt GDAL zuerst nach dem ganzen Verzeichnis des Servers.
with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
    hoehen, lage = merge(kacheln, bounds=(west, sued, ost, nord), res=meter, nodata=-9999)
bild = hoehen[0]
with rasterio.open(
    "daten/gelaende.tif", "w", driver="GTiff", height=bild.shape[0], width=bild.shape[1], count=1,
    dtype="float32", crs="EPSG:3035", transform=lage, nodata=-9999, compress="deflate",
) as ziel:
    ziel.write(bild.astype("float32"), 1)
gueltig = bild[bild > -9999]
print(f"{bild.shape[1]} × {bild.shape[0]} Punkte zu {meter:g} m, {gueltig.min():.0f} bis {gueltig.max():.0f} m Seehöhe: daten/gelaende.tif")
