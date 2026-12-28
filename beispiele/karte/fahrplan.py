"""Wie viele Züge an einem Tag an jedem Bahnhof abfahren, aus dem Fahrplan der ÖBB (GTFS).

Braucht nur Python ab 3.9.   python3 fahrplan.py 2027-01-13
Das ZIP hat 170 MB. Es bleibt unter daten/ liegen, ein zweiter Lauf lädt es nicht noch einmal.
"""
import csv
import io
import json
import shutil
import sys
import zipfile
from collections import Counter
from datetime import date
from pathlib import Path
from urllib.request import Request, urlopen

FAHRPLAN = "https://static.web.oebb.at/open-data/soll-fahrplan-gtfs/GTFS_Fahrplan_2027.zip"
tag = date.fromisoformat(sys.argv[1] if len(sys.argv) > 1 else "2027-01-13")
datei = Path("daten") / FAHRPLAN.rsplit("/", 1)[1]
datei.parent.mkdir(exist_ok=True)
if not datei.exists():
    # Zuerst unter anderem Namen, damit ein abgebrochener Abruf nicht wie ein fertiger aussieht.
    teil = datei.with_suffix(".teil")
    with urlopen(Request(FAHRPLAN, headers={"User-Agent": "karte-bauen-beispiel"}), timeout=120) as quelle, teil.open("wb") as ziel:
        shutil.copyfileobj(quelle, ziel)
    teil.rename(datei)
archiv = zipfile.ZipFile(datei)


def tabelle(name):
    with archiv.open(name) as roh:
        # utf-8-sig, weil am Anfang jeder Datei eine Byte-Reihenfolge-Marke steht.
        yield from csv.DictReader(io.TextIOWrapper(roh, "utf-8-sig"))


# An welchen Tagen etwas fährt, steht an zwei Stellen: als Wochentage und als einzelne Ausnahmen dazu.
heute = tag.strftime("%Y%m%d")
wochentag = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"][tag.weekday()]
dienste = {d["service_id"] for d in tabelle("calendar.txt") if d[wochentag] == "1" and d["start_date"] <= heute <= d["end_date"]}
for d in tabelle("calendar_dates.txt"):
    if d["date"] == heute:
        (dienste.add if d["exception_type"] == "1" else dienste.discard)(d["service_id"])
if not dienste:
    sys.exit(f"Am {tag} fährt nach diesem Fahrplan nichts. Er gilt nur für ein Fahrplanjahr.")
zuege = {f["route_id"] for f in tabelle("routes.txt") if f["route_type"] == "2"}
fahrten = {f["trip_id"] for f in tabelle("trips.txt") if f["service_id"] in dienste and f["route_id"] in zuege}

# Bahnsteige gehören über parent_station zu einem Bahnhof. An der letzten Haltestelle fährt der Zug nicht mehr ab.
halte = {h["stop_id"]: h for h in tabelle("stops.txt")}
abfahrten = Counter()
vorher = None
for z in tabelle("stop_times.txt"):
    if z["trip_id"] not in fahrten:
        continue
    if vorher and vorher["trip_id"] == z["trip_id"] and vorher["pickup_type"] != "1":
        halt = halte[vorher["stop_id"]]
        abfahrten[halt["parent_station"] or halt["stop_id"]] += 1
    vorher = z

punkte = [
    {
        "type": "Feature",
        "properties": {"name": halte[i]["stop_name"], "abfahrten": n},
        "geometry": {"type": "Point", "coordinates": [float(halte[i]["stop_lon"]), float(halte[i]["stop_lat"])]},
    }
    for i, n in abfahrten.most_common()
    if i in halte
]
Path("daten/bahnhoefe.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": punkte}, ensure_ascii=False), "utf-8")
print(f"{len(punkte)} Bahnhöfe am {tag}: daten/bahnhoefe.geojson")
for p in punkte[:5]:
    print(f"  {p['properties']['abfahrten']:5} {p['properties']['name']}")
