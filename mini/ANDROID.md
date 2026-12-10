# Formnaro CAD für Android

Die öffentliche GitHub-Ausgabe ist **0.7.0** (Versionscode 70). Der
[Download mit Versionshinweisen](https://github.com/andyy909/Formnaro-Android/releases/tag/v0.7.0)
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

`.fmini` bleibt Format 1 und ist mit Mini 0.5 für Windows austauschbar.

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

Standardausgabe: `mini/work/android-output/Formnaro-Mini-Android-0.6.0-test1.apk`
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
