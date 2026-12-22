import React from "react";
import { useTranslation } from "react-i18next";

import { Pill } from "@/ui/components/pill/Pill";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";

/** AuraForge: "Manual", beside the name of a mod that didn't come from Nexus Mods. */
export const ManualTag = () => {
  const { t } = useTranslation("mod_management");
  return (
    <Tooltip content={t("modsTable::manualTag::hint")}>
      <Pill
        brand="warning"
        className="ml-2 shrink-0"
        data-testid="mod-manual-tag"
        icon="upload_file"
      >
        {t("modsTable::manualTag::label")}
      </Pill>
    </Tooltip>
  );
};
