import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const usage = 'Usage: node mini/scripts/android-apk-upgrade-check.mjs <public.apk> <candidate.apk>';

export function parseManifest(output) {
  const lines = output.split(/\r?\n/);
  const root = lines.findIndex(line => /^\s*E: manifest(?:\s|$)/.test(line));
  if (root < 0) throw new Error('AndroidManifest.xml root element missing');

  const attributes = [];
  for (const line of lines.slice(root + 1)) {
    if (/^\s*E:/.test(line)) break;
    attributes.push(line.trim());
  }

  const manifestString = (attribute) => {
    const line = attributes.find(line => line.startsWith(attribute));
    return line?.match(/="([^"]*)"/)?.[1];
  };
  const manifestInteger = (attribute, defaultValue) => {
    const line = attributes.find(line => line.startsWith(attribute));
    if (!line && defaultValue !== undefined) return defaultValue;
    const value = line?.match(/=\(type 0x1[01]\)(0x[\da-f]+)$/i)?.[1];
    if (!value || BigInt(value) > 0x7fffffffn) throw new Error(`Invalid manifest attribute: ${attribute}`);
    return BigInt(value);
  };

  const packageId = manifestString('A: package=');
  if (!packageId || !/^[a-z][\w]*(?:\.[a-z][\w]*)+$/i.test(packageId)) {
    throw new Error('Invalid APK package ID');
  }
  const versionCode = manifestInteger('A: android:versionCode(');
  const versionCodeMajor = manifestInteger('A: android:versionCodeMajor(', 0n);
  const longVersionCode = (versionCodeMajor << 32n) + versionCode;
  if (longVersionCode === 0n) throw new Error('APK version code must be positive');
  return {
    packageId,
    versionName: manifestString('A: android:versionName('),
    versionCode: longVersionCode,
  };
}

export function parseSigner(output) {
  // apksigner 36 labels the certificate "Signer #1", while 37 can use "V3.0 Signer".
  if (/^Verified using v3\.[1-9]\d* scheme .*: true\s*$/m.test(output)) {
    throw new Error('APK signature rotation schemes are outside the same-certificate check');
  }
  const certs = [...output.matchAll(/^(?:Signer #\d+|V\d+(?:\.\d+)? Signer):? certificate SHA-256 digest: ([\da-f]{64})\s*$/gim)];
  if (!/^Number of signers: 1\s*$/m.test(output) || certs.length !== 1) {
    throw new Error('Expected exactly one verified signing certificate');
  }
  return certs[0][1].toLowerCase();
}

export function compareApks(published, candidate) {
  const problems = [];
  if (candidate.packageId !== published.packageId) problems.push('Package IDs differ.');
  if (candidate.versionCode <= published.versionCode) problems.push('Candidate version code must increase.');
  if (candidate.certificate !== published.certificate) {
    problems.push('Signing certificates differ. This check requires the same certificate and does not assess rotation lineage.');
  }
  return problems;
}

function findBuildTools() {
  const sdkPaths = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
  ].filter(Boolean);
  const aaptName = process.platform === 'win32' ? 'aapt.exe' : 'aapt';
  for (const sdk of sdkPaths) {
    const base = path.join(sdk, 'build-tools');
    if (!existsSync(base)) continue;
    const versions = readdirSync(base)
      .filter(version => /^\d+\.\d+\.\d+$/.test(version))
      .sort((left, right) => right.localeCompare(left, 'en', { numeric: true }));
    for (const version of versions) {
      const aapt = path.join(base, version, aaptName);
      const signerJar = path.join(base, version, 'lib', 'apksigner.jar');
      if (existsSync(aapt) && existsSync(signerJar)) return { aapt, signerJar };
    }
  }
  throw new Error('Set ANDROID_HOME to an SDK with Android Build Tools (aapt and apksigner).');
}

function run(command, args, label) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`${label} failed: ${result.stderr.trim() || result.stdout.trim() || result.status || result.signal}`);
  }
  return result.stdout;
}

function readApk(filename, { aapt, signerJar }) {
  const apk = path.resolve(filename);
  if (!statSync(apk, { throwIfNoEntry: false })?.isFile()) throw new Error(`APK file missing: ${apk}`);
  const javaName = process.platform === 'win32' ? 'java.exe' : 'java';
  const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', javaName) : javaName;
  try {
    const certificate = parseSigner(run(java, [
      '-jar', signerJar, 'verify', '--verbose', '--print-certs', apk,
    ], 'apksigner verify'));
    const manifest = parseManifest(run(aapt, ['dump', 'xmltree', apk, 'AndroidManifest.xml'], 'aapt dump xmltree'));
    return { ...manifest, certificate };
  } catch (error) {
    throw new Error(`${apk}: ${error.message}`, { cause: error });
  }
}

function main(args) {
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
    console.log(usage);
    console.log('Checks two signed APKs offline for equal package IDs, increasing version code and one identical signing certificate.');
    return 0;
  }
  if (args.length !== 2) throw new Error(usage);

  const tools = findBuildTools();
  const published = readApk(args[0], tools);
  const candidate = readApk(args[1], tools);
  for (const [label, apk] of [['Public', published], ['Candidate', candidate]]) {
    const name = apk.versionName ? ` versionName=${JSON.stringify(apk.versionName)}` : '';
    console.log(`${label}: ${apk.packageId} versionCode=${apk.versionCode}${name} signerSHA256=${apk.certificate}`);
  }
  const problems = compareApks(published, candidate);
  if (problems.length) {
    for (const problem of problems) console.error(`BLOCKED: ${problem}`);
    return 1;
  }
  console.log('PASS: package ID, version progression and signing certificate.');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    process.exitCode = 2;
  }
}
