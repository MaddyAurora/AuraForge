# AuraForge roadmap

Where the fork is going, phase by phase. What works today and how to run it is in [auraforge-status.md](auraforge-status.md).

| Phase                          | State                                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------- |
| 0 · Fork and inventory         | Done for development.                                                                             |
| 1 · Portable isolation         | Done for development. A packaged build moved between drives is untested.                          |
| 2 · History and recovery       | Working. How it behaves is in the [status page](auraforge-status.md#history-and-recovery).        |
| 3 · Interface                  | Built.                                                                                            |
| 4 · Deploys, order and storage | Built. See [how each part works](auraforge-phase-4.md).                                           |
| 5 · Ready for daily use        | Under way. Steps 1 to 4 are done, and two of the last three items. See [below](#phase-5-outline). |

## Phase 5 outline

In this order:

1. **Survive interruptions (done).** Crash the app in the middle of a deploy, purge, install, update, removal, restore, folder move and cleanup. Nothing is lost on a fake game, and the next start sorts out or reports what was left halfway. See the [crash tests](auraforge-status.md#crash-tests).
2. **Test on real games (done).** Cleanup, collections that a deploy problem blocks, and plugin order.
3. **Close the gaps from Phase 3 (done).**
    - Text meets 4.5:1 contrast on the main pages, Windows contrast themes mark what's selected, and longer translated text no longer runs over its neighbours on the pages checked.
    - The Undo bar links to that change in History.
    - It says which mods did and didn't change when only some of a bulk switch works, and undoes only those that did.
4. **Keep up with Vortex (done).** A safe routine for taking over fixes from upstream: see [how it works](auraforge-upstream.md). It has brought in Vortex's changes up to 22 December 2026.
5. **Last, in this order (next):**
    1. **Names of mods installed by hand (done).** `.zip`, `.7z` and `.rar` are left out of the names shown, and every mod that isn't from Nexus Mods has a "Manual" tag beside its name on the Mods page.
    2. **Updating mods with Nexus Mods Premium (built).** Tested on a fake game; a real download still needs a Premium account.
        - No mod updates by itself. After Check for Updates, each mod has its own update button, and **Update all** beside Check for Updates updates every enabled one.
        - AuraForge deploys once, after the last update found. Before that, a message offers Deploy now.
        - If an update fails, the old version is put back and nothing deploys until you choose to. Each update keeps a backup, so Revert update still works.
        - Without Premium, a mod's update button opens its page on Nexus Mods, and the deploy afterwards is by hand.
    3. **A real portable build (built).** One folder that runs without a build step and can be moved: see [how to make and use it](auraforge-status.md#portable-build). It also comes as an EXE and an MSI [installer](auraforge-status.md#installers). Still to try: "Mod manager download" links, symlink deployment and another computer.
    4. **Import from Vortex (built).** Takes over a game's mods where Vortex left them, with what it had deployed: see [how it works](auraforge-status.md#import-from-vortex). Tested on a fake game only.

### Still open

- A real download with Nexus Mods Premium.
- The E2E suite, which needs a packaged app. It hasn't been run on AuraForge.
- At the smallest window width, **Update all** moves into the "More actions" menu.
- An idea, not planned yet: without Premium, recognise a file downloaded in the browser as the update of an installed mod, and deploy after the last one.

## Phase 4 outline

Built. How each part works is in the [Phase 4 record](auraforge-phase-4.md). Premium support moved to Phase 5.

### Block a deploy when there are problems

Built: [Phase 4, part 4.1](auraforge-phase-4.md#41--block-a-deploy-when-there-are-problems).

### Preview a deploy file by file

Built: the file list, a single confirmation, and the choices for files changed outside the app. See [Phase 4, part 4.6](auraforge-phase-4.md#46--deploy-preview-file-by-file).

### Mod order and plugin order

Mod order is done, see [4.4](auraforge-phase-4.md#44--mod-order). Plugin order is done, see [4.5](auraforge-phase-4.md#45--plugin-order): Sort Now previews LOOT's changes, with Apply and Discard.

### History length

Done, see [4.2](auraforge-phase-4.md#42--history-length).

### Choose and move folders

Done, see [4.3](auraforge-phase-4.md#43--choose-and-move-folders).

### Cleanup that can be undone

In three parts: [Phase 4, part 4.7](auraforge-phase-4.md#47--cleanup).

- **Built:** deleting the archives of installed mods and downloading them again.
- **Built:** cleaning up unused downloads and mod folders, with undo.
- **Built:** cleaning up leftovers in the game folder, with undo.
