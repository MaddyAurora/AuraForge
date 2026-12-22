import React, { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import { Icon } from "@/ui/components/icon/Icon";
import { Typography } from "@/ui/components/typography/Typography";

import type { IDeployFileChange } from "../../util/planDeployFiles";

/** How many entries a list shows before the rest is asked for. */
export const ENTRIES_SHOWN = 8;

/** The most it shows even then, as a mod can have tens of thousands of files. Search finds the rest. */
export const ENTRIES_MOST = 300;

interface IListProps {
  /** Left out under a mod's own name. */
  title?: string;
  hint?: string;
  testId: string;
  warning?: boolean;
}

interface INaming {
  /** A mod's name by its id. */
  nameOf: (id: string) => string;
}

/** A titled list that starts short. */
export const ShortList = <T,>({
  entries,
  render,
  title,
  hint,
  testId,
  warning = false,
}: IListProps & { entries: T[]; render: (entry: T) => ReactNode }) => {
  const { t } = useTranslation("mod_management");
  const [showAll, setShowAll] = useState(false);
  const shown = entries.slice(0, showAll ? ENTRIES_MOST : ENTRIES_SHOWN);
  const more = Math.min(entries.length, ENTRIES_MOST);

  return (
    <div className="flex flex-col gap-y-1" data-testid={testId}>
      {!!title && (
        <Typography
          brand={warning ? "warning" : undefined}
          className="font-medium"
          typographyType="body-sm"
        >
          {title}
        </Typography>
      )}

      {!!hint && (
        <Typography appearance="subdued" typographyType="body-sm">
          {hint}
        </Typography>
      )}

      <ul className="flex flex-col gap-y-1">{shown.map(render)}</ul>

      {!showAll && entries.length > ENTRIES_SHOWN && (
        <Button
          appearance="weak"
          brand="neutral"
          className="self-start"
          size="sm"
          onClick={() => setShowAll(true)}
        >
          {t(
            entries.length > ENTRIES_MOST
              ? "modsTable::deploy::files::showFirst"
              : "modsTable::deploy::files::showAll",
            { replace: { shown: more } },
          )}
        </Button>
      )}

      {showAll && entries.length > ENTRIES_MOST && (
        <Typography appearance="weak" typographyType="body-sm">
          {t("modsTable::bulkPreview::more", { replace: { more: entries.length - ENTRIES_MOST } })}
        </Typography>
      )}
    </div>
  );
};

const FileRow = ({
  change,
  nameOf,
  withMod,
}: INaming & { change: IDeployFileChange; withMod: boolean }) => {
  const { t } = useTranslation("mod_management");
  const { kind, path, mod, previousMod, restores } = change;
  const owner =
    previousMod === undefined
      ? withMod
        ? nameOf(mod)
        : undefined
      : t("modsTable::deploy::files::fromTo", {
          replace: { previous: nameOf(previousMod), mod: nameOf(mod) },
        });

  return (
    <li className="flex gap-x-3 text-xs text-neutral-subdued">
      <span className="w-20 shrink-0 text-neutral-moderate">
        {t(`modsTable::deploy::files::kind::${kind}`)}
      </span>

      <span className="min-w-0 select-text">
        <span className="break-all">{path}</span>

        {owner !== undefined && (
          <span className="block break-words text-neutral-weak">{owner}</span>
        )}

        {restores && (
          <span className="block text-neutral-weak">{t("modsTable::deploy::files::restores")}</span>
        )}
      </span>
    </li>
  );
};

/** Files a deploy would change, with the mod they come from where that isn't clear. */
export const DeployFileList = ({
  changes,
  nameOf,
  withMod = false,
  ...list
}: IListProps & INaming & { changes: IDeployFileChange[]; withMod?: boolean }) => (
  <ShortList
    {...list}
    entries={changes}
    render={(change) => (
      <FileRow
        change={change}
        key={`${change.kind}|${change.path}`}
        nameOf={nameOf}
        withMod={withMod}
      />
    )}
  />
);

/** Files known only by where they go. */
export const DeployPathList = ({ paths, ...list }: IListProps & { paths: string[] }) => (
  <ShortList
    {...list}
    entries={paths}
    render={(path) => (
      <li className="text-xs break-all text-neutral-subdued select-text" key={path}>
        {path}
      </li>
    )}
  />
);

const ModRow = ({
  id,
  changes,
  nameOf,
}: INaming & { id: string; changes: IDeployFileChange[] | undefined }) => {
  const { t } = useTranslation("mod_management");
  const [open, setOpen] = useState(false);
  const name = nameOf(id);
  if (changes === undefined) {
    return <li className="text-xs break-words text-neutral-subdued">{name}</li>;
  }
  const count = t("modsTable::deploy::files::count", { count: changes.length });

  return (
    <li className="flex flex-col gap-y-1 text-xs text-neutral-subdued">
      <button
        aria-expanded={open}
        className="flex items-center gap-x-1 self-start text-left hover:text-neutral-strong"
        data-testid="deploy-preview-mod"
        type="button"
        onClick={() => setOpen(!open)}
      >
        <Icon name={open ? "keyboard_arrow_down" : "chevron_right"} size="sm" />

        <span className="break-words">{name}</span>

        <span className="shrink-0 text-neutral-weak">{count}</span>
      </button>

      {open && (
        <div className="ml-5">
          <DeployFileList changes={changes} nameOf={nameOf} testId="deploy-preview-mod-files" />
        </div>
      )}
    </li>
  );
};

/** Mods a deploy changes, each opening to its files once those are known. */
export const DeployModList = ({
  ids,
  byMod,
  nameOf,
  ...list
}: IListProps &
  INaming & { ids: string[]; byMod: ReadonlyMap<string, IDeployFileChange[]> | undefined }) =>
  ids.length === 0 ? null : (
    <ShortList
      {...list}
      entries={ids}
      render={(id) => (
        <ModRow
          changes={byMod === undefined ? undefined : (byMod.get(id) ?? [])}
          id={id}
          key={id}
          nameOf={nameOf}
        />
      )}
    />
  );
