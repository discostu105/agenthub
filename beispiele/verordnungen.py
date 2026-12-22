"""Alle Verordnungen einer Gemeinde aus dem RIS als Text, fertig zum Vorlegen an ein Sprachmodell.

Die Liste des RIS nennt nur Titel und Datum. Was beschlossen wurde, steht in den PDF-Dateien dahinter.
Braucht Python ab 3.9 und pdftotext (Debian, Ubuntu: poppler-utils, macOS: brew install poppler).
python3 verordnungen.py Navis > verordnungen.txt
"""
import json
import subprocess
import sys
from urllib.parse import quote
from urllib.request import Request, urlopen

ORT = "https://agenthub.at/api/v1/ort?q="
RIS = "https://data.bka.gv.at/ris/api/v2.6/Gemeinden?Applikation=GrA&DokumenteProSeite=OneHundred&Gemeinde="


def hole(url):
    with urlopen(Request(url, headers={"User-Agent": "verordnungen-beispiel"}), timeout=60) as antwort:
        return antwort.read()


def liste(wert):
    """Das RIS liefert bei einem Treffer ein Objekt, bei mehreren eine Liste."""
    return wert if isinstance(wert, list) else [wert] if wert else []


name = " ".join(sys.argv[1:]) or "Navis"
treffer = json.loads(hole(ORT + quote(name)))
if not treffer["unique"]:
    sys.exit(f"„{name}“ ist nicht eindeutig: " + ", ".join(f"{o['name']} ({o['state']})" for o in treffer["matches"]))
ort = treffer["matches"][0]

gefunden = json.loads(hole(RIS + quote(ort["name"])))["OgdSearchResult"]["OgdDocumentResults"]
zahl = 0
for dokument in liste(gefunden.get("OgdDocumentReference")):
    daten = dokument["Data"]["Metadaten"]
    # Gesucht wird nach dem Namen. Ob es die richtige Gemeinde ist, zeigt die Kennziffer in der ID.
    if f"_{ort['code']}_" not in daten["Technisch"]["ID"]:
        continue
    haupt = next((d for d in liste(dokument["Data"]["Dokumentliste"]["ContentReference"]) if d["ContentType"] == "MainDocument"), None)
    pdf = next((u["Url"] for u in liste(haupt and haupt["Urls"]["ContentUrl"]) if u["Url"].endswith(".pdf")), None)
    text = subprocess.run(["pdftotext", "-layout", "-", "-"], input=hole(pdf), capture_output=True, check=True).stdout.decode() if pdf else "(kein PDF)"
    print(f"##### {daten['Gemeinden']['GrA']['Kundmachungsdatum']}  {daten['Gemeinden']['Titel']}\n{daten['Allgemein']['DokumentUrl']}\n\n{text.strip()}\n")
    zahl += 1
print(f"{ort['name']}: {zahl} Verordnungen", file=sys.stderr)
