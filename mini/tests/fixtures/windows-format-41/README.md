# Windows format 41 screw montage fixture

`B06-Montageblatt.ocad` is the unmodified synthetic STEP screw assembly
saved during the Windows B06 acceptance run on source `b875892`. Positions
1, 1 and 2 are attached to three distinct placements. The matching
`.fnpack` was written by the Windows backend on that source from the same
OCAD. The test also derives a stale variant by removing one placed screw
and retaining its drawing data.

Run `node --test mini/tests/tablet-cad-windows-roundtrip.test.mjs` from the
checkout root or `npm test` from `mini/`.
