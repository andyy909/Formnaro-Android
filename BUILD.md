# Build Formnaro CAD for Android

The Android app lives in [mini/](mini/). It shares the CAD renderer and file formats under [src/](src/). Each release includes the exact application source snapshot and its build instructions.

## Requirements

- Node.js 22.16 or newer and npm
- JDK 17
- Android SDK Platform 36 and Android SDK Build-Tools
- Gradle 8.11.1 on Windows

Set `ANDROID_HOME` to the SDK directory. Set `FORMNARO_GRADLE` to the full path to `gradle.bat` if needed. The Windows helper can locate an existing Gradle 8.11.1 wrapper distribution in the user profile.

From the repository root:

```powershell
npm ci
Set-Location mini
npm ci
npm run test:android:coverage
npm run build:android
```

The helper builds a local development APK with `assembleDebug` in `mini/work/android-output/`. `FORMNARO_ANDROID_OUTPUT` can point to another directory. Use a development emulator for the locally signed build.

The [Android test coverage](mini/ANDROID-TESTS.md) lists the automated suites,
APK upgrade check and device acceptance cases.

## Release build

The Android wrapper uses `mini/dist-android/` as its asset directory. After generating those assets and configuring the SDK through the helper above, enter `mini/android` and run Gradle with `assembleRelease -PformnaroAgentChat=true` for the GitHub variant with shared Windows agent chat. The unsigned APK is generated under `app/build/outputs/apk/release/`. Keep release signing keys outside the checkout.

The [GitHub release](https://github.com/andyy909/Formnaro-Android/releases/latest) provides the signed APK, the exact application source snapshot, open-source CAD kernel inputs, notices and SHA-256 checksums.
