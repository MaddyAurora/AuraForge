import { describe, expect, it } from "vitest";

import { makeMod } from "../../test-utils/builders";
import { expiredNotice } from "./progressNotice";
import type { RecoveryBatch } from "./recoveryStore";

const batch = (names: string[], bytes: number) =>
  ({
    items: names.map((name) => ({
      mod: makeMod({ id: name, attributes: { name } }),
      bytes,
    })),
  }) as unknown as RecoveryBatch;

describe("expiredNotice", () => {
  it("names the mods whose backup was deleted, its size and why", () => {
    const notice = expiredNotice(
      [batch(["TweakXL"], 2 * 1024 ** 2)],
      "History keeps backups for its last 20 changes.",
    );

    expect(notice.title).toBe("Backup deleted");
    expect(notice.message).toBe(
      "TweakXL (2.0 MiB). History keeps backups for its last 20 changes.",
    );
  });

  it("shortens a long list and totals every backup", () => {
    const notice = expiredNotice(
      [batch(["A", "B", "C", "D"], 1024 ** 3 / 4), batch(["E"], 1024 ** 3)],
      "At most 20 backups and 20 GiB are kept.",
    );

    expect(notice.title).toBe("2 backups deleted");
    expect(notice.message).toBe(
      "A, B, C and 2 more (2.0 GiB). At most 20 backups and 20 GiB are kept.",
    );
  });
});
