/**
 * Puts Notewell on Justin's iPhone straight from his MacBook, signed with a free Apple ID (Xcode's "Personal Team"):
 * no AltStore / AltServer. A new version goes to the iPhone only when the workflow is started by hand (Justin, 2026-12-28).
 * Such an app runs for 7 days, so .github/workflows/iphone-install.yml also runs this on a schedule: that rebuilds the
 * version that is ON the iPhone (never newer code) with a new signature; the app's data stays.
 *
 *   node scripts/ios-install.mjs check [--force]   is there something to do? (writes due=true/false and, for a renewal, ref=<commit>)
 *   node scripts/ios-install.mjs install           build, sign and install (in a throw-away checkout: it edits files)
 *
 * The app keeps the identity AltStore gave it (com.notewell.desktop.<team>), so it installs over that version.
 * The repository and its build logs are public: everything printed goes through `say`, which hides the Apple team,
 * device ids / names and e-mail addresses. The full build log stays on the Mac (STATE/build.log).
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const BASE_ID = "com.notewell.desktop";
const RENEW_AFTER_DAYS = 3;
const DAY = 86_400_000;
const STATE = join(homedir(), "Library/Application Support/notewell-ios");
const STATE_FILE = join(STATE, "state.json");
const LOG = join(STATE, "build.log");
const tmp = mkdtempSync(join(tmpdir(), "notewell-ios-"));

const secrets = new Set();
const scrub = (text) => {
  let t = String(text);
  for (const s of [...secrets].sort((a, b) => b.length - a.length)) t = t.split(s).join("•••");
  return t
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "•••")
    .replace(/\b[0-9A-F]{8}-[0-9A-F]{16}\b|\b[0-9A-F]{8}-(?:[0-9A-F]{4}-){3}[0-9A-F]{12}\b|\b[0-9a-f]{40}\b/gi, "•••")
    .replace(/\([A-Z0-9]{10}\)/g, "(•••)");
};
const say = (text) => console.log(scrub(text));
const warn = (text) => console.log(`::warning::${scrub(text)}`);
class Stop extends Error {}

function run(cmd, args, { minutes = 2, env, log = false } = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: minutes * 60_000, maxBuffer: 1 << 28, env: { ...process.env, ...env } });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  if (log) appendFileSync(LOG, `\n$ ${cmd} ${args.join(" ")}\n${out}\n`);
  return { ok: r.status === 0, out, timedOut: r.error?.code === "ETIMEDOUT" };
}
function must(cmd, args, options) {
  const r = run(cmd, args, options);
  if (!r.ok) {
    const lines = r.out.split("\n");
    const errors = lines.filter((l) => /error|denied|fail|unable|cannot|no account|requires/i.test(l));
    say([...new Set(errors.length ? errors : lines)].slice(-25).join("\n"));
    throw Object.assign(new Stop(`${cmd} ${args.slice(0, 3).join(" ")} ${r.timedOut ? "took too long" : "failed"}`), { out: r.out });
  }
  return r.out;
}
/** devicectl's answer as JSON (its text output isn't meant for scripts), or null. */
function devicectl(args, minutes = 1) {
  const file = join(tmp, `${args.join("-").replace(/\W+/g, "_").slice(0, 60)}.json`);
  const r = run("xcrun", ["devicectl", ...args, "--json-output", file], { minutes });
  if (!r.ok || !existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")).result ?? null;
}

const readState = () => {
  try {
    return JSON.parse(readFileSync(STATE_FILE, "utf8"));
  } catch {
    return {};
  }
};

/** A real device: since Xcode 27 devicectl lists simulators too (their id is a plain UUID, a real iPhone's is 8-16 long). */
const isReal = (d) =>
  (d.hardwareProperties?.reality ?? "physical") === "physical" && /^([0-9a-f]{8}-[0-9a-f]{16}|[0-9a-f]{40})$/i.test(d.hardwareProperties?.udid ?? "");

/** The paired iPhone (the one used last time when there are several), or null. */
function findPhone(state) {
  const all = devicectl(["list", "devices"])?.devices ?? [];
  const phones = all.filter((d) => isReal(d) && d.hardwareProperties?.deviceType === "iPhone" && d.connectionProperties?.pairingState === "paired");
  for (const d of phones) for (const s of [d.identifier, d.hardwareProperties?.udid, d.deviceProperties?.name]) if (s) secrets.add(s);
  return phones.find((d) => d.identifier === state.device) ?? phones[0] ?? null;
}

/** Notewell as it's on the phone now. Answers only when the phone can be reached (cable or same Wi-Fi). */
function installedApp(phone) {
  const r = devicectl(["device", "info", "apps", "--device", phone.identifier]);
  if (!r) return { reachable: false };
  const app = (r.apps ?? []).find((a) => a.bundleIdentifier === BASE_ID || a.bundleIdentifier?.startsWith(`${BASE_ID}.`));
  return { reachable: true, id: app?.bundleIdentifier ?? null };
}

/** The Apple team to sign with: the one the installed app has, else the free one signed in to Xcode. */
function findTeam(installedId) {
  const prefs = run("defaults", ["export", "com.apple.dt.Xcode", "-"]).out;
  const teams = new Map();
  for (const m of prefs.matchAll(/<dict>((?:(?!<\/?dict>)[\s\S])*?<key>teamID<\/key>\s*<string>([A-Z0-9]{10})<\/string>(?:(?!<\/?dict>)[\s\S])*)<\/dict>/g)) {
    teams.set(m[2], /<key>isFreeProvisioningTeam<\/key>\s*(?:<true\/>|<integer>1<)|Personal Team/.test(m[1]));
    secrets.add(m[2]);
  }
  const current = installedId?.slice(BASE_ID.length + 1);
  if (current) secrets.add(current);
  if (current && teams.has(current)) return { team: current, same: true };
  const team = [...teams].find(([, free]) => free)?.[0] ?? [...teams.keys()][0];
  return team ? { team, same: !current } : null;
}

const commit = () => run("git", ["rev-parse", "HEAD"]).out.trim();
const output = (line) => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);

function check(force) {
  const state = readState();
  const days = state.at ? (Date.now() - state.at) / DAY : Infinity;
  // The first time someone has to be at the Mac (it asks to use the signing key), so that run is started by hand.
  if (!state.at && !force) {
    say("Not set up yet: start this workflow by hand once (docs/mac-build-runner.md, part 3).");
    return output("due=false");
  }
  const why = force ? "asked for" : days >= RENEW_AFTER_DAYS ? "time to renew" : null;
  if (!why) {
    say(`Nothing to do: installed ${days.toFixed(1)} days ago, renewed after ${RENEW_AFTER_DAYS}.`);
    return output("due=false");
  }
  const phone = findPhone(state);
  if (!phone || !installedApp(phone).reachable) {
    // Not an error: the phone is out of the house. The next run tries again.
    warn(`The iPhone can't be reached (${phone ? "not on the same Wi-Fi, or locked since it was restarted" : "no iPhone is paired with this Mac"}). Reason to install: ${why}.`);
    if (state.at && days > 5) run("osascript", ["-e", `display notification "Unlock your iPhone near this Mac: Notewell stops working in ${Math.max(0, Math.round(7 - days))} day(s)." with title "Notewell on iPhone"`]);
    return output("due=false");
  }
  say(`Installing: ${why}.`);
  output("due=true");
  if (!force) output(`ref=${state.commit}`);
}

/** Profiles of this app that are about to expire: without them Xcode asks Apple for new ones (another 7 days). */
function dropOldProfiles(appId) {
  for (const dir of ["Library/Developer/Xcode/UserData/Provisioning Profiles", "Library/MobileDevice/Provisioning Profiles"]) {
    const path = join(homedir(), dir);
    if (!existsSync(path)) continue;
    for (const name of readdirSync(path).filter((n) => n.endsWith(".mobileprovision"))) {
      const text = run("security", ["cms", "-D", "-i", join(path, name)]).out;
      const mine = new RegExp(`<string>[A-Z0-9]{10}\\.${appId.replaceAll(".", "\\.")}(\\.\\w+)?</string>`).test(text);
      if (mine && expiry(text) < Date.now() + 6.5 * DAY) rmSync(join(path, name));
    }
  }
}
const expiry = (profile) => Date.parse(profile.match(/<key>ExpirationDate<\/key>\s*<date>([^<]+)/)?.[1] ?? "") || 0;

function build(appId, team, group) {
  const env = { APPLE_DEVELOPMENT_TEAM: team, NOTEWELL_TEAM: team, NOTEWELL_GROUP: group };
  rmSync("src-tauri/gen/apple", { recursive: true, force: true });
  must("npx", ["tauri", "ios", "init", "--ci"], { minutes: 5, env, log: true });
  must("npx", ["tauri", "icon", "ios-icon.svg"], { log: true });
  must("ruby", ["scripts/add-ios-widgets.rb", "src-tauri/gen/apple/project.yml"], { env, log: true });
  must("xcodegen", ["generate", "--spec", "src-tauri/gen/apple/project.yml"], { log: true });
  dropOldProfiles(appId);
  must("npx", ["tauri", "ios", "build", "--export-method", "debugging", "--ci"], { minutes: 20, env, log: true });
}

function install() {
  mkdirSync(STATE, { recursive: true });
  writeFileSync(LOG, `${new Date().toISOString()}\n`);
  const state = readState();
  const phone = findPhone(state);
  if (!phone) throw new Stop("No iPhone is paired with this Mac: connect it with a cable once and tap Trust.");
  const now = installedApp(phone);
  const found = findTeam(now.id);
  if (!found) throw new Stop("Xcode has no Apple account: Xcode → Settings → Accounts → + → Apple Account.");
  if (!found.same) throw new Stop("Notewell on the iPhone was signed with another Apple ID. Sign in to Xcode with the one AltStore uses.");
  const { team } = found;
  const appId = `${BASE_ID}.${team}`;

  const conf = "src-tauri/tauri.conf.json";
  writeFileSync(conf, readFileSync(conf, "utf8").replace(/("identifier":\s*)"[^"]+"/, `$1"${appId}"`));
  rmSync("src-tauri/capabilities/default.json", { force: true }); // desktop-only plugins
  try {
    build(appId, team, `group.${BASE_ID}.${team}`);
  } catch (e) {
    if (!/app.?group|application-groups/i.test(e.out ?? "")) throw e;
    warn("Apple didn't allow the App Group for this account: building without it. The widgets will show no notes.");
    build(appId, team, "");
  }

  const ipa = run("find", ["src-tauri/gen/apple/build", "-name", "*.ipa"]).out.split("\n")[0];
  if (!ipa) throw new Stop("The build made no .ipa.");
  must("unzip", ["-qo", ipa, "-d", tmp]);
  const app = join(tmp, "Payload", readdirSync(join(tmp, "Payload")).find((n) => n.endsWith(".app")));
  const until = expiry(run("security", ["cms", "-D", "-i", join(app, "embedded.mobileprovision")]).out);
  const extensions = existsSync(join(app, "PlugIns")) ? readdirSync(join(app, "PlugIns")) : [];
  say(`Built, with ${extensions.join(" and ") || "NO widgets or share extension"}. Works until ${until ? new Date(until).toISOString().slice(0, 16) : "?"}.`);
  must("xcrun", ["devicectl", "device", "install", "app", "--device", phone.identifier, app], { minutes: 6, log: true });
  writeFileSync(STATE_FILE, JSON.stringify({ at: Date.now(), commit: commit(), device: phone.identifier, until }));
  say(`Installed on the iPhone${now.id ? ", over the version that was there (its data stays)" : ""}.`);
}

try {
  const [what, flag] = process.argv.slice(2);
  if (what === "check") check(flag === "--force");
  else if (what === "install") install();
  else throw new Stop("Usage: node scripts/ios-install.mjs check [--force] | install");
} catch (e) {
  if (!(e instanceof Stop)) say(e.stack);
  console.log(`::error::${scrub(e.message)}`);
  process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
