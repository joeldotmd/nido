import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { MessageLines } from "./MessageLines";

it("keeps an example date on one line", () => {
  const { container } = render(
    <MessageLines
      message={"Invalid date range.\nEnter two dates, as in 2027-01-15/2027-01-20, then save."}
    />,
  );
  expect(container.textContent).toBe(
    "Invalid date range.Enter two dates, as in 2027-01-15/2027-01-20, then save.",
  );
  expect(screen.getByText("2027-01-15/2027-01-20")).toHaveClass("whitespace-nowrap");
});

it.each(["journal/2027-01-15.md", "2027-01-15 Trip/page.md"])(
  "shows the path %s as code, in one piece",
  (path) => {
    const { container } = render(<MessageLines message={`\`${path}\` is in use.`} />);
    expect(container.textContent).toBe(`${path} is in use.`);
    expect(screen.getByText(path).tagName).toBe("CODE");
    expect(container.querySelector(".whitespace-nowrap")).toBeNull();
  },
);

it("keeps only the date whole in a long page name", () => {
  const name = "2027-01-15-standup-notes-with-the-design-team";
  const { container } = render(<MessageLines message={`Change not saved.\nPage: “${name}”`} />);
  expect(container.textContent).toBe(`Change not saved.Page: “${name}”`);
  expect(screen.getByText("2027-01-15")).toHaveClass("whitespace-nowrap");
});

it("shows a command in backticks as code, with its hyphens", () => {
  render(<MessageLines message={"Not found.\nRun `nido create`."} />);
  expect(screen.getByText("nido create").tagName).toBe("CODE");
});
