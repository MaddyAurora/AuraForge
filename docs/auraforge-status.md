# AuraForge development status

This is the Windows fork's implementation and verification record as of 18 December 2026. Use it to decide what can be tested today and what still needs evidence before relying on recovery.

| Phase                    | Current decision                                                                                                                                                                                                | Evidence still needed                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 0 · Fork and inventory   | Complete for development. The GitHub fork preserves [Vortex](https://github.com/Nexus-Mods/Vortex) ancestry and was merged with Vortex `master` on 18 December 2026. Current work is on `auraforge`.            | Importing an inventory into a clean installation is later work.                                         |
| 1 · Portable isolation   | Passed targeted development checks.                                                                                                                                                                             | Standalone packaged move across volumes, exhaustive write audit and broader type and regression checks. |
| 2 · History and recovery | Implemented for the flows below and covered by the renderer test suite, including an interruption at each step. The first live Cyberpunk install, deploy, play, removal and restore passed on 18 December 2026. | Rolling back an update in the live app, and the disposable-tree failure and interruption cases below.   |
| 3 · Interface            | [Detailed plan](auraforge-phase-3.md) ready. No redesign delivered yet.                                                                                                                                         | Visual review and workflow checks at each milestone.                                                    |

## Running this checkout

Double-click `AuraForge.bat`. Choose **B** to build the main process, preload bridge and renderer in sequence and open the desktop app. **R** reopens the most recent build. **Q** exits. B is selected automatically after eight seconds. Close the previous session before building and keep its console open while testing.

The launcher requires the prepared checkout, Python, the private Node runtime, installed dependencies and generated assets. It does not create a release. The local smoke harness also depends on disposable fixtures outside version control. Keep `AuraForgeData/` private.

The earlier unrestricted verification coincided with two freezes and a Windows report of a 36-second filesystem stall. The cause was never established. Use the guarded stages one at a time. Stop on failure or desktop symptoms. Do not retry automatically or use repository-wide Nx verification on this machine while the cause remains unresolved.

- The Windows job caps CPU at 10%. Main and preload builds use a 1 GiB job budget. Renderer and Electron stages use 3 GiB. Renderer compilation uses one worker and omits the separate type checker.
- The guard checks memory headroom and samples average disk latency on the project and system volumes. Timed stages stop on a sample above 100 ms. Interactive desktop sessions retain job limits but skip the repeated latency check and short timeout to avoid termination during saves. Keep games outside the guarded job.
- The successful checks do not prove the cause of the freezes is fixed. A clean renderer build does not establish type correctness.

### Typecheck, lint and tests

Run one project at a time through the same guard. Each check gets a 6 GiB job, 10% CPU and a 15-minute limit. Extra arguments are passed on, so a test run can name files or folders relative to the project.

```powershell
python -B dev\windows\guard.py types-renderer
```

```powershell
python -B dev\windows\guard.py test-renderer src/extensions/history_management
```

The stages are `types-main`, `types-renderer`, `lint-main`, `lint-renderer`, `test-main` and `test-renderer`. On 18 December 2026 all of them passed, including every renderer extension test. One renderer typecheck stopped once on a 126 ms latency sample on C (a Kingston SA400). It passed when run again, and drive health and event logs showed no fault. These stages do not replace `pnpm run verify`, which still runs everything at once.

## Phase 1 evidence

The portable entry runs before application imports. The normal profile is `AuraForgeData/Profile/`. Main and renderer share its startup settings. The fork uses its own app identity, blocks upstream self-update and does not claim Windows download links or login startup. Optional development extension downloads and the default debug port require opt-in.

Real Electron resolved seven app paths inside a disposable tree. First launch, relocation, a disconnected profile junction and a full hidden desktop restart were tested. The relocated database retained its identity. The two redirected AppData locations stayed empty and 15 selected folder/file and registry checks were unchanged. This test reused checkout dependencies with GPU acceleration disabled. A packaged release and every possible Windows write remain unverified.

## Phase 2 behavior and limits

| Surface            | Available today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Boundary                                                                                                                                                                                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| History            | Search by game, mod, profile or event. Filter mods, plugins, load orders and deployments. Undo is marked complete after its handler resolves.                                                                                                                                                                                                                                                                                                                                                                                 | A recorded event may be informational, expired or no longer safe to reverse.                                                                                                                                         |
| Retention          | Mod and plugin activity across games shares 20 recent operation slots. Linked steps with one recovery ID share a slot. Each game/profile separately retains 10 observed plugin reorder checkpoints.                                                                                                                                                                                                                                                                                                                           | Rows of one backed-up removal share its backup ID and are grouped by `groupTimeline`. Removals without a backup and multi-mod installs are not grouped yet. Expired rows remain visible.                             |
| Enable and disable | A group in one profile transition can be reviewed and reversed together. Version, installation identity and current state are checked.                                                                                                                                                                                                                                                                                                                                                                                        | A 250-mod test used simulated dispatch. Live bulk changes still need validation.                                                                                                                                     |
| Recovery cache     | Installed staging folders are copied and verified with SHA-256 before supported removals. Completed backups are kept up to 20 and 20 GiB, oldest dropped first, and a copy that would leave less than 1 GiB free is not started. A mod whose folder is gone has nothing to back up and is removed normally. A mod that can't be copied, for example because it contains a link, is removed only after the user confirms. A damaged record is listed apart and never blocks the others. Each backup can be deleted on its own. | Reported bytes exclude metadata and filesystem overhead. "Stop managing" a game removes its mods without backups, as Vortex warns. Restore one mod or a whole backup, with progress shown; deployment stays pending. |
| Revert update      | A same-ID replacement using the same staging folder can bind the successor to its backup. Rollback checks identity and file digests, preserves the current version through removal and restores the previous one.                                                                                                                                                                                                                                                                                                             | Also works after a restart. Requires a linked successor and intact files. Older unlinked backups cannot automatically reverse an update. Removal and restore are separate steps.                                     |
| Restore deployment | The first successful checkpoint establishes a baseline. The newest eligible checkpoint can restore its predecessor through the deployment or purge service. The preview lists selection changes. The resulting ownership mapping is checked and a mismatch leaves pending changes.                                                                                                                                                                                                                                            | The digest describes file paths and owners. It cannot restore arbitrary file contents, saves, unrelated settings or external changes. Service callbacks were simulated.                                              |
| Plugin order       | Same-list reorders record the prior and resulting order. Restore checks the game, profile and current sequence.                                                                                                                                                                                                                                                                                                                                                                                                               | Changes to membership, manual LOOT-only policy, ordering locks and imported order files require separate work.                                                                                                       |

### Navigation regression resolved

History previously stayed visible when another page became active. Opening Design System made the overlap easy to reproduce. History now forwards `active` and `pageId` to the shared `Page`. The hidden desktop replay showed exactly one visible destination at each step from History to Design System, Downloads, Games, Design System and back to History. The owner confirmed the fix. Keep this sequence when changing the shell.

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

### Verification record

- `history_management/*.test.ts(x)` and `mod_management/eventHandlers.removalBackup.test.ts` cover the recovery store, retention, the space and size limits, damaged records, links, a junctioned staging folder, every interruption above, a removal that fails partway, a file edited in the game, Restore all, progress, History grouping, update rollback across a restart, 250-mod group undo, deployment and purge restore, and the History recovery panel. Removal tests use real hardlink deployments in temporary folders.
- Vortex's own removal tests pass again. They had failed since Phase 2 because removal tried to back up mods that had no files.
- Earlier hidden desktop checks verified History navigation, the deployment filter, the impact warning and Cancel. They have not been repeated in the desktop app since these changes.
- No real update, purge or rollback has been performed in the desktop app yet. Install, deployment and removal have; see the live test below.

### Live test: Cyberpunk 2077, 18 December 2026

Game 2.51 with Phantom Liberty, Steam, on drive G. Staging in `G:\AuraForge Cyberpunk`, hardlink deployment. Snapshots and reports are in `AuraForgeData/Health/cyberpunk2077/`, made with `dev/windows/game-snapshot.cjs`.

| Step                               | Result                                                                                                                                                                                                                                         |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install from file                  | Immersive Third Person 2.0.2 and its seven requirements, all current versions. No archive file overlapped an existing game file.                                                                                                               |
| Deploy                             | 107 hardlinks, exactly the mods' files. Nothing outside them changed before launch.                                                                                                                                                            |
| Play                               | The mod worked in game, launched from Steam. The old Vortex mods stayed out.                                                                                                                                                                   |
| Remove all 8                       | All 107 links and `vortex.deployment.json` removed. A 1.3 GB recovery backup was kept, status "removed".                                                                                                                                       |
| Compare with the pre-test snapshot | Only logs, caches and settings the game and frameworks wrote while running, plus the 23 old logs they rotated away. One leftover: an empty `red4ext/plugins/ImmersiveThirdPerson` folder holding only its `__folder_managed_by_vortex` marker. |

| Restore from History | All 8 mods restored one at a time from the second removal's backup: 107 staged files, each identical to the backup. Manual apply then deployed the same 107 links as the first deployment, and the game launched from Play with all eight. |

| Revert update (TweakXL) | Installed 1.12.2 from Nexus over a removed 1.13.0, then installed 1.13.0 again. With one profile, Vortex replaces the older version without asking, and the replacement was bound to its backup. Revert update backed up and removed 1.13.0, then restored 1.12.2: the staged `TweakXL.dll` is 1.12.2.2611131015. Deployment stayed pending, as intended. 1.12.2 doesn't support game 2.51 and stops it at start with an address error, which was expected of the old version. |

Found during the test:

- Managing a game whose support is a stub waited forever after a fresh Nexus login, because a successful login never announced itself. Fixed in `nexus_integration/util.ts`, with tests. The code is the same as upstream Vortex.
- Play from AuraForge crashed the game (`c0000005`) about five seconds in. `AuraForge.bat` runs the app in a job capped at 3 GiB and about 10% CPU, and the game inherited it. The desktop job now allows breakaway, and under the guard every game or tool starts through `dev/windows/breakaway.py`, outside the job; AuraForge still waits for it and sees its exit code. Outside the guard nothing changes. Retried the same night: the game launched from Play with all eight mods and exited normally, and removing them again left the folder as clean as the first time.
- History's Restore deployment and per-mod buttons stay disabled once the mods they name are removed. Removed mods come back through Restore files in the recovery panel at the top of the page. The disabled buttons don't say why, which is Phase 3 work.
- Fixed 18 December 2026: removal left `red4ext\plugins\ImmersiveThirdPerson` behind, holding only Vortex's folder tag. Games that skip the full cleanup on deploy now still remove the folders a removed mod's deployment created, once they hold only the tag (`LinkingDeployment.emptyFolders.test.ts`). The folder already in the game stays until the next removal of a mod that deployed there, or can be deleted by hand.
- Installing the update deployed it at once, because upstream's automatic deployment is on. Phase 3 makes changes wait for Deploy, with automatic deployment as a setting that is off by default.
- Revert update is hidden until its backup row is expanded, and the confirmation says "in 1 profiles". Phase 3 work, with the rest of the panel.
- The removal tests kept their backups in the shared temp folder, which under the guard is `AuraForgeData/DevTools/Scratch`. Fixed: `eventHandlers.removeMods.test.ts` now uses a folder of its own and removes it.
- The recovery panel needs Phase 3 work, now in the [Phase 3 plan](auraforge-phase-3.md#history-grouping-restore-and-progress): it is a collapsed box nothing points to, restores one mod at a time with no Restore all, shows progress only at the top of the panel (a 1.2 GB restore looked stuck), runs its confirm and cancel buttons together as plain text, and doesn't deploy afterwards (use Manual apply). The Mods page's history window leaves backups out and still carries Vortex's "not Undo" text.

## Next acceptance work

Before the first live test, point the Cyberpunk staging folder at a new folder on drive G, beside the game. Hardlink deployment needs staging on the game's drive, so this is the documented exception to portable storage. Don't reuse Vortex's staging folder.

1. Exercise the real installer and deployment services on a disposable game tree. Include a same-ID update, an edited file, a missing archive, a partial batch and a failed deployment. Compare content, profile flags, pending state and ownership before and after each rollback.
2. Interrupt a disposable exchange after backup, after removal and after file restore before registration. Reopen, inspect both versions and verify a recovery path without overwriting unknown files. Record any manual recovery still needed.
3. For the first authorized live test, use Cyberpunk 2077 alone. Close Vortex, compare with the saved working baseline and stop if unrelated changes are unexplained. Use separate staging and a single reversible cosmetic mod. Verify deploy, launch outside the guarded job, undo and compare again. Preserve existing configuration and saves. Keep Starfield untouched.
4. Done 18 December 2026: the recovery store restores a whole backup as one checked operation, reports progress for backup, verification and restore, and groups one removal's History rows under its backup. The interface that uses them is Phase 3.
5. Record the build, fixtures, result and remaining discrepancies. Visual work can proceed on disposable data while live acceptance is pending.

## Key Files

- `AuraForge.bat`, `dev/windows/guard.py` and `dev/windows/stages.cjs` implement guarded desktop testing.
- `src/main/src/portable.ts` and `src/main/build-portable.mjs` establish paths before application startup.
- `src/renderer/src/extensions/history_management/HistoryPage.tsx` and `src/renderer/src/extensions/history_management/HistoryDialog.tsx` render the timeline and confirmations.
- `src/renderer/src/extensions/history_management/timeline.ts` and `src/renderer/src/extensions/history_management/recoveryStore.ts` implement retention and file protection.
- `src/renderer/src/extensions/history_management/deploymentActions.ts` and `src/renderer/src/extensions/history_management/deploymentCheckpoint.ts` handle checkpoint eligibility and restoration.
- `src/renderer/src/extensions/history_management/*.test.ts(x)` and `src/renderer/src/extensions/mod_management/eventHandlers.removalBackup.test.ts` contain the regression cases.
