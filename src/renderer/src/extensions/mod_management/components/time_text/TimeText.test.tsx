import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (text: string) => text }) }));
vi.mock("@/util/useRelativeTime", () => ({
  useRelativeTime: (time: number | undefined) => (time === undefined ? undefined : "2 days ago"),
}));
vi.mock("@/util/i18n", () => ({ getCurrentLanguage: () => "en-US" }));

import { TimeText } from "./TimeText";

describe("TimeText", () => {
  it("shows the exact date and time while pointed at", async () => {
    const time = new Date(2026, 11, 17, 15, 48).getTime();
    render(<TimeText missing="Not installed" time={time} />);

    expect(screen.getByText("2 days ago")).toBeInTheDocument();
    await userEvent.hover(screen.getByTestId("time-text"));

    const exact = new Date(time).toLocaleString("en-US", { dateStyle: "long", timeStyle: "short" });
    expect(await screen.findByRole("tooltip")).toHaveTextContent(exact);
  });

  it("shows only the placeholder, with nothing to point at, when the time isn't known", () => {
    render(<TimeText missing="Not installed" time={undefined} />);

    expect(screen.getByText("Not installed")).toBeInTheDocument();
    expect(screen.queryByTestId("time-text")).toBeNull();
  });
});
