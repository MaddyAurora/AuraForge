# AuraForge development status

What the fork does today, how to run it and where its limits are. Where it is going is in the [roadmap](auraforge-roadmap.md). Test results are kept on the developer's computer, not in this repository.

## Running this checkout

Double-click `AuraForge.bat`. Choose **B** to build the main process, preload bridge and renderer in sequence and open the desktop app. **R** reopens the most recent build. **P** makes the [portable folder](#portable-build). **I** makes the [release files](#installers) from it. **Q** exits. B is selected automatically after eight seconds. Close the previous session before building and keep its console open while testing.

The launcher requires the prepared checkout, Python, the private Node runtime, installed dependencies and generated assets. The local smoke harness also depends on disposable fixtures outside version control. Keep `AuraForgeData/` private.

Use the guarded stages one at a time, and stop on failure. They keep a build from taking over the computer.

- The Windows job caps CPU at 10%. Main and preload builds use a 1 GiB job budget. Renderer and Electron stages use 3 GiB. Renderer compilation uses one worker and omits the separate type checker.
- The guard checks memory headroom and samples average disk latency on the project and system volumes. Timed stages stop on a sample above 100 ms. Interactive desktop sessions retain job limits but skip the repeated latency check and short timeout to avoid termination during saves. Keep games outside the guarded job.
- A clean renderer build does not establish type correctness.

### Typecheck, lint and tests

Run one project at a time through the same guard. Each check gets a 6 GiB job, 10% CPU and a 15-minute limit. Extra arguments are passed on, so a test run can name files or folders relative to the project.

```powershell
python -B dev\windows\guard.py types-renderer
```

```powershell
python -B dev\windows\guard.py test-renderer src/extensions/history_management
```

The stages are `types-main`, `types-renderer`, `lint-main`, `lint-renderer`, `test-main` and `test-renderer`. These stages do not replace `pnpm run verify`, which still runs everything at once.

## Problem reports

AuraForge doesn't send error or crash reports. Vortex sends them to Nexus Mods, some without asking, but they don't support this fork. A crash is written to `vortex.log`, and the report buttons open AuraForge's form on GitHub, where the user decides what to add. `VORTEX_COLLECTOR_URL` turns sending back on for a developer's own collector.

The usage data setting is separate. It's Vortex's own, needs the user's consent, and still goes to Nexus Mods, as do the feedback votes in Browse and Health Check.

## Portable isolation

The portable entry runs before application imports. The normal profile is `AuraForgeData/Profile/`. Main and renderer share its startup settings. The fork uses its own app identity, blocks upstream self-update and does not claim login startup. It takes over Windows' `nxm:` download links only while the owner has that switched on in Settings: `src/main/src/nxmLinks.ts` writes the program that had them to `nxm-links.json` in the profile first, and gives them back when it's switched off. Optional development extension downloads and the default debug port require opt-in.

Not every possible Windows write has been checked.

## Portable build

`AuraForge.bat`, then **P**, makes `dist/AuraForge`, about 700 MB. It takes about five minutes and downloads nothing. Close AuraForge first. The stages behind it are `styles` and `package`; `dev/windows/package.cjs` puts the folder together, `brand.py` gives the program its name and icon, and `check-native.cjs` starts the finished program to check that it loads every native part. The path of the build folder, which compilers write into programs, is taken out. The upstream installer pipeline isn't used. AuraForge has [its own installers](#installers).

- **Data** goes into `AuraForgeData` beside `AuraForge.exe`. Building again keeps an `AuraForgeData` that is in `dist/AuraForge`.
- **Moving:** close AuraForge and move the whole folder. Mods kept inside it are recognised at the new place. If the old folder still exists, AuraForge asks which one to use, because two copies must not manage the same mods.
- **Another drive:** hardlinks only work within a drive. If the mods are inside the folder and it moves to another drive than the game, deploying stops until the mods are back on the game's drive. Mods with a folder of their own aren't affected.
- **Needs** 64-bit Windows 10 or 11 and the Visual C++ Redistributable 2015-2022 (x64).
- **Not tested:** "Mod manager download" links, real downloads and symlink deployment from the portable build, and another computer. The program isn't signed.

## Installers

`AuraForge.bat`, then **I**, or `python -B dev/windows/installers.py`, turns `dist/AuraForge` into the files of a release: `AuraForge-<version>-installer.exe`, `-installer.msi` and `-portable.zip`. Run **P** first. The version comes from `src/main/package.json`.

It needs Python with Pillow, and these in `AuraForgeData/DevTools/installers`: NSIS 3.11 unpacked in `nsis/`, WiX 5.0.2 in `wix/` (`dotnet tool install wix --version 5.0.2 --tool-path`), and the WiX package `WixToolset.UI.wixext` 5.0.2 unpacked in `ui/`.

- **For one Windows account**, without an administrator. The folder is `%LOCALAPPDATA%\Programs\AuraForge` unless another is chosen. Data goes into `AuraForgeData` there, as in the portable build.
- **An update** stays in the same folder, deletes the old program files and never touches `AuraForgeData`. The EXE stops if AuraForge is open. An older version doesn't replace a newer one unless the user agrees (EXE), or not at all (MSI).
- **An uninstall** keeps `AuraForgeData` unless **Also delete my AuraForge data** is ticked. Links inside it are deleted without following them. The next install finds the folder again. Without dialogs: `"Uninstall AuraForge.exe" /S /DELETEDATA`, or `msiexec /x <file> /qn DELETEDATA=1`.
- **Download links** that AuraForge had taken go back to the program that had them (`release-links.cjs`).
- **One kind at a time.** Each installer refuses to install beside the other, because both would manage the same folder. `HKCU\Software\AuraForge` holds which one was used and where.

To test updates quickly, make two versions without compression: `python -B dev/windows/installers.py --only msi --fast --version 1.0.2 --out <folder>`.

## Games managed by another copy

When a game's deployment method stops working, Vortex cleans the game folder without asking, even if another copy deployed those mods. AuraForge leaves the folder alone if the record in it belongs to another copy (`purgeOldMethod` in `mod_management/eventHandlers.ts`). A hardlink purge also deletes nothing when mods and game are on different drives, because file ids are only unique within one drive.

Opening a game that has no mods in AuraForge yet, but that another copy deployed to, doesn't ask to purge those files. There's nothing to deploy, so the deploy is skipped and a notification offers the import below.

## Import from Vortex

**Mods > More actions > Import From Vortex** takes over the mods Vortex had for a game, without downloading or copying them (`mod_management/util/vortex_import`). It asks for two things:

- **A list of the mods**: a backup of Vortex's state (`temp/state_backups_full` in its data folder), or a JSON file with the `game` and its `mods`, each with at least an `id`.
- **Vortex's mod folder for the game**. It may have been renamed or moved since.

A summary comes first, and nothing changes until it's confirmed. Then:

- The mods are added with their names, versions, Nexus Mods ids, kinds and rules, and switched on as they were. One whose folder is empty, or that the list doesn't have, is added switched off.
- The folder becomes the game's mod folder, so it must keep its name from then on.
- Vortex's record of what it deployed becomes AuraForge's (`takeOverDeployment` in `activationStore.ts`). The files in the game aren't touched. This needs the same deployment method, and only mods that were imported. If not, the record stays Vortex's and AuraForge asks before it purges. The old record is kept in the mod folder as `*.before-import`.

It works only for a game that has no mods in AuraForge, and only once the game's support is installed, as that says where each kind of mod goes. A load order is imported on its own, on the Load order page. `node scripts/auraforge-fixtures.mjs create vortex-import` makes a fake Starfield to try it on.

## Missing mod pictures and details

Mods from Nexus Mods without a picture or author, such as imported ones, get them from the site: when a game is opened, after mods are added, and on **Check for Updates** (`nexus_integration/util/fill_mod_details`). They are asked for together, not one by one. Only empty details are filled in, so nothing you changed is replaced, and the name in the list stays. A mod is asked about once a session, as some have no picture there either. Mods added by hand, without a Nexus Mods id, are left as they are.

## The version extensions see

AuraForge has a version of its own, but extensions, mod installers and the feature flag service compare the version with Vortex releases. They get `VORTEX_VERSION` (`src/shared/src/vortexVersion.ts`), also as `state.app.appVersion` and from `util.getApplication()`. AuraForge's own is `state.app.auraForgeVersion`.

## History and recovery

| Surface            | Available today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Boundary                                                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| History            | Search by game, mod, profile or event. Filter mods, plugins, load orders and deployments. Undo is marked complete after its handler resolves.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A recorded event may be informational, expired or no longer safe to reverse.                                                                                                                                          |
| Retention          | Mod and plugin activity of each game shares 20, 50 or 100 recent operation slots, set under Settings > Mods. Linked steps with one recovery ID share a slot, and so do one change to several mods and everything one collection installs. A cleanup of unused files uses no slot and never expires. Each game/profile separately retains 10 observed plugin reorder checkpoints.                                                                                                                                                                                                                                                                                                                                                                                                            | Rows of one backed-up removal share its backup ID and are grouped by `groupTimeline`, and so is the same change made to several mods at once. Removals without a backup are not grouped. Expired rows remain visible. |
| Enable and disable | A group in one profile transition can be reviewed and reversed together. Version, installation identity and current state are checked. After a switch of several mods on the Mods page, a bar names any that did not change, undoes only those that did, and opens that change here.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Each change is checked on its own before it is undone.                                                                                                                                                                |
| Recovery cache     | Installed staging folders are copied and verified with SHA-256 before supported removals. A completed backup lasts while its removal is one of its game's most recent changes, 20 unless set higher (enabling, disabling, installing and deploying all count), and at most as many backups per game and 20 GiB in all are kept, oldest dropped first. Every automatic deletion shows a notification naming the mods and size, and a copy that would leave less than 1 GiB free is not started. A mod whose folder is gone has nothing to back up and is removed normally. A mod that can't be copied, for example because it contains a link, is removed only after the user confirms. A damaged record is listed apart and never blocks the others. Each backup can be deleted on its own. | Reported bytes exclude metadata and filesystem overhead. "Stop managing" a game removes its mods without backups, as Vortex warns. Restore one mod or a whole backup, with progress shown; deployment stays pending.  |
| Revert update      | A same-ID replacement using the same staging folder can bind the successor to its backup. Rollback checks identity and file digests, preserves the current version through removal and restores the previous one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Also works after a restart. Requires a linked successor and intact files. Older unlinked backups cannot automatically reverse an update. Removal and restore are separate steps.                                      |
| Restore deployment | The first successful checkpoint establishes a baseline. The newest eligible checkpoint can restore its predecessor through the deployment or purge service. The preview lists selection changes. The resulting ownership mapping is checked and a mismatch leaves pending changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | The digest describes file paths and owners. It cannot restore arbitrary file contents, saves, unrelated settings or external changes.                                                                                 |
| Plugin order       | Same-list reorders record the prior and resulting order. Restore checks the game, profile and current sequence.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Changes to membership, manual LOOT-only policy, ordering locks and imported order files require separate work.                                                                                                        |

### Interrupted operations

A removal writes its backup before anything changes, so a backup that is not marked complete means the app closed midway. At the next start AuraForge removes copies it was still writing and notifies you of the backups that need a look, with a link to History. Restore works from any point in the sequence:

| Closed                | On disk                        | Restore                                                                   |
| --------------------- | ------------------------------ | ------------------------------------------------------------------------- |
| Before removal        | Mod files intact               | Re-registers the mod and its enabled state.                               |
| During deletion       | Part of the mod left           | Completes the folder from the backup, only if everything left matches it. |
| After deletion        | Mod gone                       | Copies the mod back.                                                      |
| After restoring files | Files back, mod not registered | Registers the mod without copying again.                                  |
| During a restore      | Temporary folder in staging    | Removes it. Vortex already ignores it.                                    |
| During Restore all    | Some mods back, some not       | Restore all again restores only the rest; files already back are reused.  |

A removal that fails after its backup, for example because a handler refuses, keeps every mod and leaves the backup unfinished, so it is reported at the next start. A file edited in the game folder before removal is backed up as edited, because the deployed file is a hardlink to the staged one.

Removing a mod also removes the folders its deployment created once they hold nothing but Vortex's folder tag, for games that skip the full cleanup on deploy, such as Cyberpunk 2077. A folder that existed before, or that gained any other file, stays.

A mod is only re-registered over an existing entry when it is the same installation, or the bare entry Vortex's staging scan adds for unknown folders. Restore never overwrites files that don't match the backup.

#### Deploys and purges

A deploy or purge first notes what it is about to change in `auraforge.deploying.json` in the staging folder (`mod_management/util/deployJournal.ts`), and deletes the note once the manifest is saved. If the note can't be written, nothing is changed. When a note is still there as the game opens, or before the next deploy, AuraForge looks at every file it names:

- A file that is linked to a mod goes into the manifest with that mod.
- Where no mod's file is, the game's own file that was set aside goes back.

It then says that the last deploy or purge didn't finish, and Deploy finishes it. Before this, a crash in the middle left links in the game that nothing removed, game files that stayed set aside, and changes that looked like the user's. Confirming those could overwrite one mod's file with another's.

#### Folder moves

The old folder is only deleted once the new location is saved. A move that was cut off is reported at the next start, and **Fix** removes the unfinished copy, or what is left of the old folder. It refuses if that holds a file the folder in use doesn't have.

#### Crash tests

`node scripts/auraforge-interruptions.mjs` kills the app halfway through each of these on a fake Cyberpunk 2077, starts it again, goes on as a user would and compares every file. It needs a built app and no other AuraForge open.

Move deployment is covered by `deployJournal.test.ts`, which stops deploys at every step on a file.

## Key Files

- `AuraForge.bat`, `dev/windows/guard.py` and `dev/windows/stages.cjs` implement guarded desktop testing.
- `dev/windows/installers.py` and `dev/windows/installer/` make the installers.
- `src/main/src/portable.ts` and `src/main/build-portable.mjs` establish paths before application startup.
- `src/renderer/src/extensions/history_management/HistoryPage.tsx` and `src/renderer/src/extensions/history_management/HistoryDialog.tsx` render the timeline and confirmations.
- `src/renderer/src/extensions/history_management/timeline.ts` and `src/renderer/src/extensions/history_management/recoveryStore.ts` implement retention and file protection.
- `src/renderer/src/extensions/history_management/deploymentActions.ts` and `src/renderer/src/extensions/history_management/deploymentCheckpoint.ts` handle checkpoint eligibility and restoration.
- `src/renderer/src/extensions/history_management/StoragePage.tsx`, `folderMove.ts` and `HeldFiles.tsx` hold the Storage page, folder moves and the holding folder's card.
- `src/renderer/src/extensions/mod_management/util/` has a folder per Phase 4 feature: `deploy_problems/`, `mod_order/`, `mod_archives/` and `leftovers/`.
- `src/renderer/src/extensions/mod_management/util/update_mod/runUpdates.ts` updates mods and deploys after the last one; `history_management/restoreReplaced.ts` puts the old version back when an update fails.
- `src/renderer/src/extensions/history_management/*.test.ts(x)` and `src/renderer/src/extensions/mod_management/eventHandlers.removalBackup.test.ts` contain the regression cases.
