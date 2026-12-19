import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it } from "vitest";

import { GameListRow } from "./GameListRow";

describe("GameListRow", () => {
  it("names the game, where it was found and its one action", () => {
    render(
      <GameListRow name="Starfield" primaryAction={<button>Add game</button>} store="steam" />,
    );

    expect(screen.getByText("Starfield")).toBeInTheDocument();
    expect(screen.getByText("Found in {{store}}")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add game" })).toBeInTheDocument();
  });

  it("says who supports it in place of the store, when given", () => {
    render(<GameListRow name="Kenshi" store="gog" subtitle="Game supported by Someone" />);

    expect(screen.getByText("Game supported by Someone")).toBeInTheDocument();
    expect(screen.queryByText("Found in {{store}}")).toBeNull();
  });

  it("offers the game's options from its menu button", () => {
    render(<GameListRow menu={{ actions: [], label: "Game options" }} name="Fallout 4" />);

    expect(screen.getByRole("button", { name: "Game options" })).toBeInTheDocument();
  });
});
