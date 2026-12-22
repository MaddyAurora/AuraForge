// Run by the finished portable build itself (as plain Node): loads every package with a native part
// from the build, and runs the small program that looks for .NET.
const fs = require("node:fs"),
    path = require("node:path"),
    { createRequire } = require("node:module"),
    { spawnSync } = require("node:child_process");

const resources = process.argv[2],
    unpacked = path.join(resources, "app.asar.unpacked"),
    load = createRequire(path.join(resources, "app.asar", "main.cjs"));

const natives = new Set();
const search = (dir) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, item.name);
        if (item.isDirectory()) search(file);
        else if (/\.(node|dll|exe)$/i.test(item.name)) {
            const parts = path.relative(unpacked, file).split(path.sep);
            const at = parts.lastIndexOf("node_modules") + 1;
            natives.add(parts.slice(0, at + (parts[at].startsWith("@") ? 2 : 1)).join("/"));
        }
    }
};
search(path.join(unpacked, "node_modules"));

const failed = [];
const attempt = (name, action) => {
    try {
        action();
    } catch (error) {
        // the running app provides this one itself
        if (/Cannot find module '(vortex-api|@nexusmods\/vortex-api)'/.test(error.message)) return;
        failed.push(`${name}: ${error.message.split("\n")[0]}`);
    }
};
for (const name of natives) {
    // a package that holds only the binary for one platform is loaded by the one that uses it
    const main = /-win32-x64|bindings-win32/.test(name) ? undefined : name;
    if (main !== undefined) attempt(name, () => load(path.join(resources, "app.asar", main)));
}
attempt("loot", () => load(path.join(unpacked, "assets/loot/build/Release/node-loot.node")));
attempt("theme fonts", () =>
    load(path.join(unpacked, "bundledPlugins/theme-switcher/fontmanager.node")),
);
attempt("DuckDB", () => load("@duckdb/node-api"));
attempt(".NET check", () => {
    const { error } = spawnSync(path.join(unpacked, "assets/dotnetprobe.exe"), ["9"], {
        timeout: 20000,
    });
    if (error) throw error;
});
if (failed.length > 0) {
    console.error("Native parts that don't load:\n  " + failed.join("\n  "));
    process.exitCode = 1;
} else console.log(natives.size + 3, "native parts load");
