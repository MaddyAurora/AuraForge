import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IMod } from "../../types/IMod";

const api = vi.hoisted(() => ({
  events: { emit: vi.fn() },
  getState: vi.fn(() => ({ persistent: { mods: {} } })),
}));
const updateMod = vi.hoisted(() => vi.fn());

vi.mock("@/contexts", () => ({ useMainContext: () => ({ api }) }));
const updating = vi.hoisted(() => ({ now: false }));
vi.mock("react-redux", () => ({ useSelector: () => updating.now }));
vi.mock("../../util/update_mod/updateMod", () => ({ updateMod }));
vi.mock("@/util/selectors", () => ({ activeGameId: () => "stardewvalley" }));
// Nexus Mods identifies each file, so an installed mod from it needs its file id.
vi.mock("../../util/modSource", () => ({
  getModSource: (id: string) =>
    id === "nexus" ? { id, options: { supportsModId: true } } : { id, options: {} },
}));

import { ModUpdate, modUpdateDetails } from "./ModUpdate";

const mod = (attributes: object, state = "installed", id = "b") =>
  ({
    id,
    type: "",
    state,
    attributes: { source: "nexus", modId: 12, fileId: 100, version: "1.0", ...attributes },
  }) as unknown as IMod;

describe("ModUpdate", () => {
  beforeEach(() => vi.clearAllMocks());

  it("says whether it shows anything, for the version beside it", () => {
    const shows = (attributes: object) => modUpdateDetails(mod(attributes)).shows;

    expect(shows({ newestVersion: "1.0" })).toBe(false);
    expect(shows({ newestVersion: "1.1", newestFileId: 101 })).toBe(true);
    expect(shows({ source: undefined })).toBe(true);
  });

  it("says the update state is unknown when the last check failed or none has run", () => {
    expect(modUpdateDetails(mod({ newestVersion: "1.0", updateCheckFailed: 1 })).unknown).toBe(
      "failed",
    );
    expect(modUpdateDetails(mod({})).unknown).toBe("unchecked");
    expect(modUpdateDetails(mod({ updateCheckedAt: 1 })).unknown).toBeUndefined();
    expect(modUpdateDetails(mod({ newestVersion: "1.0" })).unknown).toBeUndefined();
    // a known update says so instead
    expect(
      modUpdateDetails(mod({ newestVersion: "1.1", newestFileId: 101, updateCheckFailed: 1 }))
        .unknown,
    ).toBeUndefined();
    // and a mod from elsewhere isn't checked on Nexus Mods
    expect(modUpdateDetails(mod({ source: "other" })).unknown).toBeUndefined();
  });

  it("shows an unknown state, and that it's being checked while a check runs", () => {
    updating.now = false;
    const { rerender } = render(<ModUpdate mod={mod({ updateCheckFailed: 1 })} />);
    expect(screen.getByTestId("mod-update-unknown")).toHaveAccessibleName(
      "modsTable::update::unknown::failed::title",
    );

    updating.now = true;
    rerender(<ModUpdate mod={mod({ updateCheckFailed: 2 })} />);
    expect(screen.getByTestId("mod-update-unknown")).toHaveAccessibleName(
      "modsTable::update::unknown::checking::title",
    );
    updating.now = false;
  });

  it("says nothing while the mod is up to date", () => {
    const { container } = render(<ModUpdate mod={mod({ newestVersion: "1.0" })} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("updates the mod from its button, and shows it while that runs", async () => {
    const outdated = mod({ newestVersion: "1.1", newestFileId: 101 });
    const { rerender } = render(<ModUpdate mod={outdated} />);

    await userEvent.click(screen.getByTestId("mod-update-button"));
    expect(updateMod).toHaveBeenCalledWith(api, outdated, "stardewvalley");

    updating.now = true;
    rerender(<ModUpdate mod={{ ...outdated }} />);
    await userEvent.click(screen.getByTestId("mod-update-button"));
    expect(updateMod).toHaveBeenCalledTimes(1);
    updating.now = false;
  });

  it("groups only what it offers an update for, not a bugged version without one", () => {
    expect(modUpdateDetails(mod({ newestVersion: "1.1", newestFileId: 101 })).hasUpdate).toBe(true);
    expect(modUpdateDetails(mod({ newestVersion: "1.1", newestFileId: "unknown" })).hasUpdate).toBe(
      true,
    );
    expect(modUpdateDetails(mod({ newestVersion: "1.0", bugMessage: "Broken" })).hasUpdate).toBe(
      false,
    );
  });

  it("opens the mod's page to pick the file when the newest can't be told", async () => {
    render(<ModUpdate mod={mod({ newestVersion: "1.1", newestFileId: "unknown" })} />);

    await userEvent.click(screen.getByTestId("mod-update-choose-file"));

    expect(api.events.emit).toHaveBeenCalledWith("open-mod-page", "stardewvalley", 12, "nexus");
  });

  it("opens the newest version's changelog while there's an update", async () => {
    render(
      <ModUpdate
        mod={mod({
          newestVersion: "1.1",
          newestFileId: 101,
          newestChangelog: { format: "html", content: "<p>Fixed <b>things</b></p>" },
        })}
      />,
    );

    await userEvent.click(screen.getByTestId("changelog-button"));

    expect(screen.getByText("things").tagName).toBe("B");
  });

  it("shows a plain-text changelog as it's written, not as markdown", async () => {
    render(
      <ModUpdate
        mod={mod({
          newestVersion: "1.1",
          newestFileId: 101,
          newestChangelog: { format: "text", content: "# Fixed *things*\nAdded more" },
        })}
      />,
    );

    await userEvent.click(screen.getByTestId("changelog-button"));

    expect(screen.getByText(/# Fixed \*things\*\s+Added more/)).toHaveClass("whitespace-pre-line");
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("leaves out a changelog left behind once the mod is up to date", () => {
    render(
      <ModUpdate
        mod={mod({ newestVersion: "1.0", newestChangelog: { format: "text", content: "Old" } })}
      />,
    );

    expect(screen.queryByTestId("changelog-button")).toBeNull();
  });

  it("warns that a mod with no source can't be checked", () => {
    render(<ModUpdate mod={mod({ source: undefined })} />);

    expect(screen.getByTestId("mod-update-source-unknown")).toHaveAttribute("aria-description");
  });

  it("warns without a button, as there's nothing to do", () => {
    render(<ModUpdate mod={mod({ source: undefined })} />);

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("warns that a Nexus Mods mod without its file id can't be identified", () => {
    render(<ModUpdate mod={mod({ fileId: undefined })} />);

    expect(screen.getByTestId("mod-update-not-identified")).toBeInTheDocument();
    expect(screen.queryByTestId("mod-update-source-unknown")).toBeNull();
  });
});
