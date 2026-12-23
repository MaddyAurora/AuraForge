import { VortexGameId } from "@vortex/shared";
import { z } from "zod";

import { deBOM } from "../../../../util/util";
import type { IMod } from "../../types/IMod";

/** A mod as Vortex knew it, and whether it was switched on. */
export interface IListedMod {
  mod: IMod;
  enabled: boolean;
}

const rulesSchema = z
  .array(z.looseObject({ type: z.string(), reference: z.looseObject({}) }))
  .nullish();

/** A mod in a list of one game's mods: its attributes sit next to its id. */
const listedModSchema = z.looseObject({
  id: z.string().min(1),
  type: z.string().nullish(),
  installationPath: z.string().min(1).nullish(),
  enabled: z.boolean().nullish(),
  archive: z.string().nullish(),
  rules: rulesSchema,
  fileOverrides: z.array(z.string()).nullish(),
});

const listSchema = z.object({ game: z.string().min(1), mods: z.array(listedModSchema) });

/** The parts of a backup of Vortex's own state that describe mods. */
const backupSchema = z.object({
  persistent: z.object({
    mods: z.record(
      z.string(),
      z.record(
        z.string(),
        z.looseObject({
          type: z.string().nullish(),
          state: z.string().nullish(),
          installationPath: z.string().nullish(),
          attributes: z.record(z.string(), z.unknown()).nullish(),
          rules: rulesSchema,
          fileOverrides: z.array(z.string()).nullish(),
        }),
      ),
    ),
    profiles: z
      .record(
        z.string(),
        z.looseObject({
          gameId: z.string().nullish(),
          lastActivated: z.number().nullish(),
          modState: z
            .record(z.string(), z.looseObject({ enabled: z.boolean().nullish() }))
            .nullish(),
        }),
      )
      .nullish(),
  }),
});

type ListedMod = z.infer<typeof listedModSchema>;

// what describes the list or the mod's place in it, rather than the mod
const NOT_ATTRIBUTES = new Set([
  "id",
  "type",
  "state",
  "installationPath",
  "enabled",
  "link",
  "archive",
  "archiveId",
  "archivePresent",
  "folderPresent",
  "rules",
  "fileOverrides",
]);

/** The one folder below the mod folder a mod may be in; anything else could lead outside it. */
const isFolderName = (name: string) => !/[\\/:]/.test(name) && name !== "." && name !== "..";

const describedAs = (entries: Array<[string, unknown]>) =>
  Object.fromEntries(entries.filter(([, value]) => value !== null && value !== undefined));

const fromList = ({ id, enabled, archive, ...rest }: ListedMod): IListedMod => ({
  enabled: enabled === true,
  mod: {
    id,
    state: "installed",
    type: rest.type ?? "",
    installationPath: rest.installationPath ?? id,
    attributes: {
      name: id,
      ...(archive ? { fileName: archive } : {}),
      ...describedAs(Object.entries(rest).filter(([key]) => !NOT_ATTRIBUTES.has(key))),
    },
    rules: (rest.rules ?? []) as unknown as IMod["rules"],
    ...(rest.fileOverrides?.length ? { fileOverrides: rest.fileOverrides } : {}),
  },
});

const fromBackup = (
  { persistent }: z.infer<typeof backupSchema>,
  gameId: VortexGameId,
): IListedMod[] => {
  // the profile used last says which mods were on
  const [profile] = Object.values(persistent.profiles ?? {})
    .filter((entry) => entry.gameId === gameId)
    .toSorted((lhs, rhs) => (rhs.lastActivated ?? 0) - (lhs.lastActivated ?? 0));
  return Object.entries(persistent.mods[gameId] ?? {})
    .filter(([, mod]) => (mod.state ?? "installed") === "installed")
    .map(([id, mod]) => ({
      enabled: profile?.modState?.[id]?.enabled === true,
      mod: {
        id,
        state: "installed",
        type: mod.type ?? "",
        installationPath: mod.installationPath || id,
        attributes: { name: id, ...describedAs(Object.entries(mod.attributes ?? {})) },
        rules: (mod.rules ?? []) as unknown as IMod["rules"],
        ...(mod.fileOverrides?.length ? { fileOverrides: mod.fileOverrides } : {}),
      },
    }));
};

/** Why a file can't be used as the list of a game's mods. */
export class ModListError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModListError";
  }
}

/**
 * Reads what Vortex knew about a game's mods, from a list of one game's mods or from a backup of
 * Vortex's state.
 */
export function parseVortexModList(text: string, gameId: VortexGameId): IListedMod[] {
  let raw: unknown;
  try {
    raw = JSON.parse(deBOM(text));
  } catch {
    throw new ModListError("This file can't be read. It may be damaged, or not a list of mods.");
  }

  let listed: IListedMod[];
  const list = listSchema.safeParse(raw);
  const backup = list.success ? undefined : backupSchema.safeParse(raw);
  if (list.success) {
    if (VortexGameId(list.data.game) !== gameId) {
      throw new ModListError("This list is for another game.");
    }
    listed = list.data.mods.map(fromList);
  } else if (backup?.success) {
    listed = fromBackup(backup.data, gameId);
  } else {
    throw new ModListError("This file isn't a list of mods or a backup of Vortex's settings.");
  }

  if (listed.length === 0) {
    throw new ModListError("This file lists no mods for this game.");
  }
  const outside = listed.find(({ mod }) => !isFolderName(mod.installationPath));
  if (outside !== undefined) {
    throw new ModListError(`"${outside.mod.id}" isn't in the mod folder itself.`);
  }
  return listed;
}
