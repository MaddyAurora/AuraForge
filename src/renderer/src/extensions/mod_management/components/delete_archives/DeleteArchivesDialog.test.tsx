import { EventEmitter } from "events";

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VortexGameId } from "@vortex/shared";
import React from "react";
import { Provider } from "react-redux";
import { createStore } from "redux";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  api: {} as { events: EventEmitter; getState: () => object },
  remove: vi.fn(),
  installed: vi.fn(),
}));
vi.mock("@/contexts", () => ({ useMainContext: () => ({ api: mocks.api }) }));
vi.mock("../../util/mod_archives/modArchives", () => ({
  DELETE_ARCHIVES_EVENT: "open",
  deleteModArchives: mocks.remove,
  installedArchives: mocks.installed,
}));

import { DeleteArchivesDialog } from "./DeleteArchivesDialog";

const GAME = VortexGameId("game");
const BIG = { id: "big", fileName: "big.zip", bytes: 2048, modIds: ["a"], source: {} };
const SMALL = { id: "small", fileName: "small.zip", bytes: 1024, modIds: ["b"], source: {} };
const BY_HAND = { id: "hand", fileName: "hand.zip", bytes: 10, modIds: ["c"] };

const state = {
  persistent: { mods: { game: {} } },
  session: { notifications: { dialogs: [] } },
};

const open = (modIds?: string[]) => {
  render(
    <Provider store={createStore(() => state)}>
      <DeleteArchivesDialog />
    </Provider>,
  );
  act(() => void mocks.api.events.emit("open", GAME, modIds));
};
const confirmButton = () => screen.getByTestId("delete-archives-confirm");

describe("DeleteArchivesDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.api = { events: new EventEmitter(), getState: () => state };
    mocks.installed.mockReturnValue([BIG, SMALL, BY_HAND]);
    mocks.remove.mockResolvedValue({ deleted: [BIG], kept: [{ archive: SMALL, reason: "gone" }] });
  });

  it("ticks nothing when opened for every mod, and can't tick one without a download link", async () => {
    open();

    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    screen.getAllByRole("checkbox").forEach((box) => expect(box).not.toBeChecked());
    expect(confirmButton()).toBeDisabled();
    expect(screen.getByTestId("delete-archives-unlinked")).toHaveTextContent("hand.zip");

    await userEvent.click(screen.getByText("modsTable::archives::selectAll"));
    screen.getAllByRole("checkbox").forEach((box) => expect(box).toBeChecked());
  });

  it("starts with the selected mods' archives ticked, and deletes only those still ticked", async () => {
    open(["a", "b", "c"]);
    await userEvent.click(screen.getAllByRole("checkbox")[1]);
    expect(mocks.remove).not.toHaveBeenCalled();

    await userEvent.click(confirmButton());

    expect(mocks.remove).toHaveBeenCalledWith(mocks.api, GAME, [BIG]);
  });

  it("says which archives were kept and why", async () => {
    open(["a", "b"]);
    await userEvent.click(confirmButton());

    expect(await screen.findByTestId("delete-archives-kept")).toHaveTextContent(
      "modsTable::archives::reasons::gone",
    );
    expect(screen.queryByTestId("delete-archives-confirm")).not.toBeInTheDocument();
  });

  it("deletes nothing when closed", async () => {
    open(["a"]);
    await userEvent.click(screen.getByTestId("delete-archives-close"));

    expect(screen.queryByTestId("delete-archives")).not.toBeInTheDocument();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
