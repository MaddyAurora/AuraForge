import { getErrorMessageOrDefault } from "@vortex/shared";

import type { IExtensionApi } from "../../types/IExtensionContext";
import type { RecoveryProgress } from "./recoveryStore";

export const PROGRESS_NOTIFICATION = "auraforge-recovery-progress";

const TITLES: Record<RecoveryProgress["step"], string> = {
  backup: "Backing up before removal",
  restore: "Restoring mods",
};

/**
 * Shows a backup or restore in the notification area with its percentage, as installs show theirs,
 * so copying a large mod never looks stuck. `names` maps mod IDs to the names to show.
 */
export function progressNotice(api: IExtensionApi, names: Record<string, string>) {
  return {
    report(progress: RecoveryProgress) {
      api.sendNotification?.({
        id: PROGRESS_NOTIFICATION,
        type: "activity",
        title: TITLES[progress.step],
        message: `${names[progress.mod] ?? progress.mod} (${progress.item + 1} of ${progress.items})`,
        progress: progress.total > 0 ? Math.floor((progress.bytes * 100) / progress.total) : 100,
        noDismiss: true,
      });
    },
    done() {
      api.dismissNotification?.(PROGRESS_NOTIFICATION);
    },
  };
}

/** Restored mods stay out of the game until deployed. Offer that deployment right away. */
export function offerDeploy(api: IExtensionApi, count: number) {
  api.sendNotification?.({
    type: "success",
    title: count === 1 ? "Mod restored" : `${count} mods restored`,
    message: "Deploy to put them back in the game.",
    actions: [
      {
        title: "Deploy now",
        action: (dismiss) => {
          dismiss();
          api.events.emit("deploy-mods", (error: Error | null) => {
            if (error) {
              api.showErrorNotification?.("Deployment failed", getErrorMessageOrDefault(error), {
                allowReport: false,
              });
            }
          });
        },
      },
    ],
  });
}
