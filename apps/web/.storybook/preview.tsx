import { SURFACE_STYLE_VALUES } from "@nido/core/setting-choices";
import type { Preview } from "@storybook/react-vite";
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { createNidoQueryClient } from "@/api/query-client";
import { AppearanceProvider } from "@/appearance/AppearanceProvider";
import { TooltipProvider, isMonoFontId, isSansFontId } from "@nido/ui";
import {
  defaultSize,
  defaultStyleTemplate,
  isSize,
  isStyleTemplate,
} from "@nido/ui/style-templates";
import { DataSourceProvider } from "@/api/data-source";
import { resetKeptReplies } from "@nido/chats/screens";
import { resetKeptChats } from "@/components/chats/kept-chats";
import { ChosenIconsProvider } from "@/components/icons/ChosenIconsProvider";
import { defaultIconProviders, IconProvidersProvider } from "@/components/nido/IconProviders";
import { isDemoState } from "@/demo/demo-states";
import { showDemoState, startDemoWorker } from "@/demo/demo-worker";
import "../src/index.css";
import "./preview.css";
import { StoryGate } from "./story-gate";
import { StoryRouter } from "./story-router";
import "./story-waits";

function StoryEnvironment({ motion, children }: { motion: string; children: ReactNode }) {
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.storyMotion = motion;

    return () => {
      delete root.dataset.storyMotion;
    };
  }, [motion]);

  return <div className="bg-background text-foreground min-h-full">{children}</div>;
}

/** A query client of the story's own, so no answer carries over from another story. */
function StoryQueries({ children }: { children: ReactNode }) {
  const [client] = useState(() => {
    const created = createNidoQueryClient();
    // A story shows a failure at once instead of after the retries.
    created.setDefaultOptions({
      queries: { ...created.getDefaultOptions().queries, retry: false },
    });
    return created;
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const preview: Preview = {
  globalTypes: {
    theme: {
      description: "Nido color theme",
      toolbar: {
        icon: "circlehollow",
        items: [
          { value: "light", title: "Light" },
          { value: "dark", title: "Dark" },
        ],
        dynamicTitle: true,
      },
    },
    surface: {
      description: "Surface style of floating controls",
      toolbar: {
        icon: "contrast",
        items: [
          { value: "glass", title: "Glass (default)" },
          { value: "inverted-glass", title: "Inverted glass" },
          { value: "solid", title: "Solid" },
        ],
        dynamicTitle: true,
      },
    },
    styleTemplate: {
      description: "Style template: the corners and sizes of Nido's interface",
      toolbar: {
        title: "Style",
        icon: "component",
        items: [
          { value: "luma", title: "Luma (default)" },
          { value: "rhea", title: "Rhea" },
          { value: "vega", title: "Vega" },
          { value: "nova", title: "Nova" },
          { value: "maia", title: "Maia" },
          { value: "mira", title: "Mira" },
          { value: "lyra", title: "Lyra" },
        ],
        dynamicTitle: true,
      },
    },
    size: {
      description: "Size: how much room buttons, fields, menus and rows take",
      toolbar: {
        title: "Size",
        icon: "ruler",
        items: [
          { value: "small", title: "Small" },
          { value: "normal", title: "Normal (default)" },
          { value: "large", title: "Large" },
        ],
        dynamicTitle: true,
      },
    },
    motion: {
      description: "Motion preference",
      toolbar: {
        icon: "accessibility",
        items: [
          { value: "normal", title: "Normal motion" },
          { value: "reduced", title: "Reduced motion" },
        ],
        dynamicTitle: true,
      },
    },
    uiFont: {
      description: "Bundled UI font",
      toolbar: {
        icon: "paragraph",
        items: [
          { value: "manrope", title: "Manrope (default)" },
          { value: "inter", title: "Inter" },
          { value: "geist", title: "Geist" },
          { value: "source-sans-3", title: "Source Sans 3" },
        ],
        dynamicTitle: true,
      },
    },
    contentFont: {
      description: "Bundled Page/Markdown font",
      toolbar: {
        icon: "document",
        items: [
          { value: "manrope", title: "Manrope (default)" },
          { value: "inter", title: "Inter" },
          { value: "geist", title: "Geist" },
          { value: "source-sans-3", title: "Source Sans 3" },
        ],
        dynamicTitle: true,
      },
    },
    editorFont: {
      description: "Bundled editor font",
      toolbar: {
        icon: "code",
        items: [
          { value: "ibm-plex-mono", title: "IBM Plex Mono (default)" },
          { value: "jetbrains-mono", title: "JetBrains Mono" },
          { value: "geist-mono", title: "Geist Mono" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    theme: "light",
    surface: "glass",
    styleTemplate: "luma",
    size: "normal",
    motion: "normal",
    uiFont: "manrope",
    contentFont: "manrope",
    editorFont: "ibm-plex-mono",
  },
  // Stories get the demo answers through the demo worker (`src/demo/demo-worker.ts`);
  // `parameters.demoState` ("slow", "error" or "offline") shows that state instead, and
  // `parameters.demoHandlers` (Mock Service Worker handlers) answer before either.
  loaders: [
    async ({ parameters }) => {
      await startDemoWorker();
      const state: unknown = parameters.demoState;
      if (state !== undefined && !isDemoState(state)) {
        throw new Error(`Unknown demoState "${String(state)}".`);
      }
      showDemoState(state, parameters.demoHandlers);
    },
  ],
  // Stories share a page, so one story can show a finished chat from an earlier story.
  beforeEach: () => {
    resetKeptChats();
    resetKeptReplies();
  },
  decorators: [
    (Story, context) => (
      <StoryGate>
        <StoryEnvironment motion={context.globals.motion}>
          <AppearanceProvider
            theme={context.globals.theme === "dark" ? "nido-dark" : "nido-light"}
            styleTemplate={
              isStyleTemplate(context.globals.styleTemplate)
                ? context.globals.styleTemplate
                : defaultStyleTemplate
            }
            size={isSize(context.globals.size) ? context.globals.size : defaultSize}
            surfaceStyle={
              SURFACE_STYLE_VALUES.find((style) => style === context.globals.surface) ?? "glass"
            }
            uiFont={isSansFontId(context.globals.uiFont) ? context.globals.uiFont : "manrope"}
            contentFont={
              isSansFontId(context.globals.contentFont) ? context.globals.contentFont : "manrope"
            }
            editorFont={
              isMonoFontId(context.globals.editorFont)
                ? context.globals.editorFont
                : "ibm-plex-mono"
            }
          >
            <IconProvidersProvider providers={defaultIconProviders}>
              <ChosenIconsProvider>
                <TooltipProvider
                  delayDuration={450}
                  skipDelayDuration={120}
                  disableHoverableContent
                >
                  <StoryQueries>
                    {/* As on /demo, nothing follows a Nest's changes or runs an HTML file. */}
                    <DataSourceProvider liveChanges={false} sealedHtml={false} moves={false}>
                      {/* `parameters.address` is where the story's router starts, after `parameters.previous`. */}
                      <StoryRouter
                        address={String(context.parameters.address ?? "/")}
                        previous={
                          typeof context.parameters.previous === "string"
                            ? context.parameters.previous
                            : undefined
                        }
                      >
                        <Story />
                      </StoryRouter>
                    </DataSourceProvider>
                  </StoryQueries>
                </TooltipProvider>
              </ChosenIconsProvider>
            </IconProvidersProvider>
          </AppearanceProvider>
        </StoryEnvironment>
      </StoryGate>
    ),
  ],
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
    a11y: {
      test: "todo",
      config: {
        rules: [
          // Base UI's focus guards, on either side of an open popup, are hidden from screen readers
          // and take focus only to pass it on: that's how Tab stays in order around the popup.
          {
            id: "aria-hidden-focus",
            selector: '[aria-hidden="true"]:not([data-base-ui-focus-guard])',
          },
        ],
      },
    },
    viewport: {
      options: {
        desktop: {
          name: "Desktop",
          styles: { width: "1440px", height: "900px" },
        },
        laptop: {
          name: "Laptop",
          styles: { width: "1280px", height: "800px" },
        },
        tablet: {
          name: "Tablet",
          styles: { width: "834px", height: "1112px" },
        },
        phone: {
          name: "Phone",
          styles: { width: "390px", height: "844px" },
        },
      },
    },
  },
};

export default preview;
