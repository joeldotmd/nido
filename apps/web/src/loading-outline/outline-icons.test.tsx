import { UiIcon } from "@nido/ui";
import type { IconRoleId } from "@nido/core/icon-roles";
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import indexHtml from "../../index.html?raw";
import { withOutlineIcons } from "../../first-paint/outline-icons-plugin";
import { OUTLINE_ICONS } from "./outline-icons";

/**
 * Strip the role, accessibility, and layout attributes so the snapshot compares only the default
 * SVG artwork.
 */
function drawing(name: string): string {
  const [role = "", active] = name.split(":");
  const { container } = render(<UiIcon icon={role as IconRoleId} active={active === "active"} />);
  const svg = container.querySelector("svg")!;
  expect(svg.getAttribute("data-ui-icon")).toBe(name);
  for (const attribute of ["data-ui-icon", "aria-hidden", "class", "style", "width", "height"])
    svg.removeAttribute(attribute);
  return svg.outerHTML;
}

it("matches the saved SVGs to the default control icons rendered by UiIcon", async () => {
  const drawings = `${OUTLINE_ICONS.map(drawing).join("\n")}\n`;
  await expect(drawings).toMatchFileSnapshot("./outline-icons.txt");
});

it("embeds one SVG per icon and rejects a missing template marker", () => {
  const page = new DOMParser().parseFromString(withOutlineIcons(indexHtml), "text/html");
  const template = page.querySelector<HTMLTemplateElement>("#loading-outline-icons")!;
  const icons = [...template.content.children];
  expect(icons).toHaveLength(OUTLINE_ICONS.length);
  expect(icons.every((icon) => icon.matches("svg[viewBox]"))).toBe(true);
  expect(() => withOutlineIcons("<html></html>")).toThrow("index.html needs");
});
