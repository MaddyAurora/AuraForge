import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import type * as ReactReduxTypes from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IGameStored } from "../types/IGameStored";

const { cardActions, emit, state } = vi.hoisted(() => ({
  cardActions: {
    primary: undefined as { label: string; onClick: () => void } | undefined,
    onMenuAction: undefined as ((action: string) => void) | undefined,
  },
  emit: vi.fn<(...args: unknown[]) => void>(),
  state: {
    current: {
      persistent: {
        profiles: {} as Record<
          string,
          { gameId: string; modState?: Record<string, { enabled: boolean }> }
        >,
        mods: {} as Record<string, Record<string, object>>,
      },
      settings: {
        gameMode: { discovered: {} },
        profiles: {
          activeProfileId: undefined as string | undefined,
          lastActiveProfile: {} as Record<string, string>,
        },
      },
    },
  },
}));

// Fills in what a string names, so the counts an added game shows can be checked.
vi.mock("react-i18next", async (importOriginal) => {
  const t = (
    key: string,
    options?: { replace?: Record<string, string | number> } & Record<string, unknown>,
  ) =>
    key.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) => {
      const value = options?.replace?.[name] ?? options?.[name];
      return typeof value === "string" || typeof value === "number" ? String(value) : match;
    });
  return {
    ...(await importOriginal<object>()),
    useTranslation: () => Object.assign([t, undefined, true], { t, i18n: { language: "en" } }),
  };
});

vi.mock("@/contexts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMainContext: () => ({ api: { events: { emit }, getState: () => state.current } }),
}));

vi.mock("react-redux", async () => {
  const actual = await vi.importActual<typeof ReactReduxTypes>("react-redux");

  return {
    ...actual,
    useSelector: (selector: (input: unknown) => unknown) => selector(state.current),
  };
});

// Hands the card whatever lead action the test set, and keeps the menu callback the card
// passed so a test can play a menu row being run.
vi.mock("../hooks/use_game_card_actions/useGameCardActions.hook", () => ({
  useGameCardActions: (...args: unknown[]) => {
    cardActions.onMenuAction = args[4] as (action: string) => void;
    return { menu: [], primary: cardActions.primary };
  },
}));

vi.mock("@/extensions/analytics/mixpanel/numericGameId", () => ({
  numericNexusGameId: () => 1704,
}));

// The art resolves through the Nexus games list, which this file has no need of.
vi.mock("../util/gameArtURL", () => ({ gameArtURL: () => undefined }));

// How each store reads on the pill is GameTile's to test; this file checks which store
// the card hands the tile.
vi.mock("@/ui/components/game_tile/GameTile", () => ({
  GameTile: ({
    details,
    primaryAction,
    store,
  }: {
    details?: React.ReactNode;
    primaryAction?: React.ReactNode;
    store?: string;
  }) => (
    <div data-store={store} data-testid="game-tile">
      <span data-testid="game-tile-details">{details}</span>
      {primaryAction}
    </div>
  ),
}));

import { GameCard } from "./GameCard";

const skyrim: IGameStored = {
  id: "skyrimse",
  name: "Skyrim Special Edition",
  executable: undefined,
  extensionPath: undefined,
  requiredFiles: [],
};

describe("GameCard", () => {
  describe("an added game's details", () => {
    it("says how many mods it has and how many its profile enables", () => {
      state.current.persistent.mods = {
        skyrimse: { a: {}, b: {}, c: {}, pack: { type: "collection" } },
      };
      state.current.persistent.profiles = {
        p1: {
          gameId: "skyrimse",
          modState: { a: { enabled: true }, b: { enabled: false }, pack: { enabled: true } },
        },
      };
      state.current.settings.profiles.lastActiveProfile = { skyrimse: "p1" };
      render(<GameCard game={skyrim} section="added" />);

      expect(screen.getByTestId("game-tile-details")).toHaveTextContent("3 mods · 1 enabled");
    });

    it("says it has no mods yet, and is active, when it's the active game", () => {
      state.current.persistent.mods = {};
      state.current.persistent.profiles = { p1: { gameId: "skyrimse" } };
      state.current.settings.profiles.activeProfileId = "p1";
      render(<GameCard game={skyrim} section="added" />);

      expect(screen.getByTestId("game-tile-details")).toHaveTextContent("No mods yetActive now");
    });

    it("gives a game that isn't added none", () => {
      render(<GameCard game={skyrim} section="detected" />);

      expect(screen.getByTestId("game-tile-details")).toBeEmptyDOMElement();
      expect(screen.queryByText(/enabled/)).toBeNull();
    });
  });

  beforeEach(() => {
    state.current.settings.gameMode.discovered = {};
    state.current.persistent.profiles = {};
    state.current.settings.profiles.activeProfileId = undefined;
    cardActions.primary = undefined;
    emit.mockReset();
  });

  // A game whose extension isn't installed has never been through discovery.
  it("names the detected store for a game discovery hasn't found", () => {
    render(<GameCard detectedStore="steam" game={skyrim} section="detected" />);

    expect(screen.getByTestId("game-tile")).toHaveAttribute("data-store", "steam");
  });

  it("names the store discovery found over the detected one", () => {
    state.current.settings.gameMode.discovered = { skyrimse: { store: "gog" } };
    render(<GameCard detectedStore="steam" game={skyrim} section="detected" />);

    expect(screen.getByTestId("game-tile")).toHaveAttribute("data-store", "gog");
  });

  // Discovery records a path with no store when identifyStore can't place it, including a
  // path the user set by hand and left on "Other".
  it("names the detected store when discovery found the game but not its store", () => {
    state.current.settings.gameMode.discovered = { skyrimse: { path: "C:/Games/Skyrim" } };
    render(<GameCard detectedStore="steam" game={skyrim} section="detected" />);

    expect(screen.getByTestId("game-tile")).toHaveAttribute("data-store", "steam");
  });

  it("names no store when neither knows one", () => {
    render(<GameCard game={skyrim} section="detected" />);

    expect(screen.getByTestId("game-tile")).not.toHaveAttribute("data-store");
  });

  it("points an unavailable game at its folder, with why under its name, instead of opening it", async () => {
    const onLocate = vi.fn();
    render(
      <GameCard
        game={skyrim}
        layout="row"
        section="added"
        unavailable={{ reason: "Drive G: isn't connected", onLocate }}
      />,
    );

    expect(screen.getByTestId("game-list-row")).toHaveTextContent("Drive G: isn't connected");
    expect(screen.queryByRole("button", { name: "Open" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Set location" }));

    expect(onLocate).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalledWith("open-game", expect.anything());
  });

  describe("opening an added game", () => {
    const gamesOpened = () => emit.mock.calls.filter(([event]) => event === "open-game");

    // The layout owns what opening a game does, so the tile asks it and does nothing
    // more: no activating and no page of its own choosing.
    it("asks the layout to open the game, and leaves activating and the page to it", async () => {
      const onClick = vi.fn();
      cardActions.primary = { label: "Activate", onClick };
      render(<GameCard game={skyrim} section="added" />);

      await userEvent.click(screen.getByRole("button", { name: "Open" }));

      expect(gamesOpened()).toEqual([["open-game", "skyrimse"]]);
      expect(onClick).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalledWith("show-main-page", expect.anything());
    });

    // Activate is conditioned away for the game in play, which leaves it no lead action.
    it("asks the same for the game already in play", async () => {
      state.current.persistent.profiles = { p1: { gameId: "skyrimse" } };
      state.current.settings.profiles.activeProfileId = "p1";
      render(<GameCard game={skyrim} section="added" />);

      await userEvent.click(screen.getByRole("button", { name: "Open" }));

      expect(gamesOpened()).toEqual([["open-game", "skyrimse"]]);
    });

    it("doesn't open a game that is only being added", async () => {
      const onClick = vi.fn();
      cardActions.primary = { label: "Manage", onClick };
      render(<GameCard game={skyrim} section="detected" />);

      await userEvent.click(screen.getByRole("button", { name: "Add game" }));

      expect(onClick).toHaveBeenCalledOnce();
      expect(gamesOpened()).toEqual([]);
    });
  });

  describe("tracking", () => {
    const tracked = () =>
      emit.mock.calls
        .filter(([event]) => event === "analytics-track-mixpanel-event")
        .map(([, payload]) => payload);

    const leadCases = [
      ["detected", "Add game", "add_game"],
      ["supported", "Manual add", "manual_add"],
      ["added", "Open", "open"],
    ] as const;

    for (const [section, label, action] of leadCases) {
      it(`reports the ${section} tile's lead action as ${action}`, async () => {
        const onClick = vi.fn();
        cardActions.primary = { label: "Manage", onClick };
        state.current.settings.gameMode.discovered = { skyrimse: { store: "gog" } };
        render(<GameCard game={skyrim} section={section} />);

        await userEvent.click(screen.getByRole("button", { name: label }));

        // An added tile's lead is the tile's own Open, not a registered action.
        expect(onClick).toHaveBeenCalledTimes(section === "added" ? 0 : 1);
        expect(tracked()).toEqual([
          {
            eventName: "app_game_tile_action_clicked",
            properties: {
              section,
              layout: "grid",
              placement: "primary",
              action,
              game_id: 1704,
              game_store: "gog",
            },
          },
        ]);
      });
    }

    it("reports the game in play opening its mods instead", async () => {
      state.current.persistent.profiles = { p1: { gameId: "skyrimse" } };
      state.current.settings.profiles.activeProfileId = "p1";
      render(<GameCard game={skyrim} section="added" />);

      await userEvent.click(screen.getByRole("button", { name: "Open" }));

      expect(tracked()).toEqual([
        expect.objectContaining({
          properties: expect.objectContaining({ placement: "primary", action: "open_mods" }),
        }),
      ]);
    });

    it("reports a menu row with the key the menu named it by", () => {
      render(<GameCard detectedStore="steam" game={skyrim} section="detected" />);

      cardActions.onMenuAction?.("Stop Managing");

      expect(tracked()).toEqual([
        {
          eventName: "app_game_tile_action_clicked",
          properties: {
            section: "detected",
            layout: "grid",
            placement: "menu",
            action: "Stop Managing",
            game_id: 1704,
            game_store: "steam",
          },
        },
      ]);
    });

    it("sends a null game_store when nothing names the store", () => {
      render(<GameCard game={skyrim} section="supported" />);

      cardActions.onMenuAction?.("game_details");

      expect(tracked()[0]).toEqual(
        expect.objectContaining({
          properties: expect.objectContaining({ game_store: null }),
        }),
      );
    });
  });
});
