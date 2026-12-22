import { useCallback, useEffect, useRef, useState } from "react";
import { useSelector, useStore } from "react-redux";

import type { IState } from "@/types/IState";

import { activeProfile } from "../../../profile_management/selectors";
import type { IModWithState } from "../../types/IModProps";
import modName from "../../util/modName";

/** How long the bar stays when everything changed as asked, in ms. */
export const BAR_TIME = 20_000;

/** A mod of a bulk switch, with its name from before, as it may be gone after. */
export interface ISwitchedMod {
  id: string;
  name: string;
}

/** What switching several mods at once did. */
export interface IBulkSwitch {
  /** The profile it was done in, which undoing it needs to be open. */
  profileId: string;
  enabled: boolean;
  changed: ISwitchedMod[];
  /** The mods it was asked to change that are as they were. */
  failed: ISwitchedMod[];
  /** The other versions it switched off, for undo to switch back on. */
  replaced: ISwitchedMod[];
  /** Whether this is what undoing one did, which has no undo of its own. */
  undone: boolean;
  startedAt: number;
}

interface IBulkSwitchOptions {
  mods: { [id: string]: IModWithState };
  isEnabled: (mod: IModWithState) => boolean;
  /** Switches the mods, settling once that's done or has failed. */
  setEnabled: (ids: string[], enabled: boolean) => Promise<void>;
  /** The versions that switching these mods on switches off. */
  otherVersionsOn: (ids: string[]) => string[];
}

/**
 * AuraForge: switches several mods at once and keeps what came of it, read from the profile once
 * it's done, for the bar under the table: which mods changed and which didn't, and an undo that
 * switches back exactly those that did. It goes by itself, unless some mods didn't change.
 */
export const useBulkSwitch = ({
  mods,
  isEnabled,
  setEnabled,
  otherVersionsOn,
}: IBulkSwitchOptions) => {
  const store = useStore<IState>();
  const profileId = useSelector((state: IState) => state.settings.profiles.activeProfileId);
  const [last, setLast] = useState<IBulkSwitch>();
  // only the newest switch may show what it did
  const run = useRef(0);

  useEffect(() => {
    if (last === undefined || last.failed.length > 0) {
      return undefined;
    }
    const timer = setTimeout(() => setLast(undefined), BAR_TIME);
    return () => clearTimeout(timer);
  }, [last]);

  /** Each mod as it is now: one that was only downloaded has another id once it's installed. */
  const outcome = useCallback(
    (asked: ISwitchedMod[], enabled: boolean) => {
      const state = store.getState();
      const profile = activeProfile(state);
      const installed = state.persistent.mods[profile?.gameId ?? ""] ?? {};
      const changed: ISwitchedMod[] = [];
      const failed: ISwitchedMod[] = [];
      for (const mod of asked) {
        const id =
          installed[mod.id] === undefined
            ? (Object.values(installed).find(({ archiveId }) => archiveId === mod.id)?.id ?? mod.id)
            : mod.id;
        const isOn = profile?.modState?.[id]?.enabled ?? false;
        (isOn === enabled ? changed : failed).push({ id, name: mod.name });
      }
      return { profileId: state.settings.profiles.activeProfileId, changed, failed };
    },
    [store],
  );

  const switchMany = useCallback(
    async (ids: string[], enabled: boolean) => {
      const own = ++run.current;
      const startedAt = Date.now();
      const named = (id: string) => ({ id, name: mods[id] ? (modName(mods[id]) ?? id) : id });
      // a group can hold mods that are already as asked, which undo must leave alone
      const asked = ids.filter((id) => !mods[id] || isEnabled(mods[id]) !== enabled).map(named);
      const others = enabled ? otherVersionsOn(ids).map(named) : [];
      setLast(undefined);
      await setEnabled(ids, enabled);

      const result = outcome(asked, enabled);
      if (own !== run.current || result.profileId !== profileId) {
        return;
      }
      if (ids.length > 1 && asked.length > 0) {
        const replaced = outcome(others, false).changed;
        setLast({ ...result, enabled, replaced, undone: false, startedAt });
      }
    },
    [isEnabled, mods, otherVersionsOn, outcome, profileId, setEnabled],
  );

  const shown = last?.profileId === profileId ? last : undefined;

  const undo = useCallback(async () => {
    if (shown === undefined) {
      return;
    }
    const own = ++run.current;
    const startedAt = Date.now();
    const { changed, replaced, enabled } = shown;
    setLast(undefined);
    await setEnabled(
      changed.map(({ id }) => id),
      !enabled,
    );
    await setEnabled(
      replaced.map(({ id }) => id),
      true,
    );

    const back = outcome(changed, !enabled);
    const versions = outcome(replaced, true);
    const failed = [...back.failed, ...versions.failed];
    if (own === run.current && back.profileId === profileId && failed.length > 0) {
      setLast({
        profileId,
        enabled,
        changed: [...back.changed, ...versions.changed],
        failed,
        replaced: [],
        undone: true,
        startedAt,
      });
    }
  }, [outcome, profileId, setEnabled, shown]);

  const dismiss = useCallback(() => setLast(undefined), []);

  return { last: shown, switchMany, undo, dismiss };
};
