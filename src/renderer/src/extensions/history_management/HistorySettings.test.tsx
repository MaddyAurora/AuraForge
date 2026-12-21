import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it } from "vitest";

import { makeApiHarness } from "../../test-utils/builders";
import type { IApiHarness } from "../../test-utils/harnessTypes";
import { historyLimit } from "./historyLimit";
import HistorySettings from "./HistorySettings";
import { persistentReducer, settingsReducer } from "./reducers";
import type { IHistoryEvent } from "./types";

let harness: IApiHarness;

const change = (index: number, extra: Partial<IHistoryEvent> = {}): IHistoryEvent => ({
  id: String(index),
  type: "plugin-enabled",
  gameId: "skyrimse",
  timestamp: index,
  data: {},
  ...extra,
});

const open = (limit: number, plugins: IHistoryEvent[]) => {
  harness.setState((draft) => {
    draft.settings.history = { limit };
    draft.persistent.history = { historyStacks: { plugins } };
  });
  render(
    <Provider store={harness.api.store}>
      <HistorySettings />
    </Provider>,
  );
};
const current = () => historyLimit(harness.getState());
const expired = () =>
  harness.getState().persistent.history.historyStacks.plugins.filter((event) => event.expired);

beforeEach(() => {
  harness = makeApiHarness({}, [
    { path: ["settings", "history"], reducer: settingsReducer },
    { path: ["persistent", "history"], reducer: persistentReducer },
  ]);
});

describe("HistorySettings", () => {
  it("raises the limit without a question", async () => {
    open(20, [change(1)]);

    await userEvent.selectOptions(screen.getByRole("combobox"), "100");

    expect(current()).toBe(100);
    expect(screen.queryByTestId("history-limit-confirm")).toBeNull();
  });

  it("asks before lowering it ends changes, and cancelling keeps them", async () => {
    const changes = Array.from({ length: 23 }, (_, index) => change(index));
    changes[0].data = { recoveryId: "backup-1" };
    changes[1].reverted = true;
    open(50, changes);

    await userEvent.selectOptions(screen.getByRole("combobox"), "20");
    expect(screen.getByTestId("history-limit-confirm")).toHaveTextContent(
      "This ends undo for 2 older changes and deletes their backups.",
    );
    expect(current()).toBe(50);

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("combobox")).toHaveValue("50");
    expect(expired()).toEqual([]);

    await userEvent.selectOptions(screen.getByRole("combobox"), "20");
    await userEvent.click(screen.getByRole("button", { name: "Keep only 20" }));
    expect(current()).toBe(20);
    expect(expired()).toHaveLength(3);
  });

  it("lowers it at once when nothing is lost", async () => {
    open(100, [change(1)]);

    await userEvent.selectOptions(screen.getByRole("combobox"), "50");

    expect(current()).toBe(50);
  });

  it.each([undefined, 7, 1000])("takes %s for the default", (limit) => {
    harness.setState((draft) => {
      draft.settings.history = limit === undefined ? undefined : { limit };
    });
    expect(current()).toBe(20);
  });
});
