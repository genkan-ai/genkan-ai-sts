import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

const response = (value: unknown): Response =>
  new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("GenkanAI STS shell", () => {
  it("shows the Live visitor entry point and privacy boundary", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/visits" || url === "/api/resident/visits")
          return response({ visits: [] });
        if (url === "/api/resident/settings") {
          return response({
            settings: { deliveryPolicy: "notify_only", updatedAt: "2026-07-22T00:00:00Z" },
          });
        }
        if (url === "/api/resident/profile") {
          return response({
            profile: { householdName: "", residentNames: [], updatedAt: "2026-07-22T00:00:00Z" },
          });
        }
        throw new Error(`Unexpected request: ${url}`);
      }),
    );
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "来訪者テスト" }));

    expect(screen.getByRole("button", { name: "呼び出す" })).toBeInTheDocument();
    expect(screen.getByText(/音声は保存されません/)).toBeInTheDocument();
    expect(screen.getByText(/Gemini Liveが自然な音声/)).toBeInTheDocument();
  });
});
