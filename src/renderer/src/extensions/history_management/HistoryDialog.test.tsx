import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { settleTransitions } from "@/test-utils/transitions";

import { HistoryDialog } from "./HistoryDialog";
import type { IHistoryEvent, IHistoryStack, Revertability } from "./types";
import type * as RecoveryModule from "./useRecovery";

// Reads the game for each row; unknown games just leave that cell empty.
vi.mock("../gamemode_management/util/getGame", () => ({ getGame: () => undefined }));

// The backups behind grouped rows: none, already read, so no row waits on the disk.
vi.mock("./useRecovery", async (original) => ({
  ...(await original<typeof RecoveryModule>()),
  useRecovery: () => ({
    root: "",
    loaded: true,
    records: [],
    damaged: [],
    working: "",
    pending: "",
    setPending: () => undefined,
    message: "",
    refresh: () => undefined,
    run: () => Promise.resolve(),
    restore: () => Promise.resolve(),
    restoreAll: () => Promise.resolve(""),
    isRollback: () => false,
  }),
}));

const events: IHistoryEvent[] = [
  { id: "old", type: "t", data: {}, gameId: "g", timestamp: 1 },
  { id: "new", type: "t", data: {}, gameId: "g", timestamp: 2 },
];

const makeStack = (revertability: Revertability = "yes"): IHistoryStack => ({
  size: 10,
  describe: (event) => `Did ${event.id}`,
  describeRevert: () => "Undo it",
  canRevert: () => revertability,
  revert: vi.fn(() => Promise.resolve()),
});

const renderDialog = (overrides: Partial<React.ComponentProps<typeof HistoryDialog>> = {}) => {
  const props = {
    t: ((key: string) => key) as never,
    events,
    stacks: { main: makeStack() },
    stackToShow: "main",
    api: {} as never,
    onClose: vi.fn(),
    onReverted: vi.fn(),
    onError: vi.fn(),
    ...overrides,
  } as React.ComponentProps<typeof HistoryDialog>;

  render(<HistoryDialog {...props} />);

  return props;
};

describe("HistoryDialog", () => {
  it("renders nothing when there is no stack to show", () => {
    renderDialog({ stackToShow: "missing", events: undefined });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("lists the events newest first", async () => {
    renderDialog();

    const rows = screen.getAllByTestId("history-event");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Did new");
    expect(rows[1]).toHaveTextContent("Did old");

    await settleTransitions();
  });

  it("closes through the Close button", async () => {
    const { onClose } = renderDialog();

    await userEvent.click(screen.getByTestId("history-close"));

    expect(onClose).toHaveBeenCalledOnce();

    await settleTransitions();
  });

  it("reverts the event of the clicked row", async () => {
    const stack = makeStack();
    const { onReverted } = renderDialog({ stacks: { main: stack } });

    await userEvent.click(screen.getAllByTestId("history-revert")[0]);

    expect(onReverted).toHaveBeenCalledWith("main", expect.objectContaining({ id: "new" }));
    expect(stack.revert).toHaveBeenCalledWith(expect.objectContaining({ id: "new" }));

    await settleTransitions();
  });

  it("says why an event can no longer be reverted, in place of its button", async () => {
    renderDialog({ stacks: { main: makeStack("invalid") } });

    expect(screen.queryByTestId("history-revert")).toBeNull();
    for (const reason of screen.getAllByTestId("history-reason")) {
      expect(reason).toHaveTextContent("Can't undo: changed since");
    }

    await settleTransitions();
  });

  it("shows several mods enabled at once as one row, undoing them all after a confirmation", async () => {
    const enable = (id: string, timestamp: number): IHistoryEvent => ({
      id,
      type: "mod-enabled",
      data: { id, name: id, profileId: "p" },
      gameId: "g",
      timestamp,
    });
    const stack = makeStack();
    const onReverted = vi.fn();
    renderDialog({
      events: [enable("Alpha", 5000), enable("Beta", 5001), enable("Gamma", 5002)],
      stacks: { main: stack },
      onReverted,
    });

    expect(screen.getByTestId("history-batch")).toHaveTextContent(
      "Enabled 3 mods: Alpha, Beta and 1 more",
    );
    await userEvent.click(screen.getByTestId("history-batch-undo"));
    expect(stack.revert).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId("history-batch-undo"));
    expect(stack.revert).toHaveBeenCalledTimes(3);
    expect(onReverted).toHaveBeenCalledTimes(3);
    expect(await screen.findByTestId("history-batch-result")).toHaveTextContent("Undid 3 of 3.");

    await settleTransitions();
  });

  it("shows a removal of several mods as one row, as the History page does", async () => {
    const removal = (id: string, timestamp: number): IHistoryEvent => ({
      id,
      type: "mod-uninstalled",
      data: { id, name: id, recoveryId: "backup" },
      gameId: "g",
      timestamp,
    });
    renderDialog({ events: [...events, removal("A", 3), removal("B", 4)] });

    expect(screen.getByTestId("history-group")).toHaveTextContent("Removed 2 mods: A and B");
    expect(screen.getAllByTestId("history-event")).toHaveLength(2);
    expect(screen.queryByText(/not "Undo"/)).not.toBeInTheDocument();

    await settleTransitions();
  });
});
