import { getErrorMessageOrDefault, VortexGameId } from "@vortex/shared";
import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { useMainContext } from "@/contexts";
import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import { Modal } from "@/ui/components/modal/Modal";
import { Typography } from "@/ui/components/typography/Typography";
import { getApplication } from "@/util/application";
import { UserCanceled } from "@/util/CustomErrors";
import getVortexPath from "@/util/getVortexPath";

import { downloadPathForGame } from "../../../download_management/selectors";
import { getGame } from "../../../gamemode_management/util/getGame";
import { installPathForGame } from "../../selectors";
import type { IMod } from "../../types/IMod";
import {
  blockedDeploy,
  cancelBlockedDeploy,
  type IBlockedDeploy,
  recheckBlockedDeploy,
  releaseBlockedDeploy,
  subscribeToBlockedDeploy,
} from "../../util/deploy_problems/deployGate";
import { isAcceptable } from "../../util/deploy_problems/deployProblems";
import { describeProblems } from "../../util/deploy_problems/describeProblems";
import { getSelectedActivator } from "../../util/deploymentMethods";
import { DeployProblemCard, type IFix } from "./DeployProblemCard";

/** How many problems the window lists before it only counts them. */
export const PROBLEMS_SHOWN = 30;

const NO_MODS: { [id: string]: IMod } = {};

/** The problems as text for an AI assistant, put together only once it's asked for. */
const useDescription = (request: IBlockedDeploy, gameId: VortexGameId, wanted: boolean): string => {
  const { api } = useMainContext();
  const { problems, tried } = request;
  const [gameVersion, setGameVersion] = useState<string>();

  useEffect(() => {
    if (!wanted) {
      return undefined;
    }
    let current = true;
    const discovery = api.getState().settings.gameMode.discovered?.[gameId];
    void Promise.resolve(getGame(gameId)?.getInstalledVersion?.(discovery)).then(
      (version) => {
        if (current) {
          setGameVersion(version);
        }
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [api, gameId, wanted]);

  return useMemo(() => {
    if (!wanted) {
      return "";
    }
    const state = api.getState();
    const gamePath = state.settings.gameMode.discovered?.[gameId]?.path;
    const home = getVortexPath("home");
    return describeProblems({
      game: {
        id: gameId,
        name: getGame(gameId)?.name ?? gameId,
        version: gameVersion,
        path: gamePath,
      },
      appVersion: getApplication().version,
      method: getSelectedActivator(state, gameId)?.name,
      mods: state.persistent.mods[gameId] ?? NO_MODS,
      problems,
      tried,
      folders: [
        { folder: gamePath, label: "<game folder>" },
        { folder: installPathForGame(state, gameId), label: "<mods folder>" },
        { folder: downloadPathForGame(state, gameId), label: "<downloads folder>" },
        { folder: getVortexPath("userData"), label: "<app data>" },
        { folder: home, label: "<home>" },
      ],
      userName: home.split(/[\\/]/).filter(Boolean).pop(),
    });
  }, [api, gameId, gameVersion, problems, tried, wanted]);
};

const BlockedDeployDialog = ({ request }: { request: IBlockedDeploy }) => {
  const { t } = useTranslation("mod_management");
  const { api } = useMainContext();
  const { problems, checking, grew, profileId } = request;
  const profile = useSelector((state: IState) => state.persistent.profiles[profileId]);
  const gameId = VortexGameId(profile?.gameId ?? "");
  // anything else asking has the floor, or it would wait unseen under this window
  const somethingAsks = useSelector(
    (state: IState) =>
      (state.session.notifications?.dialogs?.length ?? 0) > 0 ||
      (state.session.manualInstaller?.pending?.length ?? 0) > 0 ||
      !!state.session.base?.visibleDialog,
  );

  const [busy, setBusy] = useState<string>();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [describing, setDescribing] = useState(false);
  const [copied, setCopied] = useState<string>();
  const description = useDescription(request, gameId, describing);

  // what's listed changed, so it has to be agreed to again
  const listed = problems.map(({ id }) => id).join("\n");
  useEffect(() => setConfirming(false), [listed]);

  const working = busy !== undefined || checking;

  const onFix = (fix: IFix) => {
    setBusy(fix.id);
    setAsking(fix.asks === true);
    setError(undefined);
    void Promise.resolve()
      .then(() => fix.run())
      .then(() => (fix.tried === undefined ? undefined : recheckBlockedDeploy(api, fix.tried)))
      .catch((err: unknown) => {
        if (err instanceof UserCanceled) {
          return undefined;
        }
        const message = getErrorMessageOrDefault(err);
        setError(message);
        return recheckBlockedDeploy(api, `${fix.tried ?? fix.label}, which failed: ${message}`);
      })
      .finally(() => {
        setBusy(undefined);
        setAsking(false);
      });
  };

  const copy = () =>
    void window.api.clipboard.writeText(description).then(
      () => setCopied(description),
      (err: unknown) => {
        setDescribing(false);
        setError(getErrorMessageOrDefault(err));
      },
    );

  const clear = problems.length === 0;
  const mustFix = problems.some((problem) => !isAcceptable(problem));
  const replace = { profile: profile?.name ?? "" };

  const problemList = (
    <>
      <Typography appearance="subdued" typographyType="body-sm">
        {clear
          ? t("modsTable::problems::clear", { replace })
          : t("modsTable::problems::intro", { replace })}
      </Typography>

      {grew && (
        <Typography
          brand="warning"
          data-testid="deploy-problems-grew"
          role="alert"
          typographyType="body-sm"
        >
          {t("modsTable::problems::grew")}
        </Typography>
      )}

      {!!error && (
        <Typography
          brand="danger"
          className="break-words"
          data-testid="deploy-problems-error"
          role="alert"
          typographyType="body-sm"
        >
          {t("modsTable::problems::failed", { replace: { error } })}
        </Typography>
      )}

      {!clear && (
        <ul
          className="flex max-h-[50vh] flex-col gap-y-2 overflow-y-auto"
          data-testid="deploy-problems-list"
        >
          {problems.slice(0, PROBLEMS_SHOWN).map((problem) => (
            <DeployProblemCard
              busy={working ? (busy ?? "checking") : undefined}
              gameId={gameId}
              key={problem.id}
              problem={problem}
              profileId={profileId}
              onFix={onFix}
            />
          ))}

          {problems.length > PROBLEMS_SHOWN && (
            <li>
              <Typography appearance="weak" typographyType="body-sm">
                {t("modsTable::problems::more", {
                  replace: { problems: problems.length - PROBLEMS_SHOWN },
                })}
              </Typography>
            </li>
          )}
        </ul>
      )}

      {mustFix && (
        <Typography appearance="subdued" typographyType="body-sm">
          {t("modsTable::problems::mustFix")}
        </Typography>
      )}
    </>
  );

  const descriptionView = (
    <>
      <Typography appearance="subdued" typographyType="body-sm">
        {t("modsTable::problems::describe::title")}
      </Typography>

      <textarea
        aria-label={t("modsTable::problems::describe::label")}
        className="h-80 w-full resize-y rounded-lg border border-stroke-weak bg-surface-base p-3 font-mono text-xs text-neutral-moderate"
        data-testid="deploy-problems-description"
        readOnly
        value={description}
      />

      <div className="flex justify-end gap-x-2">
        <Button
          appearance="weak"
          brand="neutral"
          size="sm"
          onClick={() => {
            setDescribing(false);
            setCopied(undefined);
          }}
        >
          {t("modsTable::problems::describe::back")}
        </Button>

        <Button data-testid="deploy-problems-copy" size="sm" onClick={copy}>
          {copied === description
            ? t("modsTable::problems::describe::copied")
            : t("modsTable::problems::describe::copy")}
        </Button>
      </div>
    </>
  );

  const confirmation = (
    <div className="flex flex-col gap-y-3 rounded-lg border border-warning-weak p-3" role="group">
      <Typography typographyType="body-sm">
        {t("modsTable::problems::confirmAnyway", { count: problems.length })}
      </Typography>

      <div className="flex justify-end gap-x-2">
        <Button
          appearance="weak"
          brand="neutral"
          disabled={working}
          size="sm"
          onClick={() => setConfirming(false)}
        >
          {t("modsTable::problems::back")}
        </Button>

        <Button
          brand="danger"
          data-testid="deploy-problems-confirm-anyway"
          disabled={working}
          isLoading={checking}
          size="sm"
          onClick={() => void releaseBlockedDeploy(api)}
        >
          {t("modsTable::problems::deployAnyway")}
        </Button>
      </div>
    </div>
  );

  const buttons = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          appearance="weak"
          brand="neutral"
          data-testid="deploy-problems-recheck"
          disabled={working}
          isLoading={checking}
          size="sm"
          onClick={() => {
            setError(undefined);
            void recheckBlockedDeploy(api);
          }}
        >
          {checking ? t("modsTable::problems::checking") : t("modsTable::problems::checkAgain")}
        </Button>

        {!clear && (
          <Button
            appearance="weak"
            brand="neutral"
            data-testid="deploy-problems-describe"
            size="sm"
            onClick={() => setDescribing(true)}
          >
            {t("modsTable::problems::describe::open")}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {!clear && !mustFix && (
          <Button
            appearance="weak"
            brand="neutral"
            data-testid="deploy-problems-anyway"
            disabled={working}
            size="sm"
            onClick={() => setConfirming(true)}
          >
            {t("modsTable::problems::deployAnyway")}
          </Button>
        )}

        <Button
          appearance="moderate"
          brand="neutral"
          data-testid="deploy-problems-cancel"
          size="sm"
          onClick={cancelBlockedDeploy}
        >
          {t("modsTable::problems::cancel")}
        </Button>

        {clear && (
          <Button
            data-testid="deploy-problems-deploy"
            disabled={working}
            size="sm"
            onClick={() => void releaseBlockedDeploy(api)}
          >
            {t("modsTable::problems::deploy")}
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <Modal
      isOpen={!asking && !somethingAsks}
      size="lg"
      title={
        clear
          ? t("modsTable::problems::titleClear")
          : t("modsTable::problems::title", { count: problems.length })
      }
      onClose={cancelBlockedDeploy}
    >
      <div className="flex flex-col gap-y-4" data-testid="deploy-problems">
        {describing && !clear ? (
          descriptionView
        ) : (
          <>
            {problemList}
            {confirming && !clear ? confirmation : buttons}
          </>
        )}
      </div>
    </Modal>
  );
};

/**
 * AuraForge: what stands in the way of a deploy, whoever asked for it, with the fixes beside each
 * problem. Mounted once as an extension dialog; it ignores the `visible` and `onHide` props and is
 * shown only while a deploy waits. The list is looked for again after every fix.
 */
export const DeployProblemsDialog = () => {
  const request = useSyncExternalStore(subscribeToBlockedDeploy, blockedDeploy);
  return request === undefined ? null : <BlockedDeployDialog request={request} />;
};
