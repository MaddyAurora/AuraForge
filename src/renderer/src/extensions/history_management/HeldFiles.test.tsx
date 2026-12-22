import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VortexGameId } from "@vortex/shared";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  api: { getState: () => ({}) },
  held: vi.fn(),
  putBack: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@/contexts", () => ({ useMainContext: () => ({ api: mocks.api }) }));
vi.mock("../mod_management/util/leftovers/leftovers", () => ({
  HELD_CHANGED_EVENT: "held",
  heldBatches: mocks.held,
  putBackCleanup: mocks.putBack,
  deleteCleanup: mocks.remove,
  describeFailed: () => "a.zip: taken",
}));

import { HeldFiles } from "./HeldFiles";

const GAME = VortexGameId("game");
const batch = (name: string, area: string) => ({
  id: "one",
  created: 1,
  area,
  items: [{ kind: "archive", name, bytes: 1024 }],
});

describe("HeldFiles", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.held.mockResolvedValue([batch("a.zip", "D"), batch("stray", "S")]);
    mocks.putBack.mockResolvedValue({ restored: 1, failed: [{}] });
    mocks.remove.mockResolvedValue(undefined);
  });

  it("shows nothing while nothing is held", async () => {
    mocks.held.mockResolvedValue([]);
    const { container } = render(<HeldFiles gameId={GAME} />);
    await act(async () => undefined);
    expect(mocks.held).toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it("shows a cleanup once, whichever folders its files came from", async () => {
    render(<HeldFiles gameId={GAME} />);
    expect(await screen.findAllByTestId("held-cleanup")).toHaveLength(1);
    expect(screen.getByTestId("held-cleanup")).toHaveTextContent("2 items · 2.0 KiB");
  });

  it("deletes only after confirming", async () => {
    render(<HeldFiles gameId={GAME} />);
    await userEvent.click(await screen.findByTestId("held-delete"));
    expect(mocks.remove).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId("held-delete-confirm"));
    expect(mocks.remove).toHaveBeenCalledWith(mocks.api, GAME, "one");
  });

  it("says what couldn't be put back", async () => {
    render(<HeldFiles gameId={GAME} />);
    await userEvent.click(await screen.findByTestId("held-put-back"));
    expect(await screen.findByRole("status")).toHaveTextContent(/1 item put back.*a.zip: taken/s);
  });
});
