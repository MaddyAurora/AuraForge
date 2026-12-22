const path = require("node:path"),
    { createRequire } = require("node:module");

/** Bundles the interface with one worker, into `outDir` or else the checkout's own build folder. */
exports.buildRenderer = (root, outDir) => {
    const ui = path.join(root, "src/renderer");
    process.chdir(ui);
    const load = createRequire(path.join(ui, "package.json"));
    const config = load("./webpack.config.cjs")({});
    config.parallelism = 1;
    config.plugins = [];
    config.devtool = false;
    config.cache = false;
    // the minifier needs worker processes, which the guarded job doesn't allow
    config.optimization.minimize = false;
    if (outDir !== undefined) config.output.path = outDir;
    for (const rule of config.module.rules)
        for (const item of rule.use)
            if (item.loader === "ts-loader") item.options.transpileOnly = true;
    return new Promise((resolve, reject) => {
        load("webpack")(config, (e, s) => {
            if (e) return reject(e);
            if (s.hasErrors())
                return reject(Error(s.toString({ all: false, errors: true }).slice(0, 1500)));
            console.log("Webpack complete. Warnings:", s.compilation.warnings.length);
            resolve();
        });
    });
};
