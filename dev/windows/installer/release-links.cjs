// Run by the uninstallers, with AuraForge.exe as plain Node, before the program is deleted. Gives
// the "Mod manager download" links back to the program that had them, as Settings > Download does
// (src/main/src/nxmLinks.ts). Without this they would open a program that's gone.
const { execFileSync } = require("node:child_process"),
    fs = require("node:fs"),
    path = require("node:path");

const KEY = "HKCU\\Software\\Classes\\nxm",
    COMMAND = KEY + "\\shell\\open\\command";
const folder = path.dirname(process.execPath);
const reg = (...args) =>
    execFileSync(path.join(process.env.SystemRoot, "System32/reg.exe"), args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
    });

try {
    const current =
        /REG_(?:EXPAND_)?SZ\s+(.*)/.exec(reg("query", COMMAND, "/ve"))?.[1].trim() ?? "";
    // another program's links are left alone
    if (current.toLowerCase().includes(process.execPath.toLowerCase())) {
        let previous;
        try {
            const claim = path.join(folder, "AuraForgeData/Profile/nxm-links.json");
            previous = JSON.parse(fs.readFileSync(claim, "utf8")).previous;
        } catch {
            // nothing had them before
        }
        if (previous) reg("add", COMMAND, "/ve", "/d", previous, "/f");
        else reg("delete", KEY, "/f");
    }
} catch {
    // nothing opens these links
}
