# Taking over changes from Vortex

AuraForge is a fork of Vortex. [scripts/auraforge-upstream.mjs](../scripts/auraforge-upstream.mjs) brings in what Vortex has changed since. The merge happens on a branch of its own, and `auraforge` only moves once that exact version has passed every check. Nothing in the script pushes.

Close AuraForge first, commit your own work, and run the steps in order.

1. **Look.** Lists Vortex's new changes, what needs care, and any conflicts. It changes no files.

    ```powershell
    node scripts/auraforge-upstream.mjs look
    ```

2. **Start.** Copies the settings to `AuraForgeData/Backups`, then merges on a new branch, `upstream/<commit>`. If there are conflicts, settle them and commit.

    ```powershell
    node scripts/auraforge-upstream.mjs start
    ```

3. **Install**, when packages changed. It downloads them, so it needs the internet. Electron alone is about 160 MB.

    ```powershell
    node scripts/auraforge-upstream.mjs install
    ```

4. **Check.** First that nothing AuraForge relies on was undone, then the types, lint, builds and tests, one at a time. It stops at the first failure. Allow about half an hour. If the guard stopped a stage because a drive was slow, the code isn't at fault: run it again when the computer is quieter.

    ```powershell
    node scripts/auraforge-upstream.mjs check
    ```

5. **Open the app** and look at the parts the update touched.
6. **Finish.** Moves `auraforge` to the checked version. It refuses if anything changed since the check.

    ```powershell
    node scripts/auraforge-upstream.mjs finish
    ```

To take only part of what's new, give `look` and `start` the last commit to include: `--to <commit>`.

## Giving up on an update

Until `finish`, `auraforge` is untouched. Switch back to it and delete the update branch. If you ran `install`, run it again to get the earlier packages back.

If you opened the app on the new version and its settings no longer work on the old one, close it and put the copy from `AuraForgeData/Backups` back in place of `AuraForgeData/Profile/state.v2`.

## What the check doesn't cover

- **Built-in extensions.** No guarded stage builds them. When `look` lists any, rebuild those by hand.
- **Native modules.** A new major version of Electron needs them rebuilt. `install` says when.
- **The E2E suite**, which needs a packaged app and a real game.
- **What Vortex's changes mean.** `look` points at saved data, startup, new web addresses, GitHub's automatic jobs and files both sides changed. Read those yourself.

`VORTEX_VERSION` in `src/shared/src/vortexVersion.ts` tells extensions, mod installers and the feature flag service which Vortex this build matches. After taking over a new release, set it to that release; a test fails until it matches the changelog.

What an update must never undo is listed as `KEEP` in the script. Add to it when AuraForge gains something a merge could quietly remove.
