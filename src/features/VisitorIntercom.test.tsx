import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { VisitSession } from "../domain/visit";
import { VisitorIntercom } from "./VisitorIntercom";

const session: VisitSession = {
  id: "visit-1",
  startedAt: "2026-07-22T00:00:00.000Z",
  status: "in_conversation",
  mode: "live",
  transcript: [],
};

describe("VisitorIntercom", () => {
  it("offers full-duplex status and text fallback during a Live visit", async () => {
    const onSend = vi.fn();
    const user = userEvent.setup();
    render(
      <VisitorIntercom
        session={session}
        onStart={vi.fn()}
        onSend={onSend}
        onEnd={vi.fn()}
        livePhase="listening"
      />,
    );

    expect(screen.getByText("Gemini Live STS")).toBeInTheDocument();
    expect(screen.getByText(/割り込めます/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("テキストで入力（マイクが使えない場合）"), "配達です");
    await user.click(screen.getByRole("button", { name: "送信" }));
    expect(onSend).toHaveBeenCalledWith("配達です");
  });
});
