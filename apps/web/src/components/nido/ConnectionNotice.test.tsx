import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { apiConnection } from "@/api/api-connection";
import { createNidoQueryClient } from "@/api/query-client";
import { ConnectionNotice } from "./ConnectionNotice";
import { ConnectionNoticeSlot } from "./connection-notice-slot";

describe("ConnectionNotice", () => {
  it("goes and loads the queries on screen again once the API answers", async () => {
    let loads = 0;
    function OnScreen() {
      useQuery({ queryKey: ["on-screen"], queryFn: async () => ++loads });
      return null;
    }
    act(() => apiConnection.report("unreachable"));
    render(
      <QueryClientProvider client={createNidoQueryClient()}>
        <OnScreen />
        <ConnectionNotice />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(loads).toBe(1));
    expect(screen.getByRole("status")).toHaveTextContent("Unable to connect to the server.");

    act(() => apiConnection.report("live"));
    await waitFor(() => expect(loads).toBe(2));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("stays hidden after Close until the connection returns and drops again", () => {
    act(() => apiConnection.report("unreachable"));
    render(
      <QueryClientProvider client={createNidoQueryClient()}>
        <ConnectionNotice />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    act(() => apiConnection.report("live"));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    act(() => apiConnection.report("unreachable"));
    expect(screen.getByRole("status").textContent).toBe("Unable to connect to the server.");
  });

  it("appears above the message box and stays hidden after Close when the box disappears", () => {
    act(() => apiConnection.report("unreachable"));
    const client = createNidoQueryClient();
    const page = (box: boolean) => (
      <QueryClientProvider client={client}>
        <main>{box ? <ConnectionNoticeSlot /> : null}</main>
        <ConnectionNotice />
      </QueryClientProvider>
    );
    const { rerender } = render(page(true));
    const main = screen.getByRole("main");
    expect(main).toContainElement(screen.getByRole("status"));
    // Closing the notice above the box keeps it hidden on the next page.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    rerender(page(false));
    expect(main).toBeEmptyDOMElement();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it.each(["Close", "a new connection"])(
    "moves focus from Close to the message box when %s hides the notice",
    (how) => {
      act(() => apiConnection.report("unreachable"));
      render(
        <QueryClientProvider client={createNidoQueryClient()}>
          <ConnectionNoticeSlot />
          <div>
            <textarea aria-label="Message" />
          </div>
          <ConnectionNotice />
        </QueryClientProvider>,
      );
      const close = screen.getByRole("button", { name: "Close" });
      act(() => close.focus());
      if (how === "Close") fireEvent.click(close);
      else act(() => apiConnection.report("live"));
      expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
    },
  );

  it("returns focus to the previous control if there is no message box", () => {
    act(() => apiConnection.report("unreachable"));
    render(
      <QueryClientProvider client={createNidoQueryClient()}>
        <button type="button">Before</button>
        <ConnectionNotice />
      </QueryClientProvider>,
    );
    const before = screen.getByRole("button", { name: "Before" });
    act(() => before.focus());
    const close = screen.getByRole("button", { name: "Close" });
    act(() => close.focus());
    fireEvent.click(close);
    expect(before).toHaveFocus();
  });
});
