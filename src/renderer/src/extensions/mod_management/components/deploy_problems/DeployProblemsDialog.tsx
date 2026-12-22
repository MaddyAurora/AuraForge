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
  chooseOutside,
  type IBlockedDeploy,
  recheckBlockedDeploy,
  releaseBlockedDeploy,
  subscribeToBlockedDeploy,
} from "../../util/deploy_problems/deployGate";
import { isAcceptable } from "../../util/deploy_problems/deployProblems";
import { describeProblems } from "../../util/deploy_problems/describeProblems";
import { getSelectedActivator } from "../../util/deploymentMethods";
import modName from "../../util/modName";
import { withoutKept } from "../../util/outsideChanges";
import { DeployPreview } from "../deploy_button/DeployPreview";
import { OutsideChanges } from "../deploy_button/OutsideChanges";
import { useDeployFiles, useDeployPlan } from "../deploy_button/useDeployPlan.hook";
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
  const { problems, checking, grew, profileId, review, wanted, outside, outsideError } = request;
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
  const [describing, setDescribing] = useState(false);
  const [copied, setCopied] = useState<string>();
  const description = useDescription(request, gameId, describing);

  const { mods, plan, error: planError } = useDeployPlan(profileId);
  const { files: planned, error: filesError } = useDeployFiles(profileId);
  const modState = profile?.modState;
  const files = useMemo(
    () =>
      planned === undefined
        ? undefined
        : withoutKept(planned, outside ?? [], (id) => modState?.[id]?.enabled === true),
    [modState, outside, planned],
  );
  const outsideCount = outside?.length ?? 0;
  const needToDeploy = useSelector(
    (state: IState) => state.persistent.deployment?.needToDeploy?.[gameId] === true,
  );
  const isPurged = useSelector(
    (state: IState) => state.persistent.deployment?.purged?.[gameId] === true,
  );
  const method = useSelector((state: IState) => getSelectedActivator(state, gameId)?.name);
  // files can change with nothing marked as pending, such as ones edited in the mods folder
  const pending = needToDeploy || isPurged || (files?.changes.length ?? 0) > 0 || outsideCount > 0;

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

  const lastDeployment = (
    <div className="flex flex-col gap-y-1">
      {plan !== undefined && (
        <Typography appearance="subdued" data-testid="deploy-preview-last" typographyType="body-sm">
          {plan.deploymentTime === undefined
            ? t("modsTable::deploy::never")
            : t("modsTable::deploy::last", {
                replace: {
                  time: new Date(plan.deploymentTime).toLocaleString(),
                  files: plan.deployedFiles,
                },
              })}
        </Typography>
      )}

      {!!method && (
        <Typography appearance="subdued" typographyType="body-sm">
          {t("modsTable::deploy::method", { replace: { method } })}
        </Typography>
      )}

      {isPurged && (
        <Typography appearance="subdued" typographyType="body-sm">
          {t("modsTable::deploy::purged")}
        </Typography>
      )}
    </div>
  );

  const reviewIntro = clear ? (
    <Typography
      appearance="subdued"
      data-testid="deploy-problems-state"
      role="status"
      typographyType="body-sm"
    >
      {checking ? t("modsTable::problems::looking") : t("modsTable::problems::none")}
    </Typography>
  ) : (
    <Typography brand="danger" role="status" typographyType="body-md">
      {t("modsTable::problems::found", { count: problems.length })}
    </Typography>
  );

  const problemList = (
    <>
      {review ? (
        reviewIntro
      ) : (
        <Typography appearance="subdued" typographyType="body-sm">
          {clear
            ? t("modsTable::problems::clear", { replace })
            : t("modsTable::problems::intro", { replace })}
        </Typography>
      )}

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
        <ul className="flex flex-col gap-y-2" data-testid="deploy-problems-list">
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
            appearance="moderate"
            brand="danger"
            data-testid="deploy-problems-anyway"
            disabled={working}
            size="sm"
            onClick={() => void releaseBlockedDeploy(api)}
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
            disabled={busy !== undefined || wanted || (checking && !review)}
            isLoading={wanted}
            size="sm"
            onClick={() => void releaseBlockedDeploy(api)}
          >
            {wanted
              ? t("modsTable::deploy::wanted")
              : review && !pending
                ? t("modsTable::deploy::again")
                : t("modsTable::problems::deploy")}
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
        review
          ? t(pending ? "modsTable::deploy::titlePending" : "modsTable::deploy::titleDone")
          : clear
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
            <div className="flex max-h-[60vh] flex-col gap-y-4 overflow-y-auto pr-2">
              {review && lastDeployment}

              {problemList}

              {review && outsideCount > 0 && (
                <OutsideChanges
                  changes={outside ?? []}
                  disabled={working || wanted}
                  nameOf={(id) => (mods[id] ? (modName(mods[id]) ?? id) : id)}
                  onChoose={chooseOutside}
                />
              )}

              {review && !!outsideError && (
                <Typography appearance="subdued" typographyType="body-sm">
                  {t("modsTable::deploy::outside::failed", { replace: { error: outsideError } })}
                </Typography>
              )}

              <DeployPreview
                error={planError}
                files={files}
                filesError={filesError}
                hasOutside={outsideCount > 0}
                mods={mods}
                pending={pending}
                plan={plan}
              />

              <Typography appearance="weak" typographyType="body-sm">
                {t(
                  outsideCount > 0
                    ? "modsTable::deploy::outside::effect"
                    : "modsTable::deploy::effect",
                )}{" "}
                {t("modsTable::deploy::files::extensions")}
              </Typography>
            </div>

            {outsideCount > 0 && (
              <Typography
                appearance="subdued"
                data-testid="deploy-outside-note"
                typographyType="body-sm"
              >
                {t("modsTable::deploy::outside::note", { count: outsideCount })}
              </Typography>
            )}

            {/* outside what scrolls, so it's read before "Deploy anyway" is pressed */}
            {!clear && !mustFix && (
              <Typography appearance="subdued" typographyType="body-sm">
                {t("modsTable::problems::anywayNote", { count: problems.length })}
              </Typography>
            )}

            {buttons}
          </>
        )}
      </div>
    </Modal>
  );
};

/**
 * AuraForge: what a deploy is about to do and what stands in its way, with the fixes beside each
 * problem. It comes up for the Deploy button, and for any other deploy that has problems. Mounted once as an extension dialog; it ignores the `visible` and `onHide` props and is
 * shown only while a deploy waits. The list is looked for again after every fix.
 */
export const DeployProblemsDialog = () => {
  const request = useSyncExternalStore(subscribeToBlockedDeploy, blockedDeploy);
  return request === undefined ? null : <BlockedDeployDialog request={request} />;
};
