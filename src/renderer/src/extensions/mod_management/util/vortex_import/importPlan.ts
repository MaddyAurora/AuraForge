import type { IMod } from "../../types/IMod";
import type { IListedMod } from "./vortexModList";

/** The folders found in the old mod folder, by name, and whether any file is in each. */
export type FoundFolders = ReadonlyMap<string, { hasFiles: boolean }>;

/** What an import would do with each mod. */
export interface IImportPlan {
  /** every mod to add to the list */
  mods: IMod[];
  /** the ones to switch on, as they were in Vortex */
  enabled: string[];
  /** added, but switched off as their folder has no files left */
  empty: IMod[];
  /** added switched off under their folder's name, as the list doesn't have them */
  unlisted: IMod[];
  /** left out, as they have no folder */
  missing: IMod[];
  /** kinds of mod the game's support doesn't know, so where their files go isn't known either */
  unknownTypes: string[];
}

export function planImport(
  listed: readonly IListedMod[],
  folders: FoundFolders,
  knownTypes: ReadonlySet<string>,
): IImportPlan {
  const folderOf = new Map([...folders].map(([name, found]) => [name.toLowerCase(), found]));
  const present = listed.filter(({ mod }) => folderOf.has(mod.installationPath.toLowerCase()));
  const isEmpty = ({ mod }: IListedMod) =>
    folderOf.get(mod.installationPath.toLowerCase())?.hasFiles === false;

  const listedFolders = new Set(listed.map(({ mod }) => mod.installationPath.toLowerCase()));
  const unlisted = [...folders.keys()]
    .filter((name) => !listedFolders.has(name.toLowerCase()))
    .map(
      (name): IMod => ({
        id: name,
        state: "installed",
        type: "",
        installationPath: name,
        attributes: { name },
        rules: [],
      }),
    );

  return {
    mods: [...present.map(({ mod }) => mod), ...unlisted],
    enabled: present.filter((entry) => entry.enabled && !isEmpty(entry)).map(({ mod }) => mod.id),
    empty: present.filter(isEmpty).map(({ mod }) => mod),
    unlisted,
    missing: listed.filter((entry) => !present.includes(entry)).map(({ mod }) => mod),
    unknownTypes: [...new Set(present.map(({ mod }) => mod.type))].filter(
      (type) => !knownTypes.has(type),
    ),
  };
}
