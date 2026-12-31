import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@/appearance/AppearanceProvider";
import { ItemIcon } from "./ItemIcon";
import { IconProvidersProvider } from "./IconProviders";
import type { IconProviderSet } from "./icon-provider-types";
import { modernFileIconsFilesystemIconProvider } from "./modern-file-icons-filesystem-icon-provider";
import unknownFile from "@/assets/file-icons/unknown-file.svg";

const customIconProviders: IconProviderSet = {
  filesystem: {
    resolveFile(name) {
      return { type: "image", src: `/custom/files/${name}.svg` };
    },
    resolveFolder(name, expanded) {
      return { type: "image", src: `/custom/folders/${name}-${expanded ? "open" : "closed"}.svg` };
    },
  },
  semantic: {
    resolve(kind) {
      return { type: "image", src: `/custom/semantic/${kind}.svg` };
    },
  },
  providerBrand: {
    resolve(provider) {
      return { type: "image", src: `/custom/providers/${provider}.svg` };
    },
  },
};

describe("ItemIcon", () => {
  it("passes optional path, language and root context to filesystem providers", () => {
    const resolveFile = vi.fn(customIconProviders.filesystem.resolveFile);
    const resolveFolder = vi.fn(customIconProviders.filesystem.resolveFolder);
    const providers: IconProviderSet = {
      ...customIconProviders,
      filesystem: { resolveFile, resolveFolder },
    };
    const { rerender } = render(
      <IconProvidersProvider providers={providers}>
        <ItemIcon
          kind="file"
          name="FUNDING.yml"
          filesystemOptions={{ relativePath: ".github/FUNDING.yml", languageId: "yaml" }}
        />
      </IconProvidersProvider>,
    );
    expect(resolveFile).toHaveBeenCalledWith("FUNDING.yml", {
      relativePath: ".github/FUNDING.yml",
      languageId: "yaml",
      appearance: "light",
    });

    rerender(
      <IconProvidersProvider providers={providers}>
        <ItemIcon
          kind="container"
          name="workspace"
          expanded
          filesystemOptions={{ root: true, appearance: "light" }}
        />
      </IconProvidersProvider>,
    );
    expect(resolveFolder).toHaveBeenCalledWith("workspace", true, {
      root: true,
      appearance: "light",
    });
  });

  it("shows a Collection as its first view's layout, and a Project as a Project", () => {
    const { container } = render(
      <IconProvidersProvider providers={customIconProviders}>
        <ItemIcon kind="page" name="Tasks" layout="board" />
        <ItemIcon kind="project" name="Garden" layout="board" />
        <ItemIcon kind="page" name="Notes" />
      </IconProvidersProvider>,
    );
    expect(container.querySelectorAll("svg")).toHaveLength(1);
    expect(
      [...container.querySelectorAll("img")].map((image) => image.getAttribute("src")),
    ).toEqual(["/custom/semantic/project.svg", "/custom/semantic/page.svg"]);
  });

  it("resolves filesystem artwork for the selected Nido theme, not the OS preference", () => {
    const resolveFile = vi.fn(customIconProviders.filesystem.resolveFile);
    const providers: IconProviderSet = {
      ...customIconProviders,
      filesystem: { ...customIconProviders.filesystem, resolveFile },
    };
    render(
      <AppearanceProvider theme="nido-dark">
        <IconProvidersProvider providers={providers}>
          <ItemIcon kind="file" name="main.ada" />
          <ItemIcon kind="file" name="main.ada" filesystemOptions={{ appearance: "light" }} />
        </IconProvidersProvider>
      </AppearanceProvider>,
    );
    expect(resolveFile).toHaveBeenNthCalledWith(1, "main.ada", { appearance: "dark" });
    expect(resolveFile).toHaveBeenNthCalledWith(2, "main.ada", { appearance: "light" });
  });

  it("keeps the logical box size and draws bleed and fixed-size artwork around it", () => {
    const framed: IconProviderSet = {
      ...customIconProviders,
      filesystem: {
        resolveFile: (name) => ({
          type: "image",
          src: `/${name}.svg`,
          bleed: 1 / 3,
          ...(name === "stencil" ? { fixedSize: 24 } : {}),
        }),
        resolveFolder: () => null,
      },
    };
    const { container } = render(
      <IconProvidersProvider providers={framed}>
        <ItemIcon kind="file" name="app" size={18} />
        <ItemIcon kind="file" name="stencil" size={18} />
        <ItemIcon kind="file" name="inline" />
      </IconProvidersProvider>,
    );
    const [regular, fixed, inline] = [...container.querySelectorAll("span[aria-hidden]")];
    const style = (element: Element | undefined, selector?: string) => {
      const target = selector ? element?.querySelector(selector) : element;
      if (!(target instanceof HTMLElement)) throw new Error(`No element for ${selector ?? "icon"}`);
      return target.style;
    };

    expect(style(regular)).toMatchObject({ width: "18px", height: "18px" });
    expect(style(regular, "img")).toMatchObject({
      width: "30px",
      height: "30px",
      left: "-6px",
      top: "-6px",
    });
    expect(style(fixed)).toMatchObject({ width: "18px", height: "18px" });
    expect(style(fixed, "img")).toMatchObject({ width: "40px", left: "-8px", top: "-8px" });
    expect(style(inline)).toMatchObject({
      width: "var(--file-icon-size)",
      height: "var(--file-icon-size)",
    });
    expect(style(inline, "img").width).toContain("calc(var(--file-icon-size)");
    expect(container.querySelector("img")).toHaveClass("max-w-none", "pointer-events-none");
  });

  it("uses bundled Modern File Icons artwork with light variants and generic fallbacks", () => {
    // Unknown types, including new files, use the default icon without a question mark. Plain text
    // keeps its own icon.
    const providers: IconProviderSet = {
      ...customIconProviders,
      filesystem: modernFileIconsFilesystemIconProvider,
    };
    const sources = (theme: "nido-light" | "nido-dark") => {
      const { container, unmount } = render(
        <AppearanceProvider theme={theme}>
          <IconProvidersProvider providers={providers}>
            <ItemIcon kind="file" name="main.ada" />
            <ItemIcon kind="file" name="unrecognized.fileextension" />
            <ItemIcon kind="file" />
            <ItemIcon kind="file" name="notes.txt" />
            <ItemIcon kind="container" name="src" expanded />
            <ItemIcon kind="container" name="unrecognized" />
          </IconProvidersProvider>
        </AppearanceProvider>,
      );
      const result = [...container.querySelectorAll("img")].map((img) => img.getAttribute("src"));
      unmount();
      return result;
    };
    const base = "/icon-themes/modern-file-icons/0.2.0/";
    expect(sources("nido-light")).toEqual([
      `${base}ada_light.svg`,
      unknownFile,
      unknownFile,
      `${base}document.svg`,
      `${base}folder-src-open.svg`,
      `${base}folder.svg`,
    ]);
    expect(sources("nido-dark").slice(0, 3)).toEqual([`${base}ada.svg`, unknownFile, unknownFile]);
  });

  // Workspace data does not yet provide these fields (see `.agents/rules/components.md`);
  // this guards the ItemIcon -> provider path for the components that will pass them.
  it("applies qualified paths, root folders and language IDs from filesystem context", () => {
    const providers: IconProviderSet = {
      ...customIconProviders,
      filesystem: modernFileIconsFilesystemIconProvider,
    };
    const { container } = render(
      <IconProvidersProvider providers={providers}>
        <ItemIcon
          kind="file"
          name="babel-plugin-macrosrc.json"
          filesystemOptions={{ relativePath: "app/.config/babel-plugin-macrosrc.json" }}
        />
        <ItemIcon kind="file" name="babel-plugin-macrosrc.json" />
        <ItemIcon
          kind="container"
          name="workflows"
          expanded
          filesystemOptions={{ relativePath: "repo/.github/workflows" }}
        />
        <ItemIcon kind="container" name="workflows" expanded />
        <ItemIcon kind="container" name="workspace" filesystemOptions={{ root: true }} />
        <ItemIcon kind="container" name="workspace" expanded filesystemOptions={{ root: true }} />
        <ItemIcon kind="file" name="Makefile.unknown" filesystemOptions={{ languageId: "c" }} />
        <ItemIcon kind="file" name="Makefile.unknown" />
      </IconProvidersProvider>,
    );
    const icons = [...container.querySelectorAll("img")].map((img) => {
      const src = img.getAttribute("src");
      return src === unknownFile ? "unknown-file" : src?.split("/").at(-1);
    });
    expect(icons).toEqual([
      "babel.svg",
      "json.svg",
      "folder-gh-workflows-open.svg",
      "folder-open.svg",
      "folder-root.svg",
      "folder-root-open.svg",
      "c_light.svg",
      "unknown-file",
    ]);
  });

  it("resolves icon layers through the configured providers", () => {
    const { container, rerender } = render(
      <IconProvidersProvider providers={customIconProviders}>
        <ItemIcon kind="file" name="notes.md" />
      </IconProvidersProvider>,
    );

    expect(container.querySelector("img")).toHaveAttribute("src", "/custom/files/notes.md.svg");

    rerender(
      <IconProvidersProvider providers={customIconProviders}>
        <ItemIcon kind="container" name="src" expanded />
      </IconProvidersProvider>,
    );
    expect(container.querySelector("img")).toHaveAttribute("src", "/custom/folders/src-open.svg");

    rerender(
      <IconProvidersProvider providers={customIconProviders}>
        <ItemIcon kind="project" name="Nido" />
      </IconProvidersProvider>,
    );
    expect(container.querySelector("img")).toHaveAttribute("src", "/custom/semantic/project.svg");

    rerender(
      <IconProvidersProvider providers={customIconProviders}>
        <ItemIcon kind="file" provider="github" />
      </IconProvidersProvider>,
    );
    expect(container.querySelector("img")).toHaveAttribute("src", "/custom/providers/github.svg");
  });
});
