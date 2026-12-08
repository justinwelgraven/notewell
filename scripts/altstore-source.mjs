// Writes the AltStore "source" for the iPhone app (used by .github/workflows/ios.yml).
// AltStore checks this file for new versions; add it once in AltStore → Sources → +:
//   https://github.com/justinwelgraven/notewell/releases/download/ios/altstore.json
// Usage: node scripts/altstore-source.mjs <version> <ipa path> <out file>
import { statSync, writeFileSync } from "node:fs";

const [version, ipa, out] = process.argv.slice(2);
if (!version || !ipa || !out) {
  console.error("Usage: node scripts/altstore-source.mjs <version> <ipa> <out>");
  process.exit(1);
}
const base = "https://github.com/justinwelgraven/notewell/releases/download/ios";
const source = {
  name: "Notewell",
  identifier: "com.notewell.source",
  sourceURL: `${base}/altstore.json`,
  iconURL: "https://justinwelgraven.github.io/notewell/icons/icon-512.png",
  apps: [
    {
      name: "Notewell",
      bundleIdentifier: "com.notewell.desktop",
      developerName: "Justin Welgraven",
      subtitle: "Notes, synced with Dropbox",
      localizedDescription: "Notewell for iPhone: the same notes as on the PC and the Mac, synced through Dropbox.",
      iconURL: "https://justinwelgraven.github.io/notewell/icons/icon-512.png",
      tintColor: "0F8A86",
      category: "productivity",
      versions: [
        {
          version,
          date: new Date().toISOString(),
          size: statSync(ipa).size,
          downloadURL: `${base}/Notewell.ipa`,
          minOSVersion: "16.0",
          localizedDescription: `Build ${version}`,
        },
      ],
      appPermissions: { entitlements: [], privacy: {} },
    },
  ],
  news: [],
};
writeFileSync(out, JSON.stringify(source, null, 2));
console.log(`AltStore source for ${version} → ${out}`);
