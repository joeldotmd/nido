import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FolderPath } from "./FolderPath";

describe("FolderPath", () => {
  it("shows a folder's path as code", () => {
    const { container } = render(<FolderPath path="resources/samples" nestName="Personal" />);
    expect(container.querySelector("code.nido-inline-code")?.textContent).toBe("resources/samples");
  });

  it("names the Nest top as plain text", () => {
    const { container } = render(<FolderPath path="." nestName="Personal" />);
    expect(container.querySelector("code")).toBeNull();
    expect(container.textContent).toBe("Personal");
  });
});
