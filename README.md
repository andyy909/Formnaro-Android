<p align="center"><img src="assets/formano-mini-icon.png" alt="Formnaro app icon" width="84"></p>

<h1 align="center">Formnaro CAD for Android</h1>

<p align="center">Sketch with a pen, model assemblies and create technical drawings on your tablet.</p>

<p align="center">
  <a href="https://github.com/andyy909/Formnaro-Android/releases/download/v0.5.0-r13/Formnaro-CAD-0.5.0-r13-Stabil.apk"><img src="https://img.shields.io/badge/Download_Android_APK-0.5.0--r13-2F5D8C?style=for-the-badge&amp;logo=android&amp;logoColor=white&amp;labelColor=1D2329" alt="Download Formnaro CAD 0.5.0-r13 for Android"></a>
  <a href="https://github.com/andyy909/Formnaro-cad"><img src="https://img.shields.io/badge/Formnaro_for-Windows-C8892B?style=for-the-badge&amp;logo=windows&amp;logoColor=white&amp;labelColor=1D2329" alt="Formnaro for Windows"></a>
</p>

<p align="center">
  <a href="LICENSE.txt"><img src="https://img.shields.io/badge/licence-MIT-56616C?style=flat-square" alt="MIT licence for Formnaro code"></a>
  <img src="https://img.shields.io/badge/Android-10%2B-56616C?style=flat-square" alt="Android 10 and later">
  <img src="https://img.shields.io/badge/modelling-offline-56616C?style=flat-square" alt="Offline modelling">
</p>

<p align="center">
  <a href="https://formnaro.de/en/">Website</a> ·
  <a href="https://github.com/andyy909/Formnaro-Android/releases/tag/v0.5.0-r13">Release notes</a> ·
  <a href="BUILD.md">Build from source</a> ·
  <a href="README.de.md">Deutsch</a>
</p>

![Colour-coded precision vise on the Formnaro Android workplane](assets/tablet-vise.png)

*Precision vise imported from FNPACK and selected on the Galaxy Tab S7+ during testing.*

## Download and install

| Release | Files |
| --- | --- |
| **0.5.0-r13** · Android 10+ | [APK](https://github.com/andyy909/Formnaro-Android/releases/download/v0.5.0-r13/Formnaro-CAD-0.5.0-r13-Stabil.apk) · [SHA-256 checksums](https://github.com/andyy909/Formnaro-Android/releases/download/v0.5.0-r13/SHA256SUMS.txt) · [All release files](https://github.com/andyy909/Formnaro-Android/releases/tag/v0.5.0-r13) |

Use Android System WebView based on Chromium 113 or later and a device with WebGL 2. Open the APK from your downloads and, if Android prompts you, allow installation from the app opening the file. To update the GitHub release 0.4.0, install the APK over the existing app. Export any important projects first. If Android reports a signing conflict or an installed newer version, keep the existing app and its local projects.

## What you can do on the tablet

| Workspace | Tools |
| --- | --- |
| **Workplane** | Use touch or a pen to select parts. Select all visible parts, toggle the assembly tree and joints panels, and operate linked joints. |
| **CAD editor** | Sketch on a solid face, add dimensions and create parametric features. Toggle dashed hidden edges as sketch guides. |
| **Technical drawings** | Toggle hidden edges and use the current setting in SVG exports. |
| **Project exchange** | Open and save OCAD, import and export STEP, and import supported FNPACK projects. STEP assemblies retain their hierarchy and part names. Imported STEP and FNPACK part colours are available in the preview and workplane. |
| **Sketchbook** | Draw and annotate pages with the S Pen, then share them with a paired Windows project. |

| Dimensioned CAD sketch | Freehand sketchbook |
| :---: | :---: |
| [![Mounting plate sketch with four holes and editable dimensions](assets/cad-sketch.webp)](assets/cad-sketch.webp) | [![Sketchbook with freehand strokes and pen controls](assets/sketchbook.webp)](assets/sketchbook.webp) |

## Work with Formnaro on Windows

Modelling and sketching run locally. For the companion features, put both devices on the same network. On Windows, create an invitation under **Projects → Connect tablet**. On Android, open **CAD Project → Connect to PC** and scan the QR code or enter the pairing code.

The [0.4.0 compatibility notes](https://github.com/andyy909/Formnaro-Android/tree/v0.4.0#verified-compatibility) document the earlier end-to-end pairing tests. For 0.5.0-r13, the release checks cover cold starts and project retention on a Galaxy Tab S7+, plus startup, OCAD import and drawing calculations in an emulator using WebView 113. OCAD export has a 50 MiB limit.

## Source code and feedback

[Build instructions](BUILD.md) · [App and CAD kernel source archives, dependency notices and licences](https://github.com/andyy909/Formnaro-Android/releases/tag/v0.5.0-r13) · [Report an issue](https://github.com/andyy909/Formnaro-Android/issues/new)

When reporting an issue, include the app and Android versions, device model and steps to reproduce. For pairing, include the Windows version.

<sub>The app icon adapts the Android robot artwork created and shared by Google under <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>. <a href="https://developer.android.com/distribute/marketing-tools/brand-guidelines#android-robot">Artwork attribution</a>.</sub>
