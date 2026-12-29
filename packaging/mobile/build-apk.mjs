import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildRuntime } from './build-runtime.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const packaging = path.resolve(here, '..');
const appRoot = path.resolve(packaging, '..');
const buildRoot = process.env.SHIXI_BUILD_ROOT || path.join(os.homedir(), 'shixi-build');
const sdk = path.join(buildRoot, 'android-sdk');
const gradleHome = path.join(buildRoot, 'gradle-home');
const gradle = path.join(buildRoot, 'gradle-8.14.3', 'bin', 'gradle.bat');
const stage = path.join(buildRoot, 'android-build');
const source = path.join(packaging, 'android');
const releaseRoot = path.join(appRoot, 'release', '0.4.1');
const artifactName = 'ShixiCodex-0.4.1-android-release.apk';
const credentialsPath = process.env.SHIXI_SIGNING_CREDENTIALS || path.join(os.homedir(), '.shixi-signing', 'credentials.json');

function mustRun(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write((result.stdout || '') + '\n' + (result.stderr || '') + '\n');
    throw new Error(`${path.basename(command)} exited with ${result.status}`);
  }
  return result;
}

async function main() {
  if (!fs.existsSync(credentialsPath)) throw new Error('Missing private release signing credentials: ' + credentialsPath);
  if (!fs.existsSync(gradle)) throw new Error('Gradle 8.14.3 not found: ' + gradle);
  if (!fs.existsSync(path.join(sdk, 'platforms', 'android-36', 'android.jar'))) throw new Error('Android SDK platform 36 not found: ' + sdk);
  await buildRuntime();
  mustRun(process.execPath, [path.join(packaging, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor'), 'sync', 'android'], { cwd: packaging });
  // Android Gradle Plugin on Windows rejects non-ASCII project paths. Build in an ASCII-only mirror.
  fs.mkdirSync(stage, { recursive: true });
  const copied = spawnSync('robocopy.exe', [source, stage, '/MIR', '/XD', 'build', '.gradle', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'], { encoding: 'utf8' });
  if (copied.error) throw copied.error;
  if (copied.status >= 8) throw new Error('Could not stage Android project: robocopy exit ' + copied.status);
  const nodeModulesLink = path.join(buildRoot, 'node_modules');
  if (!fs.existsSync(nodeModulesLink)) fs.symlinkSync(path.join(packaging, 'node_modules'), nodeModulesLink, 'junction');
  const credentials = JSON.parse(fs.readFileSync(credentialsPath, 'utf8').replace(/^\uFEFF/, ''));
  const javaHome = process.env.SHIXI_JDK_HOME || 'D:\\tools\\jdk-21.0.13.0.2+1';
  const env = {
    ...process.env,
    JAVA_HOME: javaHome,
    ANDROID_HOME: sdk,
    ANDROID_SDK_ROOT: sdk,
    GRADLE_USER_HOME: gradleHome,
    PATH: `${path.join(javaHome, 'bin')};${path.join(sdk, 'platform-tools')};${process.env.PATH || ''}`,
    SHIXI_KEYSTORE_PATH: credentials.storeFile,
    SHIXI_KEYSTORE_PASSWORD: credentials.password,
    SHIXI_KEY_ALIAS: credentials.alias,
    SHIXI_KEY_PASSWORD: credentials.password,
  };
  const result = spawnSync(gradle, ['assembleRelease', '--no-daemon', '--console=plain'], { cwd: stage, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: true });
  const logPath = path.join(buildRoot, 'gradle-build.log');
  fs.writeFileSync(logPath, (result.stdout || '') + '\n' + (result.stderr || ''), 'utf8');
  if (result.error) throw result.error;
  process.stdout.write((result.stdout || '').split(/\r?\n/).slice(-24).join('\n') + '\n');
  process.stderr.write(result.stderr || '');
  if (result.status !== 0) throw new Error(`Gradle assembleRelease failed (${result.status}). See ${logPath}`);
  const builtApk = path.join(stage, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
  if (!fs.existsSync(builtApk)) throw new Error('Signed release APK was not produced: ' + builtApk);
  fs.mkdirSync(releaseRoot, { recursive: true });
  const finalApk = path.join(releaseRoot, artifactName);
  fs.copyFileSync(builtApk, finalApk);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(finalApk)).digest('hex');
  console.log(`Android APK: ${finalApk}\nSHA-256 ${digest}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
