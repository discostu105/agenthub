"""Hitzetage und Frosttage je Jahr an der Wetterstation, die einer Gemeinde am nächsten liegt.

Verbindet die Ortssuche von AgentHub mit den Tageswerten von GeoSphere Austria.
Hitzetag: mindestens 30 Grad. Frosttag: unter 0 Grad. Gezählt wird nur, wo Höchst- und Tiefstwert vorhanden sind.
Braucht nur Python ab 3.9, keine weiteren Pakete.   python3 hitzetage.py Engerwitzdorf > hitzetage.csv
"""
import csv
import io
import json
import sys
from datetime import date, timedelta
from urllib.parse import quote
from urllib.request import Request, urlopen

ORT = "https://agenthub.at/api/v1/ort?q="
KLIMA = "https://dataset.api.hub.geosphere.at/v1/station/historical/klima-v2-1d"


def hole(url):
    with urlopen(Request(url, headers={"User-Agent": "hitzetage-beispiel"}), timeout=120) as antwort:
        return antwort.read().decode("utf-8")


name = " ".join(sys.argv[1:]) or "Engerwitzdorf"
treffer = json.loads(hole(ORT + quote(name)))
if not treffer["unique"]:
    sys.exit(f"„{name}“ ist nicht eindeutig: " + ", ".join(f"{o['name']} ({o['state']})" for o in treffer["matches"]))
ort = treffer["matches"][0]
station = ort["stations"]["climate"][0]

# valid_from sagt, ab wann es die Station gibt. Temperaturen können später beginnen, dann sind die Felder leer.
beginn = next(s["valid_from"][:10] for s in json.loads(hole(KLIMA + "/metadata"))["stations"] if str(s["id"]) == station["id"])
gestern = date.today() - timedelta(days=1)
tage = csv.DictReader(io.StringIO(hole(
    f"{KLIMA}?parameters=tlmin,tlmax&start={beginn}&end={gestern}&output_format=csv&station_ids={station['id']}")))

jahre = {}
for tag in tage:
    if not tag["tlmax"] or not tag["tlmin"]:
        continue
    jahr = jahre.setdefault(tag["time"][:4], {"tage": 0, "hitze": 0, "frost": 0, "messorte": set()})
    jahr["tage"] += 1
    jahr["hitze"] += float(tag["tlmax"]) >= 30
    jahr["frost"] += float(tag["tlmin"]) < 0
    jahr["messorte"].add(tag["substation"])  # wechselt der Wert, wurde die Station verlegt oder ersetzt

aus = csv.writer(sys.stdout, lineterminator="\n")
aus.writerow(["jahr", "tage_mit_werten", "hitzetage", "frosttage", "messort"])
for jahr, w in sorted(jahre.items()):
    aus.writerow([jahr, w["tage"], w["hitze"], w["frost"], " ".join(sorted(w["messorte"]))])
print(f"{ort['name']}: Station {station['name']}, {station['distance_km']} km entfernt", file=sys.stderr)
