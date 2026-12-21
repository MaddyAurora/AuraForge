import { mkdir, rm } from "node:fs/promises";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeDeployedFile, makeDownload, makeMod } from "../../../../test-utils/builders";
import { makeDeployedGame } from "../../../../test-utils/deployedGame";
import type { IDeployedGameHarness } from "../../../../test-utils/harnessTypes";
import { writeInto } from "../../../../test-utils/tempDir";
import type { IDeploymentMethod } from "../../types/IDeploymentMethod";
import type { IModRule } from "../../types/IMod";
import { getAllActivators, registerDeploymentMethod } from "../deploymentMethods";
import { findDeployProblems, type IDeployProblem, isAcceptable } from "./deployProblems";

const mocks = vi.hoisted(() => ({ online: [] as unknown[] }));

vi.mock("../../../health_check/utils/modRequirements/unmetRequirements", () => ({
  findUnmetNexusRequirements: () => Promise.resolve(mocks.online),
}));
// the games list that turns a game into its number comes from Nexus Mods
vi.mock("../../../nexus_integration/util/UIDs", async (original) => ({
  ...(await original<object>()),
  makeModUID: ({ gameId, modId }: { gameId: string; modId: string }) => `${gameId}-${modId}`,
}));

const METHOD = "problem-test-method";
let game: IDeployedGameHarness;
// why the method can't be used, if it can't
let unsupported: string | undefined;

const kinds = (problems: IDeployProblem[]) => problems.map(({ kind }) => kind);
const find = () => findDeployProblems(game.api, game.profileId);

/** Stages and enables a mod with one file. */
const stage = async (id: string, extra: { rules?: IModRule[]; enabled?: boolean } = {}) => {
  await mkdir(path.join(game.stagingPath, id), { recursive: true });
  await writeInto(path.join(game.stagingPath, id), `${id}.esp`);
  game.setState((draft) => {
    draft.persistent.mods[game.gameId][id] = makeMod({
      id,
      installationPath: id,
      state: "installed",
      attributes: { name: id, version: "1.0.0" },
      rules: extra.rules ?? [],
    });
    draft.persistent.profiles[game.profileId].modState[id] = {
      enabled: extra.enabled ?? true,
      enabledTime: 0,
    };
  });
};

/** Stands in for the dependency manager: its part of the session, and its answer. */
const answerWith = (answer: unknown) => {
  game.setState((draft) => {
    Object.assign(draft.session, { dependencies: {} });
  });
  game.api.emitAndAwait = ((event: string) =>
    Promise.resolve(
      event === "check-deploy" && answer !== undefined ? [answer] : [],
    )) as typeof game.api.emitAndAwait;
};

const rule = (type: IModRule["type"], id: string): IModRule =>
  ({ type, reference: { id, versionMatch: "*" } }) as IModRule;

/** Mod a needs mod 7 of this game by its page on Nexus Mods. */
const needsOnline = (notes = "") => [
  {
    modId: "a",
    requirement: {
      id: "entry-1",
      uid: `${game.gameId}-7`,
      modId: 7,
      gameId: game.gameId,
      modName: "Framework",
      notes,
      requiredBy: { modId: 100 },
      mainFile: { fileId: 70 },
    },
  },
];

const fromNexus = (id: string, modId: number) =>
  game.setState((draft) => {
    Object.assign(draft.persistent.mods[game.gameId][id].attributes, {
      source: "nexus",
      modId,
      downloadGame: game.gameId,
    });
  });

beforeEach(async () => {
  mocks.online = [];
  unsupported = undefined;
  if (!getAllActivators().some(({ id }) => id === METHOD)) {
    registerDeploymentMethod({
      id: METHOD,
      name: "Test method",
      isSupported: () =>
        unsupported === undefined ? undefined : { description: () => unsupported },
    } as unknown as IDeploymentMethod);
  }
  game = await makeDeployedGame({ methodId: METHOD });
  await mkdir(game.dataPath, { recursive: true });
  game.setState((draft) => {
    draft.session.base = { ...draft.session.base, toolsRunning: {} };
  });
});

afterEach(async () => {
  await rm(path.dirname(game.stagingPath), { recursive: true, force: true });
});

describe("findDeployProblems", () => {
  it("finds nothing wrong with a sound profile", async () => {
    await stage("a");
    await stage("b", { rules: [rule("after", "a")] });
    answerWith({ conflicts: [], requirements: [] });

    expect(await find()).toEqual([]);
  });

  it("passes on undecided conflicts and missing requirements", async () => {
    await stage("a", { rules: [rule("requires", "off"), rule("requires", "gone")] });
    await stage("b");
    await stage("off", { enabled: false });
    const { rules } = game.getState().persistent.mods[game.gameId].a;
    answerWith({
      conflicts: [{ modId: "b", otherId: "a", files: ["x.esp"] }],
      requirements: rules.map((unmet) => ({ modId: "a", rule: unmet })),
    });

    const problems = await find();

    expect(problems).toMatchObject([
      { kind: "conflict", id: "conflict:a|b", files: ["x.esp"] },
      { kind: "requirement", modId: "a", installedId: "off" },
      { kind: "requirement", modId: "a", installedId: undefined, downloadId: undefined },
    ]);
    expect(problems.every(isAcceptable)).toBe(true);
  });

  it("offers a finished download that meets a requirement", async () => {
    const reference = { fileMD5: "abc", logicalFileName: "Needed" };
    await stage("a", { rules: [{ type: "requires", reference } as IModRule] });
    game.setState((draft) => {
      draft.persistent.downloads.files = {
        half: makeDownload({ game: [game.gameId], fileMD5: "abc", state: "paused" }),
        done: makeDownload({ game: [game.gameId], fileMD5: "abc", state: "finished" }),
      };
    });
    answerWith({
      requirements: [{ modId: "a", rule: game.getState().persistent.mods[game.gameId].a.rules[0] }],
    });

    expect(await find()).toMatchObject([{ kind: "requirement", downloadId: "done" }]);
  });

  it("lists a requirement from Nexus Mods, with the version that was on last to switch on", async () => {
    await stage("a");
    await stage("old", { enabled: false });
    await stage("new", { enabled: false });
    fromNexus("old", 7);
    fromNexus("new", 7);
    game.setState((draft) => {
      draft.persistent.profiles[game.profileId].modState.new.enabledTime = 5;
    });
    mocks.online = needsOnline(" Version 2 or later ");

    const problems = await find();

    expect(problems).toMatchObject([
      {
        kind: "requirement",
        modId: "a",
        name: "new",
        installedId: "new",
        nexus: { modId: 100, requirementId: "entry-1", notes: "Version 2 or later" },
      },
    ]);
    expect(problems.every(isAcceptable)).toBe(true);
  });

  it("offers the download of a requirement from Nexus Mods, else only names it", async () => {
    await stage("a");
    mocks.online = needsOnline();
    expect(await find()).toMatchObject([
      { name: "Framework", installedId: undefined, downloadId: undefined },
    ]);

    game.setState((draft) => {
      draft.persistent.downloads.files = {
        done: makeDownload({
          game: [game.gameId],
          state: "finished",
          modInfo: { source: "nexus", nexus: { ids: { modId: 7, fileId: 71 } } } as never,
        }),
      };
    });
    expect(await find()).toMatchObject([{ downloadId: "done" }]);
  });

  it.each([
    ["names the installed mod", (): Partial<IModRule> => ({ reference: { id: "off" } })],
    [
      "names the page and is ignored",
      (): Partial<IModRule> => ({
        ignored: true,
        reference: { repo: { repository: "nexus", modId: "7", fileId: "70" } } as never,
      }),
    ],
  ])("leaves a requirement from Nexus Mods to a rule that %s", async (_name, stored) => {
    await stage("a", { rules: [{ type: "requires", ...stored() } as IModRule] });
    await stage("off", { enabled: false });
    fromNexus("off", 7);
    mocks.online = needsOnline();

    expect(await find()).toEqual([]);
  });

  it("finds enabled mods whose folder is gone, but not disabled ones", async () => {
    await stage("a");
    await stage("off", { enabled: false });
    await rm(path.join(game.stagingPath, "a"), { recursive: true });
    await rm(path.join(game.stagingPath, "off"), { recursive: true });

    expect(await find()).toEqual([{ kind: "staged", id: "staged:a", modId: "a" }]);
  });

  it("takes an empty folder as gone only when files from it were deployed", async () => {
    await stage("made-empty");
    await stage("emptied");
    await rm(path.join(game.stagingPath, "made-empty", "made-empty.esp"));
    await rm(path.join(game.stagingPath, "emptied", "emptied.esp"));
    await game.saveManifest(
      [makeDeployedFile({ relPath: "emptied.esp", source: "emptied" })],
      METHOD,
    );

    expect(await find()).toMatchObject([{ kind: "staged", modId: "emptied" }]);
  });

  it("finds incompatible mods once per pair, and only while both are on", async () => {
    await stage("a", { rules: [rule("conflicts", "b"), rule("conflicts", "off")] });
    await stage("b", { rules: [rule("conflicts", "a")] });
    await stage("off", { enabled: false });

    const problems = await find();

    expect(problems).toMatchObject([{ kind: "incompatible", id: "incompatible:a|b" }]);
    expect(problems.some(isAcceptable)).toBe(false);
  });

  it("finds load order rules that loop, with the rules to remove", async () => {
    await stage("a", { rules: [rule("after", "b")] });
    await stage("b", { rules: [rule("after", "a")] });

    const [problem] = await find();

    expect(problem).toMatchObject({ kind: "cycle", id: "cycle:a|b" });
    expect(problem.kind === "cycle" && problem.rules.map(({ modId }) => modId).sort()).toEqual([
      "a",
      "b",
    ]);
  });

  it("finds a running tool, a method that can't be used and a folder that's gone", async () => {
    game.setState((draft) => {
      draft.session.base.toolsRunning = { [path.join("tools", "xEdit.exe")]: {} as never };
    });
    unsupported = "other drive";
    expect(await find()).toMatchObject([
      { kind: "running", detail: "xEdit.exe" },
      { kind: "method", detail: "other drive" },
    ]);

    const gamePath = game.getState().settings.gameMode.discovered[game.gameId].path;
    await rm(gamePath, { recursive: true });
    expect(kinds(await find())).toEqual(["running", "folder"]);
  });

  it.each([
    ["reports an error", { error: "disk on fire" }, "disk on fire"],
    ["gives no answer", undefined, "gave no answer"],
  ])("never takes a check that %s for no problems", async (_name, answer, detail) => {
    await stage("a");
    answerWith(answer);

    expect(await find()).toMatchObject([
      { kind: "check", detail: expect.stringContaining(detail) },
    ]);
  });
});
