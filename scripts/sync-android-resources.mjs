import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const source = new URL("../src-tauri/icons/android/", import.meta.url);
const destination = new URL("../src-tauri/gen/android/app/src/main/res/", import.meta.url);
const configPath = new URL("../src-tauri/tauri.conf.json", import.meta.url);
const { productName } = JSON.parse(readFileSync(configPath, "utf8"));
const appLabel = (productName || "AgenKu").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

cpSync(source, destination, { recursive: true });

const stringsPath = new URL("values/strings.xml", destination);
const strings = readFileSync(stringsPath, "utf8");
const replaceLabels = (xml, label) =>
  xml.replace(
    /(<string name="(?:app_name|main_activity_title)">)[^<]*(<\/string>)/g,
    (_match, openingTag, closingTag) => `${openingTag}"${label}"${closingTag}`,
  );

const defaultStrings = replaceLabels(strings, appLabel);
if (defaultStrings !== strings) {
  writeFileSync(stringsPath, defaultStrings);
}

// Keep the app name identical in every locale, including Indonesian
// (legacy "in" resource qualifier) and Chinese.
for (const qualifier of ["values-in", "values-id", "values-zh"]) {
  const dir = new URL(`${qualifier}/`, destination);
  mkdirSync(dir, { recursive: true });
  writeFileSync(new URL("strings.xml", dir), replaceLabels(strings, appLabel));
}

// The generated Tauri app manifest enables cleartext traffic, which
// conflicts with the account-session plugin manifest (cleartext off,
// backup off) and fails manifest merging. Force the hardened values
// in the generated manifest so the plugin values win.
const generatedManifest = new URL("../src-tauri/gen/android/app/src/main/AndroidManifest.xml", import.meta.url);
if (existsSync(generatedManifest)) {
  const manifest = readFileSync(generatedManifest, "utf8");
  const hardened = manifest
    .replaceAll('android:usesCleartextTraffic="true"', 'android:usesCleartextTraffic="false"')
    .replaceAll('android:allowBackup="true"', 'android:allowBackup="false"');
  if (hardened !== manifest) {
    writeFileSync(generatedManifest, hardened);
  }
}
