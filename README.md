# AuraForge

AuraForge is a portable mod manager for Windows, forked from [Nexus Mods Vortex](https://github.com/Nexus-Mods/Vortex). It keeps Vortex's game support and mod engine, and adds a new interface, undo, and checks before anything reaches the game folder.

> [!WARNING]
> AuraForge is in development. The [releases](https://github.com/MaddyAurora/AuraForge/releases) are previews for testing, so back up your saves and mods.

AuraForge is an independent project, not made or supported by Nexus Mods. Please [report problems here](https://github.com/MaddyAurora/AuraForge/issues/new/choose), not to them.

## What it adds to Vortex

### Deploy when you're ready

- **Changes wait for Deploy.** Switching a mod on or off leaves the game folder alone until you press Deploy. Automatic deployment is a setting, off by default.
- **See the files first.** The deploy window lists the files that will be added, replaced or removed, and which mod each comes from.
- **Problems stop a deploy.** Undecided file conflicts, missing required mods and missing files are listed with ways to fix them. For most, you can still deploy anyway.
- **Description for AI.** If the fixes don't help, copy a plain-text description of the problem to give to an AI assistant. It leaves out your account and Windows user name, and the app sends it nowhere.
- **Files changed outside the app** are listed before a deploy, and you choose which version to keep.

### Undo and backups

- **History** undoes your last 20, 50 or 100 changes to each game, and says why when one can't be undone.
- **Removing or updating a mod keeps a backup**, so you can restore the mod or go back to the version before. Backups last as long as the change stays in History, up to 20 GiB in all.

### Mod updates

- **Nothing updates by itself.** Check for Updates marks each mod that has a newer version. Update one with its own button, or all enabled ones with **Update all**, which needs Nexus Mods Premium.
- **One deploy, at the end.** AuraForge deploys after the last update found, not after each one.
- **A failed update keeps the old version.** It's put back, and nothing is deployed until you say so.

### Mod order and plugin order

- **Mod order** shows which mods contain the same files and whose files the game gets, and lets you settle each case.
- **Plugin order** on Bethesda games: Sort Now shows what LOOT would move, and you apply it or discard it.

### Storage

- **Choose your folders.** Move downloads or installed mods to another folder from the Storage page. Downloads can go to another drive.
- **Delete the archives of installed mods** to free space, and download them again when you need them.
- **Clean up unused files.** Find downloads and mod folders nothing uses, and what mods left in the game folder. What you pick is held until you delete it for good, so you can put it back.

### Interface

- **One sidebar** with the current game's pages and the app's own, in a dark theme.
- **A new Mods table** with search, quick filters and a details panel for the selected mod. Mods that are not from Nexus Mods carry a "Manual" tag.
- **Redesigned pages** for Games, Profiles, Storage and History.

### Portable

- **One folder.** The app, its settings and its data stay together, apart from any Vortex you have installed. There is nothing to install.
- **Move it whenever you like.** Close AuraForge and move the whole folder; it keeps your games, mods and settings.
- **Mods on the game's drive.** Hardlink deployment needs the installed mods and the game on the same drive, so the mods can have a folder of their own there.

## Not there yet

- Updating with Nexus Mods Premium has been tested on a fake game only, not yet with a real download.
- "Mod manager download" links on the Nexus Mods website open AuraForge only if you switch that on in **Settings > Download**. It's off at first, because it changes a Windows setting outside AuraForge's folder. Switching it off gives the links back to the program that had them.
- The app doesn't update itself. To move to a newer build, replace the program files and keep the `AuraForgeData` folder.
- The portable build isn't signed, so Windows may warn about an unknown publisher. It has been tested on one computer only.

The [roadmap](docs/auraforge-roadmap.md) has the full picture.

## Running it

Download the zip from the [releases](https://github.com/MaddyAurora/AuraForge/releases), unpack it to a folder you can write to and start `AuraForge.exe`. If Vortex manages the same game, purge its mods there first.

To build it yourself, use `AuraForge.bat` in a prepared source checkout on Windows:

- **B** builds it and opens it from the checkout.
- **P** makes the portable folder, `dist/AuraForge`. Copy it anywhere you can write to and start `AuraForge.exe`.

The [development status](docs/auraforge-status.md) lists what it needs, and what has and hasn't been tested.

## License

AuraForge is licensed under [GPL-3.0](LICENSE.md), like Vortex.

# About Vortex

The rest of this page is the original Vortex README. Its downloads, support links and build instructions are for Vortex, not AuraForge.

---

<p align="center">
  <img src=".github/assets/github_readme_title.png" alt="Vortex Mod Manager title banner"/>
</p>

<p align="center">  
<a href="https://discord.gg/nexusmods"><img src="https://img.shields.io/badge/Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Discord"></a>
<a href="https://twitter.com/nexussites"><img src="https://img.shields.io/badge/twitter-000000?style=for-the-badge&logo=x&logoColor=white" alt="X (formally Twitter)"></a>
<a href="https://www.youtube.com/c/NexusModsYT"><img src="https://img.shields.io/badge/YouTube-FF0000?style=for-the-badge&logo=youtube&logoColor=white" alt="YouTube"></a>
<a href="https://www.instagram.com/nexusmodsofficial/"><img src="https://img.shields.io/badge/Instagram-E4405F?style=for-the-badge&logo=instagram&logoColor=white" alt="Instagram"></a>
<a href="https://www.reddit.com/r/nexusmods/"><img src="https://img.shields.io/badge/Reddit-FF4500?style=for-the-badge&logo=reddit&logoColor=white" alt="Reddit"></a>
<a href="https://www.facebook.com/nexussites/"><img src="https://img.shields.io/badge/Facebook-1877F2?style=for-the-badge&logo=facebook&logoColor=white" alt="Facebook"></a>
</p>

## Introduction

Vortex is the current mod manager from Nexus Mods. It is designed to make modding your game as simple as possible for new users, while still providing enough control for more experienced veterans of the modding scene.

Our approach with Vortex aims to take complex tasks such as sorting your load order or managing your mod files and automate as much of the process as possible with the goal of having you achieve a stable modded game with minimal effort. We want to help you spend less time modding and more time playing your games.

## Features

- **Multi-game Support** - with mod support for over 250 different games and counting, Vortex is the most versatile mod manager available. This includes games such as [Skyrim](https://www.nexusmods.com/skyrimspecialedition), [Fallout 3](https://www.nexusmods.com/fallout3), [Fallout 4](https://www.nexusmods.com/fallout4), [Fallout: New Vegas](https://www.nexusmods.com/newvegas/), [Cyberpunk 2077](https://www.nexusmods.com/cyberpunk2077/), [Baldur's Gate 3](https://www.nexusmods.com/baldursgate3/), [Starfield](https://www.nexusmods.com/starfield/), [Stardew Valley](https://www.nexusmods.com/stardewvalley/), [Bannerlord](https://www.nexusmods.com/mountandblade2bannerlord), [Witcher 3](https://www.nexusmods.com/witcher3), [Elden Ring](https://www.nexusmods.com/eldenring), [The Sims 4](https://www.nexusmods.com/thesims4), [Monster Hunter: World](https://www.nexusmods.com/monsterhunterworld), [Oblivion](https://www.nexusmods.com/oblivion), [Palworld](https://www.nexusmods.com/palworld), [Blade & Sorcery](https://www.nexusmods.com/bladeandsorcery), [Valheim](https://www.nexusmods.com/valheim), [Hogwarts Legacy](https://www.nexusmods.com/hogwartslegacy/), [7 Days to Die](https://www.nexusmods.com/7daystodie/).

- **Close integration with Nexus Mods** - Vortex is designed to seamlessly interact with Nexus Mods, allowing you to easily find, install, and play mods from our site, learn about new files and catch the latest news.

- **Modding made easy** - The built-in auto-sorting system manages your load order and helps you to resolve mod conflicts with powerful, yet easy to use plugin management features.

- **Mod Profiles** - Easily set up, switch between, and manage independent mod profiles, enabling you to use exactly the combination of mods that you want for a particular playthrough.

- **Modern, Easy-to-use UI** - Featuring a fully customisable interface, Vortex allows you to quickly and easily access tools and manage your games, plugins, downloads and save games.

- **Extensions and Plugins** - Vortex is released under a GPL-3.0 License, giving our community the ability to write extensions and frameworks which can then interact with Vortex, continually adding to its functionality.

## Getting Started

To get started, Vortex can be downloaded from [Nexus Mods](https://www.nexusmods.com/site/mods/1?tab=files) or from [GitHub](https://github.com/Nexus-Mods/Vortex/releases/latest). After the installer has been downloaded, just run it and follow the instructions.

Additional information on Vortex and guides can be found in the [Vortex Wiki](https://github.com/Nexus-Mods/Vortex/wiki).

## Resources

- [Download Vortex](https://www.nexusmods.com/site/mods/1?tab=files) from Nexus Mods
- [GitHub](https://github.com/Nexus-Mods/Vortex) for source code, issues, and pull requests.
- [Vortex Forum](https://forums.nexusmods.com/index.php?/forum/4306-vortex-support/) or [Discord](https://discord.gg/nexusmods) for support and discussions with the community and the team.
- [Vortex Wiki](https://github.com/Nexus-Mods/Vortex/wiki) for knowledge base, articles and troubleshooting

## Contributing

The majority of Vortex code is open-source. We are committed to a transparent development process and highly appreciate any contributions. Whether you are helping us fix bugs, proposing new features, improving our documentation or spreading the word - we would love to have you as a part of the Vortex community.

- Bug Report: If you see an error message or encounter an issue while using our application, please create a [bug report](https://github.com/Nexus-Mods/Vortex/issues/new?assignees=&labels=&projects=&template=bug_report.md&title=).
- Feature Request: If you have an idea or if there is a capability that is missing and would make development easier and more robust, please submit a [feature request](https://github.com/Nexus-Mods/Vortex/issues/new?assignees=&labels=&projects=&template=feature_request.md&title=).
- Pull Request: Read [CONTRIBUTING.md](CONTRIBUTING.md) first. We are in the middle of large foundational changes and can only take small pull requests at the moment, so check with us before starting anything big.

## Developing

To build and run Vortex from source, start with [CONTRIBUTING.md](./CONTRIBUTING.md). It covers setup for each platform, the build/run/hot-reload workflow, debugging, and packaging. Deeper guides (debugging, packaging, the auto-updater, release process) are indexed in [docs/README.md](./docs/README.md).

## License

This project is licensed under the [GPL-3.0](https://github.com/Nexus-Mods/Vortex/blob/master/LICENSE.md) license.
