#!/usr/bin/env node
// AuraForge test data: throwaway profiles, fake game folders and mod archives for checking the
// interface, plus baseline timings. Everything lives under AuraForgeData/DevTools/Scratch/fixtures
// and AuraForge runs against an isolated profile there, never the personal one.
//
//   node scripts/auraforge-fixtures.mjs create [fixture...]   build the folders (all by default)
//   node scripts/auraforge-fixtures.mjs run <fixture>         start AuraForge on that fixture
//   node scripts/auraforge-fixtures.mjs seed <fixture>        put its games and mods into the running app
//   node scripts/auraforge-fixtures.mjs time <fixture>        measure the baseline in the running app
//   node scripts/auraforge-fixtures.mjs list                  name the fixtures
//   node scripts/auraforge-fixtures.mjs clean                 delete every fixture
//
// `run` needs a built app (the guarded "B" stages) and no other AuraForge open on the debug port.
// A fake game's folder is stored as chosen by hand. Without that, the search for installed games at
// startup points the profile at the real game, and AuraForge then changes the real game's folder.
// `seed` and `time` talk to the app over the Chrome DevTools Protocol on 127.0.0.1:9222.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRATCH = path.join(ROOT, "AuraForgeData", "DevTools", "Scratch");
const FIXTURES = path.join(SCRATCH, "fixtures");
const PERSONAL_PROFILE = path.join(ROOT, "AuraForgeData", "Profile");
const PORT = Number(process.env.AURAFORGE_DEBUG_PORT ?? 9222);
const CYBERPUNK = "cyberpunk2077";
const SKYRIM_VR = "skyrimvr";
const STARFIELD = "starfield";
const DATA_FOLDER = "starfield-data-folder";

// --- The fixtures -------------------------------------------------------------------------------

/** A synthetic mod: what the archive holds and how the app should know it. */
const mod = (id, name, version, extra = {}) => ({ id, name, version, ...extra });

/** A synthetic Skyrim mod holding one plugin, which needs the plugins named in `masters`. */
const pluginMod = (id, plugin, extra = {}) =>
  mod(id, plugin.replace(/\.es[pm]$/i, ""), "1.0.0", { enabled: true, plugin, ...extra });

/** A rule from one synthetic mod to another, as the app stores one made by hand. */
const rule = (type, id, description) => ({
  type,
  reference: { id, versionMatch: "*", ...(description === undefined ? {} : { description }) },
});

const cyberpunkMods = (count, enabledEvery = 0) =>
  Array.from({ length: count }, (_, index) => {
    const n = String(index + 1).padStart(4, "0");
    return mod(`fixture-mod-${n}`, `Fixture Mod ${n}`, `1.${index % 10}.0`, {
      enabled: enabledEvery > 0 && index % enabledEvery === 0,
      category: String((index % 12) + 1),
    });
  });

/** Many small files, so an operation takes long enough to be interrupted halfway. */
const manyFiles = (folder, count, text) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => {
      const file = `${folder}/${String(index + 1).padStart(4, "0")}.txt`;
      return [file, `${text} ${file}\n`];
    }),
  );

/**
 * Each fixture names its game (or none), its mods, and anything unusual about it. `archives` are
 * files to install by hand; `mods` are put straight into the profile by `seed`.
 */
const FIXTURE_LIST = {
  empty: {
    description: "No managed games: the library's first run.",
  },
  "cyberpunk-disabled": {
    description:
      "A fake Cyberpunk 2077 with 8 staged mods, none enabled: Mods filters, Deploy states.",
    game: CYBERPUNK,
    mods: cyberpunkMods(8),
  },
  "cyberpunk-mixed": {
    description: "A fake Cyberpunk 2077 with 24 mods, every third enabled: filters and counts.",
    game: CYBERPUNK,
    mods: cyberpunkMods(24, 3),
  },
  "many-versions": {
    description: "One mod in three versions and a variant: Version column, Revert update.",
    game: CYBERPUNK,
    mods: [
      mod("versions-1.0.0", "Versioned Mod", "1.0.0"),
      mod("versions-1.1.0", "Versioned Mod", "1.1.0"),
      mod("versions-2.0.0", "Versioned Mod", "2.0.0", { enabled: true }),
      mod("versions-2.0.0-lite", "Versioned Mod (Lite)", "2.0.0", { variant: "Lite" }),
    ],
    archives: ["1.0.0", "1.1.0", "2.0.0"].map((version) => ({
      name: `Versioned Mod-${version}.zip`,
      kind: "zip",
    })),
  },
  "mod-updates": {
    description:
      "Three outdated mods with their updates downloaded, a broken fourth, and Premium pretended.",
    game: CYBERPUNK,
    premium: true,
    mods: [1, 2, 3, 4].map((n) =>
      mod(`outdated-${n}`, `Outdated Mod ${n}`, "1.0.0", {
        enabled: true,
        nexus: { modId: 99000000 + n, fileId: n * 10, newestFileId: n * 10 + 1, version: "2.0.0" },
      }),
    ),
    downloads: [1, 2, 3, 4].map((n) => ({
      name: `Outdated Mod ${n}-2.0.0.zip`,
      title: `Outdated Mod ${n}`,
      kind: "zip",
      modId: 99000000 + n,
      fileId: n * 10 + 1,
      version: "2.0.0",
      broken: n === 4,
      files: { [`archive/pc/mod/Outdated_Mod_${n}.archive`]: `version 2.0.0 of mod ${n}\n` },
    })),
  },
  "deploy-problems": {
    description:
      "One of each problem that stops a deploy: a conflict, requirements, files gone, a rule loop.",
    game: CYBERPUNK,
    mods: [
      mod("sound", "Sound Mod", "1.0.0", { enabled: true }),
      mod("conflict-a", "Conflict A", "1.0.0", { enabled: true, file: "shared.archive" }),
      mod("conflict-b", "Conflict B", "1.0.0", { enabled: true, file: "shared.archive" }),
      mod("needs-off", "Needs Switched Off", "1.0.0", {
        enabled: true,
        rules: [rule("requires", "helper")],
      }),
      mod("helper", "Helper", "1.0.0"),
      mod("needs-missing", "Needs Missing", "1.0.0", {
        enabled: true,
        rules: [rule("requires", "not-installed", "Mod Nobody Has")],
      }),
      mod("gone", "Files Gone", "1.0.0", { enabled: true, file: null }),
      mod("clash-a", "Clash A", "1.0.0", { enabled: true, rules: [rule("conflicts", "clash-b")] }),
      mod("clash-b", "Clash B", "1.0.0", { enabled: true }),
      mod("loop-a", "Loop A", "1.0.0", { enabled: true, rules: [rule("after", "loop-b")] }),
      mod("loop-b", "Loop B", "1.0.0", { enabled: true, rules: [rule("after", "loop-a")] }),
    ],
  },
  "shared-files": {
    description: "Mods sharing files, identical and not, decided and not: the Mod order page.",
    game: CYBERPUNK,
    mods: [
      mod("same-a", "Same Files A", "1.0.0", {
        enabled: true,
        files: { "same.archive": "same", "same_too.archive": "same too" },
      }),
      mod("same-b", "Same Files B", "1.0.0", {
        enabled: true,
        files: { "same.archive": "same", "same_too.archive": "same too", "own.archive": "own" },
      }),
      mod("textures", "Textures", "1.0.0", {
        enabled: true,
        files: { "skin.archive": "textures", "hair.archive": "same hair" },
      }),
      mod("textures-hd", "Textures HD", "2.0.0", {
        enabled: true,
        files: { "skin.archive": "hd textures", "hair.archive": "same hair" },
      }),
      mod("textures-patch", "Textures Patch", "1.0.0", {
        enabled: true,
        files: { "skin.archive": "patched textures" },
        rules: [rule("after", "textures-hd")],
      }),
      mod("alone", "Shares Nothing", "1.0.0", { enabled: true }),
    ],
  },
  "plugin-order": {
    description: "A fake Skyrim VR with 12 plugin mods, some needing others: the Plugins page.",
    game: SKYRIM_VR,
    mods: [
      pluginMod("patch", "Aura Patch.esp", { masters: ["Aura Towns.esp", "Aura Weather.esp"] }),
      pluginMod("towns", "Aura Towns.esp", { masters: ["Aura Library.esm"] }),
      pluginMod("weather", "Aura Weather.esp"),
      pluginMod("library", "Aura Library.esm"),
      ...Array.from({ length: 8 }, (_, index) =>
        pluginMod(`filler-${index + 1}`, `Aura Filler ${index + 1}.esp`),
      ),
    ],
  },
  "vortex-import": {
    description:
      "A fake Starfield that Vortex deployed to, its mod folder renamed since: Import From Vortex.",
    game: STARFIELD,
  },
  interruptions: {
    description: "Mods with thousands of files, some replacing the game's own: crash tests.",
    game: CYBERPUNK,
    gameFiles: manyFiles("engine/config", 1500, "the game's own"),
    mods: [
      mod("bulk-a", "Bulk A", "1.0.0", { paths: manyFiles("archive/pc/mod/bulk", 3000, "A") }),
      mod("bulk-b", "Bulk B", "1.0.0", {
        paths: manyFiles("archive/pc/mod/bulk", 3000, "B"),
        rules: [rule("after", "bulk-a")],
      }),
      mod("replacer", "Replacer", "1.0.0", {
        paths: manyFiles("engine/config", 1500, "replaced"),
      }),
    ],
    archives: [
      { name: "Big Mod.zip", kind: "zip", files: manyFiles("archive/pc/mod/big", 3000, "one") },
      // the same mod again, with other contents
      {
        name: "update/Big Mod.zip",
        kind: "zip",
        files: manyFiles("archive/pc/mod/big", 3000, "two"),
      },
    ],
  },
  "manual-archives": {
    description: "ZIP and 7z archives with no Nexus data, to install by hand: the Manual source.",
    game: CYBERPUNK,
    mods: [],
    archives: [
      { name: "Hand Made Mod.zip", kind: "zip" },
      { name: "Hand Made Mod.7z", kind: "7z" },
    ],
  },
  "unavailable-storage": {
    description: "Cyberpunk 2077 whose game folder is on a drive letter that isn't there.",
    game: CYBERPUNK,
    mods: cyberpunkMods(4, 2),
    missingDrive: true,
  },
  "large-700": {
    description: "700 synthetic mods: search, scroll and selection timing.",
    game: CYBERPUNK,
    mods: cyberpunkMods(700, 4),
  },
  "large-1000": {
    description: "1,000 synthetic mods: search, scroll and selection timing.",
    game: CYBERPUNK,
    mods: cyberpunkMods(1000, 4),
  },
};

// --- Safety -------------------------------------------------------------------------------------

/** Refuses any path that isn't inside the fixtures folder, so nothing here can reach real data. */
const inside = (target) => {
  const resolved = path.resolve(target);
  const relative = path.relative(FIXTURES, resolved);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Refusing to touch ${resolved}: it isn't inside ${FIXTURES}`);
  }
  if (resolved.toLowerCase().startsWith(PERSONAL_PROFILE.toLowerCase())) {
    throw new Error(`Refusing to touch the personal profile: ${resolved}`);
  }
  return resolved;
};

const fixtureDir = (name) => {
  if (!(name in FIXTURE_LIST)) {
    throw new Error(`No fixture "${name}". Try: ${Object.keys(FIXTURE_LIST).join(", ")}`);
  }
  return inside(path.join(FIXTURES, name));
};

const writeFile = (target, contents) => {
  fs.mkdirSync(path.dirname(inside(target)), { recursive: true });
  fs.writeFileSync(target, contents);
};

// --- Archives -----------------------------------------------------------------------------------

/** A ZIP of stored (uncompressed) entries, enough for an installer to read. */
const zip = (entries) => {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text);
    const nameBytes = Buffer.from(name);
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
};

/** The bundled 7-Zip, for a .7z fixture; undefined where there isn't one. */
const sevenZip = () => {
  const store = path.join(ROOT, "node_modules", ".pnpm");
  if (!fs.existsSync(store)) return undefined;
  const exe = process.platform === "win32" ? "7z.exe" : "7z";
  for (const entry of fs.readdirSync(store)) {
    if (!entry.startsWith("7z-bin@")) continue;
    const candidate = path.join(store, entry, "node_modules", "7z-bin", process.platform, exe);
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
};

/** A Cyberpunk-shaped mod: an archive file under archive/pc/mod, as the game reads them. */
const modFiles = (name) => ({
  [`archive/pc/mod/${name.replace(/[^A-Za-z0-9]+/g, "_")}.archive`]: `fixture archive for ${name}\n`,
});

const writeArchive = (dir, archive, folder = "archives") => {
  const target = path.join(dir, folder, archive.name);
  if (archive.broken) {
    writeFile(target, "not an archive");
    return true;
  }
  const files = archive.files ?? modFiles(path.parse(archive.name).name);
  if (archive.kind === "zip") {
    writeFile(target, zip(files));
    return true;
  }
  const exe = sevenZip();
  if (exe === undefined) {
    console.warn(`  skipped ${archive.name}: no bundled 7-Zip found`);
    return false;
  }
  const staging = path.join(dir, "archives", ".7z-source");
  for (const [name, text] of Object.entries(files)) writeFile(path.join(staging, name), text);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const result = spawnSync(exe, ["a", "-bso0", "-bsp0", target, "./*"], { cwd: staging });
  fs.rmSync(inside(staging), { recursive: true, force: true });
  if (result.status !== 0) throw new Error(`7-Zip failed on ${archive.name}`);
  return true;
};

/** A plugin with nothing in it but its header, as Skyrim SE and VR write one. */
const pluginFile = (name, masters = []) => {
  const field = (type, data) => {
    const head = Buffer.alloc(6);
    head.write(type, 0, "latin1");
    head.writeUInt16LE(data.length, 4);
    return Buffer.concat([head, data]);
  };
  const stats = Buffer.alloc(12);
  stats.writeFloatLE(1.7, 0);
  stats.writeUInt32LE(0x800, 8);
  const body = Buffer.concat([
    field("HEDR", stats),
    field("CNAM", Buffer.from("AuraForge fixture\0", "latin1")),
    ...masters.flatMap((master) => [
      field("MAST", Buffer.from(`${master}\0`, "latin1")),
      field("DATA", Buffer.alloc(8)),
    ]),
  ]);
  const head = Buffer.alloc(24);
  head.write("TES4", 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  head.writeUInt32LE(/\.esm$/i.test(name) ? 1 : 0, 8);
  head.writeUInt16LE(44, 20);
  return Buffer.concat([head, body]);
};

// --- create -------------------------------------------------------------------------------------

/** The Cyberpunk support extension from the personal profile, copied in read-only. */
const cyberpunkExtension = () => {
  const plugins = path.join(PERSONAL_PROFILE, "plugins");
  if (!fs.existsSync(plugins)) return undefined;
  const name = fs.readdirSync(plugins).find((entry) => /^Cyberpunk 2077 Support/i.test(entry));
  return name === undefined ? undefined : path.join(plugins, name);
};

/** Stands in for the downloaded Starfield support: the game, and mods that go to its Data folder. */
const STARFIELD_SUPPORT = `const path = require("path");
module.exports = {
  default: (context) => {
    context.registerGame({
      id: "${STARFIELD}",
      name: "Starfield",
      executable: () => "Starfield.exe",
      requiredFiles: ["Starfield.exe"],
      mergeMods: true,
      queryModPath: () => ".",
      queryPath: () => undefined,
      logo: "gameart.png",
    });
    context.registerModType(
      "${DATA_FOLDER}",
      10,
      (gameId) => gameId === "${STARFIELD}",
      () => {
        const discovered = context.api.getState().settings.gameMode.discovered["${STARFIELD}"];
        return path.join(discovered?.path ?? ".", "Data");
      },
      () => Promise.resolve(false),
      { name: "Data Folder", deploymentEssential: true },
    );
    return true;
  },
};
`;

/**
 * What a user has after leaving Vortex: a game it deployed to with hard links, its mod folder under
 * a new name, and a list of the mods. One mod's files are gone, and one file from the game.
 */
const createVortexLeftovers = (dir) => {
  const plugin = path.join(dir, "profile", "plugins", "Fixture Starfield Support");
  writeFile(path.join(plugin, "index.js"), STARFIELD_SUPPORT);
  writeFile(
    path.join(plugin, "info.json"),
    JSON.stringify({ name: "Game: Starfield", author: "Fixture", version: "9.0.0" }),
  );
  const gameFolder = path.join(dir, "games", "Starfield");
  writeFile(path.join(gameFolder, "Starfield.exe"), "");
  writeFile(path.join(gameFolder, "Data", "Starfield.esm"), "the game's own");

  const root = path.join(dir, "Old Vortex mods", STARFIELD);
  const mods = [
    { id: "loader-1", type: "", files: ["sfse_loader.exe", "sfse.dll"] },
    { id: "hud-1", type: DATA_FOLDER, files: ["interface/hud.gfx", "interface/own.gfx"] },
    { id: "hud-patch-1", type: DATA_FOLDER, files: ["interface/hud.gfx"], after: "hud-1" },
    { id: "plugin-1", type: DATA_FOLDER, files: ["fixture.esm"] },
    { id: "emptied-1", type: DATA_FOLDER, files: [] },
    { id: "off-1", type: DATA_FOLDER, files: ["off.esm"], enabled: false },
  ];
  const folderOf = { "": gameFolder, [DATA_FOLDER]: path.join(gameFolder, "Data") };
  const deployed = { "": new Map(), [DATA_FOLDER]: new Map() };
  for (const { id, type, files, enabled } of mods) {
    fs.mkdirSync(path.join(root, id), { recursive: true });
    for (const file of files) {
      const source = path.join(root, id, file);
      writeFile(source, `${file} from ${id}\n`);
      if (enabled === false) continue;
      const target = path.join(folderOf[type], file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.rmSync(target, { force: true });
      fs.linkSync(source, target);
      deployed[type].set(file, {
        relPath: path.normalize(file),
        source: id,
        target: "",
        time: Math.floor(fs.statSync(source).mtimeMs),
      });
    }
  }
  fs.rmSync(path.join(gameFolder, "sfse_loader.exe"));
  for (const [type, files] of Object.entries(deployed)) {
    writeFile(
      path.join(folderOf[type], `vortex.deployment.${type === "" ? "" : `${type}.`}json`),
      JSON.stringify({
        instance: "fixture-vortex",
        version: 1,
        deploymentMethod: "hardlink_activator",
        gameId: STARFIELD,
        deploymentTime: Date.now(),
        stagingPath: path.join(dir, "Vortex mods", STARFIELD),
        targetPath: folderOf[type],
        files: [...files.values()],
      }),
    );
  }
  writeFile(
    path.join(dir, "mod list.json"),
    JSON.stringify({
      game: STARFIELD,
      mods: mods.map(({ id, type, enabled, after }) => ({
        id,
        name: `Fixture ${id}`,
        type,
        installationPath: id,
        enabled: enabled !== false,
        version: "1.0.0",
        rules: after === undefined ? [] : [rule("after", after)],
      })),
    }),
  );
  return gameFolder;
};

const create = (names) => {
  const list = names.length > 0 ? names : Object.keys(FIXTURE_LIST);
  const extension = cyberpunkExtension();
  for (const name of list) {
    const fixture = FIXTURE_LIST[name];
    const dir = fixtureDir(name);
    fs.rmSync(dir, { recursive: true, force: true });
    for (const sub of ["appdata", "documents", "localappdata", "profile"])
      fs.mkdirSync(path.join(dir, sub), { recursive: true });

    const seed = { name, description: fixture.description, game: fixture.game, mods: [] };

    if (fixture.game === CYBERPUNK) {
      if (extension === undefined) {
        console.warn(
          `  ${name}: no Cyberpunk 2077 support extension in the personal profile to copy`,
        );
      } else {
        // the game's support comes from a downloaded extension, which an empty profile hasn't got
        fs.cpSync(extension, path.join(dir, "profile", "plugins", path.basename(extension)), {
          recursive: true,
        });
      }
      const gameFolder = path.join(dir, "games", "Cyberpunk 2077");
      writeFile(path.join(gameFolder, "bin", "x64", "Cyberpunk2077.exe"), "");
      fs.mkdirSync(path.join(gameFolder, "archive", "pc", "mod"), { recursive: true });
      for (const [file, text] of Object.entries(fixture.gameFiles ?? {})) {
        writeFile(path.join(gameFolder, file), text);
      }
      seed.gamePath = fixture.missingDrive ? missingDrivePath() : gameFolder;
      seed.staging = path.join(dir, "profile", CYBERPUNK, "mods");

      for (const entry of fixture.mods ?? []) {
        // `file` names the mod's one file, or is null for a mod whose files are gone; `files` gives
        // each file's contents, for mods that have the same one, and `paths` does with full paths
        const files =
          entry.paths !== undefined
            ? entry.paths
            : entry.files !== undefined
              ? Object.fromEntries(
                  Object.entries(entry.files).map(([file, text]) => [
                    `archive/pc/mod/${file}`,
                    text,
                  ]),
                )
              : entry.file === undefined
                ? modFiles(entry.name)
                : entry.file === null
                  ? {}
                  : { [`archive/pc/mod/${entry.file}`]: `${entry.file} from ${entry.name}\n` };
        for (const [file, text] of Object.entries(files)) {
          writeFile(path.join(seed.staging, entry.id, file), text);
        }
        const { paths: _paths, ...described } = entry;
        seed.mods.push(described);
      }
    }

    if (fixture.game === SKYRIM_VR) {
      const gameFolder = path.join(dir, "games", "SkyrimVR");
      writeFile(path.join(gameFolder, "SkyrimVR.exe"), "");
      const base = "Skyrim.esm";
      for (const native of [
        base,
        "Update.esm",
        "Dawnguard.esm",
        "HearthFires.esm",
        "Dragonborn.esm",
        "SkyrimVR.esm",
      ]) {
        writeFile(
          path.join(gameFolder, "Data", native),
          pluginFile(native, native === base ? [] : [base]),
        );
      }
      seed.gamePath = gameFolder;
      seed.staging = path.join(dir, "profile", SKYRIM_VR, "mods");
      for (const entry of fixture.mods) {
        writeFile(
          path.join(seed.staging, entry.id, entry.plugin),
          pluginFile(entry.plugin, ["Skyrim.esm", ...(entry.masters ?? [])]),
        );
        seed.mods.push(entry);
      }
    }

    if (fixture.game === STARFIELD) {
      seed.gamePath = createVortexLeftovers(dir);
      seed.staging = path.join(dir, "profile", STARFIELD, "mods");
    }

    const made = (fixture.archives ?? []).filter((archive) => writeArchive(dir, archive));
    seed.archives = made.map((archive) => path.join(dir, "archives", archive.name));
    seed.premium = fixture.premium === true;
    seed.downloads = fixture.downloads ?? [];
    for (const download of seed.downloads) {
      writeArchive(dir, download, "updates");
    }

    writeFile(path.join(dir, "fixture.json"), JSON.stringify(seed, null, 2));
    console.log(`${name}: ${fixture.description}`);
  }
  console.log(`\nFixtures are in ${FIXTURES}`);
};

/** A path on the first drive letter, from Z back, that this machine doesn't have. */
const missingDrivePath = () => {
  if (process.platform !== "win32") return "/nonexistent-auraforge-drive/Cyberpunk 2077";
  for (let code = "Z".charCodeAt(0); code >= "H".charCodeAt(0); code--) {
    const drive = `${String.fromCharCode(code)}:\\`;
    if (!fs.existsSync(drive)) return path.join(drive, "Games", "Cyberpunk 2077");
  }
  throw new Error("Every drive letter from H to Z is in use");
};

// --- run ----------------------------------------------------------------------------------------

const electronExe = () => {
  const dist = path.join(ROOT, "src", "main", "node_modules", "electron", "dist");
  return process.platform === "win32"
    ? path.join(dist, "electron.exe")
    : process.platform === "darwin"
      ? path.join(dist, "Electron.app", "Contents", "MacOS", "Electron")
      : path.join(dist, "electron");
};

const run = (name) => {
  const dir = fixtureDir(name);
  if (!fs.existsSync(path.join(dir, "fixture.json"))) {
    throw new Error(`Fixture "${name}" isn't built. Run: create ${name}`);
  }
  const main = path.join(ROOT, "src", "main");
  if (!fs.existsSync(path.join(main, "build", "renderer.js"))) {
    throw new Error("AuraForge isn't built. Run the guarded build stages first.");
  }
  // The isolated-profile switch the end-to-end tests use; it works only on an unpackaged build.
  const env = {
    ...process.env,
    VORTEX_E2E: "1",
    ELECTRON_APPDATA: path.join(dir, "appdata"),
    ELECTRON_USERDATA: path.join(dir, "profile"),
    // where the Bethesda games keep their plugin order, settings and saves
    ELECTRON_DOCUMENTS: path.join(dir, "documents"),
    LOCALAPPDATA: path.join(dir, "localappdata"),
  };
  console.log(`Starting AuraForge on "${name}", debug port ${PORT}. Close the window to stop.`);
  const child = spawn(electronExe(), [`--remote-debugging-port=${PORT}`, main], {
    cwd: main,
    env,
    stdio: "inherit",
  });
  child.on("exit", (code) => {
    process.exitCode = code ?? 1;
  });
};

// --- The running app ----------------------------------------------------------------------------

const connect = async () => {
  let targets;
  try {
    targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  } catch {
    throw new Error(`No AuraForge on 127.0.0.1:${PORT}. Start one with: run <fixture>`);
  }
  const page = targets.find(
    (target) => target.type === "page" && target.url.includes("index.html"),
  );
  if (page === undefined) throw new Error("AuraForge's window isn't open yet");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  const pending = new Map();
  let id = 0;
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data);
    pending.get(data.id)?.(data);
    pending.delete(data.id);
  };
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      pending.set(++id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const reply = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (reply.result?.exceptionDetails) {
      throw new Error(reply.result.exceptionDetails.exception?.description ?? "evaluation failed");
    }
    return reply.result?.result?.value;
  };
  return { send, evaluate, close: () => socket.close() };
};

/** Finds the redux store through a React fiber, as the window holds no handle to it. */
const FIND_STORE = `(() => {
  for (const node of document.querySelectorAll("*")) {
    const key = Object.keys(node).find((name) => name.startsWith("__reactFiber"));
    if (!key) continue;
    for (let fiber = node[key]; fiber; fiber = fiber.return) {
      const store = fiber.memoizedProps?.store;
      if (store?.getState) return store;
    }
  }
  throw new Error("redux store not found");
})()`;

/** Waits for the window to finish loading, then refuses an app not running on this fixture. */
const checkProfile = async (app, dir) => {
  for (let tries = 0; ; tries++) {
    try {
      await app.evaluate(`${FIND_STORE} && true`);
      break;
    } catch (error) {
      if (tries >= 60) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  const userData = await app.evaluate(`process.env.ELECTRON_USERDATA ?? ""`);
  if (path.resolve(userData).toLowerCase() !== path.join(dir, "profile").toLowerCase()) {
    throw new Error(
      `The running AuraForge uses ${userData || "another profile"}, not this fixture.`,
    );
  }
};

// --- seed ---------------------------------------------------------------------------------------

const seed = async (name) => {
  const dir = fixtureDir(name);
  const data = JSON.parse(fs.readFileSync(path.join(dir, "fixture.json"), "utf8"));
  if (data.game === undefined) {
    console.log(`${name} has no game to seed.`);
    return;
  }
  const app = await connect();
  try {
    await checkProfile(app, dir);
    // The app won't use a staging folder without its marker, which names this app instance.
    if (data.staging !== undefined) {
      const instance = await app.evaluate(`${FIND_STORE}.getState().app.instanceId`);
      writeFile(
        path.join(data.staging, "__vortex_staging_folder"),
        JSON.stringify({ instance, game: data.game }),
      );
    }
    // only now, as the app marks its downloads folder itself and distrusts one it didn't make
    for (const download of data.downloads ?? []) {
      const target = path.join(dir, "profile", "downloads", data.game, download.name);
      fs.mkdirSync(path.dirname(inside(target)), { recursive: true });
      fs.copyFileSync(path.join(dir, "updates", download.name), target);
    }
    const profileId = `fixture-${name}`;
    const now = Date.now();
    const mods = data.mods.map((entry, index) => ({
      id: entry.id,
      state: "installed",
      type: "",
      installationPath: entry.id,
      rules: entry.rules ?? [],
      attributes: {
        name: entry.name,
        logicalFileName: entry.name,
        version: entry.version,
        installTime: new Date(now - index * 60_000).toISOString(),
        source: "fixture",
        category: entry.category,
        variant: entry.variant,
        // as the update check leaves a mod with a newer file
        ...(entry.nexus === undefined
          ? {}
          : {
              source: "nexus",
              downloadGame: data.game,
              modId: entry.nexus.modId,
              fileId: entry.nexus.fileId,
              newestFileId: entry.nexus.newestFileId,
              newestVersion: entry.nexus.version,
              updateCheckedAt: now,
            }),
      },
    }));
    const modState = Object.fromEntries(
      data.mods.map((entry) => [entry.id, { enabled: entry.enabled === true, enabledTime: now }]),
    );
    const result = await app.evaluate(`(async () => {
      const store = ${FIND_STORE};
      const gameId = ${JSON.stringify(data.game)};
      store.dispatch({ type: "ADD_DISCOVERED_GAME", payload: { id: gameId, result: {
        path: ${JSON.stringify(data.gamePath)}, pathSetManually: true, hidden: false } } });
      store.dispatch({ type: "SET_PROFILE", payload: { id: ${JSON.stringify(profileId)}, gameId,
        name: "Fixture", modState: ${JSON.stringify(modState)}, lastActivated: ${now} } });
      store.dispatch({ type: "ADD_MODS", payload: { gameId, mods: ${JSON.stringify(mods)} } });
      store.dispatch({ type: "SET_NEXT_PROFILE", payload: { profileId: ${JSON.stringify(profileId)} } });
      for (let tries = 0; tries < 100; tries++) {
        if (store.getState().settings.profiles.activeProfileId === ${JSON.stringify(profileId)}) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (${JSON.stringify(data.premium === true)}) {
        store.dispatch({ type: "SET_USER_INFO", payload: { userId: 0, name: "Fixture",
          isPremium: true, isSupporter: false, isLifetime: false } });
      }
      const info = (id, key, value) =>
        store.dispatch({ type: "SET_DOWNLOAD_MODINFO", payload: { id, key, value } });
      for (const file of ${JSON.stringify(data.downloads ?? [])}) {
        // the app may have found the file in its folder already
        const known = Object.entries(store.getState().persistent.downloads.files)
          .find(([, download]) => download.localPath === file.name)?.[0];
        const id = known ?? "fixture-" + file.fileId;
        if (known === undefined) {
          store.dispatch({ type: "ADD_LOCAL_DOWNLOAD", payload: { id, game: gameId,
            localPath: file.name, fileSize: 300 } });
        }
        info(id, "source", "nexus");
        info(id, "name", file.title);
        info(id, "nexus", {
          ids: { gameId: gameId, modId: file.modId, fileId: file.fileId },
          modInfo: { mod_id: file.modId, name: file.title, version: file.version },
          fileInfo: { file_id: file.fileId, name: file.title, version: file.version,
            file_name: file.name },
        });
      }
      const state = store.getState();
      return { active: state.settings.profiles.activeProfileId,
        mods: Object.keys(state.persistent.mods[gameId] ?? {}).length };
    })()`);
    console.log(
      result.active === profileId
        ? `Seeded ${name}: ${result.mods} mods, profile active.`
        : `Seeded ${name}: ${result.mods} mods, but the profile didn't become active (${result.active}).`,
    );
    if (data.archives?.length) {
      console.log(`Archives to install by hand:\n  ${data.archives.join("\n  ")}`);
    }
  } finally {
    app.close();
  }
};

// --- time ---------------------------------------------------------------------------------------

/** Runs in the page: each measure resolves with milliseconds, waiting on what the user would see. */
const MEASURES = `(() => {
  const now = () => performance.now();
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const until = async (check, limit = 10000) => {
    const start = now();
    while (!check()) {
      if (now() - start > limit) throw new Error("timed out");
      await frame();
    }
    await frame();
    return now() - start;
  };
  const visible = (element) => {
    if (!element) return false;
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
  };
  const sidebar = (label) =>
    [...document.querySelectorAll("aside button, nav button")].find((b) => b.textContent.trim() === label);
  // the grid's own box is display: contents, so it's found through the page that's showing
  const grid = () =>
    [...document.querySelectorAll('[id^="page-"]')].find(visible)?.querySelector('[role="grid"]');
  const rows = () => [...(grid()?.querySelectorAll('[role="row"][aria-selected]') ?? [])];
  const setValue = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return {
    page: async (label, id) => {
      const start = now();
      sidebar(label).click();
      await until(() => visible(document.getElementById("page-" + id)));
      return now() - start;
    },
    search: async (text) => {
      // the button toggles the field, so it's pressed only while the field is shut
      if (!document.querySelector('[data-testid="mods-table-search-input"]')) {
        document.querySelector('#page-Mods [data-testid="mods-table-search"]')?.click();
      }
      await until(() => document.querySelector('[data-testid="mods-table-search-input"]'));
      const input = document.querySelector('[data-testid="mods-table-search-input"]');
      const before = grid()?.getAttribute("aria-rowcount");
      const start = now();
      setValue(input, text);
      await until(() => grid()?.getAttribute("aria-rowcount") !== before);
      const elapsed = now() - start;
      setValue(input, "");
      await until(() => grid()?.getAttribute("aria-rowcount") === before);
      return elapsed;
    },
    scroll: async () => {
      const scroller = [...document.querySelectorAll("*")].find(
        (element) => element.contains(grid()) && element.scrollHeight > element.clientHeight + 50 &&
          getComputedStyle(element).overflowY !== "visible",
      ) ?? grid();
      const start = now();
      scroller.scrollTop = scroller.scrollHeight;
      await frame();
      await frame();
      const elapsed = now() - start;
      scroller.scrollTop = 0;
      return elapsed;
    },
    selectAll: async () => {
      const header = grid()?.querySelector('[role="columnheader"] [role="checkbox"], [role="columnheader"] input[type="checkbox"]');
      if (!header) throw new Error("no select-all checkbox");
      const start = now();
      header.click();
      await until(() => rows().length > 0 && rows().every((row) => row.getAttribute("aria-selected") === "true"));
      const elapsed = now() - start;
      header.click();
      return elapsed;
    },
    details: async () => {
      const empty = () => document.body.textContent.includes("Select a mod to see its properties");
      // a cell takes the click, not the row; a second click on a selected mod unselects it
      const cell = () => rows()[0]?.querySelectorAll('[role="gridcell"]')[1];
      if (!empty()) {
        cell().click();
        await until(empty);
      }
      const start = now();
      cell().click();
      await until(() => !empty());
      const elapsed = now() - start;
      cell().click();
      await until(empty);
      return elapsed;
    },
    screen: () => ({ width: innerWidth, height: innerHeight, scale: devicePixelRatio }),
  };
})()`;

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.floor(sorted.length / 2)]);
};

const time = async (name, rounds = 5) => {
  const dir = fixtureDir(name);
  const app = await connect();
  try {
    await checkProfile(app, dir);
    await app.evaluate(`window.__auraforgeMeasures = ${MEASURES}; true`);
    const measure = async (label, call) => {
      const values = [];
      for (let round = 0; round < rounds; round++) {
        values.push(await app.evaluate(`window.__auraforgeMeasures.${call}`));
      }
      // Pages stay loaded once opened, so the first run is the cold one and the rest are warm.
      return {
        label,
        first: Math.round(values[0]),
        median: median(values.slice(1)),
        runs: values.map(Math.round),
      };
    };
    const results = [];
    for (const [label, id] of [
      ["Games", "Games"],
      ["History", "auraforge-history"],
      ["Downloads", "Downloads"],
      ["Mods", "Mods"],
    ]) {
      results.push(
        await measure(`Open ${label}`, `page(${JSON.stringify(label)}, ${JSON.stringify(id)})`),
      );
    }
    const rowCount = await app.evaluate(
      `Number(document.querySelector('#page-Mods [role="grid"]')?.getAttribute("aria-rowcount") ?? 0)`,
    );
    if (rowCount > 1) {
      results.push(await measure("Search the mods", `search("Mod 00")`));
      results.push(await measure("Scroll to the end", "scroll()"));
      results.push(await measure("Select all", "selectAll()"));
      results.push(await measure("Open a mod's details", "details()"));
    }
    const screen = await app.evaluate("window.__auraforgeMeasures.screen()");
    const report = {
      fixture: name,
      measured: new Date().toISOString(),
      screen,
      mods: await app.evaluate(
        `Object.values(${FIND_STORE}.getState().persistent.mods ?? {}).reduce((sum, mods) => sum + Object.keys(mods).length, 0)`,
      ),
      results,
    };
    const out = inside(path.join(dir, "timings", `${report.measured.replace(/[:.]/g, "-")}.json`));
    writeFile(out, JSON.stringify(report, null, 2));
    console.log(
      `${name} at ${screen.width}x${screen.height}, scale ${screen.scale}, ${report.mods} mods`,
    );
    for (const result of results) {
      console.log(
        `  ${result.label.padEnd(22)} first ${String(result.first).padStart(5)} ms, then ${String(result.median).padStart(4)} ms  (${result.runs.join(", ")})`,
      );
    }
    console.log(`Saved ${out}`);
  } finally {
    app.close();
  }
};

// --- Entry --------------------------------------------------------------------------------------

const [command, ...args] = process.argv.slice(2);
try {
  switch (command) {
    case "create":
      create(args);
      break;
    case "run":
      run(args[0]);
      break;
    case "seed":
      await seed(args[0]);
      break;
    case "time":
      await time(args[0], Number(args[1] ?? 5));
      break;
    case "list":
      for (const [name, fixture] of Object.entries(FIXTURE_LIST)) {
        console.log(`${name.padEnd(20)} ${fixture.description}`);
      }
      break;
    case "clean":
      if (fs.existsSync(FIXTURES)) {
        for (const entry of fs.readdirSync(FIXTURES)) {
          fs.rmSync(inside(path.join(FIXTURES, entry)), { recursive: true, force: true });
        }
      }
      console.log("Removed every fixture.");
      break;
    default:
      console.log(
        fs
          .readFileSync(fileURLToPath(import.meta.url), "utf8")
          .split("\n")
          .slice(1, 13)
          .join("\n"),
      );
      process.exitCode = command === undefined ? 0 : 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
