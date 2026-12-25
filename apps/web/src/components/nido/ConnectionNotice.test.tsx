import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { apiConnection } from "@/api/api-connection";
import { createNidoQueryClient } from "@/api/query-client";
import { ConnectionNotice } from "./ConnectionNotice";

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
});
