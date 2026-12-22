#!/usr/bin/env node
// AuraForge crash tests: kills the app halfway through a change to the mods, starts it again, goes
// on as a user would, and compares every file with what it should be. It runs on the
// "interruptions" fixture, a fake game, and only ever kills the AuraForge it started itself.
//
//   node scripts/auraforge-interruptions.mjs                 every scenario
//   node scripts/auraforge-interruptions.mjs <scenario...>   some of them
//   node scripts/auraforge-interruptions.mjs list            name them
//
// It needs a built app, like auraforge-fixtures.mjs, and no other AuraForge running.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "scripts", "auraforge-fixtures.mjs");
const DIR = path.join(ROOT, "AuraForgeData", "DevTools", "Scratch", "fixtures", "interruptions");
const READY = `${DIR}-ready`;
const GAME = path.join(DIR, "games", "Cyberpunk 2077");
const STAGING = path.join(DIR, "profile", "cyberpunk2077", "mods");
const MOVED = path.join(DIR, "moved-mods");
const MAIN = path.join(ROOT, "src", "main");
const PORT = Number(process.env.AURAFORGE_DEBUG_PORT ?? 9222);
const RECOVERY = path.join(DIR, "profile", "Recovery");
const PROFILE = "fixture-interruptions";
const BULK = path.join(GAME, "archive", "pc", "mod", "bulk");
const CONFIG = path.join(GAME, "engine", "config");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- The app ------------------------------------------------------------------------------------

const targets = async () => {
  try {
    return await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  } catch {
    return undefined;
  }
};

/** Runs in the page: the store, the extension API and a few helpers, found through React. */
const HELPERS = `(() => {
  const fibers = [...document.querySelectorAll("*")].flatMap((node) => {
    const key = Object.keys(node).find((name) => name.startsWith("__reactFiber"));
    return key === undefined ? [] : [node[key]];
  });
  for (const start of fibers) {
    for (let fiber = start; fiber; fiber = fiber.return) {
      const props = fiber.memoizedProps ?? {};
      if (props.store?.getState) window.__store ??= props.store;
      const api = props.api ?? props.value?.api;
      if (api?.events && api.ext) window.__api ??= api;
    }
  }
  window.__wait = async (check, seconds = 60) => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; ) {
      const value = check();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("timed out: " + check);
  };
  window.__find = (id) => document.querySelector('[data-testid="' + id + '"]');
  window.__press = (text, within = document) => {
    const found = [...within.querySelectorAll("button")].find(
      (button) => (button.getAttribute("aria-label") || button.innerText).trim() === text);
    found?.click();
    return found !== undefined;
  };
  window.__call = (event, ...args) => new Promise((resolve) => {
    window.__api.events.emit(event, ...args.map((arg) =>
      arg === "callback" ? (err) => resolve(err ? String(err.message ?? err) : "done") : arg));
  });
  return !!window.__store && !!window.__api &&
    window.__store.getState().settings.profiles !== undefined;
})()`;

class App {
  static async start() {
    if ((await targets()) !== undefined) throw new Error("Another AuraForge is open. Close it.");
    const dist = path.join(MAIN, "node_modules", "electron", "dist");
    const exe = {
      win32: "electron.exe",
      darwin: path.join("Electron.app", "Contents", "MacOS", "Electron"),
    }[process.platform];
    const child = spawn(
      path.join(dist, exe ?? "electron"),
      [`--remote-debugging-port=${PORT}`, MAIN],
      {
        cwd: MAIN,
        env: {
          ...process.env,
          VORTEX_E2E: "1",
          ELECTRON_APPDATA: path.join(DIR, "appdata"),
          ELECTRON_USERDATA: path.join(DIR, "profile"),
          ELECTRON_DOCUMENTS: path.join(DIR, "documents"),
          LOCALAPPDATA: path.join(DIR, "localappdata"),
        },
        stdio: "ignore",
      },
    );
    const app = new App(child);
    App.current = app;
    await app.connect();
    return app;
  }

  constructor(child) {
    this.child = child;
    this.exited = new Promise((resolve) => child.on("exit", resolve));
    this.pending = new Map();
    this.id = 0;
  }

  async connect() {
    for (let tries = 0; ; tries++) {
      const page = (await targets())?.find(
        (target) => target.type === "page" && target.url.includes("index.html"),
      );
      if (page !== undefined) {
        this.socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          this.socket.onopen = resolve;
          this.socket.onerror = reject;
        });
        this.socket.onmessage = ({ data }) => {
          const reply = JSON.parse(data);
          this.pending.get(reply.id)?.(reply);
          this.pending.delete(reply.id);
        };
        break;
      }
      if (tries > 90) throw new Error("AuraForge's window didn't open");
      await sleep(1000);
    }
    for (let tries = 0; !(await this.run(HELPERS).catch(() => false)); tries++) {
      if (tries > 90) throw new Error("AuraForge didn't finish loading");
      await sleep(1000);
    }
  }

  /** Runs code in the page and resolves to its result. */
  async run(expression) {
    const reply = await new Promise((resolve) => {
      this.pending.set(++this.id, resolve);
      this.socket.send(
        JSON.stringify({
          id: this.id,
          method: "Runtime.evaluate",
          params: { expression, returnByValue: true, awaitPromise: true },
        }),
      );
    });
    if (reply.result?.exceptionDetails) {
      throw new Error(reply.result.exceptionDetails.exception?.description ?? "evaluation failed");
    }
    return reply.result?.result?.value;
  }

  /** Waits for the profile and whatever the start does by itself. */
  async settle() {
    await this.run(`__wait(() => __store.getState().settings.profiles.activeProfileId ===
      ${JSON.stringify(PROFILE)})`);
    await sleep(6000);
    await this.run(`__press("Not now")`);
    await this.idle();
  }

  idle(seconds = 120) {
    return this.run(`__wait(() => Object.values(__store.getState().session.base.activity ?? {})
      .every((running) => !running?.length), ${seconds})`);
  }

  /** What the app is asking or telling the user. */
  async says() {
    return this.run(`(() => {
      const { notifications } = __store.getState().session;
      const problems = __find("deploy-problems")?.innerText.slice(0, 600);
      return {
        dialogs: notifications.dialogs.map(({ title, content, actions }) => ({ title,
          text: String(content.text ?? content.bbcode ?? content.message ?? "").slice(0, 300),
          actions })),
        notes: notifications.notifications.filter(({ type }) => type !== "activity")
          .map(({ type, title, message }) => [type, title, message].filter(Boolean).join(": ")),
        ...(problems === undefined ? {} : { problems }),
      };
    })()`);
  }

  /** Ends the app and its own processes at once, as a crash or the power button would. */
  async kill() {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(this.child.pid), "/T", "/F"]);
    } else {
      this.child.kill("SIGKILL");
    }
    await this.exited;
    await this.closed();
  }

  async close() {
    void this.run("window.close()").catch(() => undefined);
    await Promise.race([
      this.exited,
      sleep(30000).then(() => {
        throw new Error("AuraForge didn't close");
      }),
    ]);
    await this.closed();
  }

  async closed() {
    this.socket?.close();
    App.current = undefined;
    while ((await targets()) !== undefined) await sleep(200);
    await sleep(500);
  }

  // --- What a user does ---

  enable(mods, enabled = true) {
    return this.run(`${JSON.stringify(mods)}.forEach((modId) => __store.dispatch({
      type: "SET_MOD_ENABLED",
      payload: { profileId: ${JSON.stringify(PROFILE)}, modId, enable: ${enabled} } }))`);
  }

  startDeploy() {
    return this.run(
      `void (window.__result = __call("deploy-mods", "callback", undefined, undefined, { manual: true }))`,
    );
  }

  startPurge() {
    return this.run(`void (window.__result = __call("purge-mods", false, "callback"))`);
  }

  startInstall(archive) {
    const file = JSON.stringify(path.join(DIR, "archives", archive));
    return this.run(`void (window.__result = __call("start-install", ${file}, "callback"))`);
  }

  mods() {
    return this.run(`Object.keys(__store.getState().persistent.mods.cyberpunk2077 ?? {})`);
  }

  /** Presses Restore all on the newest backup in History. */
  startRestore() {
    return this.run(`(async () => {
      __api.events.emit("show-main-page", "auraforge-history");
      await __wait(() => __find("recovery-cache"));
      await __wait(() => {
        if (__find("recovery-restore-all")) return true;
        const closed = [...__find("recovery-cache").querySelectorAll('[aria-expanded="false"]')];
        closed.forEach((button) => button.click());
        return false;
      }, 20);
      __find("recovery-restore-all").click();
      (await __wait(() => __find("recovery-confirm-restore-all"))).click();
    })()`);
  }

  async restore() {
    await this.startRestore();
    return this.run(`__wait(() => __store.getState().session.notifications.notifications
      .find(({ title }) => /restored/.test(title))?.title ??
      __find("recovery-cache").innerText.match(/Restored .*/)?.[0], 120)`);
  }

  /** Restores the one mod of the newest backup. */
  async restoreOne() {
    return this.run(`(async () => {
      __api.events.emit("show-main-page", "auraforge-history");
      await __wait(() => __find("recovery-cache"));
      await __wait(() => {
        if (__find("recovery-restore")) return true;
        [...__find("recovery-cache").querySelectorAll('[aria-expanded="false"]')]
          .forEach((button) => button.click());
        return false;
      }, 20);
      // the list closes the question when it reloads
      const confirm = await __wait(() => {
        const button = __find("recovery-confirm-restore");
        if (!button) __find("recovery-restore")?.click();
        return button;
      });
      const text = confirm.innerText;
      confirm.click();
      await __wait(() => !document.contains(confirm));
      return text;
    })()`);
  }

  /** Waits for what was started, taking whatever answer the app preselects on the way. */
  async finish(seconds = 120) {
    const asked = [];
    for (const end = Date.now() + seconds * 1000; ; ) {
      const result = await this.run(
        `Promise.race([__result, new Promise((resolve) => setTimeout(resolve, 300))])`,
      );
      if (result !== undefined) {
        await this.idle();
        return { result, asked };
      }
      const answered = await this.run(`(() => {
        const go = __find("deploy-problems-deploy") ?? __find("deploy-problems-anyway");
        if (go && !go.disabled) {
          const text = __find("deploy-problems").innerText.slice(0, 900);
          go.click();
          return text;
        }
        if (__press("Yes, Install To Staging Anyway")) return "fallback installer";
        const outside = document.querySelector("#ext-change-dialog");
        return outside && __press("Confirm", outside) ? outside.innerText.slice(0, 900) : undefined;
      })()`);
      if (answered !== undefined) asked.push(answered);
      if (Date.now() > end) {
        throw new Error(`Never finished. The app says ${JSON.stringify(await this.says())}`);
      }
    }
  }
}

// --- The disk -----------------------------------------------------------------------------------

const count = (folder) => {
  try {
    return fs.readdirSync(folder).length;
  } catch {
    return 0;
  }
};

/** Every file below a folder with its contents, without the marks and records the app keeps. */
const contents = (folder) => {
  const found = new Map();
  const visit = (at) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (!/^(__|vortex\.|auraforge\.)/.test(entry.name)) {
        found.set(path.relative(folder, full), fs.readFileSync(full, "utf8"));
      }
    }
  };
  if (fs.existsSync(folder)) visit(folder);
  return found;
};

const compare = (label, actual, expected) => {
  const missing = [...expected.keys()].filter((file) => !actual.has(file));
  const extra = [...actual.keys()].filter((file) => !expected.has(file));
  const changed = [...expected].filter(
    ([file, text]) => actual.has(file) && actual.get(file) !== text,
  );
  return [
    ["missing", missing],
    ["unexpected", extra],
    ["changed", changed.map(([file]) => file)],
  ]
    .filter(([, files]) => files.length > 0)
    .map(([what, files]) => `${label}: ${files.length} ${what}, such as ${files[0]}`);
};

const original = (part) => contents(path.join(READY, path.relative(DIR, part)));
const gameAsNew = () => compare("Game", contents(GAME), original(GAME));
const modsIntact = (at = STAGING) => compare("Mods", contents(at), original(STAGING));

/** The game with these mods in it, the last one winning. */
const gameWith = (...mods) => {
  const expected = original(GAME);
  const staged = original(STAGING);
  for (const mod of mods) {
    for (const [file, text] of staged) {
      const [folder, ...rest] = file.split(path.sep);
      if (folder === mod) expected.set(path.join(...rest), text);
    }
  }
  const actual = contents(GAME);
  for (const file of actual.keys()) if (file.endsWith(".vortex_backup")) actual.delete(file);
  return compare("Game", actual, expected);
};

/** Kills the app as soon as the disk looks halfway. */
const killWhen = async (app, halfway) => {
  for (const end = Date.now() + 60000; !halfway(); ) {
    if (Date.now() > end) throw new Error("The change never got halfway");
    await sleep(1);
  }
  await app.kill();
};

/** How many files are below a folder, without the app's own. */
const filesBelow = (folder) => {
  let files = 0;
  let entries;
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) files += filesBelow(path.join(folder, entry.name));
    else if (!/^(__|vortex\.|auraforge\.)/.test(entry.name)) files++;
  }
  return files;
};

const expectMods = (known, expected) =>
  JSON.stringify([...known].sort()) === JSON.stringify([...expected].sort())
    ? []
    : [`The mods are ${known}, not ${expected}`];

/** Removes two deployed mods, is killed on the way, and restores them. */
const removal = async (log, halfway) => {
  let app = await App.start();
  await app.settle();
  await app.enable(["bulk-a", "replacer"]);
  await app.startDeploy();
  await app.finish();
  await app.run(`void (window.__result = __call("remove-mods", "cyberpunk2077",
    ["bulk-a", "replacer"], "callback"))`);
  await killWhen(app, halfway);
  log(`killed with ${filesBelow(STAGING)} of 7500 mod files left`);
  app = await App.start();
  await app.settle();
  log("start says", await app.says());
  const left = await app.mods();
  log("mods", left);
  const complete = left.length === 3 && modsIntact().length === 0;
  if (!complete) log("restored", await app.restore());
  const wrong = [
    ...modsIntact(),
    ...expectMods(await app.mods(), ["bulk-a", "bulk-b", "replacer"]),
  ];
  await app.startDeploy();
  log("deploy", await app.finish());
  wrong.push(...gameWith("bulk-a", "replacer"));
  await app.startPurge();
  await app.finish();
  await app.close();
  return [...wrong, ...gameAsNew(), ...modsIntact()];
};

/** Installs a mod's new version over the old one, is killed on the way, and goes back or on. */
const update = async (log, halfway) => {
  let app = await App.start();
  await app.settle();
  await app.startInstall("Big Mod.zip");
  await app.finish();
  await app.startInstall(path.join("update", "Big Mod.zip"));
  await app.run(`(async () => {
    const [dialog] = await __wait(() => {
      const { dialogs } = __store.getState().session.notifications;
      return dialogs.length > 0 && dialogs;
    });
    window.__asked = JSON.stringify([dialog.title, dialog.content.choices?.map(({ id }) => id),
      dialog.actions]);
    [...document.querySelectorAll('input[type="radio"]')]
      .find((input) => /replace/i.test(input.id + input.closest("label")?.innerText))?.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    __press("Continue") || __press("Replace");
  })()`);
  log("asked", await app.run("__asked"));
  void app
    .run(`(async () => { while (!__press("Yes, Install To Staging Anyway"))
      await new Promise((resolve) => setTimeout(resolve, 100)); })()`)
    .catch(() => undefined);
  await killWhen(app, halfway);
  log(`killed with ${filesBelow(STAGING) - 7500} files of the mod`);
  app = await App.start();
  await app.settle();
  log("start says", await app.says());
  log("mods", await app.mods());
  log("restored", await app.restoreOne());
  const known = await app.mods();
  await app.close();
  const texts = [...contents(path.join(STAGING, "Big Mod")).values()];
  const old = texts.filter((text) => text.startsWith("one ")).length;
  return [
    ...expectMods(known, ["bulk-a", "bulk-b", "replacer", "Big Mod"]),
    ...(old === 3000 && texts.length === 3000 ? [] : [`${old} of ${texts.length} files are old`]),
  ];
};

/** Moves the staging folder, is killed on the way, and finds the mods in one of the two. */
const move = async (log, halfway) => {
  let app = await App.start();
  await app.settle();
  await app.enable(["bulk-a", "replacer"]);
  await app.startDeploy();
  await app.finish();
  await app.run(`(async () => {
    __api.selectDir = () => Promise.resolve(${JSON.stringify(MOVED)});
    __api.events.emit("show-main-page", "auraforge-storage");
    (await __wait(() => __find("move-staging"))).click();
    await __wait(() => __find("move-folder") && __press("Move", __find("move-folder")));
  })()`);
  await killWhen(app, halfway);
  log(
    `killed with ${filesBelow(STAGING)} files in the old folder, ${filesBelow(MOVED)} in the new`,
  );
  app = await App.start();
  await app.settle();
  log("start says", await app.says());
  const inUse = await app.run(`__store.getState().settings.mods.installPath.cyberpunk2077 ?? ""`);
  log("in use", inUse);
  // the warning about what the move left behind comes with a fix
  const spare = inUse.includes("moved-mods") ? STAGING : MOVED;
  const pressed = await app.run(`(async () => {
    const pressed = __press("Fix");
    await new Promise((resolve) => setTimeout(resolve, 5000));
    return pressed;
  })()`);
  log("fix", { pressed, left: filesBelow(spare) });
  const leftover = filesBelow(spare) === 0 ? [] : [`${filesBelow(spare)} files left in ${spare}`];
  const now = inUse.includes("moved-mods") ? MOVED : STAGING;
  const wrong = [
    ...modsIntact(now),
    ...expectMods(await app.mods(), ["bulk-a", "bulk-b", "replacer"]),
  ];
  await app.startDeploy();
  log("deploy", await app.finish());
  wrong.push(...gameWith("bulk-a", "replacer"));
  await app.startPurge();
  await app.finish();
  await app.close();
  return [...leftover, ...wrong, ...gameAsNew(), ...modsIntact(now)];
};

// --- Scenarios ----------------------------------------------------------------------------------

/** Each does something, is killed, starts again, and returns what's wrong afterwards. */
const SCENARIOS = {
  async "deploy, then switch off"(log) {
    let app = await App.start();
    await app.settle();
    await app.enable(["bulk-a", "replacer"]);
    await app.startDeploy();
    await killWhen(app, () => count(BULK) > 1000 && count(CONFIG) > 1700);
    log(`killed with ${count(BULK)} links, ${count(CONFIG) - 1500} originals set aside`);
    app = await App.start();
    await app.settle();
    log("start says", await app.says());
    await app.enable(["bulk-a", "replacer"], false);
    await app.startDeploy();
    log("deploy", await app.finish());
    await app.close();
    return [...gameAsNew(), ...modsIntact()];
  },

  async "deploy, then deploy again"(log) {
    let app = await App.start();
    await app.settle();
    await app.enable(["bulk-a", "replacer"]);
    await app.startDeploy();
    await killWhen(app, () => count(BULK) > 1000 && count(CONFIG) > 1700);
    app = await App.start();
    await app.settle();
    await app.startDeploy();
    log("deploy", await app.finish());
    const wrong = [...gameWith("bulk-a", "replacer"), ...modsIntact()];
    await app.startPurge();
    log("purge", await app.finish());
    await app.close();
    return [...wrong, ...gameAsNew(), ...modsIntact()];
  },

  async "deploy that changes the winner"(log) {
    let app = await App.start();
    await app.settle();
    await app.enable(["bulk-a"]);
    await app.startDeploy();
    await app.finish();
    await app.enable(["bulk-b"]);
    await app.startDeploy();
    let gone = false;
    await killWhen(app, () => {
      const links = count(BULK);
      gone ||= links < 2500;
      return gone && links > 1200;
    });
    const texts = [...contents(BULK).values()];
    log(
      `killed with ${texts.filter((text) => text.startsWith("B")).length} of ${texts.length} new`,
    );
    app = await App.start();
    await app.settle();
    log("start says", await app.says());
    await app.startDeploy();
    log("deploy", await app.finish());
    const wrong = [...gameWith("bulk-a", "bulk-b"), ...modsIntact()];
    await app.startPurge();
    await app.finish();
    await app.close();
    return [...wrong, ...gameAsNew(), ...modsIntact()];
  },

  async "removal, while backing up"(log) {
    return removal(log, () => count(RECOVERY) > 0 && filesBelow(RECOVERY) > 1500);
  },

  async "removal, while deleting"(log) {
    return removal(log, () => filesBelow(path.join(STAGING, "bulk-a")) < 2500);
  },

  async "restore from a backup"(log) {
    let app = await App.start();
    await app.settle();
    await app.run(`void (window.__result = __call("remove-mods", "cyberpunk2077",
      ["bulk-a", "replacer"], "callback"))`);
    await app.finish();
    await app.startRestore();
    await killWhen(app, () => filesBelow(STAGING) > 3000 + 1000);
    log(`killed with ${filesBelow(STAGING) - 3000} files back`);
    app = await App.start();
    await app.settle();
    log("start says", await app.says());
    log("restored", await app.restore());
    const known = await app.mods();
    await app.close();
    return [...modsIntact(), ...expectMods(known, ["bulk-a", "bulk-b", "replacer"])];
  },

  async install(log) {
    let app = await App.start();
    await app.settle();
    await app.startInstall("Big Mod.zip");
    await killWhen(app, () => filesBelow(STAGING) > 7500 + 800);
    log(`killed with ${filesBelow(STAGING) - 7500} files installed`);
    app = await App.start();
    await app.settle();
    log("start says", await app.says());
    log("left behind", fs.readdirSync(STAGING));
    const wrong = [
      ...modsIntact(),
      ...expectMods(await app.mods(), ["bulk-a", "bulk-b", "replacer"]),
    ];
    await app.startInstall("Big Mod.zip");
    log("install", await app.finish());
    const known = await app.mods();
    const files = known.map((id) => filesBelow(path.join(STAGING, id)));
    await app.close();
    return [
      ...wrong,
      ...(known.length === 4 && files.includes(3000) && files.length === 4
        ? []
        : [`Installed again, but the mods are ${known} with ${files} files`]),
    ];
  },

  async "update, while deleting the old version"(log) {
    return update(log, () => filesBelow(path.join(STAGING, "Big Mod")) < 2500);
  },

  async "update, while installing the new version"(log) {
    let gone = false;
    return update(log, () => {
      const files = filesBelow(STAGING);
      gone ||= files <= 7500;
      return gone && files > 7500 + 800;
    });
  },

  async "cleaning up files"(log) {
    const downloads = path.join(DIR, "profile", "downloads", "cyberpunk2077");
    const archive = fs.readFileSync(path.join(DIR, "archives", "update", "Big Mod.zip"));
    fs.mkdirSync(downloads, { recursive: true });
    for (let index = 1; index <= 400; index++) {
      fs.writeFileSync(
        path.join(downloads, `unused ${index}.zip`),
        archive.subarray(0, 100 + index),
      );
    }
    const before = contents(downloads);
    let app = await App.start();
    await app.settle();
    await app.run(`(async () => {
      __api.events.emit("show-main-page", "auraforge-storage");
      (await __wait(() => __find("storage-find-leftovers"))).click();
      (await __wait(() => __find("leftovers-neverInstalled-all"))).click();
      (await __wait(() => !__find("leftovers-confirm").disabled && __find("leftovers-confirm"))).click();
    })()`);
    await killWhen(app, () => count(downloads) < 300);
    log(`killed with ${filesBelow(downloads)} of 400 archives left in place`);
    app = await App.start();
    await app.settle();
    log("start says", await app.says());
    await app.run(`(async () => {
      __api.events.emit("show-main-page", "auraforge-storage");
      (await __wait(() => __find("held-put-back"))).click();
      await __wait(() => !__find("held-put-back"));
    })()`);
    const listed = await app.run(
      `Object.values(__store.getState().persistent.downloads.files).length`,
    );
    await app.close();
    return [
      ...compare("Downloads", contents(downloads), before),
      ...(listed === 400 ? [] : [`${listed} of 400 downloads are listed`]),
    ];
  },

  async "moving the mods, while copying"(log) {
    return move(log, () => filesBelow(MOVED) > 3000);
  },

  async "moving the mods, while deleting the old folder"(log) {
    return move(log, () => filesBelow(MOVED) >= 7500 && filesBelow(STAGING) < 7000);
  },

  async purge(log) {
    let app = await App.start();
    await app.settle();
    await app.enable(["bulk-a", "replacer"]);
    await app.startDeploy();
    await app.finish();
    await app.startPurge();
    await killWhen(app, () => count(BULK) < 2000);
    log(`killed with ${count(BULK)} links left`);
    app = await App.start();
    await app.settle();
    log("start says", await app.says());
    await app.enable(["bulk-a", "replacer"], false);
    await app.startDeploy();
    log("deploy", await app.finish());
    await app.close();
    return [...gameAsNew(), ...modsIntact()];
  },
};

// --- Entry --------------------------------------------------------------------------------------

/** The fixture with its mods in the profile, kept to start every scenario from. */
const prepare = async () => {
  for (const args of [["create", "interruptions"]]) {
    const { status } = spawnSync(process.execPath, [TOOL, ...args], { stdio: "inherit" });
    if (status !== 0) throw new Error("Creating the fixture failed");
  }
  const app = await App.start();
  const { status } = spawnSync(process.execPath, [TOOL, "seed", "interruptions"], {
    stdio: "inherit",
  });
  if (status !== 0) throw new Error("Seeding the fixture failed");
  await app.settle();
  await app.startDeploy();
  await app.finish();
  await app.startPurge();
  await app.finish();
  await app.close();
  fs.rmSync(READY, { recursive: true, force: true });
  fs.cpSync(DIR, READY, { recursive: true });
};

const names = process.argv.slice(2);
if (names[0] === "list") {
  console.log(Object.keys(SCENARIOS).join("\n"));
} else {
  const unknown = names.find((name) => !(name in SCENARIOS));
  if (unknown !== undefined) throw new Error(`No scenario "${unknown}"`);
  if (!fs.existsSync(READY)) await prepare();
  let failed = 0;
  for (const name of names.length > 0 ? names : Object.keys(SCENARIOS)) {
    fs.rmSync(DIR, { recursive: true, force: true });
    fs.cpSync(READY, DIR, { recursive: true });
    console.log(`\n== ${name}`);
    const log = (text, value) =>
      console.log(`   ${text}${value === undefined ? "" : ` ${JSON.stringify(value)}`}`);
    let wrong;
    try {
      wrong = await SCENARIOS[name](log);
    } catch (error) {
      wrong = [error instanceof Error ? error.message : String(error)];
      if (App.current !== undefined) {
        const shown = await App.current
          .run(`document.querySelector('[id^="page-"]') && [...document.querySelectorAll('[id^="page-"]')]
            .find((page) => page.offsetParent !== null)?.innerText.slice(0, 1500)`)
          .catch(() => undefined);
        log("the page shows", shown);
        log("the app says", await App.current.says().catch(() => undefined));
        await App.current.kill();
      }
    }
    if (wrong.length > 0) failed++;
    console.log(wrong.length === 0 ? "   OK" : wrong.map((line) => `   WRONG ${line}`).join("\n"));
    if ((await targets()) !== undefined) throw new Error("AuraForge is still running. Close it.");
  }
  console.log(`\n${failed === 0 ? "Everything recovered." : `${failed} did not recover.`}`);
  process.exitCode = failed === 0 ? 0 : 1;
}
