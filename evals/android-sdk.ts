import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import process from 'node:process';

/**
 * Finds the Android SDK: `ANDROID_HOME`, then `ANDROID_SDK_ROOT`, then the
 * default directory of Android Studio on each platform.
 */
export async function findAndroidSdk(): Promise<string | undefined> {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA === undefined
      ? undefined
      : path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
    path.join(homedir(), 'Library', 'Android', 'sdk'),
    path.join(homedir(), 'Android', 'Sdk'),
  ];
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate !== '') {
      if ((await stat(candidate).catch(() => null))?.isDirectory() ?? false) {
        return candidate;
      }
    }
  }
  return undefined;
}

/** Copies the environment of this process, with `ANDROID_HOME` set when an SDK is found. */
export async function environmentWithAndroidSdk(): Promise<Record<string, string>> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[name] = value;
    }
  }
  const androidSdk = await findAndroidSdk();
  if (androidSdk !== undefined) {
    env.ANDROID_HOME = androidSdk;
  }
  return env;
}
