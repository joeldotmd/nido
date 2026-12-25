import { describe, expect, test } from "bun:test";
import { shadcnValues } from "./shadcn-values";
import {
  applySize,
  applyStyleTemplate,
  currentStyleTemplate,
  sizeAttribute,
  styleTemplateAttribute,
  styleTemplates,
  type StyleTemplateRoot,
} from "./templates";

/** Just the attributes of an element, which is all the helpers touch. */
function fakeRoot(): StyleTemplateRoot {
  const attributes = new Map<string, string>();
  return {
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => void attributes.set(name, value),
    removeAttribute: (name) => void attributes.delete(name),
  };
}

describe("style templates", () => {
  test("each is a style in the snapshot", () => {
    for (const template of styleTemplates) expect(shadcnValues.styles[template]).toBeDefined();
  });

  test("a page without the attribute is in Luma", () => {
    expect(currentStyleTemplate(fakeRoot())).toBe("luma");
  });

  test("an unknown template is Luma", () => {
    const root = fakeRoot();
    root.setAttribute(styleTemplateAttribute, "sera");
    expect(currentStyleTemplate(root)).toBe("luma");
  });

  test("Rhea sets the attribute, and Luma removes it", () => {
    const root = fakeRoot();
    applyStyleTemplate("rhea", root);
    expect(root.getAttribute(styleTemplateAttribute)).toBe("rhea");
    expect(currentStyleTemplate(root)).toBe("rhea");
    applyStyleTemplate("luma", root);
    expect(root.getAttribute(styleTemplateAttribute)).toBeNull();
  });

  test("Maia sets the attribute", () => {
    const root = fakeRoot();
    applyStyleTemplate("maia", root);
    expect(root.getAttribute(styleTemplateAttribute)).toBe("maia");
    expect(currentStyleTemplate(root)).toBe("maia");
  });

  test("Vega, Nova, Mira and Lyra set the attribute", () => {
    for (const template of ["vega", "nova", "mira", "lyra"] as const) {
      const root = fakeRoot();
      applyStyleTemplate(template, root);
      expect(root.getAttribute(styleTemplateAttribute)).toBe(template);
      expect(currentStyleTemplate(root)).toBe(template);
    }
  });
});

describe("sizes", () => {
  test("Small and Large set the attribute, and Normal removes it", () => {
    const root = fakeRoot();
    applySize("small", root);
    expect(root.getAttribute(sizeAttribute)).toBe("small");
    applySize("large", root);
    expect(root.getAttribute(sizeAttribute)).toBe("large");
    applySize("normal", root);
    expect(root.getAttribute(sizeAttribute)).toBeNull();
  });
});
