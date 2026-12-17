// Records or compares a game folder, read-only, so a live mod test can show exactly what changed.
//   node dev/windows/game-snapshot.cjs save <game folder> <snapshot.json>
//   node dev/windows/game-snapshot.cjs compare <game folder> <snapshot.json> [report.json]
// Files up to HASH_LIMIT are hashed. Larger ones, the game's own archives, are compared by size and time.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const HASH_LIMIT = 64 * 1024 ** 2;

async function hash(file) {
  const digest = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

async function scan(root) {
  const files = {};
  async function visit(dir) {
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (entry.isSymbolicLink()) {
        files[rel] = { link: await fs.promises.readlink(full) };
      } else if (entry.isDirectory()) {
        await visit(full);
      } else if (entry.isFile()) {
        const info = await fs.promises.stat(full);
        files[rel] = {
          size: info.size,
          mtime: Math.round(info.mtimeMs),
          links: info.nlink,
          sha256: info.size <= HASH_LIMIT ? await hash(full) : undefined,
        };
      }
    }
  }
  await visit(root);
  return files;
}

function same(left, right) {
  if (left.link !== undefined || right.link !== undefined) return left.link === right.link;
  if (left.size !== right.size) return false;
  return left.sha256 !== undefined && right.sha256 !== undefined
    ? left.sha256 === right.sha256
    : left.mtime === right.mtime;
}

async function main() {
  const [mode, game, snapshot, report] = process.argv.slice(2);
  if (!["save", "compare"].includes(mode) || !game || !snapshot) {
    throw new Error("Usage: game-snapshot.cjs save|compare <game folder> <snapshot.json> [report.json]");
  }
  const started = Date.now();
  const files = await scan(path.resolve(game));
  if (mode === "save") {
    fs.mkdirSync(path.dirname(snapshot), { recursive: true });
    fs.writeFileSync(snapshot, JSON.stringify({ game: path.resolve(game), captured: new Date().toISOString(), files }));
    console.log(`Saved ${Object.keys(files).length} files in ${((Date.now() - started) / 1000).toFixed(0)} s`);
    return;
  }
  const before = JSON.parse(fs.readFileSync(snapshot, "utf8")).files;
  const added = Object.keys(files).filter((rel) => !(rel in before)).sort();
  const removed = Object.keys(before).filter((rel) => !(rel in files)).sort();
  const changed = Object.keys(files).filter((rel) => rel in before && !same(before[rel], files[rel])).sort();
  const result = { compared: new Date().toISOString(), added, removed, changed };
  if (report) fs.writeFileSync(report, JSON.stringify(result, null, 2));
  console.log(`Added ${added.length}, removed ${removed.length}, changed ${changed.length}`);
  for (const [label, list] of Object.entries({ added, removed, changed })) {
    for (const rel of list.slice(0, 40)) console.log(`  ${label}: ${rel}`);
    if (list.length > 40) console.log(`  ${label}: … ${list.length - 40} more`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
