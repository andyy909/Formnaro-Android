<p align="center"><img src="assets/formano-mini-icon.png" alt="Formnaro-App-Symbol" width="84"></p>

<h1 align="center">Formnaro CAD für Android</h1>

<p align="center">Mit dem Stift skizzieren, Baugruppen konstruieren und technische Zeichnungen am Tablet erstellen.</p>

<p align="center">
  <a href="https://github.com/andyy909/Formnaro-Android/releases/download/v0.5.0-r13/Formnaro-CAD-0.5.0-r13-Stabil.apk"><img src="https://img.shields.io/badge/Android_APK_laden-0.5.0--r13-2F5D8C?style=for-the-badge&amp;logo=android&amp;logoColor=white&amp;labelColor=1D2329" alt="Formnaro CAD 0.5.0-r13 für Android herunterladen"></a>
  <a href="https://github.com/andyy909/Formnaro-cad"><img src="https://img.shields.io/badge/Formnaro_f%C3%BCr-Windows-C8892B?style=for-the-badge&amp;logo=windows&amp;logoColor=white&amp;labelColor=1D2329" alt="Formnaro für Windows"></a>
</p>

<p align="center">
  <a href="LICENSE.txt"><img src="https://img.shields.io/badge/Lizenz-MIT-56616C?style=flat-square" alt="MIT-Lizenz für den Formnaro-Code"></a>
  <img src="https://img.shields.io/badge/Android-10%2B-56616C?style=flat-square" alt="Android 10 und neuer">
  <img src="https://img.shields.io/badge/Modellieren-offline-56616C?style=flat-square" alt="Offline modellieren">
</p>

<p align="center">
  <a href="https://formnaro.de/">Website</a> ·
  <a href="https://github.com/andyy909/Formnaro-Android/releases/tag/v0.5.0-r13">Release-Hinweise</a> ·
  <a href="BUILD.md">Build-Anleitung</a> ·
  <a href="README.md">English</a>
</p>

![Farbiger Präzisionsschraubstock auf der Formnaro-Arbeitsfläche für Android](assets/tablet-vise.png)

*Aus FNPACK importierter und ausgewählter Präzisionsschraubstock beim Test auf dem Galaxy Tab S7+.*

## Download und Installation

| Ausgabe | Dateien |
| --- | --- |
| **0.5.0-r13** · Android 10+ | [APK](https://github.com/andyy909/Formnaro-Android/releases/download/v0.5.0-r13/Formnaro-CAD-0.5.0-r13-Stabil.apk) · [SHA-256-Prüfsummen](https://github.com/andyy909/Formnaro-Android/releases/download/v0.5.0-r13/SHA256SUMS.txt) · [Alle Release-Dateien](https://github.com/andyy909/Formnaro-Android/releases/tag/v0.5.0-r13) |

Vorausgesetzt sind Android System WebView ab Chromium 113 und ein Gerät mit WebGL 2. Öffne die APK aus deinen Downloads und erlaube der verwendeten App bei Bedarf die Installation aus dieser Quelle. Installiere das Update über die vorhandene GitHub-Version 0.4.0. Exportiere wichtige Projekte vorher. Wenn Android eine abweichende Signatur oder eine neuere installierte Version meldet, behalte die bestehende App mit ihren lokalen Projekten.

## Was du auf dem Tablet machen kannst

| Bereich | Funktionen |
| --- | --- |
| **Hauptansicht** | Teile per Touch oder Stift markieren, alle sichtbaren Teile auswählen, Baugruppenbaum und Gelenke einblenden und gekoppelte Gelenke bewegen. |
| **CAD-Arbeitsbereich** | Auf einer Körperfläche skizzieren, Maße eingeben und parametrische Merkmale erzeugen. Verdeckte Kanten als gestrichelte Zeichenhilfe einblenden. |
| **Technische Zeichnungen** | Verdeckte Kanten ein- oder ausblenden und die Einstellung beim SVG-Export übernehmen. |
| **Projekt- und Dateiaustausch** | OCAD öffnen und speichern, STEP importieren und exportieren und unterstützte FNPACK-Projekte öffnen. STEP-Baugruppen behalten ihre Struktur und Teilnamen. Teilfarben aus STEP und FNPACK erscheinen in der Vorschau und in der Hauptansicht. |
| **Skizzenblock** | Mit dem S Pen freihändig zeichnen und Seiten als Notizen an ein gekoppeltes Windows-Projekt senden. |

| Bemaßte CAD-Skizze | Freihand-Skizzenblock |
| :---: | :---: |
| [![Skizze einer Montageplatte mit vier Bohrungen und editierbaren Maßen](assets/cad-sketch.webp)](assets/cad-sketch.webp) | [![Skizzenblock mit Freihandstrichen und Stiftwerkzeugen](assets/sketchbook.webp)](assets/sketchbook.webp) |

## Mit Formnaro unter Windows arbeiten

Modellieren und Skizzieren laufen lokal. Für die Kopplung müssen beide Geräte im selben Netz sein. Erstelle unter Windows über **Projekte → Tablet verbinden** eine Einladung. Öffne auf dem Tablet **CAD-Projekt → Mit PC verbinden** und scanne den QR-Code oder gib den Kopplungscode ein.

Die [Dokumentation zu 0.4.0](https://github.com/andyy909/Formnaro-Android/tree/v0.4.0#verified-compatibility) beschreibt die frühere Windows-Kompatibilitätsprüfung. Für 0.5.0-r13 wurden Kaltstarts und Projekterhalt auf einem Galaxy Tab S7+ sowie Start, OCAD-Import und Zeichnungsberechnung im Emulator mit WebView 113 geprüft. Der OCAD-Export ist auf 50 MiB begrenzt.

## Quellcode und Rückmeldungen

[Build-Anleitung](BUILD.md) · [Anwendungs- und CAD-Kernquellen, Drittanbieterhinweise und Lizenzen](https://github.com/andyy909/Formnaro-Android/releases/tag/v0.5.0-r13) · [Fehler melden](https://github.com/andyy909/Formnaro-Android/issues/new)

Nenne beim Melden die App-Version, das Gerät, die Android-Version und die Schritte zum Nachstellen. Bei Problemen mit der Kopplung hilft auch die Windows-Version.

<sub>Das App-Symbol basiert auf dem von Google veröffentlichten Android-Roboter unter <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>. <a href="https://developer.android.com/distribute/marketing-tools/brand-guidelines#android-robot">Namensnennung</a>.</sub>
