# Phase 4 · Deploys, order and storage

What each part of Phase 4 set out to do and how it works. Parts 4.1 to 4.7 are built. Premium support moved to [Phase 5](auraforge-roadmap.md#phase-5-outline).

## 4.1 · Block a deploy when there are problems

**Outcome.** A deploy never puts a setup with a known problem into the game folder without the owner saying so. A blocked deploy says what is wrong, offers the fixes, and can describe the problem to an AI assistant.

### Owner decisions

| Question          | Decision                                                                                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| What blocks       | Undecided file conflicts, missing required mods and missing staged files, besides what the engine already refuses.                                                                                                                   |
| Deploying anyway  | Allowed after a confirming step, which since [4.6](#46--deploy-preview-file-by-file) is the window that lists the problems. It covers that one deploy and is noted in History. Problems the engine can't work around don't offer it. |
| Automatic deploys | They stop and show the problem too. Play doesn't start the game, and a profile switch waits for a choice. A collection is checked once, at the end of its installation.                                                              |

### As built

What differs from the plan below:

- **A profile switch opens the profile even when its deploy is turned down.** Its changes stay pending. Otherwise no game would be open, and the mods couldn't be reached to fix them. The profile being left isn't asked about.
- **A conflict is settled per pair of mods**, with a rule. Single files are still chosen in Manage File Conflicts.
- **A loop is solved in the window**, by removing one of its rules.
- **A running game, an unusable method and a missing game folder** appear in the window only after pressing Deploy. Other deploys show the notice they always did.
- **A collection's own missing members don't block.** The collection page lists them.
- **Automatic deploys ask once.** Problems turned down with Not now don't bring the window back until a new one appears or Deploy is pressed.
- **Looking up requirements online is limited to five seconds.** After that, only rules stored with the mods count, so a dead connection can't hold up a deploy.
- **Undoing a removal, and restoring from History, skip the check**, so a bad state can always be left.

The code is in `mod_management/util/deploy_problems/` (list, block, fixes, description) and `mod_management/components/deploy_problems/` (window). The `deploy-problems` profile of `scripts/auraforge-fixtures.mjs` has one of each mod problem.

A mod whose folder is gone when its profile opens can be kept. Vortex's question "Mods changed on disk" used to offer only quitting or forgetting the mod. **Keep and fix** leaves it on the list and, if it's switched on, opens the problem window, which can install it again or restore it from a backup. A mod kept while switched off stays listed, and the question returns the next time the profile opens.

**Requirements listed on Nexus Mods, added.** A deploy also stops for what the enabled mods' pages on Nexus Mods say they need. The list is Health check's own (`checkModRequirements`, called through `findUnmetNexusRequirements`), so the two agree:

- The card says the requirement is from the mod's page and shows the author's note, as some only apply to one version of a mod.
- "Ignore this requirement" hides it in Health check too. It comes back from the Hidden tab there.
- Switching mod requirements off in Health check's settings switches off this part of the block.
- Mods from a collection aren't asked about, nor is a required mod with none or several main files.
- A rule stored with the mod about the same requirement goes first, also when it's ignored.
- It needs a login and an answer within 5 seconds. Without them the deploy goes on, and the log says so when Nexus Mods was too slow.

### What happened before

- **Many places start a deploy.** The Deploy button is one of about a dozen: Apply in the sidebar, the "Deployment necessary" notice, automatic deployment, Play, switching profiles, installing a collection (after each stage and at the end), History's undo and restore, the load order pages and the plugin list. All of them send `deploy-mods`, which `genUpdateModDeployment` in `mod_management/index.ts` handles. A check on the button alone would miss the rest.
- **The engine already refuses some setups**, with only a short notice: mods marked incompatible, rules that loop, no usable deployment method, and the game or a tool running.
- **A refused deploy looks like a success to most callers.** The error is reported only when the caller passes `failOnError`, as a profile switch does. Without it, Play goes on to start the game with the old files.
- **Play has a conflict check of its own.** `check-unsolved-conflicts` in `mod-dependency-manager` refuses to start the game while a conflict is undecided, with a different dialog and no way past it.
- **Conflicts and requirements are worked out in the background** by the `mod-dependency-manager` extension, a moment after a change. The lists it leaves in `session.dependencies.issueMods` hold only mod ids and can be out of date when Deploy is pressed.
- **Some games are never checked.** For a game whose mods each get their own folder (`mergeMods === false`), the check returns before it looks at requirements, not only conflicts.
- **Missing staged files** are checked for one mod at a time, on its status card. A deploy handles them as external changes, partway through.

### The problems

| Problem                                                                                       | Blocks | Deploy anyway | Fixes offered                                                                                      |
| --------------------------------------------------------------------------------------------- | ------ | ------------- | -------------------------------------------------------------------------------------------------- |
| Undecided file conflict                                                                       | Yes    | Yes           | Choose which mod wins, for the pair or per file. Switch one off.                                   |
| Required mod missing or off                                                                   | Yes    | Yes           | Switch it on, install it if its archive is kept, open it on Nexus Mods, or ignore the requirement. |
| Staged files missing                                                                          | Yes    | Yes           | Reinstall from the archive, restore from a backup, or switch the mod off.                          |
| Switched-on plugin made to work with a plugin that's missing or switched off (Bethesda games) | Yes    | Yes           | Switch the other mod or plugin on, search for it in Browse, or switch off only this plugin.        |
| Mods marked incompatible                                                                      | Yes    | No            | Switch one off, or remove the rule.                                                                |
| Rules that loop                                                                               | Yes    | No            | Open the loop in the rule editor.                                                                  |
| No usable deployment method, or no game folder                                                | Yes    | No            | Open the setting that fixes it.                                                                    |
| Game or tool running                                                                          | Yes    | No            | Close it and try again.                                                                            |
| Recommended mod missing, or update state unknown                                              | No     | –             | Stays where it shows now.                                                                          |

A fix is offered only when it can work. "Install it" needs a kept archive, for example, and "Restore from a backup" needs a matching one.

### How it works

1. **Check first, in the engine.** Before anything is written, and before the step that asks about files changed outside the app, a deploy collects every problem at once. It refreshes conflicts and requirements for that profile first, so the answer isn't stale. If the check itself fails, the deploy stops and says so. It never counts a failed check as "no problems".
2. **Refuse clearly.** A blocked deploy always reports back as blocked, whoever asked, so Play stops and a profile switch can offer a choice. Changes stay pending and the button stays red.
3. **One dialog for every caller.** It lists each problem with the mods, the files and why it matters in a sentence, then its fixes. After a fix it checks again and drops what is solved. When nothing is left, Deploy becomes the main button. Only one dialog opens, however many deploys were asked for.
4. **Deploy anyway** is a quieter button that asks to confirm and names what is being accepted. The permission belongs to that one deploy and to those problems: a new problem that appears meanwhile blocks again. History records what was accepted.
   Play's own conflict check gives way to this one. Otherwise the owner would see two dialogs, or accept a conflict and still be refused by Play.
5. **Never blocked:** purging, removing a mod's files from the game, and restoring the last deployment after a failure. Getting out of a bad state must always work.
6. **Collections** install in stages and are incomplete until the end, so the stages deploy without the check and the final deploy is checked. After that, a collection switches its plugins on, except switched-off ones that lack a file they need: those stay off, with a notice.

### A description for an AI assistant

"Copy description for AI" puts plain text on the clipboard. Nothing is sent anywhere. The dialog shows the text before it is copied. It holds:

- the game and its version, the app version and the deployment method
- each problem in words, with the mod names, versions and Nexus Mods page links
- the files concerned, as paths inside the game folder, with a limit and a count of the rest
- the rules involved, the exact error, and which fixes were offered or tried
- a closing question that asks for steps and says which actions the app has

It leaves out the account, API keys, the Windows user name and full folder paths. Text from mods, such as names, is marked as data, so an assistant doesn't take it for instructions.

### Order of work

| Step                  | Delivers                                                                                                                                       | Done when                                                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 4.1a · Problem list   | One function that returns every problem of a profile, freshly worked out. Fixes the skipped requirement check for games with separate folders. | Each problem in the table is found on a test profile, and a clean profile returns none.                                    |
| 4.1b · Block          | The engine check, a result every caller understands, and the stages of a collection let through.                                               | Every deploy starter is tested with a problem present. The game folder is unchanged byte for byte, and Play doesn't start. |
| 4.1c · Dialog         | The problem dialog with its fixes and Deploy anyway. Replaces the short notices and the issue list in the preview.                             | Each fix solves its problem without closing the dialog, by mouse and by keyboard.                                          |
| 4.1d · AI description | The text, its preview and the copy button.                                                                                                     | Tests show no user name, key or full path in it, for every problem.                                                        |
| 4.1e · Live check     | A pass on the disposable test profiles, then a real game.                                                                                      | A clean setup deploys as before.                                                                                           |

4.1a and 4.1b don't ship apart from 4.1c: a block without a way to fix it is worse than none.

### Risks

- **False alarms.** Requirements come from mod authors and can be wrong or out of date. Ignoring one is saved with the mod, as Vortex does, so it asks once.
- **First deploy after this change.** A long mod list may already have many undecided conflicts. The dialog groups them by pair of mods, and Deploy anyway keeps the app usable while they are worked through.
- **Slower deploys.** Conflicts are found by reading every enabled mod's folder. Measure on the 700 and 1,000 mod profiles before choosing how much to recheck each time.
- **Extensions.** Other extensions also send `deploy-mods` and `deploy-single-mod`. The second deploys one mod and skips this check in 4.1; its callers are listed and tested in 4.1b.

### Key files

- `src/renderer/src/extensions/mod_management/index.ts` runs deploys and holds today's checks.
- `src/renderer/src/extensions/mod_management/preStartDeployHook.ts` deploys before Play.
- `src/renderer/src/extensions/mod_management/InstallManager.ts` and `src/renderer/src/extensions/collections/postprocessCollection.ts` deploy during a collection.
- `src/renderer/src/extensions/profile_management/index.ts` deploys on a profile switch.
- `src/renderer/src/extensions/mod_management/components/deploy_button/` holds the button and the preview.
- `extensions/mod-dependency-manager/src/index.tsx` finds conflicts and unmet requirements.

## 4.2 · History length

**Outcome.** The owner decides how many changes can be undone, and one action never pushes more out than it should.

Built:

- **Settings > Mods > History** offers the last 20, 50 or 100 changes, counted for each game, so mods installed for one never cost another its backups. 20 stays the default. History's page and its recovery panel name the number in use, and the panel links to the setting.
- **Backups follow it.** A backup lasts as long as its change, and at most as many backups are kept as changes. The 20 GiB cap on all backups together stays, and the setting names it, so a longer History can still lose a large, old backup.
- **Lowering it asks first** when that ends undo for any change or deletes a backup, with the number of changes. It then takes effect at once. Raising it brings nothing back.
- **A change to several mods counts once**, matching the one row History shows, and so does everything one collection installs. It expires as a whole too.
- The limit is `settings.history.limit`, read through `historyLimit`. `expireBeyond` in `timeline.ts` applies it.

## 4.3 · Choose and move folders

**Outcome.** The owner picks where downloads and installed mods live from the Storage page, and nothing is lost on the way.

Built, in `folderMove.ts` and `MoveFolder.tsx`:

- **Move…** on Downloads and Installed mods asks for a folder, then shows from, to and the size before anything happens. **Use default folder** moves back. Downloads move for all games together, installed mods for one game.
- **Only into an empty folder.** A folder that holds something, or a drive's root, gets a new folder inside: `AuraForge Downloads` or `AuraForge Mods <game>`.
- **Refused with a reason:** inside a game, the program, the backups or another downloads or mods folder; while mods are changing, downloads are running or, for installed mods, the game is open; and installed mods on another drive than the game, unless they're deployed with symlinks.
- **The old folder goes last.** Every file is looked for in the new folder, with its size, and the setting is changed before the old folder is deleted. A failure before that removes the copy and keeps the old folder in use. An old folder that can't be deleted completely is named.
- **Installed mods are taken out of the game first**, as their links would point into the old folder. If that doesn't happen, nothing moves. Deploy puts them back.
- **Paused downloads** remember the full path they write to, so it's changed along with the folder.
- A folder inside the app's data folder is stored relative to it, so the portable folder can still be moved as a whole.

**The same move everywhere.** Settings > Download and Game settings > Mods show the folder with the same buttons (`FolderSetting.tsx`), and Vortex's own move is gone from both. It could delete files that were already in the new folder when a move failed. What went with it: typing a path, variables such as `{GAME}` in one, the Suggest button, and starting over with an empty folder while the old one is missing. Vortex still asks about a missing folder when it finds one.

## 4.4 · Mod order

**Outcome.** The owner sees whose files the game gets when mods contain the same ones, and settles it in one place.

Built as a **Mod order** page for the open game, in `mod_management/util/mod_order/` and `mod_management/components/mod_order_page/`:

- **The enabled mods in the order they're deployed**, first to last, with the first and last labelled. A later mod's files replace an earlier one's. The page opens on the mods that share files; **Not decided** and **All enabled** show others.
- **Open a mod** to see each mod it shares files with, the files, and which mod the game gets each from. That includes files chosen one by one and files a third mod wins.
- **Use files of ...** settles a pair with a rule and drops the rules that said the opposite. If other mods' rules need the opposite order, nothing changes and those mods are named. There is no dragging: the order follows from these decisions, and between mods that share nothing it doesn't matter.
- **Accept if identical** compares the shared files and settles the conflict only if every one is the same in both mods, so it doesn't matter which wins. Otherwise it says how many differ and accepts nothing. The same button is on a blocked deploy. An acceptance is for exactly those two installs: updating or installing either again brings the question back. Changing a staged file by hand doesn't.
- **Choose file by file** opens Vortex's window for single files. Those choices stand over a rule between the mods, so the page then offers only that.
- **Kept apart from plugin order.** The page says it's about files only and links to the Plugins or Load order page of a game that has one.

## 4.5 · Plugin order

**Outcome.** On Bethesda games, the owner sees what LOOT's sort would change before it happens, and can say no.

Built in `gamebryo_plugin_management/util/sortPlan.ts`, `util/sortPreview.ts` and `views/SortPreviewDialog.tsx`:

- **Sort Now previews.** It works out LOOT's order and lists the plugins that move, each with its old and new number in the Load Order column and what it would load right after. Plugins that only shift to make room are counted, not listed. Locked plugins are shown at the position their lock gives them.
- **Apply this order** or **Discard.** Nothing changes before Apply, so Discard leaves the order exactly as it was. If the order changes while the preview is open, Apply gives way to **Sort again**.
- **Undo** on the message after any sort, automatic ones included, puts the previous order back. It refuses once the order has changed again; History on the Plugins page has the same change for longer.
- **Automatic sorting is unchanged:** with Autosort on, LOOT still sorts by itself after a deploy, without asking. After undoing such a sort, the next deploy sorts again unless Autosort is off.
- **Sort Now no longer waits its turn.** While mods are being installed or deployed it says so, instead of sorting later without warning.

The `plugin-order` profile is a fake Skyrim VR for testing. Test runs now have their own Documents and local app data folders, so a fake Bethesda game can't reach a real one's plugin list, settings or saves.

Not built: importing an order and dragging plugins. LOOT doesn't say why it moves a plugin, so neither does the preview.

## 4.6 · Deploy preview, file by file

**Outcome.** Pressing Deploy shows which files in the game folder will change, and whether anything stands in the way, in one window that is confirmed once.

### Owner decisions

- Keep the deploy window and its mod list. A mod opens to its files, a search finds files, and replaced files come first.
- Work the files out only when the window is opened. The mods show at once, and Deploy doesn't wait for the files.
- Deploys that start by themselves show no preview. They stop for problems as before.
- Two steps: the file list first, then the choices for files changed outside the app: keep the changed file, or put the mod's version back.

### Step one, as built

- **What it lists.** Files added, taken over from another mod (with both names), updated and removed. Two kinds stand first: files that replace one no mod put there, which are backed up, and files that now come from another mod. A removed file says so when the one it replaced comes back.
- **How it knows.** `planDeployFiles` reads the staging folders and the last deployment's record and compares them with the deploy's own code (`addStagedFiles` and `diffDeployments` in `util/stagedFiles.ts`). It writes nothing and takes no lock.
- **What it can't foresee.** Files merged from several mods are named, without saying what will be in them. Files a game's own extension makes while deploying aren't listed, and the window says so.
- **Mods that change nothing** are listed apart once the files are known, for example when other mods win all their files. The number on the Deploy button still counts them.
- **One confirmation.** The Deploy button sends `deploy-mods` with `review`. The window opens at once and looks for problems while it's open. Pressing Deploy before that's done deploys only if nothing is found. "Deploy anyway" no longer asks a second time, as its warning is beside it.
- **Not through the preview:** Apply in the sidebar and the "Deployment necessary" notice deploy straight away, and open the window only for problems.
- **Long lists** start with 8 entries and show at most 300. Search looks through all of them.

### Step two, files changed outside the app, as built

Pressing Deploy also looks for files that changed outside the app since the last deploy, and lists them above the files with a choice for each, or for all of a kind at once:

| What happened                | Keep the change                             | Undo it                                 | Preselected                                                       |
| ---------------------------- | ------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------- |
| Changed in the game folder   | The changed file replaces the mod's copy    | The mod's file replaces the changed one | The newer of the two                                              |
| Deleted from the game folder | The file goes from the mod too              | The file is put back                    | Put it back                                                       |
| Deleted from the mods folder | The file goes from the game folder for good | It goes back into its mod               | Back into its mod, or out of the game if the mod's folder is gone |

- **Nothing is touched before Deploy is pressed**, and the window says that the version not kept is deleted and can't be brought back by Undo.
- **Only what was on screen is decided.** Vortex's own question still comes up during the deploy for a change that wasn't listed when Deploy was pressed, or a file that changed again after that (`changeKey` compares the kind of change and both files' times).
- **Not asked about, as before:** merged files, mods AuraForge has just installed or removed, and changes during a collection install.
- **Other deploys** (Apply, automatic ones, Play, a purge) ask with Vortex's own question, as before.
- A file edited in place through a hard link isn't an outside change: the mod's copy is the same file.

The code is `util/outsideChanges.ts` (the list), `findExternalChanges` in `util/externalChanges.ts` (shared with the deploy) and `components/deploy_button/OutsideChanges.tsx`.

## 4.7 · Cleanup

Agreed with the owner in three parts:

1. **Archives of installed mods** (built): delete them to free space, and download them again when needed.
2. **Unused downloads and mod folders** (built): archives no installed mod uses, including those without a download link, and folders in the staging folder no mod uses.
3. **Leftovers in the game folder** (built): files mods made or left there. Each is listed with why, unknown files carry a warning, and saves, the game's program files and anything outside the usual mod folders are never offered.

Parts 2 and 3 move files into a holding folder on the same drive. History can put them back until the owner presses "Delete for good", and the Storage page shows the space they hold. A scan only looks, nothing is ticked in advance, and nothing is ever cleaned automatically.

### Archives of installed mods, as built

"Delete archive, keep mod" is in a mod's menu and the selection's, and "Delete archives…" on the Storage page lists every installed mod's archive, largest first.

- **Only what can be downloaded again.** An archive needs the Nexus Mods file its mod was installed from. Others are listed, but can't be ticked.
- **Nexus Mods is asked first.** An archive is kept, with the reason, if its file was removed, has another size (5% off or more), or the site can't be asked.
- **No undo.** The archive is deleted for good after one confirmation. The mod keeps its file number, so "Download archive again" fetches the same file. It goes back to the mod without being installed again. Without Premium, each download is confirmed on Nexus Mods, as other downloads are.
- **Uninstall works without the archive**, and asks first. Remove says so in its own question. Reinstall is off until the archive is back.
- **Left out:** collections, and archives in use.

The code is `util/mod_archives/` and `components/delete_archives/DeleteArchivesDialog.tsx`.

### Unused downloads and mod folders, as built

"Find unused files…" on the Storage page looks through the current game's downloads and installed mods folders, and [the game folder](#leftovers-in-the-game-folder-as-built). It groups what it finds by reason:

- archives of uninstalled mods
- archives of another version of an installed mod, which can also be an update waiting to be installed
- archives that were never installed
- files left by interrupted downloads
- folders no mod uses, with a warning to look inside first

How it behaves:

- **Held on the same drive.** Files move to `__vortex_held_files` inside the folder they came from, so they also go along when that folder is moved. A cleaned archive leaves the Mods and Downloads pages.
- **Put back** from History or the Storage page, with the archive's details. A file whose place is taken stays held and is named; nothing is overwritten.
- **Delete for good** is on the Storage page only, after a confirmation. A cleanup never expires from History and doesn't use up any of its limit.
- **Checked again before each move.** What came into use since the search stays. Nothing can be cleaned or put back while mods are being changed.
- **Left out:** anything a mod of any game uses, paused downloads, and folders the deployment record names. If that record is damaged or belongs to another install, no folder is listed.

Vortex deletes everything that isn't an archive from a game's downloads folder at every start. `isForeignDownload` in `download_management/util/downloadNames.ts` spares the holding folder; keep that when merging upstream.

A folder no mod uses is rare: at the next start the app offers to add such folders as mods. One that was put back is offered the same way.

The code is `util/leftovers/`, `components/leftovers/LeftoversDialog.tsx` and `history_management/HeldFiles.tsx`.

### Leftovers in the game folder, as built

"Find unused files…" also looks through the game folder. What it finds comes in three groups, each naming the mod where there is one:

- files of installed mods that aren't deployed
- files made next to an installed mod's files, often its settings or logs, with a warning
- files of unknown origin, with a warning

**Telling them from the game's files.** Steam keeps a list of every file it installed, and the app reads it from Steam's own cache (`gameFolderCheck.steamFiles`). With that list, it searches the folders mods use now or are staged for, and folders the app once made for mods. In a folder mods share with the game, such as `bin\x64`, it looks only at files right inside. The top of the game folder is left out. Without a complete list (another store, or Steam in the middle of an update), it searches only the folders the app made, which carry `__folder_managed_by_vortex`, and the window says so.

**Never offered:** the game's files, deployed files, originals set aside as `.vortex_backup`, saves, load order files, content bought in Bethesda's games, and anything behind a link. If the deployment record is damaged or belongs to another install, the game folder isn't searched.

- **A mod loader's own settings and logs count as its own**, such as RED4ext's `config.ini`, when it is the only mod with files right in that folder.
- **A folder with nothing else in it is one item.** If something in it has to stay, its files are listed one by one.
- **Held in `__vortex_held_files` at the top of the game folder**, so on the same drive.
- **Searched again before the move.** What was deployed since then stays. Nothing moves while the game or a tool started from the app is running.
- **Put back** makes missing folders again, but never goes through a link.

The search is `util/leftovers/gameLeftovers.ts`.

Folders with nothing in them but `__folder_managed_by_vortex` aren't listed. Old mods can leave hundreds.
