import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { IDeploymentManifest } from "../../types/IDeploymentManifest";
import type { IMod } from "../../types/IMod";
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

  it("lists what a deploy will change and the issues still open, and deploys on confirm", async () => {
    const onDeploy = vi.fn();
    render(
      <DeployPreview
        issues={["b"]}
        mods={mods}
        pending
        plan={plan}
        purged={false}
        onClose={vi.fn()}
        onDeploy={onDeploy}
      />,
    );

    expect(screen.getByTestId("deploy-preview-add")).toHaveTextContent("a");
    expect(screen.getByTestId("deploy-preview-remove")).toHaveTextContent("b");
    expect(screen.getByTestId("deploy-preview-issues")).toHaveTextContent("b");
    expect(screen.queryByTestId("deploy-preview-refresh")).toBeNull();

    await userEvent.click(screen.getByTestId("deploy-preview-confirm"));
    expect(onDeploy).toHaveBeenCalled();
  });

  it("deploys nothing when cancelled", async () => {
    const onDeploy = vi.fn();
    const onClose = vi.fn();
    render(
      <DeployPreview
        issues={[]}
        mods={mods}
        pending
        plan={plan}
        purged={false}
        onClose={onClose}
        onDeploy={onDeploy}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "modsTable::cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(onDeploy).not.toHaveBeenCalled();
  });

  it("shows the last deployment when in step, offering to deploy again", async () => {
    render(
      <DeployPreview
        issues={[]}
        mods={mods}
        pending={false}
        plan={{ ...plan, add: [], remove: [] }}
        purged={false}
        onClose={vi.fn()}
        onDeploy={vi.fn()}
      />,
    );

    expect(await screen.findByTestId("deploy-preview-none")).toHaveTextContent(
      "modsTable::deploy::inStep",
    );
    expect(screen.getByTestId("deploy-preview-last")).toHaveTextContent("modsTable::deploy::last");
    expect(screen.getByTestId("deploy-preview-confirm")).toHaveTextContent(
      "modsTable::deploy::again",
    );
  });

  it("says why when the last deployment couldn't be read", async () => {
    render(
      <DeployPreview
        error="locked"
        issues={[]}
        mods={mods}
        pending
        plan={undefined}
        purged={false}
        onClose={vi.fn()}
        onDeploy={vi.fn()}
      />,
    );

    expect(await screen.findByTestId("deploy-preview")).toHaveTextContent(
      "modsTable::deploy::unknown",
    );
  });
});
