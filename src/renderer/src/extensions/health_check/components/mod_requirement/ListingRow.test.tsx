import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "@/types/IExtensionContext";
import type { IState } from "@/types/IState";

import type { IModRequirementExt } from "../../types";
import { enableInstalledFile } from "../../utils/fileRequirements/fileRequirementActions";
import { onDownloadRequirement } from "../../utils/modRequirements/onDownloadRequirement";
import { modRequirementsContent } from "../../views/content/ModRequirementsContent";
import { DetailView } from "./DetailView";
import { ListingRow } from "./ListingRow";

// no feedback, nothing hidden, and no premium prompt in the way of an install
vi.mock("react-redux", async (original) => ({
  ...(await original<object>()),
  useSelector: (selector: (state: unknown) => unknown) => selector({ persistent: {} }),
}));
vi.mock("../../hooks/HealthCheckTracking.context", () => ({
  useIssue: () => ({ identity: {}, issueType: "suggestion", resolutionType: "enable" }),
  useIssueTracking: () => new Proxy({}, { get: () => vi.fn() }),
}));
vi.mock("../entry_actions/EntryActions", () => ({ EntryActions: () => null }));
vi.mock("../premium_modal/PremiumModal", () => ({ PremiumModal: () => null }));
vi.mock("../../utils/fileRequirements/fileRequirementActions", async (original) => ({
  ...(await original<object>()),
  enableInstalledFile: vi.fn(),
}));
vi.mock("../../utils/modRequirements/onDownloadRequirement", () => ({
  onDownloadRequirement: vi.fn(() => Promise.resolve(false)),
}));

const api = {} as IExtensionApi;
const requirement = (installedModId?: string) =>
  ({
    id: "req-1",
    uid: "uid-7",
    modId: 7,
    modName: "Framework",
    gameId: "cyberpunk2077",
    requiredBy: { modId: 100, modName: "Needy" },
    installedModId,
  }) as unknown as IModRequirementExt;

const stateWith = (mod: IModRequirementExt) =>
  ({
    persistent: {},
    session: {
      healthCheck: {
        results: {
          "check-nexus-mod-requirements": {
            metadata: { modRequirements: { needy: { nexusModId: 100, missingMods: [mod] } } },
          },
        },
      },
    },
  }) as unknown as IState;

const entryFor = (mod: IModRequirementExt) =>
  modRequirementsContent.selectEntries(stateWith(mod))[0];

const renderRow = (mod: IModRequirementExt, onOpen = vi.fn()) => {
  render(
    <ListingRow
      api={api}
      entry={entryFor(mod)}
      isHidden={false}
      onOpen={onOpen}
      onToggleHide={vi.fn()}
    />,
  );
  return onOpen;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("a mod requirement", () => {
  it("offers to switch on a mod that's installed but off, and no install", async () => {
    const onOpen = renderRow(requirement("framework-1"));

    expect(screen.getByText("shared::off_mod_may_be_required_for")).toBeInTheDocument();
    expect(screen.queryByText("detail::item::install_one_click")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "detail::item::switch_on" }));

    expect(enableInstalledFile).toHaveBeenCalledWith(api, { modId: "framework-1" });
    expect(onDownloadRequirement).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("still offers to install one that isn't there", async () => {
    renderRow(requirement());

    expect(screen.queryByText("detail::item::switch_on")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "detail::item::install_one_click" }));

    expect(onDownloadRequirement).toHaveBeenCalled();
    expect(enableInstalledFile).not.toHaveBeenCalled();
  });

  it("switches it on from its own page too, and goes back", async () => {
    const onBack = vi.fn();
    render(<DetailView api={api} entry={entryFor(requirement("framework-1"))} onBack={onBack} />);

    expect(screen.queryByText("detail::item::install_one_click")).toBeNull();
    expect(screen.getByText("detail::item::disabled")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "detail::item::switch_on" }));

    expect(enableInstalledFile).toHaveBeenCalledWith(api, { modId: "framework-1" });
    expect(onBack).toHaveBeenCalled();
  });

  it.each([
    ["leaves one that's switched off out of", "framework-1", 0, "enable"],
    ["keeps a missing one in", undefined, 1, "install"],
  ])("%s install all", (_name, installedModId, count, resolutionType) => {
    const mod = requirement(installedModId);

    expect(modRequirementsContent.collectInstallAll?.(stateWith(mod), api)).toHaveLength(count);
    expect(entryFor(mod).resolutionType).toBe(resolutionType);
  });
});
