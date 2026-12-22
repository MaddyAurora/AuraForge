import type { VortexGameId } from "@vortex/shared";
import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { useMainContext } from "@/contexts";
import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import { Checkbox } from "@/ui/components/form/checkbox/Checkbox";
import { Modal } from "@/ui/components/modal/Modal";
import { Typography } from "@/ui/components/typography/Typography";
import { bytesToString } from "@/util/util";

import { modsForGame } from "../../selectors";
import {
  DELETE_ARCHIVES_EVENT,
  deleteModArchives,
  type IDeleteArchivesResult,
  type IModArchive,
  installedArchives,
} from "../../util/mod_archives/modArchives";
import modName from "../../util/modName";
import { ShortList } from "../deploy_button/DeployFileLists";

interface IRequest {
  gameId: VortexGameId;
  /** Each mod's name when the window opened. */
  names: Map<string, string>;
  archives: IModArchive[];
}

const bytesOf = (archives: IModArchive[]) =>
  bytesToString(archives.reduce((sum, { bytes }) => sum + bytes, 0));

/**
 * AuraForge: deletes the archives of installed mods, which stay installed. Opened for the selected
 * mods, whose archives start ticked, or from Storage for all of them, with none ticked. Only an
 * archive that can be downloaded again can be ticked.
 */
export const DeleteArchivesDialog = () => {
  const { t } = useTranslation("mod_management");
  const { api } = useMainContext();
  const [request, setRequest] = useState<IRequest>();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<IDeleteArchivesResult>();
  // a question asked meanwhile would wait unseen under this window
  const somethingAsks = useSelector(
    (state: IState) => (state.session.notifications?.dialogs?.length ?? 0) > 0,
  );

  useEffect(() => {
    const open = (gameId: VortexGameId, modIds?: string[]) => {
      const state = api.getState();
      const archives = installedArchives(state, gameId, modIds);
      const mods = modsForGame(state, gameId);
      setRequest({
        gameId,
        archives,
        names: new Map(
          archives.flatMap((archive) =>
            archive.modIds.map((id) => [id, modName(mods[id], { version: true })]),
          ),
        ),
      });
      setChosen(
        new Set(
          modIds === undefined
            ? []
            : archives.filter(({ source }) => source !== undefined).map(({ id }) => id),
        ),
      );
      setResult(undefined);
    };
    api.events.on(DELETE_ARCHIVES_EVENT, open);
    return () => {
      api.events.removeListener(DELETE_ARCHIVES_EVENT, open);
    };
  }, [api]);

  const [linked, unlinked] = useMemo(() => {
    const all = request?.archives ?? [];
    return [
      all.filter(({ source }) => source !== undefined),
      all.filter(({ source }) => source === undefined),
    ];
  }, [request]);

  if (request === undefined) {
    return null;
  }

  const picked = linked.filter(({ id }) => chosen.has(id));
  const nameOf = ({ modIds }: IModArchive) =>
    modIds.map((id) => request.names.get(id) ?? id).join(", ");

  const close = () => {
    if (!working) {
      setRequest(undefined);
    }
  };

  const run = async () => {
    setWorking(true);
    try {
      setResult(await deleteModArchives(api, request.gameId, picked));
    } finally {
      setWorking(false);
    }
  };

  const toggle = (id: string, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (on) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });

  const row = (archive: IModArchive, control?: React.ReactNode, note?: string) => (
    <li className="flex items-start gap-x-3 text-xs text-neutral-subdued" key={archive.id}>
      {control}

      <span className="min-w-0 grow select-text">
        <span className="break-words text-neutral-moderate">{nameOf(archive)}</span>

        <span className="block break-all text-neutral-weak">{note ?? archive.fileName}</span>
      </span>

      <span className="shrink-0">{bytesToString(archive.bytes)}</span>
    </li>
  );

  const reasons = new Map(result?.kept.map(({ archive, reason }) => [archive.id, reason]));

  return (
    <Modal
      isOpen={!somethingAsks}
      size="lg"
      title={
        result === undefined
          ? t("modsTable::archives::title")
          : result.deleted.length > 0
            ? t("modsTable::archives::doneTitle")
            : t("modsTable::archives::doneNoneTitle")
      }
      onClose={close}
    >
      <div
        className="flex max-h-[60vh] flex-col gap-y-4 overflow-auto"
        data-testid="delete-archives"
      >
        {result !== undefined ? (
          <>
            <Typography role="status" typographyType="body-sm">
              {result.deleted.length > 0
                ? t("modsTable::archives::done", {
                    replace: { archives: result.deleted.length, size: bytesOf(result.deleted) },
                  })
                : t("modsTable::archives::doneNone")}
            </Typography>

            {result.kept.length > 0 && (
              <ShortList
                entries={result.kept.map(({ archive }) => archive)}
                render={(archive) =>
                  row(
                    archive,
                    undefined,
                    t(`modsTable::archives::reasons::${reasons.get(archive.id)}`),
                  )
                }
                testId="delete-archives-kept"
                title={t("modsTable::archives::kept", {
                  replace: { archives: result.kept.length },
                })}
                warning
              />
            )}
          </>
        ) : (
          <>
            <Typography appearance="subdued" typographyType="body-sm">
              {request.archives.length === 0
                ? t("modsTable::archives::none")
                : t("modsTable::archives::intro")}
            </Typography>

            {linked.length > 0 && (
              <div className="flex flex-col gap-y-2">
                <ShortList
                  entries={linked}
                  render={(archive) =>
                    row(
                      archive,
                      <Checkbox
                        aria-label={t("modsTable::archives::choose", {
                          replace: { mod: nameOf(archive) },
                        })}
                        checked={chosen.has(archive.id)}
                        disabled={working}
                        onChange={(on) => toggle(archive.id, on)}
                      />,
                    )
                  }
                  testId="delete-archives-linked"
                  title={t("modsTable::archives::withLink", {
                    replace: { archives: linked.length },
                  })}
                />

                {linked.length > 1 && (
                  <div className="flex gap-2">
                    <Button
                      appearance="moderate"
                      brand="neutral"
                      disabled={working}
                      size="sm"
                      onClick={() => setChosen(new Set(linked.map(({ id }) => id)))}
                    >
                      {t("modsTable::archives::selectAll")}
                    </Button>

                    <Button
                      appearance="moderate"
                      brand="neutral"
                      disabled={working}
                      size="sm"
                      onClick={() => setChosen(new Set())}
                    >
                      {t("modsTable::archives::selectNone")}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {unlinked.length > 0 && (
              <ShortList
                entries={unlinked}
                hint={t("modsTable::archives::withoutLinkHint")}
                render={(archive) => row(archive)}
                testId="delete-archives-unlinked"
                title={t("modsTable::archives::withoutLink", {
                  replace: { archives: unlinked.length },
                })}
              />
            )}
          </>
        )}
      </div>

      {result === undefined && linked.length > 0 && (
        <div className="mt-4 flex flex-col gap-y-1">
          <Typography appearance="moderate" typographyType="body-sm">
            {t("modsTable::archives::effect")}
          </Typography>

          <Typography appearance="subdued" typographyType="body-sm">
            {t("modsTable::archives::check")}
          </Typography>
        </div>
      )}

      <div className="mt-5 flex justify-end gap-2">
        <Button
          appearance="moderate"
          brand="neutral"
          data-testid="delete-archives-close"
          disabled={working}
          size="sm"
          onClick={close}
        >
          {result === undefined ? t("modsTable::cancel") : t("modsTable::archives::close")}
        </Button>

        {result === undefined && linked.length > 0 && (
          <Button
            data-testid="delete-archives-confirm"
            disabled={working || picked.length === 0}
            size="sm"
            onClick={() => void run()}
          >
            {working
              ? t("modsTable::archives::working")
              : picked.length === 0
                ? t("modsTable::archives::nothingChosen")
                : t(
                    picked.length === 1
                      ? "modsTable::archives::confirmOne"
                      : "modsTable::archives::confirm",
                    { replace: { archives: picked.length, size: bytesOf(picked) } },
                  )}
          </Button>
        )}
      </div>
    </Modal>
  );
};
