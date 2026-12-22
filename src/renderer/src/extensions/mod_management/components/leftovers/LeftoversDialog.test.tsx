import { EventEmitter } from "events";

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VortexGameId } from "@vortex/shared";
import React from "react";
import { Provider } from "react-redux";
import { createStore } from "redux";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  api: {} as { events: EventEmitter },
  find: vi.fn(),
  inGame: vi.fn(),
  clean: vi.fn(),
}));
vi.mock("@/contexts", () => ({ useMainContext: () => ({ api: mocks.api }) }));
vi.mock("../../util/leftovers/leftovers", () => ({
  FIND_LEFTOVERS_EVENT: "open",
  findLeftovers: mocks.find,
  findInGameFolder: mocks.inGame,
  cleanLeftovers: mocks.clean,
}));

import { LeftoversDialog } from "./LeftoversDialog";

const GAME = VortexGameId("game");
const item = (name: string, reason: string) => ({
  kind: reason === "noMod" ? "folder" : "archive",
  name,
  reason,
  bytes: 1024,
  time: 1,
});
const A = item("a.zip", "uninstalled");
const B = item("b.zip", "uninstalled");
const FOLDER = item("stray", "noMod");

const open = () => act(async () => void mocks.api.events.emit("open", GAME));
const confirmButton = () => screen.getByTestId("leftovers-confirm");

describe("LeftoversDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.api = { events: new EventEmitter() };
    mocks.find.mockResolvedValue([A, B, FOLDER]);
    mocks.inGame.mockResolvedValue({ found: [] });
    mocks.clean.mockResolvedValue({ held: [A], failed: [{ name: "b.zip", reason: "failed" }] });
    render(
      <Provider store={createStore(() => ({ session: { notifications: { dialogs: [] } } }))}>
        <LeftoversDialog />
      </Provider>,
    );
  });

  it("ticks nothing, and cleans nothing until something is ticked", async () => {
    await open();

    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    screen.getAllByRole("checkbox").forEach((box) => expect(box).not.toBeChecked());
    expect(confirmButton()).toBeDisabled();
  });

  it("lists the game folder's files with their mod, and says when not all was searched", async () => {
    mocks.inGame.mockResolvedValue({
      found: [{ ...item("mods\\a", "gameMade"), kind: "game", mod: "Mod A", files: 3 }],
      note: "limited",
    });
    await open();

    expect(screen.getByTestId("leftovers-gameMade")).toHaveTextContent("mods\\a");
    expect(screen.getByTestId("leftovers-gameMade")).toHaveTextContent("leftovers::files");
    expect(screen.getByTestId("leftovers-note")).toHaveTextContent("notes::limited");
  });

  it("still lists the rest when the game folder can't be searched", async () => {
    mocks.inGame.mockRejectedValue(new Error("no"));
    await open();

    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(screen.getByTestId("leftovers-note")).toHaveTextContent("notes::failed");
  });

  it("moves only what's ticked, and says what stayed and why", async () => {
    await open();
    await userEvent.click(screen.getByTestId("leftovers-uninstalled-all"));
    await userEvent.click(confirmButton());

    expect(mocks.clean).toHaveBeenCalledWith(mocks.api, GAME, [A, B]);
    expect(screen.getByTestId("leftovers-kept")).toHaveTextContent("b.zip");
    expect(screen.getByText("modsTable::leftovers::doneTitle")).toBeInTheDocument();
  });

  it("says when there's nothing to clean up", async () => {
    mocks.find.mockResolvedValue([]);
    await open();
    expect(screen.getByText("modsTable::leftovers::none")).toBeInTheDocument();
    expect(screen.queryByTestId("leftovers-confirm")).not.toBeInTheDocument();
  });

  it("drops a search that ends after the window was closed", async () => {
    let finish: (found: object[]) => void = () => undefined;
    mocks.find.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await open();
    await userEvent.click(screen.getByTestId("leftovers-close"));
    await act(async () => finish([A]));
    expect(screen.queryByTestId("leftovers")).not.toBeInTheDocument();
  });

  it("shows why a search failed", async () => {
    mocks.find.mockRejectedValue(new Error("no access"));
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent("modsTable::leftovers::failed");
  });
});
