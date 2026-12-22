import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MainContext } from "@/contexts";
import { sessionReducer } from "@/reducers/session";

import { makeApiHarness, makeMod, makeProfile } from "../../../../test-utils/builders";
import type { IApiHarness } from "../../../../test-utils/harnessTypes";
import type { FileAction, IFileEntry } from "../../types/IFileEntry";
import type { IModRule } from "../../types/IMod";
import {
  blockedDeploy,
  cancelBlockedDeploy,
  type IReviewSteps,
  passDeployGate,
} from "../../util/deploy_problems/deployGate";
import type { IDeployProblem } from "../../util/deploy_problems/deployProblems";
import { DeployProblemsDialog } from "./DeployProblemsDialog";

const mocks = vi.hoisted(() => ({ problems: [] as unknown[] }));

vi.mock("../deploy_button/useDeployPlan.hook", () => ({
  useDeployPlan: () => ({
    mods: {},
    plan: { add: ["a"], refresh: [], remove: [], deployedFiles: 0 },
  }),
  useDeployFiles: () => ({ files: undefined }),
}));

vi.mock("../../util/deploy_problems/deployProblems", async (original) => ({
  ...(await original<object>()),
  findDeployProblems: vi.fn(() => Promise.resolve(mocks.problems)),
}));
vi.mock("../../../history_management/useRecovery", () => ({
  useRecovery: () => ({ records: [] }),
}));

const GAME = "skyrimse";
const PROFILE = "profile-1";
const conflict: IDeployProblem = {
  kind: "conflict",
  id: "conflict:a|b",
  modIds: ["a", "b"],
  files: ["x.esp"],
};

let harness: IApiHarness;
let gate: Promise<unknown>;

const open = async (problems: IDeployProblem[], review = false, steps: IReviewSteps = {}) => {
  mocks.problems = problems;
  gate = passDeployGate(harness.api, PROFILE, { manual: true, review }, undefined, steps).catch(
    (err: unknown) => err,
  );
  render(
    <Provider store={harness.api.store}>
      <MainContext.Provider value={{ api: harness.api } as never}>
        <DeployProblemsDialog />
      </MainContext.Provider>
    </Provider>,
  );
  await screen.findByTestId("deploy-problems");
};
const mod = (id: string) => harness.getState().persistent.mods[GAME][id];
const fix = (name: string) =>
  within(screen.getByTestId("deploy-problems-list")).getAllByRole("button", { name })[0];

beforeEach(() => {
  cancelBlockedDeploy();
  harness = makeApiHarness(
    {
      profiles: { [PROFILE]: makeProfile({ id: PROFILE, gameId: GAME }) },
      activeProfileId: PROFILE,
      mods: {
        [GAME]: Object.fromEntries(
          ["a", "b"].map((id) => [id, makeMod({ id, attributes: { name: id }, rules: [] })]),
        ),
      },
    },
    [{ path: ["session", "base"], reducer: sessionReducer }],
  );
});

describe("DeployProblemsDialog", () => {
  it("shows nothing while no deploy waits", () => {
    render(<DeployProblemsDialog />);
    expect(screen.queryByTestId("deploy-problems")).toBeNull();
  });

  it("decides a conflict by a rule, looks again, and then offers to deploy", async () => {
    await open([conflict]);
    expect(screen.queryByTestId("deploy-problems-deploy")).toBeNull();

    mocks.problems = [];
    await userEvent.click(fix("modsTable::problems::conflict::winLabel"));

    expect(mod("a").rules).toEqual([{ type: "after", reference: { id: "b", versionMatch: "*" } }]);
    await userEvent.click(await screen.findByTestId("deploy-problems-deploy"));
    await expect(gate).resolves.toEqual([]);
  });

  it("shows the problems with what the deploy does, and deploys anyway from there", async () => {
    await open([conflict], true);
    const anyway = await screen.findByTestId("deploy-problems-anyway");
    expect(screen.getByTestId("deploy-preview-add")).toBeInTheDocument();
    expect(screen.getByText("modsTable::problems::anywayNote")).toBeInTheDocument();

    await userEvent.click(anyway);

    await expect(gate).resolves.toEqual([conflict]);
  });

  it("reviews a deploy without problems and waits for a yes", async () => {
    await open([], true);
    expect(await screen.findByText("modsTable::problems::none")).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("deploy-problems-deploy"));

    await expect(gate).resolves.toEqual([]);
  });

  it("hands over what to do with files changed outside the app", async () => {
    const onDecided = vi.fn();
    const change = (filePath: string, type: "refchange" | "deleted", action: FileAction) => ({
      path: filePath,
      mod: "a",
      entry: {
        filePath,
        type,
        action,
        source: "a",
        modTypeId: "",
        sourceModified: new Date(1),
        destModified: new Date(2),
      },
    });
    await open([], true, {
      onDecided,
      findOutside: () =>
        Promise.resolve([
          change("one.txt", "refchange", "import"),
          change("two.txt", "refchange", "import"),
          change("three.txt", "deleted", "restore"),
        ]),
    });
    expect(await screen.findByTestId("deploy-outside-note")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByTestId("deploy-outside-choice")[0]).toBeEnabled());

    await userEvent.click(screen.getByTestId("deploy-outside-refchange-all-drop"));
    await userEvent.selectOptions(screen.getAllByTestId("deploy-outside-choice")[0], "import");
    await userEvent.click(screen.getByTestId("deploy-problems-deploy"));

    await gate;
    const [entries] = onDecided.mock.calls[0] as [IFileEntry[]];
    expect(entries.map(({ filePath, action }) => [filePath, action])).toEqual([
      ["one.txt", "import"],
      ["two.txt", "drop"],
      ["three.txt", "restore"],
    ]);
  });

  it("doesn't offer to deploy anyway with a problem that must be fixed", async () => {
    const rule = { type: "conflicts", reference: { id: "b" } } as IModRule;
    await open([
      conflict,
      { kind: "incompatible", id: "i", modIds: ["a", "b"], ruleOwner: "a", rule },
    ]);

    expect(screen.queryByTestId("deploy-problems-anyway")).toBeNull();
    expect(screen.getByText("modsTable::problems::mustFixTag")).toBeInTheDocument();
  });

  it("marks a requirement as ignored on the mod that has it", async () => {
    const rule = { type: "requires", reference: { id: "gone", versionMatch: "*" } } as IModRule;
    harness.setState((draft) => {
      draft.persistent.mods[GAME].a.rules = [rule];
    });
    await open([
      { kind: "requirement", id: "r", modId: "a", rule: mod("a").rules[0], name: "Gone" },
    ]);

    await userEvent.click(fix("modsTable::problems::requirement::ignore"));

    await waitFor(() => expect(mod("a").rules).toEqual([{ ...rule, ignored: true }]));
  });

  it("switches off only the plugin that lacks another, or on the mod that has it", async () => {
    const lacking = { kind: "plugin", modId: "a", plugin: "Patch.esp", needs: "Big.esp" } as const;
    harness.api.store.dispatch = vi.fn(harness.api.store.dispatch);
    await open([
      { ...lacking, id: "plugin:1", state: "missing" },
      { ...lacking, id: "plugin:2", state: "mod-off", providerId: "b" },
    ]);
    expect(screen.getByText("modsTable::problems::plugin::missing")).toBeInTheDocument();
    expect(fix("modsTable::problems::plugin::enable")).toBeInTheDocument();
    expect(fix("modsTable::problems::plugin::find")).toBeInTheDocument();

    mocks.problems = [];
    await userEvent.click(fix("modsTable::problems::plugin::disableLabel"));

    expect(harness.api.store.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ payload: { pluginName: "Patch.esp", enabled: false } }),
    );
    expect(await screen.findByTestId("deploy-problems-deploy")).toBeInTheDocument();
  });

  it("offers no reinstall for missing files whose archive is gone", async () => {
    await open([{ kind: "staged", id: "s", modId: "a" }]);

    expect(screen.queryByText("modsTable::problems::staged::reinstall")).toBeNull();
    expect(fix("modsTable::problems::switchOffLabel")).toBeEnabled();
  });

  it("says when a fix fails and keeps the problem", async () => {
    await open([conflict]);
    vi.spyOn(harness.api.store, "dispatch").mockImplementationOnce(() => {
      throw new Error("no luck");
    });

    await userEvent.click(fix("modsTable::problems::conflict::winLabel"));

    expect(await screen.findByTestId("deploy-problems-error")).toBeInTheDocument();
    expect(blockedDeploy()?.tried[0]).toContain("which failed: no luck");
    expect(screen.getAllByTestId("deploy-problem")).toHaveLength(1);
  });

  it("copies the description it shows", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.assign(window.api, { clipboard: { ...window.api.clipboard, writeText } });
    await open([conflict]);

    await userEvent.click(screen.getByTestId("deploy-problems-describe"));
    const shown = screen.getByTestId<HTMLTextAreaElement>("deploy-problems-description").value;
    await userEvent.click(screen.getByTestId("deploy-problems-copy"));

    expect(shown).toContain("Undecided file conflict");
    expect(writeText).toHaveBeenCalledWith(shown);
  });

  it("gives way to another question and comes back after it", async () => {
    await open([conflict]);
    act(() =>
      harness.setState((draft) => {
        draft.session.base.visibleDialog = "something";
      }),
    );
    await waitFor(() => expect(screen.queryByTestId("deploy-problems")).toBeNull());

    act(() =>
      harness.setState((draft) => {
        draft.session.base.visibleDialog = undefined;
      }),
    );
    expect(await screen.findByTestId("deploy-problems")).toBeInTheDocument();
  });

  it("calls the deploy off when cancelled", async () => {
    await open([conflict]);
    await userEvent.click(screen.getByTestId("deploy-problems-cancel"));

    await expect(gate).resolves.toBeInstanceOf(Error);
    expect(screen.queryByTestId("deploy-problems")).toBeNull();
  });
});
