import React from "react";
import { useTranslation } from "react-i18next";

import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import { getCurrentLanguage } from "@/util/i18n";
import { useRelativeTime } from "@/util/useRelativeTime";

import { ValueText } from "../value_text/ValueText";

interface ITimeTextProps {
  /** The time, as milliseconds since the epoch; unset when it isn't known. */
  time: number | undefined;
  /** What to show when it isn't known. */
  missing: string;
}

/**
 * A time relative to now, kept so while it's shown, as its row is drawn again only on a change.
 * Pointing at it shows the exact date and time.
 */
export const TimeText = ({ time, missing }: ITimeTextProps) => {
  const { t } = useTranslation("mod_management");
  const relative = <ValueText>{useRelativeTime(time, t) ?? missing}</ValueText>;
  if (time === undefined) {
    return relative;
  }
  const exact = new Date(time).toLocaleString(getCurrentLanguage(), {
    dateStyle: "long",
    timeStyle: "short",
  });
  return (
    <Tooltip content={exact}>
      <span className="flex min-w-0" data-testid="time-text">
        {relative}
      </span>
    </Tooltip>
  );
};
