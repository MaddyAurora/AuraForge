import { getErrorMessageOrDefault } from "@vortex/shared";
import React, { useCallback, useEffect, useState } from "react";
import { HelpBlock } from "react-bootstrap";
import { useTranslation } from "react-i18next";

import Toggle from "../../../controls/Toggle";

const NXM = "nxm";

/**
 * AuraForge: whether the "Mod manager download" buttons on Nexus Mods open AuraForge. It shows what
 * Windows does now, as another mod manager can take the buttons back at any time.
 */
export const DownloadLinks = () => {
  const { t } = useTranslation("nexus_integration");
  const [isOn, setIsOn] = useState(false);
  const [error, setError] = useState<string>();

  const look = useCallback(async () => {
    setIsOn(await window.api.app.isProtocolClient(NXM, ""));
  }, []);

  const change = async (next: boolean) => {
    setError(undefined);
    try {
      await (next
        ? window.api.app.setProtocolClient(NXM, "")
        : window.api.app.removeProtocolClient(NXM, ""));
      await look();
    } catch (err) {
      setError(getErrorMessageOrDefault(err));
    }
  };

  useEffect(() => {
    const refresh = () => void look().catch(() => undefined);
    refresh();
    // another mod manager may have been opened meanwhile
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [look]);

  return (
    <div className="settings-group" data-testid="download-links">
      <Toggle checked={isOn} onToggle={(next) => void change(next)}>
        {t("downloadLinks::label")}
      </Toggle>

      <HelpBlock>{t("downloadLinks::help")}</HelpBlock>

      {error !== undefined && (
        <p role="alert">{t("downloadLinks::failed", { replace: { error } })}</p>
      )}
    </div>
  );
};
