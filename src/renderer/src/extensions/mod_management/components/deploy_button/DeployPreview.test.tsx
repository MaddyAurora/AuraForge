import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it } from "vitest";

import type { IDeploymentManifest } from "../../types/IDeploymentManifest";
import type { IMod } from "../../types/IMod";
import type { IDeployFileChange } from "../../util/planDeployFiles";
import { ENTRIES_MOST, ENTRIES_SHOWN } from "./DeployFileLists";
import { DeployPreview, planDeploy, planSize } from "./DeployPreview";

const mod = (id: string, installTime = 0, state = "installed") =>
  ({
    id,
    state,
    installationPath: `${id}-folder`,
    attributes: { name: id, installTime },
  }) as unknown as IMod;

const manifest = (sources: string[], deploymentTime = 100) =>
  ({
    version: 1,
    instance: "i",
    deploymentTime,
    files: sources.map((source) => ({ relPath: `${source}.txt`, source, time: 0 })),
  }) as IDeploymentManifest;

describe("planDeploy", () => {
  const mods = {
    fresh: mod("fresh"),
    kept: mod("kept"),
    updated: mod("updated", 500),
    dropped: mod("dropped"),
    archive: mod("archive", 0, "downloaded"),
  };

  it("sorts enabled mods into those to add or refresh, and deployed ones no longer enabled into removals", () => {
    const plan = planDeploy(mods, new Set(["fresh", "kept", "updated", "archive"]), [
      manifest(["kept-folder", "updated-folder", "dropped-folder", "gone-folder"]),
    ]);

    expect(plan).toMatchObject({
      add: ["fresh"],
      refresh: ["updated"],
      remove: ["dropped", "gone-folder"],
      deployedFiles: 4,
      deploymentTime: 100,
    });
    expect(planSize(plan)).toBe(4);
  });

  it("reads every mod type's manifest, taking the newest deployment", () => {
    const plan = planDeploy(mods, new Set(["kept", "fresh"]), [
      manifest(["kept-folder"], 50),
      manifest(["fresh-folder"], 80),
    ]);

    expect(plan).toMatchObject({ add: [], refresh: [], remove: [], deploymentTime: 80 });
  });

  it("has no deployment time when nothing was ever deployed", () => {
    expect(planDeploy(mods, new Set(["kept"]), []).deploymentTime).toBeUndefined();
  });
});

describe("DeployPreview", () => {
  const mods = { a: mod("a"), b: mod("b") };
  const plan = { add: ["a"], refresh: [], remove: ["b"], deployedFiles: 2, deploymentTime: 100 };
  const change = (
    kind: IDeployFileChange["kind"],
    path: string,
    more: Partial<IDeployFileChange> = {},
  ): IDeployFileChange => ({ kind, path, mod: "a", ...more });
  const show = (props: Partial<React.ComponentProps<typeof DeployPreview>> = {}) =>
    render(<DeployPreview files={undefined} mods={mods} pending plan={plan} {...props} />);

  it("lists the mods while the files are still worked out", () => {
    show();

    expect(screen.getByTestId("deploy-preview-add")).toHaveTextContent("a");
    expect(screen.getByTestId("deploy-preview-remove")).toHaveTextContent("b");
    expect(screen.queryByTestId("deploy-preview-refresh")).toBeNull();
    expect(screen.getByTestId("deploy-preview-files-pending")).toHaveTextContent("files::reading");
    expect(screen.queryByTestId("deploy-preview-mod")).toBeNull();
  });

  it("puts replaced files first, and opens a mod to its files", async () => {
    show({
      files: {
        changes: [
          change("add", "plain.txt"),
          change("add", "game.exe", { backsUp: true }),
          change("replace", "shared.txt", { previousMod: "b" }),
          change("remove", "old.txt", { mod: "b" }),
        ],
        combined: ["merged.xml"],
      },
    });

    expect(screen.getByTestId("deploy-preview-backs-up")).toHaveTextContent("game.exe");
    expect(screen.getByTestId("deploy-preview-replace")).toHaveTextContent("shared.txt");
    expect(screen.getByTestId("deploy-preview-combined")).toHaveTextContent("merged.xml");
    expect(screen.queryByText("plain.txt")).toBeNull();

    await userEvent.click(screen.getAllByTestId("deploy-preview-mod")[0]);

    expect(screen.getByTestId("deploy-preview-mod-files")).toHaveTextContent("plain.txt");
  });

  it("lists a mod whose files change though it was neither added nor removed", () => {
    show({
      files: { changes: [change("replace", "x", { previousMod: "b" })], combined: [] },
      plan: { ...plan, add: [], remove: [] },
    });

    expect(screen.getByTestId("deploy-preview-other")).toHaveTextContent("a");
    expect(screen.queryByTestId("deploy-preview-none")).toBeNull();
  });

  it("sets mods apart whose files other mods win, once the files are known", () => {
    show({ files: { changes: [change("remove", "x", { mod: "b" })], combined: [] } });

    expect(screen.queryByTestId("deploy-preview-add")).toBeNull();
    expect(screen.getByTestId("deploy-preview-idle")).toHaveTextContent("a");
  });

  it("lists the files a removed mod loses to another one", async () => {
    show({
      files: { changes: [change("replace", "x.txt", { previousMod: "b" })], combined: [] },
    });

    const removed = screen.getByTestId("deploy-preview-remove");
    await userEvent.click(within(removed).getByTestId("deploy-preview-mod"));
    expect(removed).toHaveTextContent("x.txt");
  });

  it("finds files by path or mod", async () => {
    show({
      files: {
        changes: [change("add", "one.txt"), change("remove", "two.txt", { mod: "b" })],
        combined: [],
      },
    });

    await userEvent.type(screen.getByTestId("deploy-preview-search"), "TWO");

    expect(screen.getByTestId("deploy-preview-found")).toHaveTextContent("two.txt");
    expect(screen.getByTestId("deploy-preview-found")).not.toHaveTextContent("one.txt");
    expect(screen.queryByTestId("deploy-preview-add")).toBeNull();
  });

  it("starts a long list short and never lists everything of a huge one", async () => {
    const changes = Array.from({ length: ENTRIES_MOST + 5 }, (_, index) =>
      change("add", `${index}.txt`, { backsUp: true }),
    );
    show({ files: { changes, combined: [] } });
    const list = screen.getByTestId("deploy-preview-backs-up");
    expect(within(list).getAllByRole("listitem")).toHaveLength(ENTRIES_SHOWN);

    await userEvent.click(within(list).getByRole("button"));

    expect(within(list).getAllByRole("listitem")).toHaveLength(ENTRIES_MOST);
    expect(list).toHaveTextContent("modsTable::bulkPreview::more");
  });

  it("says when everything is in step", () => {
    show({
      files: { changes: [], combined: [] },
      pending: false,
      plan: { ...plan, add: [], remove: [] },
    });

    expect(screen.getByTestId("deploy-preview-none")).toHaveTextContent("deploy::inStep");
    expect(screen.getByTestId("deploy-preview-counts")).toHaveTextContent("files::none");
  });

  it("says why when the mods or the files couldn't be worked out", () => {
    const { rerender } = show({ filesError: "locked" });
    expect(screen.getByTestId("deploy-preview-files-pending")).toHaveTextContent("files::failed");

    rerender(
      <DeployPreview error="locked" files={undefined} mods={mods} pending plan={undefined} />,
    );
    expect(screen.getByText("modsTable::deploy::unknown")).toBeInTheDocument();
  });
});
