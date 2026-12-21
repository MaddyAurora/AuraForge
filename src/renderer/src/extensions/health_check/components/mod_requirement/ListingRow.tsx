import React from "react";
import { useTranslation } from "react-i18next";

import { PremiumBadge } from "@/ui/components/badges/premium_badge/PremiumBadge";
import { Button } from "@/ui/components/button/Button";

import { useIssue, useIssueTracking } from "../../hooks/HealthCheckTracking.context";
import { useModRequirementActions } from "../../hooks/useModRequirementActions";
import type { IModRequirementExt } from "../../types";
import type { IListingRowProps } from "../../views/content/types";
import { EntryActions } from "../entry_actions/EntryActions";
import { ListingRow as ListingRowShell } from "../listing_row/ListingRow";
import { PremiumModal } from "../premium_modal/PremiumModal";

export const ListingRow = ({ api, entry, isHidden, onOpen, onToggleHide }: IListingRowProps) => {
  const { t } = useTranslation(["health_check", "common"]);
  const mod = entry.data as IModRequirementExt;

  const { identity, issueType, resolutionType } = useIssue();

  const {
    givenFeedback,
    showPremiumAd,
    showPremiumModal,
    setShowPremiumModal,
    openModPage,
    openFilePage,
    installInApp,
    switchOn,
    markFeedback,
  } = useModRequirementActions(api, mod, identity);

  const isOff = mod.installedModId !== undefined;

  const { trackEnableClicked, trackOneClickInstallClicked, trackIssueHidden, trackIssueUnhidden } =
    useIssueTracking();

  const handleInstall = () => {
    trackOneClickInstallClicked({
      mod_uid: mod.uid,
      mod_version: mod.mainFile?.version ?? "",
      is_adult_content: mod.mainFile?.adultContent ?? false,
    });

    void installInApp();
  };

  const handleSwitchOn = () => {
    trackEnableClicked({ mod_uid: mod.uid, mod_version: mod.mainFile?.version ?? "" });
    switchOn();
  };

  const handleToggleHide = () => {
    if (isHidden) {
      trackIssueUnhidden({ issue_type: issueType });
    } else {
      trackIssueHidden({
        issue_type: issueType,
        resolution_type: resolutionType,
      });
    }

    onToggleHide();
  };

  return (
    <>
      <ListingRowShell
        action={
          mod.externalRequirement ? (
            <Button
              appearance="moderate"
              brand="neutral"
              onClick={(e) => {
                e.stopPropagation();
                onOpen();
              }}
            >
              {t("listing::external_mod_install")}
            </Button>
          ) : isOff ? (
            <Button
              appearance="moderate"
              brand="neutral"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                handleSwitchOn();
              }}
            >
              {t("detail::item::switch_on")}
            </Button>
          ) : (
            <Button
              appearance="moderate"
              brand="neutral"
              leftIcon="install_desktop"
              rightIcon={showPremiumAd ? <PremiumBadge /> : undefined}
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                handleInstall();
              }}
            >
              {t("detail::item::install_one_click")}
            </Button>
          )
        }
        detail={t(isOff ? "listing::item::switched_off" : "listing::item::description", {
          dependencyModName: mod.modName || mod.modUrl || mod.notes,
        })}
        entryActions={
          <EntryActions
            givenFeedback={givenFeedback}
            isHidden={isHidden}
            variant="listing"
            onHelpful={markFeedback}
            onNotHelpful={markFeedback}
            onToggleHide={handleToggleHide}
          />
        }
        severity={entry.severity}
        summary={
          mod.notes
            ? t("detail::item::author_note", { note: mod.notes })
            : t(isOff ? "detail::item::may_require_on" : "detail::item::may_require_file")
        }
        title={t(
          isOff ? "shared::off_mod_may_be_required_for" : "shared::mod_may_be_required_for",
          {
            modName: mod.requiredBy.modName,
          },
        )}
        onOpen={onOpen}
      />

      <PremiumModal
        api={api}
        isOpen={showPremiumModal}
        modCount={1}
        modUID={mod.uid}
        trigger="single_install"
        onClose={() => setShowPremiumModal(false)}
        onDownload={() => {
          setShowPremiumModal(false);
          openFilePage();
        }}
        onPremiumUnlocked={() => void installInApp()}
      />
    </>
  );
};
