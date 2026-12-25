// Puts the portable build together in dist/AuraForge: Electron, the app and everything it needs, so it
// runs without the checkout. It takes the packages the checkout runs with, native parts included,
// so nothing is downloaded or compiled.
const fs = require("node:fs"),
    path = require("node:path"),
    { createRequire, builtinModules } = require("node:module"),
    { pathToFileURL } = require("node:url");

// Never needed to run: sources, type declarations and what a compiler leaves behind.
const LEFT_OUT =
    /\.(map|d\.[cm]?ts|tsbuildinfo|pdb|ipdb|iobj|obj|lib|exp|tlog|ilk|c|cc|cpp|h|hpp|vcxproj|filters|recipe|pyc|gypi?|flow)$/i;
const FOLDERS_LEFT_OUT = /^(node_modules|\.git|\.github|\.vscode|\.nx|coverage|__tests__)$/;
const PACKAGE_FOLDERS_LEFT_OUT = {
    "@nexusmods/fomod-installer-native": ["bin", "src-native"],
};
// Listed as the app's packages, but only used to build its stylesheet.
const BUILD_ONLY = new Set(["@tailwindcss/cli", "tailwindcss"]);
// Files other programs or plain Node read, which can't look inside the archive.
const UNPACKED = [
    "bundledPlugins",
    "duckdb-extensions",
    "assets/css",
    "assets/loot",
    "node_modules/bootstrap-sass",
    "node_modules/json-socket",
    "node_modules/react-select",
];

// Named in the interface's bundle, but only loaded in development.
const DEVELOPMENT_ONLY = new Set([
    "@tanstack/react-query-devtools/production",
    "@welldone-software/why-did-you-render",
]);

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function copy(from, to, keep = () => true) {
    const stat = fs.statSync(from);
    if (stat.isDirectory()) {
        fs.mkdirSync(to, { recursive: true });
        for (const name of fs.readdirSync(from))
            if (keep(path.join(from, name), name))
                copy(path.join(from, name), path.join(to, name), keep);
    } else {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
    }
}

/** Where a package that `from` depends on really is, the way Node would find it. */
function locate(from, name) {
    for (let dir = from; ; dir = path.dirname(dir)) {
        const candidate = path.join(dir, "node_modules", name);
        if (fs.existsSync(path.join(candidate, "package.json"))) return fs.realpathSync(candidate);
        // pnpm puts a package's own dependencies beside it
        if (path.basename(dir) === "node_modules") {
            const beside = path.join(dir, name);
            if (fs.existsSync(path.join(beside, "package.json"))) return fs.realpathSync(beside);
        }
        if (path.dirname(dir) === dir) return undefined;
    }
}

/**
 * Lays the app's packages out as plain folders. Each goes to the top unless another version is
 * already visible from where it's needed, and then beside the package that needs it.
 */
function placePackages(appSource, app) {
    const placed = new Map([[app, new Map()]]);
    const missing = [];
    const queue = [{ source: appSource, target: app, parents: [app], main: true }];
    while (queue.length > 0) {
        const { source, target, parents, main } = queue.shift();
        const info = readJson(path.join(source, "package.json"));
        const wanted = new Set([
            ...Object.keys(info.dependencies ?? {}),
            ...Object.keys(info.optionalDependencies ?? {}),
            ...(main ? [] : Object.keys(info.peerDependencies ?? {})),
        ]);
        for (const name of wanted) {
            if (name.startsWith("@types/") || name === "electron" || BUILD_ONLY.has(name)) continue;
            const real = locate(source, name);
            if (real === undefined) {
                const optional =
                    info.optionalDependencies?.[name] !== undefined ||
                    info.peerDependencies?.[name] !== undefined;
                if (!optional) missing.push(`${name}, needed by ${info.name}`);
                continue;
            }
            const visible = parents
                .map((parent) => placed.get(parent)?.get(name))
                .findLast((found) => found !== undefined);
            if (visible === real) continue;
            const owner = visible === undefined ? app : target;
            if (!placed.has(owner)) placed.set(owner, new Map());
            placed.get(owner).set(name, real);
            const to = path.join(owner, "node_modules", name);
            const dropped = PACKAGE_FOLDERS_LEFT_OUT[name] ?? [];
            const workspace = !real.includes(`${path.sep}.pnpm${path.sep}`);
            copy(
                real,
                to,
                (file, base) =>
                    !FOLDERS_LEFT_OUT.test(base) &&
                    !LEFT_OUT.test(base) &&
                    !(
                        path.basename(path.dirname(file)) === "prebuilds" &&
                        !base.startsWith("win32-x64")
                    ) &&
                    !dropped.some((folder) => file === path.join(real, folder)) &&
                    !(
                        workspace &&
                        path.dirname(file) === real &&
                        !/^(dist|build|package\.json)$/.test(base)
                    ),
            );
            queue.push({
                source: real,
                target: to,
                parents: owner === app ? [app, to] : [...parents, to],
            });
        }
    }
    if (missing.length > 0) throw Error("Packages not found: " + missing.join("; "));
    return [...placed.values()].reduce((sum, names) => sum + names.size, 0);
}

function* files(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, item.name);
        if (item.isDirectory()) yield* files(file);
        else yield file;
    }
}

/** Every package the bundles ask for must be found inside the build, not in the checkout. */
function checkRequires(app) {
    const builtin = new Set([...builtinModules, "electron", "original-fs"]);
    const lost = new Set();
    for (const name of fs.readdirSync(app)) {
        if (!/\.c?js$/.test(name)) continue;
        const file = path.join(app, name),
            find = createRequire(file);
        for (const [, id] of fs
            .readFileSync(file, "utf8")
            .matchAll(/\brequire\("([^".][^"]*)"\)/g)) {
            if (builtin.has(id) || id.startsWith("node:") || DEVELOPMENT_ONLY.has(id)) continue;
            try {
                if (!find.resolve(id).startsWith(app + path.sep)) lost.add(`${id} (${name})`);
            } catch {
                lost.add(`${id} (${name})`);
            }
        }
    }
    return [...lost];
}

/**
 * Compilers write the folder they ran in into programs. Overwrites it, at the same length so
 * nothing in the file moves, and returns how many files had it.
 */
function hideBuildFolder(app, root) {
    const parts = root.split(/[\\/]/).map((part) => part.replace(/[^\w:]/g, "\\$&"));
    const joined = (separator, wide) =>
        parts.map((part) => (wide ? part.replace(/\\?./g, "$&\\0") : part)).join(separator);
    const written = new RegExp(
        [joined("(?:\\\\{1,2}|/)", false), joined("(?:\\\\|/)\\0", true)].join("|"),
        "gi",
    );
    let count = 0;
    for (const file of files(app)) {
        const text = fs.readFileSync(file, "latin1");
        const hidden = text.replace(written, (found) => found.replace(/\w/g, "x"));
        if (hidden === text) continue;
        fs.writeFileSync(file, hidden, "latin1");
        count += 1;
    }
    return count;
}

/** Empties the last build, but never touches the data someone keeps in it. */
function clearTarget(out) {
    if (!fs.existsSync(out)) return;
    // Windows refuses this while it's running, before anything else is gone
    fs.rmSync(path.join(out, "AuraForge.exe"), { force: true });
    for (const name of fs.readdirSync(out))
        if (name !== "AuraForgeData")
            fs.rmSync(path.join(out, name), { recursive: true, force: true });
}

exports.buildPackage = async (root) => {
    const main = path.join(root, "src/main"),
        built = path.join(main, "build"),
        app = process.env.AURAFORGE_OUT,
        out = path.join(root, "dist/AuraForge");
    if (!app || path.basename(path.dirname(app)) !== "package") throw Error("No work folder");
    fs.rmSync(app, { recursive: true, force: true });
    fs.mkdirSync(app, { recursive: true });

    console.log("Building the app...");
    process.chdir(main);
    await import(pathToFileURL(path.join(main, "build.mjs")).href);
    process.chdir(path.join(root, "src/preload"));
    await import(pathToFileURL(path.join(root, "src/preload/build.mjs")).href);
    await require("./renderer.cjs").buildRenderer(root, app);
    process.chdir(root);

    console.log("Adding assets and extensions...");
    const runtimeOnly = (_file, base) => !/\.(map|pdb)$/i.test(base) && base !== "Thumbs.db";
    for (const name of ["assets", "bundledPlugins", "duckdb-extensions"])
        copy(path.join(built, name), path.join(app, name), runtimeOnly);
    for (const page of ["index.html", "splash.html"])
        copy(path.join(root, "src/renderer/src", page), path.join(app, page));
    copy(path.join(root, "src/queries"), path.join(app, "queries"));
    copy(path.join(root, "LICENSE.md"), path.join(app, "LICENSE.md"));
    const info = readJson(path.join(main, "package.json"));
    fs.writeFileSync(
        path.join(app, "package.json"),
        JSON.stringify(
            {
                name: "auraforge",
                productName: info.productName,
                version: info.version,
                license: info.license,
                type: "commonjs",
                main: "main.cjs",
            },
            null,
            2,
        ),
    );

    console.log("Adding packages...");
    console.log(placePackages(main, app), "packages");
    for (const file of files(app)) if (file.endsWith(".map")) fs.rmSync(file);
    const lost = checkRequires(app);
    if (lost.length > 0) throw Error("Not in the build: " + lost.join(", "));

    console.log("Hid the build folder in", hideBuildFolder(app, root), "files");

    console.log("Putting it together...");
    clearTarget(out);
    const electron = path.join(main, "node_modules/electron/dist");
    copy(
        electron,
        out,
        (_file, base) =>
            base !== "default_app.asar" && base !== "electron.exe" && base !== "version",
    );
    fs.copyFileSync(path.join(electron, "electron.exe"), path.join(out, "AuraForge.exe"));
    fs.renameSync(path.join(out, "LICENSE"), path.join(out, "LICENSE.electron.txt"));
    copy(path.join(root, "LICENSE.md"), path.join(out, "LICENSE.md"));
    copy(path.join(root, "NOTICE.md"), path.join(out, "NOTICE.md"));
    copy(path.join(root, "locales"), path.join(out, "resources/locales"));
    copy(path.join(__dirname, "portable-readme.txt"), path.join(out, "READ ME.txt"));

    // A package with a program or a native part is unpacked whole: Windows can't load from an archive.
    const unpacked = new Set(UNPACKED);
    for (const file of files(path.join(app, "node_modules"))) {
        if (!/\.(node|exe|dll)$/i.test(file)) continue;
        const parts = path.relative(app, file).split(path.sep);
        const at = parts.lastIndexOf("node_modules") + 1;
        unpacked.add(parts.slice(0, at + (parts[at].startsWith("@") ? 2 : 1)).join("/"));
    }
    const load = (from, name) => createRequire(createRequire(from).resolve(name));
    const builder = createRequire(path.join(main, "package.json")).resolve(
        "electron-builder/package.json",
    );
    const asar = load(builder, "app-builder-lib/package.json")("@electron/asar");
    await asar.createPackageWithOptions(app, path.join(out, "resources/app.asar"), {
        unpack: "{*.exe,*.dll,*.node}",
        unpackDir: `{${[...unpacked].join(",")}}`,
    });
    // the About page opens this one as a plain file
    copy(path.join(root, "LICENSE.md"), path.join(out, "resources/app.asar.unpacked/LICENSE.md"));
    const absent = [...unpacked].filter(
        (name) => !fs.existsSync(path.join(out, "resources/app.asar.unpacked", name)),
    );
    if (absent.length > 0) throw Error("Not unpacked: " + absent.join(", "));
    fs.rmSync(app, { recursive: true, force: true });
};
