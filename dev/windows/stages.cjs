const fs = require("node:fs"),
    path = require("node:path"),
    { createRequire } = require("node:module");
const stage = process.env.AURAFORGE_STEP,
    root = process.cwd(),
    main = path.join(root, "src/main");
if (stage === "main") {
    process.chdir(main);
    import("../../src/main/build.mjs").catch((e) => {
        console.error(e);
        process.exitCode = 1;
    });
} else if (stage === "renderer") {
    require("./renderer.cjs")
        .buildRenderer(root)
        .catch((e) => {
            console.error(e.message);
            process.exitCode = 1;
        });
} else if (stage === "package") {
    require("./package.cjs")
        .buildPackage(root)
        .catch((e) => {
            console.error(e);
            process.exitCode = 1;
        });
} else if (stage === "styles") {
    // The interface's Tailwind stylesheet, straight into the app's assets, as tailwind:watch does.
    // In this process: the guarded job allows no child processes for a build step.
    const sheets = path.join(root, "src/stylesheets");
    // The SCSS the app compiles at runtime, refreshed as copy-assets.mjs does.
    const copySass = (from, to) => {
        for (const item of fs.readdirSync(from, { withFileTypes: true })) {
            if (item.name === "node_modules" || item.name === "dist") continue;
            const source = path.join(from, item.name),
                target = path.join(to, item.name);
            if (item.isDirectory()) copySass(source, target);
            else if (item.name.endsWith(".scss")) {
                fs.mkdirSync(to, { recursive: true });
                fs.copyFileSync(source, target);
            }
        }
    };
    copySass(sheets, path.join(main, "build/assets/css"));
    // The window pages, which copy-assets.mjs also copies and the guarded build otherwise skips.
    for (const page of ["index.html", "splash.html"])
        fs.copyFileSync(path.join(root, "src/renderer/src", page), path.join(main, "build", page));
    // AuraForge's icon, for the tray and notifications, and the icon sets.
    for (const file of [
        "images/auraforge.ico",
        "images/collectionicon.svg",
        "fonts/icons.svg",
        "fonts/collections.svg",
        "fonts/MaterialSymbols-LICENSE.txt",
    ])
        fs.copyFileSync(path.join(root, "assets", file), path.join(main, "build/assets", file));
    fs.copyFileSync(
        path.join(root, "extensions/mod-content/src/icons.svg"),
        path.join(main, "build/bundledPlugins/mod-content/icons.svg"),
    );
    // The translations, which copy-assets.mjs also copies.
    fs.cpSync(path.join(root, "locales"), path.join(main, "build/locales"), { recursive: true });
    process.chdir(sheets);
    process.argv = [
        process.argv[0],
        "tailwindcss",
        "-i",
        "./tailwind-v4.css",
        "-o",
        path.join(main, "build/assets/css/tailwind-v4.css"),
    ];
    import(
        require("node:url").pathToFileURL(
            // the package exports only package.json, so find its bin beside that
            path.join(
                path.dirname(
                    createRequire(path.join(sheets, "package.json")).resolve(
                        "@tailwindcss/cli/package.json",
                    ),
                ),
                "dist/index.mjs",
            ),
        ).href
    ).catch((e) => {
        console.error(e);
        process.exitCode = 1;
    });
} else if (stage === "preload") {
    process.chdir(path.join(root, "src/preload"));
    import("../../src/preload/build.mjs").catch((e) => {
        console.error(e);
        process.exitCode = 1;
    });
} else if (stage === "smoke") {
    process.env.AF_HISTORY_TEST = "1";
    process.env.AURAFORGE_STEP = "restart";
    require("../../AuraForgeData/DevTools/probe.cjs");
} else if (stage === "desktop") {
    for (const name of [
        "main.cjs",
        "application.cjs",
        "preload.cjs",
        "renderer.js",
        "index.html",
    ]) {
        if (!fs.existsSync(path.join(main, "build", name)))
            throw Error("Missing " + name + ". Choose B to build first.");
    }
    const child = require("node:child_process").spawn(
        path.join(main, "node_modules/electron/dist/electron.exe"),
        // AURAFORGE_DEBUG_PORT opens the renderer to local inspection (Chrome DevTools
        // Protocol, bound to 127.0.0.1), for checking the interface without a dev session.
        process.env.AURAFORGE_DEBUG_PORT
            ? [`--remote-debugging-port=${Number(process.env.AURAFORGE_DEBUG_PORT)}`, main]
            : [main],
        { cwd: main, stdio: "inherit" },
    );
    child.on("exit", (code) => {
        process.exitCode = code ?? 1;
    });
} else if (/^(types|lint|test)-(main|renderer)$/.test(stage)) {
    // One project at a time, with few workers. Extra arguments pass through, such as test files.
    const [kind, project] = stage.split("-"),
        cwd = path.join(root, "src", project);
    const extra = JSON.parse(process.env.AURAFORGE_ARGS || "[]");
    const bin = (name, key) => {
        const dir = path.join(root, "node_modules", name),
            entry = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).bin;
        return path.join(dir, typeof entry === "string" ? entry : entry[key ?? name]);
    };
    const args =
        kind === "types"
            ? [bin("typescript", "tsc"), "-p", "tsconfig.json", ...extra]
            : kind === "lint"
              ? [bin("oxlint"), "--quiet", "--threads=2", ...extra]
              : [bin("vitest"), "run", "--maxWorkers=2", ...extra];
    const env = { ...process.env };
    if (kind === "test") delete env.NODE_ENV;
    const child = require("node:child_process").spawn(process.execPath, args, {
        cwd,
        env,
        stdio: "inherit",
    });
    child.on("exit", (code) => {
        process.exitCode = code ?? 1;
    });
} else throw Error("Unknown step");
