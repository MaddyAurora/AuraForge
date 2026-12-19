import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { IGameStored } from "../../types/IGameStored";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (text: string) => text }) }));

const grid = vi.hoisted(() => ({ props: undefined as Record<string, unknown> | undefined }));
// The rows are the grid's concern and pull in the store.
vi.mock("../GamesGrid", () => ({
  GamesGrid: (props: { games: IGameStored[] }) => {
    grid.props = props;
    return <div data-testid="games-grid">{props.games.map((game) => game.name).join(",")}</div>;
  },
}));

import { UnavailableGames } from "./UnavailableGames";

const game = (id: string): IGameStored => ({
  id,
  name: id,
  executable: undefined,
  extensionPath: undefined,
  requiredFiles: [],
});

describe("UnavailableGames", () => {
  it("shows nothing while every added game can be reached", () => {
    render(
      <UnavailableGames
        count="0"
        games={[]}
        reasons={{}}
        onBrowseGameLocation={vi.fn()}
        onRefreshGameInfo={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("unavailable-games")).toBeNull();
  });

  it("lists the games it can't reach as rows, with why and a way to set the folder", () => {
    const onBrowseGameLocation = vi.fn();
    const reasons = { cyberpunk2077: "Drive G: isn't connected" };
    render(
      <UnavailableGames
        count="1"
        games={[game("cyberpunk2077")]}
        reasons={reasons}
        onBrowseGameLocation={onBrowseGameLocation}
        onRefreshGameInfo={vi.fn()}
      />,
    );

    expect(screen.getByTestId("unavailable-games")).toHaveTextContent("Unavailable");
    expect(screen.getByTestId("games-grid")).toHaveTextContent("cyberpunk2077");
    expect(grid.props).toMatchObject({
      layout: "row",
      section: "added",
      unavailableReasons: reasons,
      onBrowseGameLocation,
    });
  });
});
