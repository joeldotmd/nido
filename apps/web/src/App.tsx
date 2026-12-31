import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { DataSourceProvider } from "@/api/data-source";
import { useHomeAnswer } from "@/api/home-query";
import { createNidoQueryClient } from "@/api/query-client";
import { refreshWhenRefused } from "@/api/title-queries";
import { AppearanceProvider } from "@/appearance/AppearanceProvider";
import { rememberedTheme, rememberTheme } from "@/appearance/remembered-theme";
import {
  rememberedStyleTemplate,
  rememberStyleTemplate,
} from "@/appearance/remembered-style-template";
import { rememberedSize, rememberSize } from "@/appearance/remembered-size";
import { TooltipProvider, isColorThemeChoice, Toaster } from "@nido/ui";
import { ConnectionNotice } from "@/components/nido/ConnectionNotice";
import { DevBuildStrip } from "@/components/nido/DevBuildStrip";
import { useChosenIconsReady } from "@/components/icons/chosen-icons";
import { ChosenIconsProvider } from "@/components/icons/ChosenIconsProvider";
import { defaultIconProviders, IconProvidersProvider } from "@/components/nido/IconProviders";
import { SettingsWindowProvider } from "@/components/settings/SettingsWindowProvider";
import { startFirstReads } from "@/routes/first-reads";
import { createNidoRouter } from "@/routes/router";
import { useSettings } from "@/settings/settings-context";
import { SettingsProvider } from "@/settings/SettingsProvider";
import { SignInGate } from "@/sign-in/SignInGate";
import "./index.css";

const DEMO_BASE = "/demo";
const isDemoPath = (pathname: string) =>
  pathname === DEMO_BASE || pathname.startsWith(`${DEMO_BASE}/`);

/** Loaded only under `/demo`, so the demo answers stay out of the real app. */
const loadAndStartDemo = () => import("@/demo/start-demo").then((demo) => demo.startDemo());

type DemoStart = "starting" | "started" | "failed";

/** Under `/demo`, whether its worker is answering yet; elsewhere always started. */
function useDemoStart(isDemo: boolean, startDemo: () => Promise<void>) {
  const [start, setStart] = useState<DemoStart>(isDemo ? "starting" : "started");
  useEffect(() => {
    if (!isDemo) return;
    startDemo().then(
      () => setStart("started"),
      () => setStart("failed"),
    );
  }, [isDemo, startDemo]);
  return start;
}

function AppContent({ isDemo, startDemo }: { isDemo: boolean; startDemo: () => Promise<void> }) {
  const settings = useSettings();
  const chosenIconsReady = useChosenIconsReady(settings);
  const demoStart = useDemoStart(isDemo, startDemo);
  const [router] = useState(() => createNidoRouter({ basepath: isDemo ? DEMO_BASE : undefined }));
  const queryClient = useQueryClient();
  // The address's reads start now, beside the settings; only the drawing waits for them. The
  // demo's worker isn't answering yet, so the demo's pages start their own.
  useEffect(() => {
    if (!isDemo) startFirstReads(queryClient, router);
  }, [isDemo, queryClient, router]);
  const home = useHomeAnswer({ enabled: !isDemo });
  const themeId = settings.snapshot?.values["appearance.theme"];
  const chosenTheme = themeId !== undefined && isColorThemeChoice(themeId) ? themeId : undefined;
  // Read once, before this visit remembers its own theme.
  const [lastTheme] = useState(rememberedTheme);
  useEffect(() => {
    if (chosenTheme) rememberTheme(chosenTheme);
  }, [chosenTheme]);
  const chosenStyleTemplate = settings.snapshot?.values["appearance.styleTemplate"];
  const [lastStyleTemplate] = useState(rememberedStyleTemplate);
  useEffect(() => {
    if (chosenStyleTemplate) rememberStyleTemplate(chosenStyleTemplate);
  }, [chosenStyleTemplate]);
  const chosenSize = settings.snapshot?.values["appearance.size"];
  const [lastSize] = useState(rememberedSize);
  useEffect(() => {
    if (chosenSize) rememberSize(chosenSize);
  }, [chosenSize]);
  // Wait briefly for the first snapshot and the drawings of chosen icons, so neither a dark theme
  // nor an icon override flashes its default first.
  if (!settings.ready || !chosenIconsReady) return null;
  // Without settings, keep the theme this browser showed last, which index.html already painted.
  const theme = chosenTheme ?? lastTheme;

  return (
    <AppearanceProvider
      theme={theme}
      surfaceStyle={settings.snapshot?.values["appearance.surfaceStyle"]}
      glassTransparency={settings.snapshot?.values["appearance.glassTransparency"]}
      // Without settings, keep the template this browser showed last, as index.html drew it.
      styleTemplate={chosenStyleTemplate ?? lastStyleTemplate}
      // And the size, as index.html drew it.
      size={chosenSize ?? lastSize}
      interfaceIconSize={settings.snapshot?.values["appearance.interfaceIconSize"]}
      fileIconSize={settings.snapshot?.values["appearance.fileIconSize"]}
    >
      <IconProvidersProvider providers={defaultIconProviders}>
        <ChosenIconsProvider>
          <TooltipProvider delayDuration={450} skipDelayDuration={120} disableHoverableContent>
            <SettingsWindowProvider>
              {/*
               * Normal paths show the Home's Nests. `/demo` shows the same pages under its own base,
               * answered by the demo worker from the demo answers, never by a real Nest, so nothing
               * shows until the worker answers. Settings are real on every path, and every path
               * shows the one connection notice and the toasts. A dev build's strip tops every page.
               */}
              {home.data?.devBuild ? <DevBuildStrip {...home.data.devBuild} /> : null}
              {demoStart === "started" ? (
                <DataSourceProvider liveChanges={!isDemo} sealedHtml={!isDemo} moves={!isDemo}>
                  <RouterProvider router={router} />
                </DataSourceProvider>
              ) : demoStart === "failed" ? (
                <p role="alert" className="text-ui-base text-muted-foreground p-10">
                  Demo failed to start.
                </p>
              ) : null}
              <ConnectionNotice />
              <Toaster position={settings.snapshot?.values["appearance.toastPosition"]} />
            </SettingsWindowProvider>
          </TooltipProvider>
        </ChosenIconsProvider>
      </IconProvidersProvider>
    </AppearanceProvider>
  );
}

/** `startDemo` starts the `/demo` worker; tests give one that needs no worker. */
export function App({ startDemo = loadAndStartDemo }: { startDemo?: () => Promise<void> }) {
  const isDemo = isDemoPath(window.location.pathname);
  const [queryClient] = useState(createNidoQueryClient);
  // Refresh the Nest's lists when the app can't verify a path.
  useEffect(() => refreshWhenRefused(queryClient), [queryClient]);
  return (
    <QueryClientProvider client={queryClient}>
      <SignInGate>
        <SettingsProvider>
          <AppContent isDemo={isDemo} startDemo={startDemo} />
        </SettingsProvider>
      </SignInGate>
    </QueryClientProvider>
  );
}

export default App;
