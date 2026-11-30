# Android test coverage

Run the automated package from the repository root after installing the root
and Mini dependencies described in [BUILD.md](../BUILD.md).

```powershell
npm --prefix mini run test:android:coverage
```

The command runs the Mini Node tests, touch tests, the real OCCT worker tests
and the Chromium renderer checks. Chromium uses a hidden Electron window with
a temporary profile. The sketch tests exercise the application dialog and
actual CAD worker. File and pairing bridges are supplied by the test harness.

## Coverage by feature

| Feature | Automated coverage | Open device or integration cases |
| --- | --- | --- |
| SVG and ASCII DXF sketch import | Physical scale, transforms, arcs, holes, DXF unit choice, blocks, malformed input, cancel and unchanged draft | Release APK picker across providers, large CAD-exported files, and reopening imported edits on Android |
| OCAD sketch import and 3D transfer | Attached and native sketches, formulas, transforms, geometry validation, dialog-to-worker handoff and named solid | Signed APK transfer into the real workplane, save, cold restart and reopen on Android |
| PDF and photo templates | Calibration and point picking logic, overlay from a rendered image, restore through IndexedDB, cancel and preserving the previous template | Native PDF page picker, correct page and cancel, calibrated distance after process restart, corrupt or locked PDFs, byte/page caps, Android provider MIME |
| FMINI, OCAD and FNPACK | Older project round trips, source and placement preservation, Undo/Redo, integrity checks, interrupted writes and unchanged active state | Large file provider lifecycle, Android autosave under process kill, background/resume and release-to-release data preservation |
| Native CAD and STEP | Actual OCCT with edit, preview/apply/discard, Boolean, drilling, chamfer, STEP geometry and hierarchy round trips, native face selection | End-to-end picker/export on Android, large assemblies with several parts and visible colors, memory and time limits |
| Assembly motion and drawing | Preserved bindings and model tree, rejected incomplete chains, motion evaluation, projected/associative drawing geometry and SVG guard | Device playback and controls, mixed part and mesh placement, visible/hidden-edge export on Android and representative assemblies |
| STL, meshes and local library | Geometry conversion, repair, transforms, part selection, saved metadata and desktop file logic | Supported Android providers, empty/read-only destination, selected-only export, library import across restart and storage failures |
| Touch, mouse and S Pen | Gesture math, dimensions, sketch history and placement | Real stylus and palm rejection, mouse and keyboard, screen rotation, touch target size and split screen |
| PC pairing and shared chat | Reconnect UI, draft preservation, same request ID on retry, late responses and cancel with deterministic bridge replies | Real Windows counterpart, endpoint and pin change, pairing revoke, Wi-Fi loss during an operation, retry without duplicate apply or message, no impact on local editing |
| APK upgrade | APK signature validation, package identity, rising version code and same signer gate | Direct install over the public APK with project, settings and library data preserved, newest release cold start and minimum WebView |

DXF with separate closed outlines is checked at extrusion validation. The sketch
format has one outer outline and rejects the invalid hole before forming a
solid. Earlier feedback in the importer is open.

## APK preflight

Run the comparison against the actual public predecessor and candidate.

```powershell
npm --prefix mini run check:android-upgrade -- "path/to/public.apk" "path/to/candidate.apk"
```

This command uses Android SDK Build-Tools and Java. Exit code 1 means that the
package, version code or signing certificate blocks the same-signer upgrade.
Exit code 2 means that verification could not complete. A signer-rotation
release needs separate validation of its certificate lineage and supported
Android versions.

## Device acceptance sequence

Use an isolated emulator with test projects before using a physical tablet.
Keep a single APK identity through the device checks and record its SHA-256,
version code, signer, Android version and WebView version with the observations.

1. Install the public predecessor. Save a small project, a library item and a
   setting. Install the candidate over it and reopen all three without
   uninstalling the predecessor.
2. Go offline. Import an 80 × 40 mm SVG with two 10 mm holes, a DXF with declared
   units, a DXF with no units and an OCAD sketch. Cancel a file picker and reject
   a malformed file while a sketch is open. Confirm the prior sketch remains.
3. Open a two-page PDF with visually different pages. Cancel the first page
   selector and confirm the existing template survives. Reopen it, choose
   page 2 and calibrate a known 50 mm reference. Reopen the sketch after a
   process restart and measure that reference again. Check rejection of an
   unreadable and over-limit PDF with a sketch already open.
4. Transfer a closed sketch into the main workplane. Verify its dimensions,
   holes and name. Save, close and reopen. Undo and redo an edit. Check the
   drawing and native SVG export with hidden edges toggled.
5. Import a nested STEP assembly and a FNPACK with a coupled joint. Confirm
   names, hierarchy and motion and reopen the exported project. Export just
   the selected visible mesh to STL and independently read the resulting file.
6. On the S7+, repeat the most important sketch and file operations using the
   S Pen and palm contact, then use mouse and keyboard where available. Check
   split screen and resume. Pair with a test Windows session, then repeat after
   Wi-Fi loss and after revoking pairing.

The historical debug smoke commands in [ANDROID.md](ANDROID.md) provide
additional Android bridge and workflow checks on an isolated debug app.
