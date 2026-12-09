// Builds src/editor/emojiData.json (the emoji picker and ":" suggestions) from unicode-emoji-json (names, groups,
// order) and emojilib (search words). Run again after updating those packages:  node scripts/make-emoji-data.mjs
// Emoji newer than MAX_VERSION are left out: Windows / older Macs show them as empty boxes.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const groups = require("unicode-emoji-json/data-by-group.json");
const keywords = require("emojilib");
const MAX_VERSION = 15.0;

const out = { groups: [], emoji: [] };
for (const group of groups) {
  const gi = out.groups.push(group.name) - 1;
  for (const e of group.emojis) {
    if (parseFloat(e.emoji_version) > MAX_VERSION) continue;
    const words = (keywords[e.emoji] ?? []).filter((w) => w !== e.slug).map((w) => w.replace(/_/g, " "));
    // [emoji, name, group, search words, skin tones]
    out.emoji.push([e.emoji, e.name, gi, [...new Set(words)].join(" "), e.skin_tone_support ? 1 : 0]);
  }
}
writeFileSync(new URL("../src/editor/emojiData.json", import.meta.url), JSON.stringify(out));
console.log(`${out.emoji.length} emoji in ${out.groups.length} groups`);
