import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VortexGameId } from "@vortex/shared";
import React from "react";
import { Provider } from "react-redux";
import { beforeEach, expect, it, vi } from "vitest";

const move = vi.hoisted(() => ({ plan: vi.fn(), run: vi.fn() }));
vi.mock("./folderMove", async (original) => ({
  ...(await original<object>()),
  planMove: move.plan,
  moveFolder: move.run,
  currentFolder: () => "D:\\Old",
  defaultFolder: () => "C:\\App\\downloads",
}));
vi.mock("@/util/calculateFolderSize", () => ({ default: () => Promise.resolve(2 * 1024 ** 3) }));
const context = vi.hoisted(() => ({ api: undefined as unknown }));
vi.mock("@/contexts", () => ({ useMainContext: () => context }));

import { makeApiHarness } from "../../test-utils/builders";
import type { IApiHarness } from "../../test-utils/harnessTypes";
import { ProcessCanceled } from "../../util/CustomErrors";
import { MoveFolder } from "./MoveFolder";

const GAME = VortexGameId("cyberpunk2077");
const PLANNED = { kind: "downloads", gameId: GAME, from: "D:\\Old", to: "E:\\New" };
let harness: IApiHarness;
const selectDir = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  harness = makeApiHarness({}, []);
  harness.setState((draft) => {
    draft.session.base = { activity: {}, toolsRunning: {} } as typeof draft.session.base;
  });
  harness.api.selectDir = selectDir;
  context.api = harness.api;
  selectDir.mockResolvedValue("E:\\New");
  move.plan.mockResolvedValue(PLANNED);
});

const open = () => {
  render(
    <Provider store={harness.api.store}>
      <MoveFolder gameId={GAME} kind="downloads" title="Downloads" />
    </Provider>,
  );
  return userEvent.setup();
};

it("says what will happen, and moves only once that's confirmed", async () => {
  const user = open();
  await user.click(screen.getByTestId("move-downloads"));

  expect(await screen.findByText("Move downloads?")).toBeInTheDocument();
  expect(screen.getByText("E:\\New")).toBeInTheDocument();
  expect(await screen.findByText(/2.0 GiB will be moved/)).toBeInTheDocument();
  expect(move.run).not.toHaveBeenCalled();

  move.run.mockResolvedValue(undefined);
  await user.click(screen.getByRole("button", { name: "Move" }));
  expect(await screen.findByText("Downloads moved")).toBeInTheDocument();
  expect(move.run).toHaveBeenCalledTimes(1);
});

it("does nothing when no folder is picked", async () => {
  selectDir.mockResolvedValue(undefined);
  await open().click(screen.getByTestId("move-downloads"));

  expect(move.plan).not.toHaveBeenCalled();
  expect(screen.queryByTestId("move-folder")).toBeNull();
});

it("gives the reason a folder can't be used", async () => {
  move.plan.mockRejectedValue(new ProcessCanceled("A game is installed there."));
  await open().click(screen.getByTestId("move-downloads"));

  expect(await screen.findByText(/A game is installed there/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Move" })).toBeNull();
});

it("says the files are still in place after a failure, and names what couldn't be deleted", async () => {
  const user = open();
  move.run.mockRejectedValueOnce(new ProcessCanceled("a.zip wasn't copied correctly."));
  await user.click(screen.getByTestId("move-downloads"));
  await user.click(await screen.findByRole("button", { name: "Move" }));
  expect(await screen.findByText(/still in the old folder/)).toBeInTheDocument();
  await user.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);

  move.run.mockResolvedValueOnce("D:\\Old");
  await user.click(screen.getByTestId("move-downloads-back"));
  await user.click(await screen.findByRole("button", { name: "Move" }));
  expect(await screen.findByText(/couldn't be deleted completely/)).toBeInTheDocument();
  expect(move.plan).toHaveBeenLastCalledWith(
    expect.anything(),
    "downloads",
    GAME,
    "C:\\App\\downloads",
  );
});

it("can't be started while mods are being changed", () => {
  harness.setState((draft) => {
    draft.session.base.activity = { mods: ["deployment"] };
  });
  open();

  expect(screen.getByTestId("move-downloads")).toBeDisabled();
});
