#!/usr/bin/env node
// Takes over changes from Vortex without putting AuraForge's own branch at risk: the merge happens
// on a branch of its own, and only a version that passed every check comes back.
//
//   node scripts/auraforge-upstream.mjs look            what's new in Vortex, and what needs care
//   node scripts/auraforge-upstream.mjs start           back up the settings, merge on a new branch
//   node scripts/auraforge-upstream.mjs install         install the packages that version asks for
//   node scripts/auraforge-upstream.mjs check           run every check, one at a time
//   node scripts/auraforge-upstream.mjs finish          bring the checked version into auraforge
//
// `look` and `start` take `--to <commit>` to stop at an earlier change than Vortex's newest.
// Nothing here pushes. To give up on an update: switch back to auraforge, delete the branch, and
// run `install` again if it had been run.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "AuraForgeData");
const TOOLS = path.join(DATA, "DevTools");
const RECORD = path.join(TOOLS, "upstream-check.json");
const UPSTREAM = "https://github.com/Nexus-Mods/Vortex.git";
const HOME_BRANCH = "auraforge";
const PREFIX = "upstream/";

/** The guarded stages, cheapest first, so a broken merge shows up early. */
const STAGES = [
  "types-main",
  "types-renderer",
  "lint-main",
  "lint-renderer",
  "main",
  "preload",
  "styles",
  "renderer",
  "test-main",
  "test-renderer",
];

/** What an update must never undo, even when it merges cleanly. */
export const KEEP = [
  {
    why: "all data stays in AuraForge's own folder",
    file: "src/main/build.mjs",
    has: /await buildPortable\(true\)/,
  },
  {
    why: "Vortex's updater doesn't replace AuraForge",
    file: "src/main/src/extensions/updater.ts",
    has: /isUpdaterActive\([^)]*\): boolean \{\s*return false;\s*\}/,
    not: /setupAutoUpdater/,
  },
  {
    why: "AuraForge isn't mistaken for Vortex",
    file: "src/main/electron-builder.config.json",
    has: /"appId": "io\.auraforge\.manager"/,
    not: /Nexus-Mods/,
  },
  {
    why: "crash reports aren't sent to Nexus Mods",
    file: "src/main/src/telemetry/setup.ts",
    not: /nexusmods\.com/,
  },
  {
    why: "reported errors open AuraForge's own form",
    file: "src/renderer/src/util/errorHandling.ts",
    has: /openUrl\(REPORT_PROBLEM_URL\)/,
    not: /spawnSelf/,
  },
  {
    why: "security problems are reported to AuraForge",
    file: "SECURITY.md",
    has: /MaddyAurora\/AuraForge\/security/,
  },
  {
    why: "download links are taken over only when asked",
    file: "src/main/src/main.ts",
    not: /setAsDefaultProtocolClient/,
  },
  {
    why: "download links are taken over only when asked",
    file: "src/main/src/Application.ts",
    not: /setAsDefaultProtocolClient/,
  },
  {
    why: "files set aside in the downloads folder aren't deleted at start",
    file: "src/renderer/src/extensions/download_management/index.ts",
    has: /if \(isForeignDownload\(/,
  },
  {
    why: "mods may be kept in the portable folder's own data folder",
    file: "src/renderer/src/extensions/mod_management/index.ts",
    has: /isChildPath\(instPath, basePath\) && !isChildPath\(instPath, getVortexPath\("userData"\)\)/,
  },
  {
    why: "a game that another copy deployed to isn't cleaned up unasked",
    file: "src/renderer/src/extensions/mod_management/eventHandlers.ts",
    has: /if \(managedElsewhere\)/,
  },
  {
    why: "a hardlink purge never compares files across drives",
    file: "src/renderer/src/extensions/hardlink_activator/index.ts",
    has: /if \(this\.onDifferentDrives\(installationPath, dataPath\)\)/,
  },
  {
    why: "problem reports ask for AuraForge's log, not Vortex's",
    file: ".github/ISSUE_TEMPLATE/problem.yml",
    has: /AuraForgeData\\Profile/,
  },
  { why: "personal data stays out of git", file: ".gitignore", has: /^\/AuraForgeData\/\r?$/m },
];

/** The protections missing from the files `read` returns, in words. */
export function lostProtections(read, keep = KEEP) {
  return keep
    .filter(({ file, has, not }) => {
      const text = read(file);
      return text === undefined || (has && !has.test(text)) || (not && not.test(text));
    })
    .map(({ why, file }) => `${why} (${file})`);
}

const isTest = (file) => /\.test\.|\.spec\.|\/__tests__\/|^packages\/e2e\//.test(file);

/** What a set of changed files means for the update. */
export function sortByCare(files) {
  const pick = (test) => files.filter((file) => !isTest(file) && test(file));
  return {
    packages: pick((f) => /(^|\/)package\.json$|^pnpm-(lock|workspace)\.yaml$/.test(f)),
    savedData: pick((f) => /migrat|(^|\/)reducers?(\/|\.)|^src\/main\/src\/store\//i.test(f)),
    startup: pick((f) =>
      /^src\/main\/(build.*\.mjs|electron-builder)|^src\/main\/src\/(main|Application|cli|ipcHandlers)\.ts$|updater|protocol/i.test(
        f,
      ),
    ),
    extensions: [
      ...new Set(
        pick((f) => f.startsWith("extensions/")).map((f) =>
          f
            .split("/")
            .slice(0, f.startsWith("extensions/games/") ? 3 : 2)
            .join("/"),
        ),
      ),
    ],
    workflows: pick((f) => f.startsWith(".github/")),
  };
}

const CARE = {
  packages: "Packages change. Run `install` before `check`; it downloads them.",
  savedData: "Saved settings may change shape. `start` keeps a copy of the current ones.",
  startup: "Startup, updating or packaging changes. Read these by hand.",
  extensions: "Built-in extensions change. No guarded stage builds these; rebuild them by hand.",
  workflows: "GitHub's automatic jobs change. Read these before pushing.",
};

class Stop extends Error {}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: "utf8", ...options });
  if (result.error) throw new Stop(`Could not run ${command}: ${result.error.message}`);
  return result;
}

function git(...args) {
  const result = run("git", args, { maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Stop(`git ${args[0]} failed:\n${result.stderr.trim()}`);
  return result.stdout.trim();
}

const lines = (text) => (text === "" ? [] : text.split("\n"));
const branch = () => git("rev-parse", "--abbrev-ref", "HEAD");
const short = (commit) => git("rev-parse", "--short=9", commit);

function needClean() {
  if (git("status", "--porcelain") !== "")
    throw new Stop("There are uncommitted changes. Commit them first, then run this again.");
}

function needUpdateBranch() {
  if (!branch().startsWith(PREFIX))
    throw new Stop("This isn't an update branch. Run `start` first.");
  if (fs.existsSync(path.resolve(ROOT, git("rev-parse", "--git-path", "MERGE_HEAD"))))
    throw new Stop(
      "The merge isn't finished. Settle the conflicts and commit, then run this again.",
    );
  needClean();
}

/** Fetches Vortex and says which commit to take. */
function target(to) {
  git("fetch", "--no-tags", UPSTREAM, "master");
  const newest = git("rev-parse", "FETCH_HEAD");
  if (to === undefined) return newest;
  const commit = git("rev-parse", "--verify", `${to}^{commit}`);
  if (run("git", ["merge-base", "--is-ancestor", commit, newest]).status !== 0)
    throw new Stop(`${to} isn't part of Vortex's main line.`);
  return commit;
}

/** Web addresses the update's code adds that AuraForge doesn't mention yet. */
function newHosts(base, commit) {
  const diff = git("diff", "--unified=0", base, commit, "--", "src", "extensions", ":!*.test.*");
  const hosts = new Set();
  for (const line of lines(diff))
    if (line.startsWith("+") && !line.startsWith("+++"))
      for (const [, host] of line.matchAll(/https?:\/\/([\w.-]+\.\w+)/g)) hosts.add(host);
  return [...hosts].filter(
    (host) => run("git", ["grep", "-qF", host, "HEAD", "--", "src", "extensions"]).status !== 0,
  );
}

function look(commit) {
  const base = git("merge-base", "HEAD", commit);
  const commits = lines(git("log", "--no-merges", "--format=%h %cs %s", `${base}..${commit}`));
  if (commits.length === 0) {
    console.log("AuraForge already has everything up to that point.");
    return false;
  }
  const theirs = lines(git("diff", "--name-only", base, commit));
  const ours = new Set(lines(git("diff", "--name-only", base, "HEAD")));
  console.log(`${commits.length} new changes in Vortex, up to ${short(commit)}:\n`);
  for (const line of commits) console.log(`  ${line}`);

  const list = (title, files) => {
    if (files.length === 0) return;
    console.log(`\n${title}`);
    for (const file of files.slice(0, 40)) console.log(`  ${file}`);
    if (files.length > 40) console.log(`  and ${files.length - 40} more`);
  };
  const care = sortByCare(theirs);
  for (const [kind, files] of Object.entries(care)) list(CARE[kind], files);
  list("New web addresses in the code. Check what they're for.", newHosts(base, commit));
  list(
    "Changed by both. Read these even if they merge by themselves.",
    theirs.filter((file) => ours.has(file)),
  );

  // merges in git's own storage, without touching a file here
  const merge = run("git", ["merge-tree", "--write-tree", "--name-only", "HEAD", commit]);
  if (merge.status > 1) throw new Stop(`git merge-tree failed:\n${merge.stderr.trim()}`);
  if (merge.status === 0) console.log("\nIt merges without conflicts.");
  else list("Conflicts to settle by hand.", merge.stdout.split("\n\n")[0].split("\n").slice(1));
  return true;
}

/** Copies the settings database, as opening a newer version may change it for good. */
function backUpSettings(name) {
  const from = path.join(DATA, "Profile", "state.v2");
  if (!fs.existsSync(from)) return;
  const to = path.join(DATA, "Backups", `settings-before-${name}`);
  if (fs.existsSync(to)) throw new Stop(`${to} already exists. Move it away first.`);
  try {
    // LevelDB holds this open for as long as the app runs, and a copy made then may be torn
    fs.closeSync(fs.openSync(path.join(from, "LOCK"), "r+"));
    fs.cpSync(from, to, { recursive: true, filter: (file) => path.basename(file) !== "LOCK" });
  } catch (err) {
    fs.rmSync(to, { recursive: true, force: true });
    throw new Stop(`Could not copy the settings. Close AuraForge and try again.\n${err.message}`);
  }
  console.log(`Settings copied to ${path.relative(ROOT, to)}`);
}

function start(commit) {
  if (branch() !== HOME_BRANCH) throw new Stop(`Switch to ${HOME_BRANCH} first.`);
  needClean();
  if (!look(commit)) return;
  const name = short(commit);
  if (run("git", ["rev-parse", "--verify", "-q", `refs/heads/${PREFIX}${name}`]).status === 0)
    throw new Stop(`The branch ${PREFIX}${name} exists already.`);
  console.log();
  backUpSettings(name);
  git("switch", "-c", PREFIX + name);
  const merge = run("git", [
    "merge",
    "--no-ff",
    "-m",
    `Take over Vortex's changes up to ${name}`,
    commit,
  ]);
  if (merge.status !== 0) {
    console.log(merge.stdout.trim(), merge.stderr.trim());
    throw new Stop(
      "Settle the conflicts and commit, then run `check`. `git merge --abort` gives up.",
    );
  }
  console.log(`Merged on the branch ${PREFIX}${name}. ${HOME_BRANCH} hasn't changed.`);
}

const localNode = () =>
  path.join(TOOLS, "node_modules/node/bin", process.platform === "win32" ? "node.exe" : "node");

function install() {
  const pnpm = path.join(TOOLS, "node_modules/pnpm");
  const { bin } = JSON.parse(fs.readFileSync(path.join(pnpm, "package.json"), "utf8"));
  const entry = path.join(pnpm, typeof bin === "string" ? bin : bin.pnpm);
  const cache = path.join(TOOLS, "cache");
  const env = {
    ...process.env,
    PATH: path.dirname(localNode()) + path.delimiter + process.env.PATH,
    HUSKY: "0",
    CI: "true",
    VORTEX_ELECTRON_REBUILD: "defer",
    // downloads stay in AuraForge's own folder
    electron_config_cache: path.join(cache, "electron"),
  };
  const options = { env, stdio: "inherit" };
  const args = ["install", "--frozen-lockfile", "--store-dir", path.join(TOOLS, "store")];
  // some versions of pnpm are a program of their own, others a script for Node
  const [program, first] = /\.[cm]?js$/.test(entry) ? [localNode(), [entry]] : [entry, []];
  const abi = () => {
    const file = path.join(ROOT, "src/main/node_modules/electron/abi_version");
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : undefined;
  };
  const before = abi();
  if (run(program, [...first, ...args], options).status !== 0)
    throw new Stop("The install failed.");
  // Electron's program is a download of its own
  const electron = path.join(ROOT, "src/main/node_modules/electron/install.js");
  if (fs.existsSync(electron) && run(localNode(), [electron], options).status !== 0)
    throw new Stop("Electron didn't download.");
  const wrong = outdatedPackages();
  if (wrong) throw new Stop(wrong);
  console.log("The packages match this version.");
  if (before !== abi())
    console.log("This Electron needs its native modules rebuilt before the app can start.");
}

/** Says so when the installed packages aren't the ones this version asks for. */
function outdatedPackages() {
  const read = (file) => {
    try {
      return fs.readFileSync(path.join(ROOT, file), "utf8").replaceAll("\r\n", "\n").trim();
    } catch {
      return undefined;
    }
  };
  const wanted = /^ {2}electron: (\S+)$/m.exec(read("pnpm-workspace.yaml") ?? "")?.[1];
  const got = read("src/main/node_modules/electron/dist/version")?.replace(/^v/, "");
  if (wanted !== got)
    return `This version needs Electron ${wanted}, and ${got ?? "none"} is installed. Run \`install\`.`;
  // pnpm's own packages come first in the file, as a document that isn't part of the installed copy
  const packages = read("pnpm-lock.yaml")?.split("\n---\n").at(-1);
  if (packages !== read("node_modules/.pnpm/lock.yaml"))
    return "The installed packages aren't this version's. Run `install`.";
  return undefined;
}

function check() {
  needUpdateBranch();
  fs.rmSync(RECORD, { force: true });
  const commit = git("rev-parse", "HEAD");
  const lost = lostProtections((file) => {
    const full = path.join(ROOT, file);
    return fs.existsSync(full) ? fs.readFileSync(full, "utf8") : undefined;
  });
  if (lost.length > 0)
    throw new Stop(`The update undoes something AuraForge relies on:\n  ${lost.join("\n  ")}`);
  const wrong = outdatedPackages();
  if (wrong) throw new Stop(wrong);

  const inherit = { stdio: "inherit" };
  if (run(localNode(), ["scripts/check-portable.mjs"], inherit).status !== 0)
    throw new Stop("AuraForge would no longer keep its data in its own folder.");
  for (const stage of STAGES) {
    console.log(`\n== ${stage}`);
    if (run("python", ["-B", "dev/windows/guard.py", stage], inherit).status !== 0)
      throw new Stop(`${stage} failed. Nothing after it was run.`);
  }
  needClean();
  fs.writeFileSync(RECORD, JSON.stringify({ commit }));
  console.log("\nEvery check passed. Open the app and look at it, then run `finish`.");
  console.log("Not covered: the E2E suite, and rebuilt built-in extensions.");
}

function finish() {
  needUpdateBranch();
  const from = branch();
  const commit = git("rev-parse", "HEAD");
  const passed = fs.existsSync(RECORD) && JSON.parse(fs.readFileSync(RECORD, "utf8")).commit;
  if (passed !== commit) throw new Stop("This exact version hasn't passed `check` yet.");
  if (run("git", ["merge-base", "--is-ancestor", HOME_BRANCH, commit]).status !== 0)
    throw new Stop(`${HOME_BRANCH} has moved on. Merge it into this branch and check again.`);
  git("switch", HOME_BRANCH);
  git("merge", "--ff-only", from);
  git("branch", "-d", from);
  fs.rmSync(RECORD, { force: true });
  console.log(`${HOME_BRANCH} now has the update. Nothing was pushed.`);
}

function main([command = "look", ...rest]) {
  const at = rest.indexOf("--to");
  if (at !== -1 && rest[at + 1] === undefined) throw new Stop("--to needs a commit.");
  const to = at === -1 ? undefined : rest[at + 1];
  switch (command) {
    case "look":
      return look(target(to));
    case "start":
      return start(target(to));
    case "install":
      return install();
    case "check":
      return check();
    case "finish":
      return finish();
    default:
      throw new Stop("Use one of: look, start, install, check, finish.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    if (!(err instanceof Stop)) throw err;
    console.error(`\n${err.message}`);
    process.exitCode = 1;
  }
}
