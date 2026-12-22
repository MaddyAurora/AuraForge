import type { VortexGameId } from "@vortex/shared";
import React, { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { setSettingsPage } from "@/actions";
import { useMainContext } from "@/contexts";
import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import { Typography } from "@/ui/components/typography/Typography";

import { selectBrowseModsView } from "../../../browse_nexus/actions/modsViews";
import { setBrowseModSearchText, setBrowseSection } from "../../../browse_nexus/actions/session";
import { ModPreset } from "../../../browse_nexus/util/mod_views/modViews";
import { getGame } from "../../../gamemode_management/util/getGame";
import { isSameInstall } from "../../../history_management/recoveryStore";
import { useRecovery } from "../../../history_management/useRecovery";
import { nexusGameId } from "../../../nexus_integration/util/convertGameId";
import { activeGameId } from "../../../profile_management/selectors";
import type { IMod } from "../../types/IMod";
import * as fixes from "../../util/deploy_problems/deployFixes";
import { cancelBlockedDeploy } from "../../util/deploy_problems/deployGate";
import {
  type IDeployProblem,
  type IPluginProblem,
  type IRequirementProblem,
  isAcceptable,
  nameWithVersion,
} from "../../util/deploy_problems/deployProblems";
import { nexusPageOf, nexusPageOfRequired } from "../../util/deploy_problems/describeProblems";
import { acceptIfIdentical } from "../../util/mod_order/modOrderFixes";

/** How many files of one conflict a card lists before it only counts them. */
export const CONFLICT_FILES_SHOWN = 5;

const NO_MODS: { [id: string]: IMod } = {};

export interface IFix {
  id: string;
  label: string;
  /** What it does in full, when the label alone leaves out to which mod. */
  title?: string;
  /** What was done, in words, for the description; unset for one that changes nothing. */
  tried?: string;
  /** Hides the window meanwhile, as an installer may ask something of its own. */
  asks?: boolean;
  strong?: boolean;
  run: () => Promise<void> | void;
}

interface IFixing {
  /** The fix under way; every button is off meanwhile. */
  busy: string | undefined;
  onFix: (fix: IFix) => void;
}

const Fixes = ({ list, busy, onFix }: IFixing & { list: IFix[] }) => (
  <div className="flex flex-wrap gap-2">
    {list.map((fix) => (
      <Button
        appearance={fix.strong ? "moderate" : "weak"}
        aria-label={fix.title}
        brand="neutral"
        data-testid="deploy-problem-fix"
        disabled={busy !== undefined}
        isLoading={busy === fix.id}
        key={fix.id}
        size="sm"
        title={fix.title}
        onClick={() => onFix(fix)}
      >
        {fix.label}
      </Button>
    ))}
  </div>
);

/** One mod, or rule, of a problem with what can be done about it. */
const Row = ({ text, ...rest }: IFixing & { text: string; list: IFix[] }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
    <Typography className="min-w-0 break-words" typographyType="body-sm">
      {text}
    </Typography>

    <Fixes {...rest} />
  </div>
);

/** Fixes for missing files, first a restore where a backup of exactly this install is kept. */
const StagedFixes = ({
  mod,
  gameId,
  profileId,
  list,
  ...rest
}: IFixing & { mod: IMod; gameId: VortexGameId; profileId: string; list: IFix[] }) => {
  const { t } = useTranslation("mod_management");
  const { api } = useMainContext();
  const recovery = useRecovery(api);
  const backup = useMemo(
    () =>
      recovery.records
        .filter((record) => record.game === gameId && record.successor === undefined)
        .sort((lhs, rhs) => rhs.created - lhs.created)
        .map((record) => ({
          record,
          index: record.items.findIndex(
            (item) => isSameInstall(mod, item.mod) && !record.restored.includes(item.mod.id),
          ),
        }))
        .find(({ index }) => index !== -1),
    [gameId, mod, recovery.records],
  );
  const restore: IFix[] =
    backup === undefined
      ? []
      : [
          {
            id: `restore/${mod.id}`,
            label: t("modsTable::problems::staged::restore"),
            tried: `Restored ${nameWithVersion(mod, mod.id)} from a backup`,
            strong: true,
            run: async () => {
              await recovery.restore(backup.record, backup.index);
              // the backup may be from when it was switched off
              await fixes.switchMod(api, { profileId, gameId }, mod.id, true);
            },
          },
        ];

  return <Fixes {...rest} list={[...restore, ...list]} />;
};

/**
 * AuraForge: one problem that stops a deploy: what it is, why it matters, and the fixes that can
 * work here. A fix that can't, such as installing again without the archive, isn't offered.
 */
export const DeployProblemCard = ({
  problem,
  profileId,
  gameId,
  ...fixing
}: IFixing & { problem: IDeployProblem; profileId: string; gameId: VortexGameId }) => {
  const { t } = useTranslation("mod_management");
  const { api } = useMainContext();
  const mods = useSelector((state: IState) => state.persistent.mods[gameId] ?? NO_MODS);
  const downloads = useSelector((state: IState) => state.persistent.downloads?.files);
  const gamePath = useSelector(
    (state: IState) => state.settings.gameMode?.discovered?.[gameId]?.path,
  );
  // installs, restores and their questions are for the game that's open
  const canInstall = useSelector(activeGameId) === gameId;
  const target = { profileId, gameId };
  const inGame = (file: string) =>
    gamePath !== undefined && file.toLowerCase().startsWith(gamePath.toLowerCase())
      ? file.slice(gamePath.length).replace(/^[\\/]+/, "")
      : file;
  const nameOf = (id: string) => nameWithVersion(mods[id], id);

  const switchOff = (modId: string, named = false): IFix => {
    const title = t("modsTable::problems::switchOffLabel", { replace: { mod: nameOf(modId) } });
    return {
      id: `off/${problem.id}/${modId}`,
      label: named ? title : t("modsTable::problems::switchOff"),
      title,
      tried: `Switched off ${nameOf(modId)}`,
      run: () => fixes.switchMod(api, target, modId, false),
    };
  };

  const requirementFixes = (unmet: IRequirementProblem): IFix[] => {
    const { installedId, downloadId, modId, name, rule } = unmet;
    const replace = { mod: nameOf(modId), required: name };
    const list: IFix[] = [];
    if (installedId !== undefined) {
      list.push({
        id: `on/${problem.id}`,
        label: t("modsTable::problems::requirement::enable", { replace }),
        tried: `Switched on ${nameOf(installedId)}`,
        strong: true,
        run: () => fixes.switchMod(api, target, installedId, true),
      });
    } else if (downloadId !== undefined && canInstall) {
      list.push({
        id: `install/${problem.id}`,
        label: t("modsTable::problems::requirement::install", { replace }),
        tried: `Installed ${name}`,
        strong: true,
        asks: true,
        run: () => fixes.installRequired(api, target, downloadId),
      });
    } else {
      // its own page where that's known, else the one that says what it needs
      const own = nexusPageOfRequired(unmet, gameId);
      const page = own ?? nexusPageOf(mods[modId], gameId);
      if (page !== undefined) {
        list.push({
          id: `open/${problem.id}`,
          label:
            own !== undefined
              ? t("modsTable::problems::requirement::open")
              : t("modsTable::problems::requirement::openOwner", { replace }),
          run: () => window.api.shell.openUrl(page),
        });
      }
    }
    list.push(switchOff(modId, true));
    // one from the mod database is neither stored with the mod nor hidden by Health check
    if (unmet.nexus !== undefined || mods[modId]?.rules?.includes(rule)) {
      list.push({
        id: `ignore/${problem.id}`,
        label: t("modsTable::problems::requirement::ignore"),
        tried: `Ignored that ${nameOf(modId)} needs ${name}`,
        run: () => fixes.ignoreRequirement(api, target, unmet),
      });
    }
    return list;
  };

  const pluginFixes = (lacking: IPluginProblem): IFix[] => {
    const { modId, plugin, needs, state, providerId } = lacking;
    const replace = { mod: nameOf(modId), plugin, needs };
    const list: IFix[] = [];
    if (providerId !== undefined) {
      const mod = nameOf(providerId);
      list.push({
        id: `on/${problem.id}`,
        label: t("modsTable::problems::plugin::enable", { replace: { name: mod } }),
        tried: `Switched on ${mod}`,
        strong: true,
        run: () => fixes.switchMod(api, target, providerId, true),
      });
    } else if (state === "plugin-off") {
      list.push({
        id: `on/${problem.id}`,
        label: t("modsTable::problems::plugin::enable", { replace: { name: needs } }),
        tried: `Switched on the plugin ${needs}`,
        strong: true,
        run: () => fixes.switchPlugin(api, target, needs, true),
      });
    } else {
      list.push({
        id: `find/${problem.id}`,
        label: t("modsTable::problems::plugin::find"),
        strong: true,
        run: () => {
          cancelBlockedDeploy();
          // of any age and by downloads, as the other views leave older mods out
          const gameDomain = nexusGameId(getGame(gameId), gameId);
          api.store.dispatch(selectBrowseModsView({ viewId: ModPreset.popular, gameDomain }));
          api.store.dispatch(setBrowseSection("mods"));
          api.store.dispatch(setBrowseModSearchText(needs.replace(/\.[^.]+$/, "")));
          api.events.emit("show-main-page", "Browse");
        },
      });
    }
    list.push(
      {
        id: `plugin-off/${problem.id}`,
        label: t("modsTable::problems::plugin::disable"),
        title: t("modsTable::problems::plugin::disableLabel", { replace }),
        tried: `Switched off the plugin ${plugin}`,
        run: () => fixes.switchPlugin(api, target, plugin, false),
      },
      switchOff(modId, true),
    );
    return list;
  };

  const content = (): { title: string; text: string; body?: ReactNode } => {
    switch (problem.kind) {
      case "conflict": {
        const [lhs, rhs] = problem.modIds;
        const pairs: Array<[string, string]> = [
          [lhs, rhs],
          [rhs, lhs],
        ];
        return {
          title: t("modsTable::problems::conflict::title"),
          text: t("modsTable::problems::conflict::text", {
            replace: { files: problem.files.length },
          }),
          body: (
            <>
              {pairs.map(([modId, otherId]) => (
                <Row
                  {...fixing}
                  key={modId}
                  list={[
                    {
                      id: `win/${problem.id}/${modId}`,
                      label: t("modsTable::problems::conflict::win"),
                      title: t("modsTable::problems::conflict::winLabel", {
                        replace: { mod: nameOf(modId) },
                      }),
                      tried: `Had the files of ${nameOf(modId)} win over ${nameOf(otherId)}`,
                      strong: true,
                      run: () => fixes.chooseWinner(api, target, modId, otherId),
                    },
                    switchOff(modId),
                  ]}
                  text={nameOf(modId)}
                />
              ))}

              <Fixes
                {...fixing}
                list={[
                  {
                    id: `accept/${problem.id}`,
                    label: t("modsTable::problems::conflict::accept"),
                    title: t("modsTable::problems::conflict::acceptHint"),
                    tried: `Compared the files ${nameOf(lhs)} and ${nameOf(rhs)} share, to accept them if identical`,
                    run: async () => {
                      const differing = await acceptIfIdentical(
                        api,
                        { gameId, profile: api.getState().persistent.profiles[profileId] },
                        lhs,
                        rhs,
                        problem.files,
                      );
                      if (differing.length > 0) {
                        throw new Error(
                          t("modsTable::problems::conflict::differ", {
                            replace: { differing: differing.length, files: problem.files.length },
                          }),
                        );
                      }
                    },
                  },
                ]}
              />

              <ul className="flex flex-col gap-y-0.5 select-text">
                {problem.files.slice(0, CONFLICT_FILES_SHOWN).map((file) => (
                  <li className="text-xs break-all text-neutral-subdued" key={file}>
                    {inGame(file)}
                  </li>
                ))}

                {problem.files.length > CONFLICT_FILES_SHOWN && (
                  <li className="text-xs text-neutral-subdued">
                    {t("modsTable::problems::moreFiles", {
                      replace: { files: problem.files.length - CONFLICT_FILES_SHOWN },
                    })}
                  </li>
                )}
              </ul>
            </>
          ),
        };
      }
      case "requirement": {
        const replace = { mod: nameOf(problem.modId), required: problem.name };
        return {
          title: t("modsTable::problems::requirement::title"),
          text:
            problem.installedId !== undefined
              ? t("modsTable::problems::requirement::off", { replace })
              : problem.downloadId !== undefined
                ? t("modsTable::problems::requirement::downloaded", { replace })
                : t("modsTable::problems::requirement::missing", { replace }),
          body: (
            <>
              {problem.nexus !== undefined && (
                <Typography appearance="subdued" className="break-words" typographyType="body-sm">
                  {problem.nexus.notes === undefined
                    ? t("modsTable::problems::requirement::listed")
                    : t("modsTable::problems::requirement::listedNote", {
                        replace: { note: problem.nexus.notes },
                      })}
                </Typography>
              )}

              <Fixes {...fixing} list={requirementFixes(problem)} />
            </>
          ),
        };
      }
      case "plugin": {
        const replace = {
          mod: nameOf(problem.modId),
          plugin: problem.plugin,
          needs: problem.needs,
          provider: problem.providerId === undefined ? "" : nameOf(problem.providerId),
        };
        return {
          title: t("modsTable::problems::plugin::title"),
          text:
            problem.state === "missing"
              ? t("modsTable::problems::plugin::missing", { replace })
              : problem.state === "mod-off"
                ? t("modsTable::problems::plugin::modOff", { replace })
                : t("modsTable::problems::plugin::pluginOff", { replace }),
          body: <Fixes {...fixing} list={pluginFixes(problem)} />,
        };
      }
      case "staged": {
        const { modId } = problem;
        const mod = mods[modId];
        const archiveKept = mod?.archiveId !== undefined && !!downloads?.[mod.archiveId];
        const list: IFix[] = [
          ...(archiveKept && canInstall
            ? [
                {
                  id: `reinstall/${problem.id}`,
                  label: t("modsTable::problems::staged::reinstall"),
                  tried: `Installed ${nameOf(modId)} again from its archive`,
                  strong: true,
                  asks: true,
                  run: () => fixes.reinstall(api, target, modId),
                },
              ]
            : []),
          switchOff(modId),
        ];
        return {
          title: t("modsTable::problems::staged::title"),
          text: t("modsTable::problems::staged::text", { replace: { mod: nameOf(modId) } }),
          body:
            mod !== undefined && canInstall ? (
              <StagedFixes
                {...fixing}
                gameId={gameId}
                list={list}
                mod={mod}
                profileId={profileId}
              />
            ) : (
              <Fixes {...fixing} list={list} />
            ),
        };
      }
      case "incompatible":
        return {
          title: t("modsTable::problems::incompatible::title"),
          text: t("modsTable::problems::incompatible::text"),
          body: (
            <>
              {problem.modIds.map((modId) => (
                <Row {...fixing} key={modId} list={[switchOff(modId)]} text={nameOf(modId)} />
              ))}

              <Fixes
                {...fixing}
                list={[
                  {
                    id: `rule/${problem.id}`,
                    label: t("modsTable::problems::incompatible::removeRule"),
                    tried: `Removed the rule that ${problem.modIds.map(nameOf).join(" and ")} don't work together`,
                    run: () => fixes.removeRule(api, target, problem.ruleOwner, problem.rule),
                  },
                ]}
              />
            </>
          ),
        };
      case "cycle":
        return {
          title: t("modsTable::problems::cycle::title"),
          text: t("modsTable::problems::cycle::text"),
          body: (
            <>
              {problem.rules.map(({ modId, otherId, rule }, index) => {
                const replace = { mod: nameOf(modId), other: nameOf(otherId) };
                const text =
                  rule.type === "after"
                    ? t("modsTable::problems::cycle::after", { replace })
                    : t("modsTable::problems::cycle::before", { replace });
                return (
                  <Row
                    {...fixing}
                    key={`${modId}|${otherId}|${rule.type}`}
                    list={[
                      {
                        id: `rule/${problem.id}/${index}`,
                        label: t("modsTable::problems::cycle::remove"),
                        title: `${t("modsTable::problems::cycle::remove")}: ${text}`,
                        tried: `Removed the rule that ${nameOf(modId)} loads ${rule.type} ${nameOf(otherId)}`,
                        run: () => fixes.removeRule(api, target, modId, rule),
                      },
                    ]}
                    text={text}
                  />
                );
              })}

              {/* a loop through rules from elsewhere has none here to remove */}
              {problem.rules.length === 0 &&
                problem.modIds.map((modId) => (
                  <Row {...fixing} key={modId} list={[switchOff(modId)]} text={nameOf(modId)} />
                ))}
            </>
          ),
        };
      case "running":
        return {
          title: t("modsTable::problems::running::title"),
          text: t("modsTable::problems::running::text", { replace: { tools: problem.detail } }),
        };
      case "method":
        return {
          title: t("modsTable::problems::method::title"),
          text: t("modsTable::problems::method::text", { replace: { reason: problem.detail } }),
          body: (
            <Fixes
              {...fixing}
              list={[
                {
                  id: "settings",
                  label: t("modsTable::problems::method::open"),
                  run: () => {
                    cancelBlockedDeploy();
                    api.events.emit("show-main-page", "application_settings");
                    api.store.dispatch(setSettingsPage("Mods"));
                  },
                },
              ]}
            />
          ),
        };
      case "folder":
        return {
          title: t("modsTable::problems::folder::title"),
          text: t("modsTable::problems::folder::text"),
        };
      case "check":
        return {
          title: t("modsTable::problems::check::title"),
          text: t("modsTable::problems::check::text", { replace: { error: problem.detail } }),
        };
    }
  };

  const { title, text, body } = content();

  return (
    <li
      className="flex flex-col gap-y-2 rounded-lg border border-stroke-weak p-3"
      data-kind={problem.kind}
      data-testid="deploy-problem"
    >
      <div className="flex items-baseline justify-between gap-x-3">
        <Typography as="h3" className="font-medium" typographyType="body-md">
          {title}
        </Typography>

        {!isAcceptable(problem) && (
          <Typography brand="danger" className="shrink-0" typographyType="body-xs">
            {t("modsTable::problems::mustFixTag")}
          </Typography>
        )}
      </div>

      <Typography appearance="subdued" className="break-words" typographyType="body-sm">
        {text}
      </Typography>

      {body}
    </li>
  );
};
