import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ records: [] as object[] }));

vi.mock("@/contexts", () => ({ useMainContext: () => ({ api: {} }) }));
vi.mock("../../../history_management/useRecovery", () => ({
  useRecovery: () => ({ records: mocks.records, message: "" }),
}));
vi.mock("../../../history_management/BackupActions", () => ({
  BackupItem: ({ record }: { record: { id: string } }) => (
    <button data-testid="backup-item">{record.id}</button>
  ),
}));

import type { RecoveryBatch } from "../../../history_management/recoveryStore";
import type { IModWithState } from "../../types/IModProps";
import { ModRevertUpdate, revertableBackup } from "./ModRevertUpdate";

const mod = {
  id: "a",
  state: "installed",
  archiveId: "new",
  attributes: { version: "2.0" },
} as unknown as IModWithState;

const record = (extra: Partial<RecoveryBatch> = {}): RecoveryBatch =>
  ({
    id: "r1",
    game: "game",
    created: 1,
    replacement: true,
    status: "removed",
    restored: [],
    items: [
      { mod: { id: "a", attributes: { version: "1.0" } }, enabledIn: ["p"], digest: "d", bytes: 1 },
    ],
    successor: { digest: "x", version: "2.0", installed: "t", archive: "new" },
    ...extra,
  }) as RecoveryBatch;

describe("revertableBackup", () => {
  it("finds the newest backup whose successor is the version installed now", () => {
    expect(revertableBackup([record(), record({ id: "r2", created: 5 })], mod, "game")?.id).toBe(
      "r2",
    );
  });

  it("finds none for a backup that doesn't match what's installed", () => {
    const mismatched = [
      record({ game: "other" as RecoveryBatch["game"] }),
      record({ replacement: false }),
      record({ restored: ["a"] }),
      record({ status: "partial" }),
      record({ successor: { digest: "x", version: "3.0", installed: "t", archive: "new" } }),
      record({ successor: { digest: "x", version: "2.0", installed: "t", archive: "other" } }),
      record({ successor: undefined }),
    ];
    for (const candidate of mismatched) {
      expect(revertableBackup([candidate], mod, "game")).toBeUndefined();
    }
  });

  it("finds none for a mod that isn't installed", () => {
    expect(revertableBackup([record()], { ...mod, state: "downloaded" }, "game")).toBeUndefined();
  });
});

describe("ModRevertUpdate", () => {
  it("offers History's Revert update for a compatible backup, saying the version backed up", () => {
    mocks.records = [record()];
    render(<ModRevertUpdate gameId="game" mod={mod} />);

    expect(screen.getByTestId("mod-revert-update")).toHaveTextContent(
      "modsTable::revert::backedUp",
    );
    expect(screen.getByTestId("backup-item")).toHaveTextContent("r1");
  });

  it("shows nothing without one", () => {
    mocks.records = [];
    render(<ModRevertUpdate gameId="game" mod={mod} />);

    expect(screen.queryByTestId("mod-revert-update")).toBeNull();
  });
});
