import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InlineCodeText } from "./InlineCodeText";

describe("InlineCodeText", () => {
  it("shows backticked commands as code and keeps the text plain", () => {
    const { container } = render(
      <p>
        <InlineCodeText message="Run `nido settings list` to see the settings, or `nido settings schema`." />
      </p>,
    );
    const commands = [...container.querySelectorAll("code.nido-inline-code")];
    expect(commands.map((code) => code.textContent)).toEqual([
      "nido settings list",
      "nido settings schema",
    ]);
    expect(container.textContent).toBe(
      "Run nido settings list to see the settings, or nido settings schema.",
    );
  });

  it("leaves a message without commands as it is", () => {
    const { container } = render(<InlineCodeText message="Unable to connect to the server." />);
    expect(container.querySelector("code")).toBeNull();
    expect(container.textContent).toBe("Unable to connect to the server.");
  });
});
