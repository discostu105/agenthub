"""Wie viele Kinder einer Gemeinde kommen in den nächsten Jahren ins Schulalter?

Verbindet zwei Statistiken der Statistik Austria: Einwohner nach Lebensjahr und Schülerzahlen je Schulstufe.
Schulpflichtig wird, wer bis 31. August sechs ist. Aus Lebensjahren zum 1. Jänner werden deshalb je zwei Jahrgänge
gemischt: ein Drittel des älteren (geboren September bis Dezember), zwei Drittel des jüngeren.
Braucht nur Python ab 3.9, keine weiteren Pakete.   python3 erste-klasse.py Navis > erste-klasse.csv
"""
import csv
import json
import sys
from urllib.parse import quote
from urllib.request import Request, urlopen

ORT = "https://agenthub.at/api/v1/ort?q="
DATEN = "https://data.statistik.gv.at/data/"
JAHR = 2026  # Stand 1. Jänner


def oeffne(url):
    return urlopen(Request(url, headers={"User-Agent": "erste-klasse-beispiel"}), timeout=120)


def zeilen(datei, code):
    """Nur die Zeilen der Gemeinde. Die Dateien haben bis zu 18 MB, also wird beim Laden gefiltert."""
    with oeffne(DATEN + datei) as antwort:
        for zeile in antwort:
            zeile = zeile.decode("utf-8")
            if f"-{code};" in zeile:
                yield zeile.strip().split(";")


name = " ".join(sys.argv[1:]) or "Navis"
with oeffne(ORT + quote(name)) as antwort:
    treffer = json.load(antwort)
if not treffer["unique"]:
    sys.exit(f"„{name}“ ist nicht eindeutig: " + ", ".join(f"{o['name']} ({o['state']})" for o in treffer["matches"]))
ort = treffer["matches"][0]

# GALTEJ112-1 heißt 0 Jahre, GALTEJ112-2 heißt 1 Jahr und so weiter. Männer und Frauen stehen getrennt.
alter = dict.fromkeys(range(7), 0)
for _, _, _, code, zahl in zeilen(f"OGD_bevstandjbab2002_BevStand_{JAHR}.csv", ort["code"]):
    if code.startswith("GALTEJ112-") and int(code[10:]) - 1 in alter:
        alter[int(code[10:]) - 1] += int(zahl)

aus = csv.writer(sys.stdout, lineterminator="\n")
aus.writerow(["herbst", "kinder", "art"])
# Schulstufe 01 ist die erste Klasse. Gezählt wird am Ort der Schule, nicht am Wohnort.
for jahr, _, stufe, zahl in sorted(zeilen("OGD_schuel_SCHUELER_1.csv", ort["code"])):
    if stufe == "01":
        aus.writerow([jahr, zahl, "Kinder in der ersten Klasse"])
for n in range(6):
    aus.writerow([JAHR + n, round(alter[6 - n] / 3 + alter[5 - n] * 2 / 3, 1), "Kinder im Ort, die schulpflichtig werden"])
print(f"{ort['name']}, {ort['population']} Einwohner", file=sys.stderr)
