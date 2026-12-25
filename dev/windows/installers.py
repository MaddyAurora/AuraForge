"""Makes the files of a release from dist/AuraForge: the EXE and MSI installers and the portable zip.

It needs NSIS 3.11 and WiX 5.0.2 in AuraForgeData/DevTools/installers, and Pillow. See
docs/auraforge-status.md. To test updates, `--version` and `--out` make a package of another version, and
`--fast` skips the compression, which takes most of the time. `--only` makes one file, so two can be
made at once.
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[2]
source = root / "dist/AuraForge"
tools = root / "AuraForgeData/DevTools/installers"
scratch = root / "AuraForgeData/DevTools/Scratch"
work = scratch  # a folder in it for each run
here = Path(__file__).parent / "installer"


def run(*args, **env):
    subprocess.run([str(a) for a in args], check=True, cwd=work, env={**os.environ, **env},
                   creationflags=subprocess.BELOW_NORMAL_PRIORITY_CLASS)


def digest(data):
    found = hashlib.sha256()
    while part := data.read(1 << 20):
        found.update(part)
    return found.hexdigest()


def pictures():
    """The dark panels with the app's icon that both installers show."""
    icon = Image.open(root / "assets/images/auraforge.ico")
    icon.size = max(icon.info["sizes"])
    icon = icon.convert("RGBA")

    def panel(name, size, dark, mark, at):
        picture = Image.new("RGB", size, "white")
        ImageDraw.Draw(picture).rectangle(dark, fill="#141218")
        small = icon.resize((mark, mark), Image.LANCZOS)
        picture.paste(small, at, small)
        picture.save(work / name)

    panel("sidebar.bmp", (164, 314), (0, 0, 164, 314), 112, (26, 90))
    panel("dialog.bmp", (493, 312), (0, 0, 163, 312), 112, (26, 90))
    panel("banner.bmp", (493, 58), (435, 0, 493, 58), 44, (442, 7))


def main():
    global work
    options = argparse.ArgumentParser()
    options.add_argument("--version", default=json.loads((root / "src/main/package.json").read_text("utf-8"))["version"])
    options.add_argument("--out", type=Path, default=root / "dist")
    options.add_argument("--only", choices=("exe", "msi", "zip"))
    options.add_argument("--fast", action="store_true")
    args = options.parse_args()
    work = scratch / f"installers-{os.getpid()}"

    if not (source / "AuraForge.exe").is_file():
        raise SystemExit("Build the portable folder first: AuraForge.bat, then P.")
    if (source / "AuraForgeData").exists():
        raise SystemExit("dist/AuraForge has been used: it holds an AuraForgeData folder. Move that away first.")
    work.mkdir(parents=True)
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    name = f"AuraForge-{args.version}"
    files = sorted(p for p in source.rglob("*") if p.is_file())
    size = sum(p.stat().st_size for p in files) // 1024
    pictures()
    made = []

    if args.only in (None, "exe"):
        lines = ["!macro DeleteProgramFiles"]
        for entry in sorted(source.iterdir()):
            lines.append(f'  {"RMDir /r" if entry.is_dir() else "Delete"} "$INSTDIR\\{entry.name}"')
        (work / "program-files.nsh").write_text("\n".join([*lines, "!macroend", ""]), "utf-8")
        target = out / f"{name}-installer.exe"
        run(tools / "nsis/nsis-3.11/makensis.exe", "/V2", "/WX", f"/DVERSION={args.version}", f"/DROOT={root}",
            f"/DSOURCE={source}", f"/DWORK={work}", f"/DSIZE_KB={size}", f"/DOUT={target}", *(["/DFAST"] if args.fast else []), here / "auraforge.nsi")
        made.append(target)

    if args.only in (None, "msi"):
        target = out / f"{name}-installer.msi"
        run(tools / "wix/wix.exe", "build", here / "auraforge.wxs", "-loc", here / "auraforge.wxl", "-arch", "x64", "-pdbtype", "none",
            "-ext", tools / "ui/wixext5/WixToolset.UI.wixext.dll", "-intermediatefolder", work / "wix",
            "-d", f"Version={args.version}", "-d", f"Root={root}", "-d", f"Source={source}", "-d", f"Work={work}",
            "-d", f"SizeKb={size}", "-d", f"Compression={'none' if args.fast else 'high'}", "-o", target, DOTNET_ROLL_FORWARD="Major")
        made.append(target)

    if args.only in (None, "zip"):
        target = out / f"{name}-portable.zip"
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=1 if args.fast else 9) as archive:
            for file in files:
                archive.write(file, Path("AuraForge") / file.relative_to(source))
        made.append(target)

    shutil.rmtree(work, ignore_errors=True)
    for file in made:
        with file.open("rb") as data:
            print(digest(data), file.name, file.stat().st_size)


main()
