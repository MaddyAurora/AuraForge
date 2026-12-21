import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { Provider } from "react-redux";
import { createStore } from "redux";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  emit: vi.fn(),
  showHistory: vi.fn(),
  open: vi.fn(),
  stat: vi.fn(),
}));

vi.mock("@/contexts", () => ({
  useMainContext: () => ({
    api: { events: { emit: mocks.emit }, ext: { showHistory: mocks.showHistory } },
  }),
}));
vi.mock("@/util/fs", () => ({ statAsync: mocks.stat }));
vi.mock("./ModRevertUpdate", () => ({ ModRevertUpdate: () => null }));
vi.mock("../../selectors", () => ({ installPathForGame: () => "C:/staging" }));
vi.mock("../../../profile_management/selectors", () => ({
  activeGameId: () => "game",
  activeProfile: (state: { persistent: { profiles?: { p?: object } } }) =>
    state.persistent.profiles?.p,
}));
vi.mock("../../../gamemode_management/util/getGame", () => ({ getGame: () => ({}) }));
vi.mock("../../../nexus_integration/util/convertGameId", () => ({ nexusGameId: () => "somegame" }));

import local from "@/util/local";

import type { IModWithState } from "../../types/IModProps";
import { ModRelations } from "./ModRelations";
import { isAboutMod, ModStatusCard, nexusPage, useStagedFiles } from "./ModStatusCard";

vi.stubGlobal("api", { ...window.api, shell: { openUrl: mocks.open } });

local<Record<string, unknown>>("history-stacks", {}).mods = {
  describe: (event: { type: string; data: { id?: string } }) =>
    `${event.type} ${event.data.id ?? "group"}`,
};

const mod = (extra: Partial<IModWithState> = {}, attributes: object = {}): IModWithState =>
  ({
    id: "a",
    state: "installed",
    type: "",
    installationPath: "a-folder",
    archiveId: "dl",
    enabled: true,
    attributes: { name: "Alpha", version: "1.2.0", source: "nexus", modId: 42, ...attributes },
    ...extra,
  }) as IModWithState;

const renderCard = (
  shown: IModWithState,
  {
    downloads = { dl: { state: "finished", localPath: "a.zip" } } as Record<string, object>,
    history = [] as object[],
    mods = {} as Record<string, object>,
    conflicts = {} as Record<string, object[]>,
    modState = {} as Record<string, { enabled: boolean }>,
  } = {},
  card: React.ReactElement = <ModStatusCard mod={shown} />,
) =>
  render(
    <Provider
      store={createStore(() => ({
        persistent: {
          downloads: { files: downloads },
          history: { historyStacks: { mods: history } },
          mods: { game: mods },
          profiles: { p: { modState } },
        },
        session: { dependencies: { conflicts } },
      }))}
    >
      {card}
    </Provider>,
  );

describe("ModStatusCard", () => {
  it("says an installed mod is enabled, its version, and that its files and archive are there", async () => {
    mocks.stat.mockResolvedValue({});
    renderCard(mod());

    expect(screen.getByText("modsTable::status::enabled")).toBeInTheDocument();
    expect(screen.getByText("1.2.0")).toBeInTheDocument();
    expect(screen.getByText("modsTable::status::archiveKept")).toBeInTheDocument();
    expect(await screen.findByText("modsTable::status::staged_present")).toBeInTheDocument();
    expect(mocks.stat).toHaveBeenCalledWith(expect.stringMatching(/staging[\\/]a-folder$/));
  });

  it("warns when an installed mod's staged folder is gone", async () => {
    mocks.stat.mockRejectedValue(new Error("ENOENT"));
    renderCard(mod());

    expect(await screen.findByText("modsTable::status::staged_missing")).toBeInTheDocument();
  });

  it("finds the mod's Nexus Mods page, which its card opens", async () => {
    mocks.stat.mockResolvedValue({});
    renderCard(mod());
    await screen.findByText("modsTable::status::staged_present");

    // AuraForge: Open on Nexus Mods moved beside Show description, on the mod's card
    expect(screen.queryByRole("button", { name: "modsTable::status::openOnNexus" })).toBeNull();
    expect(nexusPage(mod(), "somegame")).toContain("/somegame/mods/42");
  });

  it("offers to install a mod not installed whose archive is in Downloads", async () => {
    renderCard(mod({ state: "downloaded", enabled: false }));

    expect(screen.getByText("modsTable::status::notInstalled")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "modsTable::status::install" }));

    expect(mocks.emit).toHaveBeenCalledWith("start-install-download", "dl");
  });

  it("points to Nexus Mods for a mod not installed whose archive is gone", () => {
    renderCard(mod({ state: "downloaded", enabled: false }), { downloads: {} });

    expect(screen.queryByRole("button", { name: "modsTable::status::install" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "modsTable::status::downloadOnNexus" }),
    ).toBeInTheDocument();
  });

  it("says where to get a mod from elsewhere whose archive is gone", () => {
    renderCard(mod({ state: "downloaded", enabled: false }, { source: "other" }), {
      downloads: {},
    });

    expect(screen.getByText("modsTable::status::noSource")).toBeInTheDocument();
  });

  it("shows an update that's available", async () => {
    mocks.stat.mockResolvedValue({});
    renderCard(mod({}, { newestVersion: "2.0.0", newestFileId: 7, fileId: 6 }));

    expect(await screen.findByText("modsTable::status::staged_present")).toBeInTheDocument();
    expect(screen.getByText("2.0.0")).toBeInTheDocument();
  });

  it("lists the mod's latest History entries, newest first, leaving out undone ones", async () => {
    mocks.stat.mockResolvedValue({});
    const event = (type: string, data: object, extra = {}) => ({
      type,
      data,
      gameId: "game",
      ...extra,
    });
    renderCard(mod(), {
      history: [
        event("first", { id: "a" }),
        event("other-mod", { id: "b" }),
        event("second", { changes: [{ id: "a" }] }),
        event("third", { id: "a" }),
        event("undone", { id: "a" }, { reverted: true }),
        event("fourth", { id: "a" }),
        event("other-game", { id: "a" }, { gameId: "elsewhere" }),
      ],
    });

    const list = screen.getByTestId("mod-status-history");
    expect([...list.querySelectorAll("p, span")].map((node) => node.textContent)).toEqual(
      expect.arrayContaining(["fourth a", "third a", "second group"]),
    );
    expect(list).not.toHaveTextContent("first a");
    expect(list).not.toHaveTextContent("undone");
    expect(list).not.toHaveTextContent("other");

    await userEvent.click(screen.getByRole("button", { name: "modsTable::status::showHistory" }));
    expect(mocks.showHistory).toHaveBeenCalledWith("mods");
  });
});

describe("isAboutMod", () => {
  it("matches an entry by its mod or by one of its group's changes", () => {
    expect(isAboutMod({ type: "x", gameId: "g", data: { id: "a" } }, "a")).toBe(true);
    expect(isAboutMod({ type: "x", gameId: "g", data: { changes: [{ id: "a" }] } }, "a")).toBe(
      true,
    );
    expect(isAboutMod({ type: "x", gameId: "g", data: { id: "b" } }, "a")).toBe(false);
  });
});

describe("useStagedFiles", () => {
  it("drops an answer that comes back after another mod is shown", async () => {
    const answers: Record<string, (present: boolean) => void> = {};
    const pathExists = (target: string) =>
      new Promise<boolean>((resolve) => {
        answers[target] = resolve;
      });
    const { result, rerender } = renderHook(({ folder }) => useStagedFiles(folder, pathExists), {
      initialProps: { folder: "one" as string | undefined },
    });

    rerender({ folder: "two" });
    await act(async () => answers.one(false));
    expect(result.current).toBe("unknown");

    await act(async () => answers.two(true));
    await waitFor(() => expect(result.current).toBe("present"));
  });
});

describe("ModRelations", () => {
  const listed = (testId: string) =>
    [...screen.getByTestId(testId).querySelectorAll("p, span")].map((node) => node.textContent);

  it("lists file conflicts, undecided ones first, saying whose files win", () => {
    const shown = mod({
      rules: [{ type: "after", reference: { id: "c" } }],
    } as Partial<IModWithState>);
    renderCard(
      shown,
      {
        mods: {
          a: shown,
          b: mod({ id: "b" }, { name: "Beta" }),
          c: mod({ id: "c" }, { name: "Gamma" }),
        },
        conflicts: {
          a: [
            { otherMod: { id: "c" }, files: ["x", "y"] },
            { otherMod: { id: "b" }, files: ["z"] },
          ],
        },
      },
      <ModRelations mod={shown} stagingFolder={undefined} />,
    );

    expect(listed("mod-conflicts")).toEqual([
      "modsTable::relations::conflicts",
      "modsTable::relations::openOrder",
      "Beta",
      "modsTable::relations::unresolved · modsTable::relations::files",
      "Gamma",
      "modsTable::relations::wins · modsTable::relations::files",
    ]);
  });

  it("says whether each requirement is enabled, off or missing", () => {
    const shown = mod({
      rules: [
        { type: "requires", reference: { id: "b" } },
        { type: "requires", reference: { logicalFileName: "Missing Mod" } },
      ],
    } as Partial<IModWithState>);
    renderCard(
      shown,
      {
        mods: { a: shown, b: mod({ id: "b" }, { name: "Beta" }) },
        modState: { b: { enabled: false } },
      },
      <ModRelations mod={shown} stagingFolder={undefined} />,
    );

    expect(listed("mod-requirements")).toEqual([
      "modsTable::relations::requirements",
      "Beta",
      "modsTable::relations::requirementDisabled",
      "Missing Mod",
      "modsTable::relations::requirementMissing",
    ]);
  });

  it("leaves out conflicts and requirements while there are none", () => {
    renderCard(mod(), {}, <ModRelations mod={mod()} stagingFolder={undefined} />);

    expect(screen.queryByTestId("mod-conflicts")).toBeNull();
    expect(screen.queryByTestId("mod-requirements")).toBeNull();
    expect(screen.queryByTestId("mod-files")).toBeNull();
  });

  it("reads the staged files only when asked, and shows the folder", async () => {
    const listStagedFiles = vi.fn().mockResolvedValue(["b.txt", "dir/a.txt"]);
    renderCard(
      mod(),
      {},
      <ModRelations listStagedFiles={listStagedFiles} mod={mod()} stagingFolder="C:/staging/a" />,
    );

    expect(screen.getByTestId("mod-staging-folder")).toHaveTextContent("C:/staging/a");
    expect(listStagedFiles).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "modsTable::relations::showFiles" }));

    expect(listStagedFiles).toHaveBeenCalledWith("C:/staging/a");
    expect(await screen.findByText("dir/a.txt")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "modsTable::relations::showFiles" })).toBeNull();
  });

  it("says so when the staged folder can't be read", async () => {
    renderCard(
      mod(),
      {},
      <ModRelations
        listStagedFiles={() => Promise.reject(new Error("EACCES"))}
        mod={mod()}
        stagingFolder="C:/staging/a"
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "modsTable::relations::showFiles" }));

    expect(await screen.findByText("modsTable::relations::filesFailed")).toBeInTheDocument();
  });
});
