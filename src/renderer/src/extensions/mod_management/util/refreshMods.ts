import * as path from "path";

import { getErrorCode, VortexError } from "@vortex/shared";

import { log } from "../../../logging";
import type { IExtensionApi } from "../../../types/IExtensionContext";
import type { IState } from "../../../types/IState";
import { getApplication } from "../../../util/application";
import { folderIsMissing } from "../../../util/folderIsMissing";
import * as fs from "../../../util/fs";
import { IGNORABLE_PREFIXES } from "../../../util/getFileList";
import { setModArchiveId } from "../actions/mods";
import type { IMod } from "../types/IMod";

/**
 * reads the installation dir and adds mods missing in our database
 *
 * @param {string} installPath
 * @param {(mod: IMod) => void} onAddMod
 * @param onRemoveMods called with the mods whose folder is gone, when they're to be forgotten
 * @param onKeepMods called with the mods whose folder is gone, when they're to be kept and fixed
 */
function refreshMods(
  api: IExtensionApi,
  gameId: string,
  installPath: string,
  knownMods: { [modId: string]: IMod },
  onAddMod: (mod: IMod) => void,
  onRemoveMods: (names: string[]) => void,
  onKeepMods: (names: string[]) => void,
) {
  const knownModNames: string[] = Object.keys(knownMods).filter((modId) =>
    IGNORABLE_PREFIXES.every((prefix) => !modId.toLowerCase().startsWith(prefix)),
  );
  return Promise.resolve(folderIsMissing(installPath))
    .then((missing) => {
      // Never create the folder we are about to treat as the source of truth:
      // with mods on file, an absent staging folder means unavailable (wrong
      // drive, path not applied yet), not emptied (GH#23981).
      if (missing && knownModNames.length > 0) {
        throw new VortexError(`Staging folder is not available: ${installPath}`, {
          kind: "fs:not-found",
          path: installPath,
        });
      }
      return fs.ensureDirAsync(installPath);
    })
    .then(() => fs.readdirAsync(installPath))
    .then((allNames: string[]) =>
      Promise.all(
        allNames.map((modName) =>
          fs
            .statAsync(path.join(installPath, modName))
            .then((stats) => (stats.isDirectory() ? modName : null))
            .catch(() => null),
        ),
      ).then((results) => results.filter((name): name is string => name != null)),
    )
    .then((modNames: string[]) => {
      const filtered = modNames
        .filter(
          (name) => !IGNORABLE_PREFIXES.some((prefix) => name.toLowerCase().startsWith(prefix)),
        )
        .map((name) => name.replace(/.installing$/, ""));
      const addedMods = filtered.filter((name: string) => knownModNames.indexOf(name) === -1);
      const removedMods = knownModNames.filter((name: string) => filtered.indexOf(name) === -1);

      if (addedMods.length === 0 && removedMods.length === 0) {
        return Promise.resolve();
      }

      if (filtered.length === 0) {
        log("error", "staging folder read empty, keeping the mod records", {
          stagingFolder: installPath,
          keptRecords: removedMods.length,
        });
        return Promise.resolve();
      }

      log("warn", "manual mod changed", {
        stagingFolder: installPath,
        addedMods,
        removedMods,
      });

      const renderMod = (modId) => `  - "${modId}"`;

      const t = api.translate;

      let message: string[] = [];
      if (removedMods.length > 0) {
        message = message.concat([t("Removed:")], removedMods.map(renderMod));
      }
      if (addedMods.length > 0) {
        message = message.concat([t("Added:")], addedMods.map(renderMod));
      }

      let bbcode = t(
        "Mods have been changed on disk. This means that mods that were managed by Vortex " +
          "disappeared and/or mods that Vortex previously didn't know about " +
          "appeared in the staging folder since the last time it checked.<br/>" +
          "It is highly discouraged to modify the staging folder outside Vortex in any " +
          "way!<br/>",
      );

      if (removedMods.length > 0) {
        bbcode += t(
          "[br][/br]The mods listed as removed can be kept: the ones that are switched on can then be " +
            "installed again or restored from a backup. Forgetting them takes them off the list " +
            "with their rules and settings, and can't be undone.",
        );
      }

      return api
        .showDialog(
          "question",
          t("Mods changed on disk"),
          {
            bbcode,
            message: message.join("\n"),
            options: {
              translated: true,
            },
          },
          removedMods.length > 0
            ? [{ label: "Quit Vortex" }, { label: "Forget them" }, { label: "Keep and fix" }]
            : [{ label: "Quit Vortex" }, { label: "Apply Changes" }],
        )
        .then((res) => {
          if (res.action !== "Quit Vortex") {
            return Promise.all(
              addedMods.map((modName: string) => {
                const fullPath: string = path.join(installPath, modName);
                return fs
                  .statAsync(fullPath)
                  .then((stat: fs.Stats) => {
                    if (stat.isDirectory()) {
                      onAddMod({
                        id: modName,
                        type: "",
                        installationPath: modName,
                        state: "installed",
                        attributes: {
                          name: modName,
                          installTime: new Date(stat.ctime).toString(),
                        },
                      });
                    }
                  })
                  .catch((err: unknown) => {
                    if (getErrorCode(err) !== "ENOENT") {
                      throw err;
                    }
                    return fs.statAsync(fullPath + ".installing").then(() =>
                      // since we're removing the '.installing' extension above we might be discovering
                      // a mod here that was not installed successfully but doesn't have an entry in the
                      // mods database so it wouldn't get cleaned up eiather
                      api
                        .showDialog(
                          "error",
                          modName,
                          {
                            text:
                              "This mod was not installed completely, most likely the installation " +
                              "got interrupted before. You should delete it now and then install " +
                              "it again.",
                          },
                          [{ label: "Ignore" }, { label: "Delete" }],
                        )
                        .then((deleteRes) => {
                          if (deleteRes.action === "Delete") {
                            return fs.removeAsync(fullPath + ".installing");
                          }
                        }),
                    );
                  });
              }),
            ).then(() => {
              if (removedMods.length === 0) {
                return undefined;
              }
              // only a clear answer forgets a mod
              return res.action === "Forget them"
                ? onRemoveMods(removedMods)
                : onKeepMods(removedMods);
            });
          } else {
            getApplication().quit();
          }
        });
    })
    .then(() => {
      const state: IState = api.store.getState();
      const downloads = state.persistent.downloads.files;
      // read from state rather than the caller's snapshot, which still holds
      // whatever the dialog removed. Rebinding a removed modId revives it as a
      // record holding nothing but an archiveId (GH#23981).
      const currentMods = state.persistent.mods[gameId] ?? {};
      Object.keys(currentMods)
        .filter((modId) =>
          IGNORABLE_PREFIXES.every((prefix) => !modId.toLowerCase().startsWith(prefix)),
        )
        .forEach((modId) => {
          const mod = currentMods[modId];
          if (
            mod?.archiveId !== undefined &&
            mod.archiveId !== "" &&
            downloads[mod.archiveId] === undefined
          ) {
            const fileName = mod.attributes?.fileName;
            log("info", "archive referenced in mod doesn't exist", {
              modId,
              archiveId: mod.archiveId,
              fileName,
            });
            if (fileName !== undefined) {
              const archiveId = Object.keys(downloads).find(
                (iter) => downloads[iter].localPath === fileName,
              );
              if (archiveId !== undefined) {
                log("debug", "reassigning to archive", { modId, archiveId });
                api.store.dispatch(setModArchiveId(gameId, modId, archiveId));
              }
            }
          }
        });
    });
}

export default refreshMods;
