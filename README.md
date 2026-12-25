<p align="center">
  <img src=".github/assets/auraforge-banner.png" alt="AuraForge, a mod manager for Windows, with its Mods page open"/>
</p>

<p align="center">
  <a href="https://github.com/MaddyAurora/AuraForge/releases/latest"><b>Download</b></a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#questions">Questions</a> ·
  <a href="https://github.com/MaddyAurora/AuraForge/issues/new/choose">Report a problem</a>
</p>

AuraForge installs and organizes mods for your PC games. It shows you what will change before it touches a game, and lets you undo it afterwards.

It's a free, open source fork of [Vortex](https://github.com/Nexus-Mods/Vortex), so it supports the same games and works with Nexus Mods. It's an independent project, **not made or supported by Nexus Mods**.

## Download

Get the newest version from the [releases page](https://github.com/MaddyAurora/AuraForge/releases/latest) and pick one file:

| File                        | What it is                                                                                    |
| --------------------------- | --------------------------------------------------------------------------------------------- |
| `AuraForge-…-installer.exe` | **The installer. Choose this one if you're not sure.**                                        |
| `AuraForge-…-installer.msi` | The same app as a Windows Installer package.                                                  |
| `AuraForge-…-portable.zip`  | **Portable:** nothing to install. Unpack it to a folder of its own and start `AuraForge.exe`. |

You need 64-bit Windows 10 or 11 and Microsoft's [Visual C++ Redistributable (x64)](https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist), which most gaming PCs already have.

> [!NOTE]
> AuraForge isn't signed yet, so Windows may warn about an unknown publisher. Choose **More info**, then **Run anyway**, if you downloaded it from this page.

> [!IMPORTANT]
> AuraForge is young and has been tested on one computer only. Back up your saves and mods. If Vortex already manages a game, purge its mods in Vortex before you add the game to AuraForge, or use [Import From Vortex](docs/auraforge-status.md#import-from-vortex).

## What it does

**Nothing changes until you press Deploy.** Switch mods on and off freely. AuraForge then lists every file it will add, replace or remove, and warns you about conflicts and missing mods.

**Undo.** History keeps your last changes to each game and can reverse most of them. Mods you remove or update are backed up first, so you can go back to the old version.

**Updates when you want them.** Check for Updates marks the mods with a newer version. Update one, or all of them with Nexus Mods Premium. If an update fails, the old version is put back.

**See which mod wins.** When two mods contain the same file, Mod order shows whose version the game gets and lets you choose. Bethesda games also get plugin sorting that you can check before you apply it.

**Take back disk space.** Move mods and downloads to another folder, delete archives you no longer need, and find leftovers no mod uses.

<p align="center">
  <img src=".github/assets/auraforge-mod-order.png" width="49%" alt="The Mod order page, showing two mods that contain the same file"/>
  <img src=".github/assets/auraforge-history.png" width="49%" alt="The History page, listing recent changes that can be undone"/>
</p>

## Questions

**Where is my data?** In the `AuraForgeData` folder beside `AuraForge.exe`: settings, profiles, downloads, backups, and your mods unless you moved them. Back up that folder to back up everything in it.

**Which folder should I install to?** One on the same drive as your games, if you can, because mods can only be linked into a game from the same drive. Don't use Program Files.

**How do I update?** Close AuraForge first.

- **Installer:** run the new one, of the same kind you used before. It replaces the program and keeps your data.
- **Portable:** delete everything in the folder except `AuraForgeData`, then unpack the new files there.

**How do I uninstall?** In **Windows Settings > Apps**. Your data is kept unless you tick **Also delete my AuraForge data**. Mods that are deployed stay in your games, so purge them in AuraForge first if you want them out.

**What about "Mod manager download" on Nexus Mods?** Switch it on in **Settings > Download**. It's off at first, so AuraForge doesn't take the links from another mod manager.

**What isn't finished?** AuraForge doesn't update itself yet, and updating mods with Nexus Mods Premium has only been tested on a fake game. The [roadmap](docs/auraforge-roadmap.md) has the rest.

## Help and contributing

- Something doesn't work, or you have an idea? [Open an issue](https://github.com/MaddyAurora/AuraForge/issues/new/choose). Please don't ask Nexus Mods for help with AuraForge.
- Want to work on the code? Start with [CONTRIBUTING.md](CONTRIBUTING.md). [How AuraForge works today](docs/auraforge-status.md) covers building it.
- Found a security problem? See [SECURITY.md](SECURITY.md).

## License

AuraForge is licensed under the [GNU General Public License v3.0](LICENSE.md), like Vortex. You may use, change and share it under those terms.

It's based on Vortex, by Black Tree Gaming Ltd. and its contributors. [NOTICE.md](NOTICE.md) says what comes from whom.
