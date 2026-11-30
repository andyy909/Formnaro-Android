import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareApks, parseManifest, parseSigner } from '../scripts/android-apk-upgrade-check.mjs';

const apkPackage = 'de.formnaro.cad.tabletpilot';
const oldCertificate = 'a'.repeat(64);
const newCertificate = 'b'.repeat(64);

function manifest(code, major = '') {
  return [
    'N: android=http://schemas.android.com/apk/res/android',
    '  E: manifest (line=2)',
    `    A: android:versionCode(0x0101021b)=(type 0x10)${code}`,
    major,
    '    A: android:versionName(0x0101021c)="0.6.0" (Raw: "0.6.0")',
    `    A: package="${apkPackage}" (Raw: "${apkPackage}")`,
    '    E: application (line=7)',
    '      A: android:versionCodeMajor(0x01010576)=(type 0x10)0xff',
  ].join('\n');
}

function signature(digest, label = 'Signer #1', count = 1) {
  return [
    'Verifies',
    'Verified using v3 scheme (APK Signature Scheme v3): true',
    'Verified using v3.1 scheme (APK Signature Scheme v3.1): false',
    `Number of signers: ${count}`,
    `${label} certificate SHA-256 digest: ${digest}`,
  ].join('\r\n');
}

test('reads package metadata from the manifest root and ignores child attributes', () => {
  assert.deepEqual(parseManifest(manifest('0x42')), {
    packageId: apkPackage,
    versionCode: 66n,
    versionName: '0.6.0',
  });
});

test('reads the full Android long version code without rounding', () => {
  const major = '    A: android:versionCodeMajor(0x01010576)=(type 0x10)0x7fffffff';
  assert.equal(parseManifest(manifest('0x42', major)).versionCode, (0x7fffffffn << 32n) + 66n);
});

test('rejects missing or malformed manifest metadata', () => {
  assert.throws(() => parseManifest(''), /root element/);
  assert.throws(() => parseManifest(manifest('0xffffffff')), /Invalid manifest attribute/);
  assert.throws(() => parseManifest(manifest('0x42').replaceAll(apkPackage, '')), /package ID/);
});

test('accepts the verified signer formats from Android Build Tools 36 and 37', () => {
  assert.equal(parseSigner(signature(oldCertificate.toUpperCase())), oldCertificate);
  assert.equal(parseSigner(signature(oldCertificate, 'V3.0 Signer:')), oldCertificate);
});

test('rejects absent certificates, several signers and rotation schemes', () => {
  assert.throws(() => parseSigner(signature('missing')), /exactly one/);
  assert.throws(() => parseSigner(signature(oldCertificate, 'Signer #1', 2)), /exactly one/);
  const anotherSigner = `\r\nV3.0 Signer: certificate SHA-256 digest: ${newCertificate}`;
  assert.throws(() => parseSigner(signature(oldCertificate) + anotherSigner), /exactly one/);
  assert.throws(() => parseSigner(signature(oldCertificate).replace('): false', '): true')), /rotation/);
});

const published = { packageId: apkPackage, versionCode: 63n, certificate: oldCertificate };
const candidate = { ...published, versionCode: 66n };

test('passes when package and certificate are unchanged and the version increases', () => {
  assert.deepEqual(compareApks(published, candidate), []);
});

test('blocks a higher version signed with a different certificate', () => {
  assert.match(compareApks(published, { ...candidate, certificate: newCertificate })[0], /Signing certificates differ/);
});

test('blocks package changes and equal or decreasing version codes', () => {
  assert.match(compareApks(published, { ...candidate, packageId: 'org.example.app' })[0], /Package IDs differ/);
  for (const versionCode of [62n, 63n]) {
    assert.match(compareApks(published, { ...candidate, versionCode })[0], /version code must increase/);
  }
});

test('exposes help and returns a distinct status for incorrect usage', () => {
  const script = fileURLToPath(new URL('../scripts/android-apk-upgrade-check.mjs', import.meta.url));
  const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
  const missingArgs = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /<public.apk> <candidate.apk>/);
  assert.equal(missingArgs.status, 2);
  assert.match(missingArgs.stderr, /Usage:/);
});
