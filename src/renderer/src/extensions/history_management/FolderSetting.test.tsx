import { render, screen } from "@testing-library/react";
import { VortexGameId } from "@vortex/shared";
import React from "react";
import { Provider } from "react-redux";
import { beforeEach, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ api: undefined as unknown }));
vi.mock("@/contexts", () => ({ useMainContext: () => context }));

import { makeApiHarness } from "../../test-utils/builders";
import type { IApiHarness } from "../../test-utils/harnessTypes";
import type { MovableFolder } from "./folderMove";
import { FolderSetting } from "./FolderSetting";

const GAME = VortexGameId("cyberpunk2077");
let harness: IApiHarness;

beforeEach(() => {
  harness = makeApiHarness({ installPath: { [GAME]: "G:\\Mods" } }, []);
  harness.setState((draft) => {
    draft.session.base = { activity: {}, toolsRunning: {} } as typeof draft.session.base;
    draft.settings.downloads.path = "D:\\Archives";
  });
  context.api = harness.api;
});

const open = (kind: MovableFolder, gameId?: VortexGameId) =>
  render(
    <Provider store={harness.api.store}>
      <FolderSetting gameId={gameId} kind={kind} />
    </Provider>,
  );

it("shows the folder every game's downloads are in, also without a game", () => {
  open("downloads");

  expect(screen.getByText("D:\\Archives")).toBeInTheDocument();
  expect(screen.getByTestId("move-downloads")).toBeEnabled();
});

it("shows the game's own folder of installed mods", () => {
  open("staging", GAME);

  expect(screen.getByText("G:\\Mods")).toBeInTheDocument();
  expect(screen.getByTestId("move-staging")).toBeEnabled();
});
