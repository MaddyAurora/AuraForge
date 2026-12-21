import { getErrorMessageOrDefault } from "@vortex/shared";

import type { IExtensionApi } from "../../types/IExtensionContext";
import type { INotification } from "../../types/INotification";
import { UserCanceled } from "../../util/CustomErrors";
import modName from "../mod_management/util/modName";
import type { RecoveryBatch, RecoveryProgress } from "./recoveryStore";
import { MAX_OPERATIONS } from "./timeline";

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
            if (error && !(error instanceof UserCanceled)) {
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

/**
 * Tells the user which backups were deleted, by default because their removal left History's
 * recent changes.
 * Without it a large backup would vanish unseen after a run of unrelated changes.
 */
export function expiredNotice(
  batches: RecoveryBatch[],
  reason = `History keeps backups for its last ${MAX_OPERATIONS} changes.`,
): INotification {
  const mods = batches.flatMap((batch) => batch.items.map((item) => item.mod));
  const bytes = batches.reduce(
    (sum, batch) => sum + batch.items.reduce((total, item) => total + item.bytes, 0),
    0,
  );
  const shown = mods.slice(0, 3).map((mod) => modName(mod));
  const rest = mods.length - shown.length;
  return {
    id: "auraforge-backup-expired",
    type: "info",
    title: batches.length === 1 ? "Backup deleted" : `${batches.length} backups deleted`,
    message:
      `${shown.join(", ")}${rest > 0 ? ` and ${rest} more` : ""} (${readableSize(bytes)}). ` +
      reason,
  };
}

function readableSize(bytes: number) {
  return bytes >= 1024 ** 3
    ? (bytes / 1024 ** 3).toFixed(1) + " GiB"
    : Math.max(0.1, bytes / 1024 ** 2).toFixed(1) + " MiB";
}
