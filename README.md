<p align="center">
  <a href="https://formnaro.de/en/">
    <img src="assets/banner-en-dark.svg" alt="Formnaro CAD for Android – CAD that fits your tablet. Sketch with a pen, model parts and operate joints." width="100%">
  </a>
</p>

<p align="center">
  <a href="https://github.com/andyy909/Formnaro-Android/releases/download/v0.12.4/Formnaro-CAD-0.12.4-GitHub.apk"><img src="https://img.shields.io/badge/Download_Android_APK-0.12.4-C8892B?style=for-the-badge&logo=android&logoColor=white&labelColor=1D2329" alt="Download Formnaro CAD 0.12.4 for Android"></a>
  <a href="https://github.com/andyy909/Formnaro-cad"><img src="https://img.shields.io/badge/Formnaro_for-Windows-2F5D8C?style=for-the-badge&logo=windows&logoColor=white&labelColor=1D2329" alt="Formnaro for Windows"></a>
</p>

<p align="center">
  <a href="LICENSE.txt"><img src="https://img.shields.io/badge/licence-MIT-56616C?style=flat-square" alt="MIT licence for Formnaro code"></a>
  <img src="https://img.shields.io/badge/Android-10%2B-56616C?style=flat-square" alt="Android 10 and later">
  <img src="https://img.shields.io/badge/account-not_needed-56616C?style=flat-square" alt="No account needed">
  <img src="https://img.shields.io/badge/modelling-offline-56616C?style=flat-square" alt="Offline modelling">
</p>

<p align="center">
  <a href="https://formnaro.de/en/"><b>Website</b></a> ·
  <a href="#download">Download</a> ·
  <a href="#from-pc-to-tablet-and-back">Tablet and PC</a> ·
  <a href="#what-you-can-do-on-the-tablet">Features</a> ·
  <a href="https://github.com/andyy909/Formnaro-Android/releases/tag/v0.12.4">Release notes</a> ·
  <a href="BUILD.md">Build from source</a> ·
  <a href="README.de.md">Deutsch</a>
</p>

<p align="center">
  <a href="assets/vise-tablet-stylus.webp"><img src="assets/vise-tablet-stylus.webp" alt="Colour-coded precision vise in the full Formnaro interface, framed by a tablet with a stylus" width="900"></a>
</p>

<p align="center"><sub>Detailed precision vise imported from FNPACK, shown in the Formnaro Android interface within a tablet mockup.</sub></p>

---

## Download

Formnaro CAD is installed directly from the **APK**. No account is needed, and you don't need an internet connection to model.

| Build | Highlights | Download |
| --- | --- | --- |
| **0.12.4** · current | Raise selected photo regions, external MarkerCam, technical drawings and two examples | **[APK](https://github.com/andyy909/Formnaro-Android/releases/download/v0.12.4/Formnaro-CAD-0.12.4-GitHub.apk)** (≈ 36 MB) · [Release notes](https://github.com/andyy909/Formnaro-Android/releases/tag/v0.12.4) · [SHA-256](https://github.com/andyy909/Formnaro-Android/releases/download/v0.12.4/SHA256SUMS.txt) |
| **0.6.0-r2** · previous signing key | Editable SVG, ASCII DXF and OCAD sketches, calibrated PDF template, 3D transfer | **[APK](https://github.com/andyy909/Formnaro-Android/releases/download/v0.6.0-r2/Formnaro-CAD-0.6.0-r2.apk)** (≈ 19 MB) · [Release notes](https://github.com/andyy909/Formnaro-Android/releases/tag/v0.6.0-r2) · [SHA-256](https://github.com/andyy909/Formnaro-Android/releases/download/v0.6.0-r2/SHA256SUMS.txt) |
| **0.6.0-r4** · archive | First release using the current signing key | [Release notes](https://github.com/andyy909/Formnaro-Android/releases/tag/v0.6.0-r4) |

**Android updates:** You can install 0.12.4 over the GitHub 0.6.0-r4 APK. Installations using the older 0.6.0-r2 signing key require a separate migration before switching keys. If Android reports a signing conflict, keep the installed app and its local projects. The signed GitHub APK (build 98) uses the same app signing key as the verified Play installation. Future Google Play updates require build 99 or later to be available for your device. Back up important projects as .fmini before switching.

<details>
<summary><b>Source archives</b></summary>

| Version | App | CAD kernel | Notices |
| --- | --- | --- | --- |
| **0.12.4** | [App sources](https://github.com/andyy909/Formnaro-Android/releases/download/v0.12.4/Formnaro-CAD-0.12.4-App-Quellen.zip) | [Kernel sources](https://github.com/andyy909/Formnaro-Android/releases/download/v0.12.4/Formnaro-CAD-0.12.4-Kernel-Quellen.zip) | [Third-party notices](https://github.com/andyy909/Formnaro-Android/releases/download/v0.12.4/Formnaro-CAD-0.12.4-Drittanbieterhinweise.zip) · [Licences and sources](https://github.com/andyy909/Formnaro-Android/releases/download/v0.12.4/Formnaro-CAD-0.12.4-Lizenzen-und-Quellen.md) |
| **0.6.0-r2** | [App sources](https://github.com/andyy909/Formnaro-Android/releases/download/v0.6.0-r2/Formnaro-CAD-0.6.0-r2-App-Quellen.zip) | [Kernel sources](https://github.com/andyy909/Formnaro-Android/releases/download/v0.6.0-r2/Formnaro-CAD-0.6.0-r2-Kernel-Quellen.zip) | [Third-party notices](https://github.com/andyy909/Formnaro-Android/releases/download/v0.6.0-r2/Formnaro-CAD-0.6.0-r2-Drittanbieterhinweise.zip) · [Licences and sources](https://github.com/andyy909/Formnaro-Android/releases/download/v0.6.0-r2/Formnaro-CAD-0.6.0-r2-Lizenzen-und-Quellen.md) |

</details>

## From PC to tablet and back

Click a face on the PC, draw on it with the pen, send it back: the through-hole appears in the 3D model. Both devices work together over your **local network**.

[![A face of the vise opens on the tablet, a 16 mm hole is drawn with the pen and appears in the model on the PC](assets/tablet-to-pc-en.gif)](https://formnaro.de/en/#tablet)

**The whole recording as a video** (0:42, no sound):

https://github.com/user-attachments/assets/9e74efeb-8ca4-4f93-b8fa-9ebb66206cb2

[More tablet videos on formnaro.de](https://formnaro.de/en/#tablet) · [Formnaro for Windows](https://github.com/andyy909/Formnaro-cad)

<sub>Recorded with a Galaxy Tab S7+ and a development build, paired with Formnaro 0.150.0 on Windows. The pen and contact markers were added in editing; the calculation is shown at 10× speed.</sub>

**Pair your devices**

1. Put both devices on the same network.
2. On Windows, create an invitation under **Projects → Connect tablet**.
3. On Android, open **CAD Project → Connect to PC** and scan the QR code or enter the pairing code.

## A look inside

| **Face sketch** · drawing with the pen | **CAD editor** · rounding an edge |
| :---: | :---: |
| [![Sketch on a part face with a dimensioned circle and a pen](assets/face-sketch-gallery.webp)](assets/face-sketch-gallery.webp) | [![CAD project with the preview of a rounded edge and measured dimensions](assets/tablet-cad-gallery.webp)](assets/tablet-cad-gallery.webp) |
| **2D sketch** · gear with keyway and lightening slots | **Sketchbook** · freehand perspective drawing |
| [![2D sketch of an 18-tooth gear with keyway, slots, bolt circle and dashed construction circles](assets/gear-sketch-gallery.webp)](assets/gear-sketch-gallery.webp) | [![Sketchbook with a freehand perspective drawing of a part](assets/sketchbook-gallery.webp)](assets/sketchbook-gallery.webp) |

<sub>Actual app recordings from different development stages, with the German interface; pen overlay in the face sketch. The gear is a prepared sketch, opened in the 0.5.0-r13 interface in a desktop browser. Click to enlarge.</sub>

## What you can do on the tablet

| | |
| --- | --- |
| **Arrange parts** | Select parts by touch or pen, select all visible parts at once, show or hide the assembly tree |
| **Operate joints** | Show the joints panel and operate linked joints on the workplane |
| **Design parts** | Sketch on a solid face, enter dimensions and create parametric features, with dashed hidden edges as guides |
| **Create drawings** | Show or hide hidden edges; SVG exports use the current setting |
| **Exchange models** | Open and save OCAD, import and export STEP, import supported FNPACK projects |
| **Keep assemblies intact** | STEP assemblies retain hierarchy and part names; imported STEP and FNPACK part colours appear in the preview and on the workplane |
| **Take notes** | Draw and annotate with the S Pen, then share pages with a paired Windows project |

## Good to know

| | |
| --- | --- |
| **Current GitHub version** | 0.12.4 (version code 98) |
| **Requirements** | Android 10+, Android System WebView based on Chromium 113 or later, WebGL 2 |
| **Internet** | Not needed for modelling; pairing uses your local network |
| **Price** | Free; Formnaro's own code is MIT-licensed |
| **Limit** | OCAD export up to 50 MiB |
| **Checked on Galaxy Tab S7+** | S Pen slot recognition, dimension display, and saving and reopening an OCAD sketch in the test build. The GitHub APK uses the same web assets. |

The [0.4.0 compatibility notes](https://github.com/andyy909/Formnaro-Android/tree/v0.4.0#verified-compatibility) document the earlier end-to-end pairing tests with Windows.

## Quick start

1. Download the [0.12.4 APK](https://github.com/andyy909/Formnaro-Android/releases/download/v0.12.4/Formnaro-CAD-0.12.4-GitHub.apk) on your tablet.
2. Open it from your downloads. If Android prompts you, allow installation from the app opening the file.
3. Start Formnaro CAD and place a shape, or open a project.

**Direct update to 0.6.0-r2:** If you use Pilot 32, 0.4.0 or 0.5.0-r13, export important projects first, then install r2 over the existing app.

> [!IMPORTANT]
> If Android reports a signing conflict or an installed newer version, keep the existing app and its local projects.

## Contributing, source code and licence

Found a bug or have an idea? Open an [issue](https://github.com/andyy909/Formnaro-Android/issues/new) and include the app and Android versions, device model and steps to reproduce. For pairing, add the Windows version.

The [build instructions](BUILD.md) explain how to build the app from source. Formnaro's own code is licensed under **[MIT](LICENSE.txt)**. Third-party components keep their own licences, which are listed with the [release files](https://github.com/andyy909/Formnaro-Android/releases/tag/v0.12.4).

<sub>The app icon adapts the Android robot artwork created and shared by Google under <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>. <a href="https://developer.android.com/distribute/marketing-tools/brand-guidelines#android-robot">Artwork attribution</a>.</sub>

<p align="center"><sub><a href="https://formnaro.de/en/">formnaro.de</a> · Made for workshops, model making and 3D printing</sub></p>
