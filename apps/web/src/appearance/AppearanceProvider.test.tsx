import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider, defaultAppearance } from "./AppearanceProvider";
import { BRAND_INK, bundledFonts, bundledThemes } from "@nido/ui";
import { useAppearanceMode } from "./appearance-mode";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A system whose light or dark mode the test sets, telling listeners when it changes. */
function stubSystem(mode: "light" | "dark") {
  const listeners = new Set<() => void>();
  const query = {
    get matches() {
      return mode === "dark";
    },
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal("matchMedia", (text: string) => {
    if (text !== "(prefers-color-scheme: dark)") throw new Error(`Unexpected query ${text}`);
    return query;
  });
  return {
    listeners,
    change(next: "light" | "dark") {
      mode = next;
      for (const listener of listeners) listener();
    },
  };
}

function Mode() {
  return <p>{useAppearanceMode()}</p>;
}

describe("Nido built-in appearance", () => {
  it("starts with the approved default theme and independent font slots", () => {
    expect(defaultAppearance).toEqual({
      theme: "nido-light",
      surfaceStyle: "glass",
      glassTransparency: 15,
      styleTemplate: "luma",
      size: "normal",
      interfaceIconSize: "large",
      fileIconSize: "medium",
      uiFont: "manrope",
      contentFont: "manrope",
      editorFont: "ibm-plex-mono",
    });
    expect(bundledThemes["nido-dark"].editor.canvas).toBe(BRAND_INK);
    expect(bundledFonts["source-sans-3"].category).toBe("sans");
    expect(bundledFonts["jetbrains-mono"].category).toBe("mono");
  });

  it("switches the whole application between bundled light and dark modes", () => {
    // index.html's, which colors an installed app's title bar.
    const themeColor = document.createElement("meta");
    themeColor.name = "theme-color";
    themeColor.content = "#F6F6F6";
    document.head.append(themeColor);
    const { rerender, unmount } = render(
      <AppearanceProvider theme="nido-dark">
        <div>Workspace</div>
      </AppearanceProvider>,
    );
    expect(document.documentElement).toHaveClass("dark");
    expect(themeColor.content).toBe("#1A1A1A");

    rerender(
      <AppearanceProvider theme="nido-light">
        <div>Workspace</div>
      </AppearanceProvider>,
    );
    expect(document.documentElement).not.toHaveClass("dark");
    expect(themeColor.content).toBe("#F6F6F6");
    unmount();
    expect(document.documentElement).not.toHaveClass("dark");
    themeColor.remove();
  });

  it("marks the page with the chosen Surface style for floating surfaces", () => {
    const { rerender, unmount } = render(
      <AppearanceProvider>
        <div>Workspace</div>
      </AppearanceProvider>,
    );
    expect(document.documentElement).toHaveAttribute("data-surface", "glass");

    rerender(
      <AppearanceProvider surfaceStyle="inverted-glass">
        <div>Workspace</div>
      </AppearanceProvider>,
    );
    expect(document.documentElement).toHaveAttribute("data-surface", "inverted-glass");
    unmount();
    expect(document.documentElement).not.toHaveAttribute("data-surface");
  });

  it("tells the page how see-through glass is", () => {
    const { rerender, unmount } = render(
      <AppearanceProvider>
        <div>Workspace</div>
      </AppearanceProvider>,
    );
    const percent = () => document.documentElement.style.getPropertyValue("--glass-transparency");
    expect(percent()).toBe("15%");

    rerender(
      <AppearanceProvider glassTransparency={30}>
        <div>Workspace</div>
      </AppearanceProvider>,
    );
    expect(percent()).toBe("30%");
    unmount();
    expect(percent()).toBe("");
  });

  it("draws the page in the chosen Style template, and in Luma without one", () => {
    const { rerender, unmount } = render(
      <AppearanceProvider>
        <div>Workspace</div>
      </AppearanceProvider>,
    );
    expect(document.documentElement).not.toHaveAttribute("data-style-template");

    rerender(
      <AppearanceProvider styleTemplate="rhea">
        <div>Workspace</div>
      </AppearanceProvider>,
    );
    expect(document.documentElement).toHaveAttribute("data-style-template", "rhea");
    unmount();
    expect(document.documentElement).not.toHaveAttribute("data-style-template");
  });

  it("draws the page at the chosen Size, and at Normal without one", () => {
    const { rerender, unmount } = render(
      <AppearanceProvider>
        <div>Workspace</div>
      </AppearanceProvider>,
    );
    expect(document.documentElement).not.toHaveAttribute("data-size");

    rerender(
      <AppearanceProvider size="large">
        <div>Workspace</div>
      </AppearanceProvider>,
    );
    expect(document.documentElement).toHaveAttribute("data-size", "large");
    unmount();
    expect(document.documentElement).not.toHaveAttribute("data-size");
  });

  it("applies the default icon sizes, updates both choices, and removes both attributes on unmount", () => {
    const { rerender, unmount } = render(
      <AppearanceProvider>
        <div>Workspace</div>
      </AppearanceProvider>,
    );
    const root = document.documentElement;
    expect(root).toHaveAttribute("data-interface-icon-size", "large");
    expect(root).toHaveAttribute("data-file-icon-size", "medium");

    rerender(
      <AppearanceProvider interfaceIconSize="small" fileIconSize="large">
        <div>Workspace</div>
      </AppearanceProvider>,
    );
    expect(root).toHaveAttribute("data-interface-icon-size", "small");
    expect(root).toHaveAttribute("data-file-icon-size", "large");
    unmount();
    expect(root).not.toHaveAttribute("data-interface-icon-size");
    expect(root).not.toHaveAttribute("data-file-icon-size");
  });

  it("follows the system's mode with System, and changes when the system does", () => {
    const system = stubSystem("dark");
    const { rerender, unmount } = render(
      <AppearanceProvider theme="system">
        <Mode />
      </AppearanceProvider>,
    );
    expect(document.documentElement).toHaveClass("dark");
    expect(screen.getByText("dark")).toBeInTheDocument();

    act(() => system.change("light"));
    expect(document.documentElement).not.toHaveClass("dark");
    expect(screen.getByText("light")).toBeInTheDocument();

    act(() => system.change("dark"));
    expect(document.documentElement).toHaveClass("dark");

    // A chosen theme ignores the system.
    rerender(
      <AppearanceProvider theme="nido-light">
        <Mode />
      </AppearanceProvider>,
    );
    expect(document.documentElement).not.toHaveClass("dark");
    expect(screen.getByText("light")).toBeInTheDocument();
    unmount();
    expect(system.listeners.size).toBe(0);
  });
});
