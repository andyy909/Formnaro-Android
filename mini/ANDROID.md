# Formnaro CAD für Android

Die öffentliche GitHub-Ausgabe ist **0.12.4** (Versionscode 98). Der
[Download mit Versionshinweisen](https://github.com/andyy909/Formnaro-Android/releases/tag/v0.12.4)
enthält die signierte APK. Die App verwendet keine Samsung-spezifischen APIs.

## Voraussetzungen und Installation

- Android 10 oder neuer, Android System WebView ab Chromium 113 und WebGL 2.
- Für Tablets ausgelegt; Querformat bietet mehr Platz. Hochformat und
  geteilte Fenster werden ebenfalls berücksichtigt.
- Die APK auf das Tablet übertragen, dort öffnen und bei Bedarf der
  verwendeten Datei-App die Installation aus dieser Quelle erlauben.
- Updates mit derselben Signatur über die vorhandene App installieren.
  Deinstallation löscht interne Projekte, Einstellungen und Bibliothek.
  Wichtige Projekte vorher als `.fmini` sichern.

Die GitHub-APK verwendet ab 0.6.0-r4 den aktuellen Formnaro-App-Schlüssel.
Bei einem Signaturkonflikt die vorhandene App mit ihren lokalen Projekten
installiert lassen. Der Entwicklungsbuild aus dem Buildhelfer verwendet eine
separate Debug-Signatur.

## Beispiele ab 0.11.1

Auf der leeren Arbeitsfläche und in der **Bibliothek** stehen zwei
Beispiele offline bereit. Sichere ein eigenes Projekt vor dem Wechsel.
Änderungen an der Arbeitskopie lassen die eingebauten Vorlagen unverändert.

- **MarkerCam-Karte** öffnet ein einzelnes Teil mit acht Öffnungen.
  Teil auswählen und **Foto aus** oder **Foto ein** antippen.
  **Speichern** erhält die Fotofläche im Mini-Projekt (`.fmini`).
  STL enthält ausschließlich die Geometrie. Die Fotomessung ist ein
  Anschauungsbeispiel und keine kalibrierte Maßreferenz.
- **Präzisionsschraubstock** öffnet das CAD-Projekt mit 38 Teilen
  (`.fnpack`). Das erste Laden kann länger dauern. Änderungen über
  **Kopie speichern** sichern.

## Bedienung

- **Formen:** Form antippen, dann auf die Arbeitsfläche oder eine Körperfläche
  tippen. Android-Zurück bricht die laufende Platzierung ab.
- Ein Finger wählt Teile und bewegt sie; Eck-, Höhen- und Drehgriffe bearbeiten
  die Auswahl. Numerische Maße stehen unter **Eigenschaften**.
- **Ansicht drehen:** Mit einem Finger die Kamera drehen.
- Zwei Finger auf der Arbeitsfläche verschieben und zoomen die Ansicht;
  eine laufende Bewegung eines Teils wird dabei verworfen.
- **Mehrfachauswahl:** Teile durch Antippen zu-/abwählen, ohne Umschalttaste.
  Für gemeinsame Bearbeitung den Schalter anschließend wieder ausschalten.
- Formen und Eigenschaften lassen sich über die oberen Schalter einblenden.
  Die Werkzeugleiste lässt sich auf schmalen Fenstern seitlich scrollen.
- **KI:** Öffnet den Chat in der Hauptansicht und im CAD-Projekt. Über den
  Umschalter wechselst du zwischen **Formnaro am PC** und **Auf diesem Tablet**.
  Ziehe das Fenster an der Titelleiste oder wechsle mit **Vollbild** zur großen
  Ansicht. Den Tablet-Zugang richtest du unter **Einstellungen → KI** ein.
- **Speichern/Öffnen/Importieren/Exportieren:** Android-Dateiauswahl.
  STL-Export umfasst weiterhin nur markierte sichtbare Teile.
- **2D-Skizze → Maße und Details → Skizze öffnen:** Lädt eine OCAD-Skizze
  oder übernimmt Linien, Kreise und Kreisbögen aus SVG oder ASCII-DXF als
  bearbeitbare Geometrie. Bei DXF ohne Längeneinheit wird die Einheit vor
  dem Import abgefragt. Für eine Extrusion braucht die Skizze geschlossene
  Konturen mit einem Außenprofil.
- **Foto oder PDF als Vorlage:** Zeichenvorlage zum kalibrierten Nachzeichnen.
  Bei einem mehrseitigen PDF lässt sich eine Seite auswählen. Unterstützt
  werden PDF-Dateien bis 40 MiB und 100 Seiten. Die ausgewählte Seite wird
  lokal mit bis zu 1600 Pixeln an der längsten Kante gerastert.
- Android-Zurück schließt zuerst einen Dialog oder bricht eine Vorschau ab;
  ansonsten wird nach Sicherung die App geschlossen.

## Speicherung und Offlinebetrieb

Alle Programmdateien und der Manifold-WASM-Kern liegen in der APK. Die lokale
Modellierung sowie Projekte und Bibliothek arbeiten offline – ausgenommen
**KI-Anfragen** (im Modus **Auf diesem Tablet** sowie bei Anmeldung, Modellabruf
und Verbindungstest unter **Einstellungen → KI**), die direkt per HTTPS an den
gewählten Anbieter gesendet werden. Android-Dateianbieter können eigene
Cloudspeicher anbieten, wenn der Nutzer diese im Systemdialog auswählt.

Bestätigte Änderungen werden direkt an eine geordnete native Schreibwarteschlange
übergeben. Android `AtomicFile` schützt die letzte vollständige interne Sicherung.
Bibliothekseinträge werden zunächst in einem temporären Ordner geschrieben und
erst vollständig veröffentlicht. Diese Mechanismen ersetzen keine exportierten
Sicherheitskopien und garantieren keinen Erhalt eines gerade noch laufenden
Rechenschritts bei Stromausfall oder erzwungenem Prozessende.

`.fmini` bleibt Format 1. Für Teile mit Foto muss die Zielversion
das optionale Feld `partPhoto` unterstützen.

## KI auf dem Tablet und gemeinsamer Agentenchat

Der Agentenchat ist in Debug-APKs verfügbar. Für einen Release-Build mit
Agentenchat (z. B. für GitHub) beim Gradle-Aufruf für die APK ausdrücklich
`-PformnaroAgentChat=true` setzen. Das Play-Bundle ohne diesen Parameter
enthält die direkte KI-Auskunft im PC-Verbindungsdialog.

Im Modus **Auf diesem Tablet** kommuniziert die App direkt mit dem unter
**Einstellungen → KI** gewählten Anbieter (ChatGPT-Konto, DeepSeek oder OpenAI).
API-Schlüssel und Anmelde-Token bleiben verschlüsselt in der nativen Android-Hülle
und erreichen die WebView nicht. Beim Senden werden Auftrag, Chatverlauf,
Modellkontext und angehängte Bilder an den gewählten Anbieter übertragen.
Änderungen werden zunächst lokal als Vorschau geprüft und erst nach deiner
ausdrücklichen Übernahme in das Projekt übernommen.

Im Modus **Formnaro am PC** teilen Tablet und PC den Verlauf des Windows-Agenten:
In Formnaro für Windows unter **Projekte → Tablet verbinden** die Freigabe
**Formnaro-Agentenchat teilen** auswählen und das Tablet koppeln. Im Tablet-Chat
öffnet **PC-Verbindung** die Kopplungsansicht. Auf dem PC müssen ein KI-Zugang
und die lokale KI-Schnittstelle eingerichtet sein.

Der Windows-Agent arbeitet im am PC geöffneten CAD-Projekt und kann dort
Änderungen übernehmen und Exporte erzeugen. Der PC-KI-Zugang bleibt auf dem PC.
Der Tablet-Chat sendet Textaufträge über das lokale Netz und lädt den gemeinsamen
Verlauf über die gekoppelte TLS-Verbindung. Das lokale Tablet-Projekt bleibt
unabhängig davon editierbar. Gespeicherte Freigaben lassen sich unter **Tablet
verbinden** entziehen.

## Architektur und Build

Die Android-App nutzt eine kleine native Java-Hülle mit AndroidX
`WebViewAssetLoader`. Der Inhalt kommt ausschließlich aus APK-Assets über eine
lokale HTTPS-Origin. Die Nachrichtenanbindung ist auf deren Hauptfenster
beschränkt (`WebViewCompat.addWebMessageListener`); externe Navigation und
Frames sind gesperrt. Es gibt keinen allgemeinen Dateipfadzugriff aus JavaScript.
Systemdateien werden ausschließlich über das Storage Access Framework geöffnet.
Der Renderer und die Modelloperationen bleiben gemeinsame Mini-Quellen.

Voraussetzungen: Node >=22.16, JDK 17, Android SDK 36 und Buildtools,
Gradle 8.11.1. `ANDROID_HOME` und bei Bedarf `FORMNARO_GRADLE` setzen.
Der Buildhelfer erkennt unter Windows das lokale SDK und eine vorhandene
Gradle-8.11.1-Wrapperinstallation. Für andere Installationen den absoluten
Gradle-Pfad explizit über `FORMNARO_GRADLE` angeben.

```powershell
cd mini
npm ci
npm test
npm run test:touch
npm run build:android
```

Standardausgabe: `mini/work/android-output/Formnaro-CAD-debug.apk`
mit SHA256-Datei; `FORMNARO_ANDROID_OUTPUT` setzt ein anderes Ausgabeverzeichnis.
Android-Build und Desktop-Build liegen getrennt unter `dist-android` und `dist`.
Für die Android-Prüfung startet man einen frischen eigenen Emulator, installiert
die APK und startet `de.formnaro.mini/.MainActivity`. Anschließend:

```powershell
$env:FORMNARO_ANDROID_TEST_DEVICE='emulator-5580'
npm run test:android
```

Der Smoke-Test verändert nur synthetische Daten in einem eigenen Emulator.
Er verwendet den ausschließlich in Debug-Builds aktiven WebView-Debugzugriff.
Nachweise liegen unter `mini/work/android-smoke`; ein physisches Galaxy Tab S7
oder eine breite Geräteabnahme wird damit nicht behauptet. Insbesondere reale
GPU-Leistung, S-Pen/Handballenerkennung, sehr große Modelle und unterschiedliche
Dateianbieter müssen auf Geräten geprüft werden.

AndroidX WebKit und seine transitiven AndroidX-Abhängigkeiten stehen unter
Apache License 2.0. Die vorhandenen Mini-Lizenzen für Three.js, Manifold,
fflate und die Symbole gelten auch für die Android-Ausgabe.

Technische Quellen: [lokale WebView-Inhalte](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content),
[Android-Dateiauswahl](https://developer.android.com/training/data-storage/shared/documents-files).

## MarkerCam als separate App

**MarkerCam → MarkerCam-App öffnen** startet die auf dem Gerät installierte
App. Wähle dort Kamera oder Messplatte. Bei zwei Geräten koppelst du Handy
und Tablet direkt in MarkerCam. Die Messplatte und ihre Kalibrierung bleiben
in MarkerCam. Formnaro benötigt zum Bauen kein MarkerCam-Modul.

Öffne das festgehaltene Fototeil von der Messplatte aus in Formnaro.
Formnaro übernimmt die Außenkontur, Öffnungen und, soweit mitgeschickt,
Höhe und Foto in einen eigenen Skizzenentwurf. Die Übergabe erfolgt lokal
über Android mit dem Format `MarkerCamPart1`. Geteilte PNG-Vorlagen mit
MarkerCam-Maßstab lassen sich weiterhin in der Skizze verwenden.

Im lokalen Quellstand kann jedes Teil zusätzlich `contourQuality` in Version 1
enthalten. Ring 0 bezeichnet die Außenkontur, weitere Indizes folgen der
Reihenfolge der Öffnungen. Hinweise zum Durchlicht erscheinen beim Import.
Eine Prüfmeldung verändert keine Geometrie und bestätigt keine Maßhaltigkeit.

Mit MarkerCam ab Build 138 und Formnaro ab 0.12.1 (privater Build 94)
öffnet **Teile in Formnaro öffnen** eine Auswahl. Die Platte schickt pro
Teil die eigene Kontur, Öffnungen, Höhe und optional ein freigestelltes
WebP. Der Gruppenimport per MarkerCamParts1 legt nummerierte Entwürfe und
einzelne Körper im aktuellen Projekt an. Die Abstände bleiben erhalten.
Bei vorhandenem Modell wird der Scan daneben gesetzt. **Rückgängig** nimmt
alle hinzugefügten Körper gemeinsam zurück. Die Fotoentwürfe bleiben unter
**2D-Skizze → Foto-Skizzen öffnen** verfügbar. Wähle genau einen Körper
für **Foto aus** oder **Foto ein**. Die Projektdatei (.fmini) speichert die
Sichtbarkeit getrennt. Ohne gültige Messhöhe gilt die Vorgabe 3 mm.

**Foto anheben · ab 0.12.2 (privater Build 95)**

Ab 0.12.3 (96) prüft Formnaro nach dem Wiederaufbau des Netzes Volumen und Öffnungen. Bei Abweichungen werden die überlappenden Flächen nach Höhenstufen neu berechnet. Ist das Ergebnis weiterhin unplausibel, bleibt die Platte unverändert. Ab 0.12.4 (97) lässt der GLB-Export bei Aufbauten Dreiecke weg, die im Ausgabeformat exakt keine Fläche mehr haben. Das bearbeitbare Netz bleibt erhalten. Bei Aufbauten aus Build 95 mit gemeinsamen Kanten die Bereiche erneut öffnen und übernehmen.

1. Einen einzelnen sichtbaren, entsperrten Fotokörper auf der Arbeitsfläche auswählen. Bei einer Platine entspricht die Grundhöhe der Platinenstärke. Eventuell darüber gelegte Hilfsquader separat ausblenden.
2. **Foto anheben** antippen. Auf dem Foto ein Rechteck oder Oval aufziehen. Für kleine Bauteile mit **+** vergrößern und mit **Verschieben** die Ansicht bewegen. Danach wieder **Rechteck** oder **Oval** wählen.
3. Die **Höhe über Platine** in Millimetern eintragen. Der Wert wird ab der ursprünglichen Oberfläche gemessen. Die Höhe stammt aus der Eingabe. Das Foto liefert die Lage und das Aussehen. Den Rahmen verschieben oder an seinen Ecken ändern. Gleiche Taster mit **Duplizieren** kopieren. Pro Fototeil sind bis zu 100 Bereiche möglich.
4. **Übernehmen** erstellt einen zusammenhängenden Körper. Außerhalb der Kontur und in Bohrungen bleibt die Fläche frei. Überlappungen erhalten die größere Höhe. Die Oberseiten zeigen die passenden Fotoausschnitte. An den Seiten werden Randpixel gestreckt.
5. Mit **Foto anheben** die gespeicherten Bereiche erneut bearbeiten oder entfernen. **Rückgängig** nimmt die Übernahme als einen Schritt zurück. Das Projekt als **.fmini** sichern. GLB enthält das Modell mit Foto, STL die Geometrie. FNPACK, 3DM, Fotoübergabe zum PC und die Plattenzeichnung unterstützen nur flache Fototeile.

Für den direkten Empfang eines einzelnen Handyfotos im selben WLAN wähle
**MarkerCam → Foto über WLAN empfangen**. Kopple das Handy bei Bedarf über
**Tablet koppeln** mit dem angezeigten Code. Lass Formnaro im Vordergrund.
Beim App-Wechsel gibt Formnaro den Empfangsport für die Messplatte frei.
Ist MarkerCam auf dem Tablet installiert, öffne für den nächsten direkten
WLAN-Empfang wieder den Empfangsdialog. Die Kopplung bleibt gespeichert.

Die 1:1-Ansicht technischer Zeichnungen nutzt die lokalen Displaydaten und
berücksichtigt bereits in Formnaro gespeicherte Korrekturen. Neue Messplatten-
Einstellungen der separaten App werden nicht synchronisiert. Prüfe die
50-mm-Strecke am Bildschirm.
