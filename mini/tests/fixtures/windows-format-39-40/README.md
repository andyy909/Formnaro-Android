# Windows drawing round-trip fixtures

These are the unchanged synthetic project pairs from the Windows acceptance
evidence in `Belege/Folgepruefung-2026-11-25`.

- `focused-parts.*` comes from B05. Format 39 stores the saved drawing parts list.
- `Montage-und-Explosion.*` comes from B07. Format 40 stores assembly and exploded
  drawing views of the same two parts.

Run `node --test mini/tests/tablet-cad-windows-roundtrip.test.mjs` from the
checkout root, or `npm test` from `mini/`.
