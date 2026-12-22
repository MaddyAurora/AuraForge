import { render, screen } from "@testing-library/react";
import React from "react";
import { Provider } from "react-redux";
import { createStore } from "redux";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/extensions/profile_management/selectors", () => ({ activeGameId: () => "game" }));

import { ModNameWithTag } from "./ModNameWithTag";

const store = createStore(() => ({
  persistent: {
    mods: {
      game: {
        nexus: { type: "", attributes: { source: "nexus" } },
        installing: { type: "", state: "installing" },
        manual: { type: "", attributes: { fileName: "a.zip" } },
      },
    },
    downloads: { files: { file: { modInfo: {} }, page: { modInfo: { source: "nexus" } } } },
  },
}));

const renderName = (rowId: string) =>
  render(
    <Provider store={store}>
      <ModNameWithTag rowId={rowId}>Better Roads</ModNameWithTag>
    </Provider>,
  );

describe("ModNameWithTag", () => {
  it.each(["manual", "file"])("tags %s, which isn't from Nexus Mods", (rowId) => {
    renderName(rowId);

    expect(screen.getByText("Better Roads")).toBeInTheDocument();
    expect(screen.getByTestId("mod-manual-tag")).toBeInTheDocument();
  });

  it.each(["nexus", "page", "gone", "installing"])("leaves %s as it is", (rowId) => {
    renderName(rowId);

    expect(screen.queryByTestId("mod-manual-tag")).not.toBeInTheDocument();
  });
});
