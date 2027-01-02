import type { AgentMode, AgentSummary, RecentChoice, ThreadHead } from "@nido/chats/contract";
import {
  agentInstalled,
  bypassingWords,
  checkFolder,
  currentMode,
  currentModel,
  startChat,
} from "@nido/chats/client";
import {
  AgentMenu,
  AgentsCard,
  FolderChip,
  MessageBox,
  ModeMenu,
  agentUnready,
} from "@nido/chats/screens";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useAgentInstallActions, useInstallProgress } from "@/api/agent-installs";
import { useFavorites } from "@/api/chat-favorites";
import {
  chatThreadsKey,
  installableAgents,
  useAgentOptions,
  useChatAgents,
  useChatThreads,
} from "@/api/chats-queries";
import { contentKeys } from "@/api/content-queries";
import { chatLink, newChatLink } from "@/routes/chat-address";
import { PHONE } from "../nido/new-item/NewItemButton";
import { NidoLogo } from "../nido/NidoLogo";
import { useMediaQuery } from "../nido/use-media-query";
import { useToastClearance } from "../nido/use-toast-clearance";
import { NEW_CHAT_TAB_KEY, useWorkspace } from "../nido/workspace-context";
import { WorkspacePage } from "../nido/WorkspacePage";
import { ConnectionNoticeSlot } from "../nido/connection-notice-slot";
import { useShortcutHint } from "../nido/keyboard-shortcuts";
import { useChatsHost } from "./screens-host";
import { useBoxFiles } from "./use-box-files";
import { useDictation } from "./use-dictation";
import { newChatDraft, useDraft } from "./use-draft";
import { useNextMode } from "./use-next-mode";

/** Keep each Nest's approved address in memory across tab switches. Reloading clears it. */
const allowedNewChats = new Map<string, string>();

/** Simulate a reload in tests. */
export const resetAllowedNewChats = () => allowedNewChats.clear();

/** How many folders the folder chip's menu offers. */
const RECENT_FOLDERS = 5;

/** The folders chats worked in, the newest chat's first, each once. */
export function recentFolders(threads: readonly ThreadHead[]): string[] {
  const newestFirst = threads.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  return [...new Set(newestFirst.map((thread) => thread.folder))].slice(0, RECENT_FOLDERS);
}

/** The agent a new chat goes to at first: the newest chat's, if it's ready, else the first ready. */
export function firstAgent(
  agents: readonly AgentSummary[],
  threads: readonly ThreadHead[],
): string | null {
  const ready = agents.filter((agent) => agentUnready(agent) === null);
  const newest = threads.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return ready.find((agent) => agent.id === newest?.next.agent)?.id ?? ready[0]?.id ?? null;
}

/**
 * Start a chat in its own tab. Use the folder open in the Explorer (`inFolder`, a Nest path)
 * or fall back to the newest chat's folder. Without a folder, Send stays disabled.
 * The tab's address keeps the folder, agent, model, effort, and mode across tab switches.
 * The first message creates the chat in this tab and its first line becomes the title.
 */
export function NewChat({
  inFolder,
  chosenFolder,
  chosenAgent,
  chosenModel,
  chosenEffort,
  chosenMode,
}: {
  inFolder: string | null;
  chosenFolder: string | null;
  chosenAgent: string | null;
  chosenModel: string | null;
  chosenEffort: string | null;
  chosenMode: string | null;
}) {
  const { nest, nestParam, showTab } = useWorkspace();
  const host = useChatsHost(nest.id);
  const router = useRouter();
  const queryClient = useQueryClient();
  const threads = useChatThreads(nest.id).data?.threads ?? [];
  const agents = installableAgents(useChatAgents().data?.agents ?? []);
  const progress = useInstallProgress();
  const installs = useAgentInstallActions();
  const phone = useMediaQuery(PHONE);
  // New chat puts the message box at the bottom only on phones.
  const [boxArea, setBoxArea] = useState<HTMLElement | null>(null);
  useToastClearance(phone ? boxArea : null, { top: false, gap: 8 });
  // The agent chosen in the card for adding agents: while one is, the card stays, to show its install.
  const [cardAgent, setCardAgent] = useState<string | null>(null);
  // A link can change either folder even when the agent and mode stay the same.
  const addressOf = (folder: string | null, next: RecentChoice | null, mode: string | null) =>
    JSON.stringify([
      nest.id,
      inFolder,
      folder,
      next?.agent ?? null,
      next?.model || null,
      next?.effort || null,
      mode,
    ]);
  const address = addressOf(
    chosenFolder,
    chosenAgent === null ? null : { agent: chosenAgent, model: chosenModel, effort: chosenEffort },
    chosenMode,
  );
  const [allowedAt, setAllowedAt] = useState(allowedNewChats.get(nest.id) ?? null);
  const allowed = allowedAt === address;
  const boxRef = useRef<HTMLTextAreaElement>(null);
  // The Explorer's folder, as the server names it; a folder that's gone leaves the next choice.
  const explorer = useQuery({
    queryKey: [...contentKeys.nest(nest.id), "chats", "folder", inFolder] as const,
    queryFn: () => checkFolder(host, { path: inFolder ?? ".", in: "nest" }),
    enabled: inFolder !== null,
    retry: false,
    staleTime: Infinity,
  });
  const recent = recentFolders(threads);
  const goTo = (
    folderPath: string | null,
    next: RecentChoice | null,
    mode: string | null,
    allow = allowed,
  ) => {
    // Carry approval to the address chosen here before the router opens it.
    if (allow && mode !== null) {
      const to = addressOf(folderPath, next, mode);
      allowedNewChats.set(nest.id, to);
      setAllowedAt(to);
    }
    void router.navigate({
      ...newChatLink(nestParam, inFolder, {
        ...(folderPath === null ? {} : { folder: folderPath }),
        ...(next === null ? {} : { agent: next.agent }),
        ...(next?.model ? { model: next.model } : {}),
        ...(next?.effort ? { effort: next.effort } : {}),
        ...(mode === null ? {} : { mode }),
      }),
      replace: true,
    });
  };
  // Until the Explorer's folder is known, there's no folder yet, so a quick Send can't go elsewhere.
  const explorerPending = inFolder !== null && explorer.isPending;
  const folder =
    chosenFolder ?? (explorerPending ? null : (explorer.data?.folder ?? recent[0] ?? null));
  const agent = chosenAgent ?? firstAgent(agents, threads);
  const favorites = useFavorites();
  const saved = favorites.favorites === "failed" ? null : favorites.favorites;
  // Favorites need model names even for agents that aren't installed.
  const optionsOf = useAgentOptions(
    agents
      .filter((each) => agentInstalled(each) || saved?.some(({ agent }) => agent === each.id))
      .map(({ id }) => id),
  );
  const options = agent === null ? null : optionsOf(agent);
  // If the saved model is no longer available, let the agent choose both defaults.
  const gone =
    chosenModel !== null &&
    options !== null &&
    currentModel(options, chosenModel)?.id !== chosenModel;
  const choice =
    agent === null
      ? null
      : { agent, model: gone ? null : chosenModel, effort: gone ? null : chosenEffort };
  // Mode IDs belong to one agent, so switching agents clears the choice.
  const choose = (next: RecentChoice) =>
    goTo(chosenFolder, next, next.agent === agent ? chosenMode : null);
  const picked = options?.modes.find(({ id }) => id === chosenMode) ?? null;
  // A risky mode in the address needs matching approval in memory.
  const ownMode = picked !== null && (!picked.risky || allowed) ? picked : null;
  const mode = options && currentMode(options, ownMode?.id ?? null);
  const chooseMode = (next: AgentMode, allow: boolean) => {
    if (choice === null) return;
    goTo(chosenFolder, choice, next.id, allow || allowed);
  };
  // Forget approval on a different address or a new chat without a mode.
  useEffect(() => {
    if (chosenMode !== null && allowedNewChats.get(nest.id) === address) return;
    allowedNewChats.delete(nest.id);
    setAllowedAt(null);
  }, [chosenMode, nest.id, address]);
  const chosen = agents.find(({ id }) => id === agent);
  const agentName = chosen?.name ?? null;
  const agentShortName = chosen?.shortName ?? agentName;
  const agentReady = agents.some((each) => each.id === agent && agentUnready(each) === null);
  // No agent installed yet: the card offers them, until one is chosen there and installed.
  const showCard = cardAgent !== null || (agents.length > 0 && !agents.some(agentInstalled));
  const cardEnd = cardAgent === null ? null : progress(cardAgent);

  // The agent installed from the card becomes the chat's, so Send turns on with the message kept.
  useEffect(() => {
    if (cardAgent === null || cardEnd?.kind !== "ended" || cardEnd.end.kind !== "installed") return;
    if (chosenAgent !== cardAgent) choose({ agent: cardAgent, model: null, effort: null });
  });

  // Keep the tab's address up to date so switching back restores the same choices.
  useEffect(() => {
    showTab({
      key: NEW_CHAT_TAB_KEY,
      label: "New chat",
      kind: "file",
      path: null,
      icon: "ui.projection.chats",
    });
  }, [showTab, inFolder, chosenFolder, chosenAgent, chosenModel, chosenEffort, chosenMode]);

  useEffect(() => {
    // A keyboard is there to type on at once; a phone's would cover the welcome.
    if (window.matchMedia("(pointer: fine)").matches) boxRef.current?.focus();
  }, []);

  const draft = useDraft(newChatDraft(nest.id));
  const dictation = useDictation(draft);
  const files = useBoxFiles(host, draft, boxRef);
  const send = async () => {
    if (folder === null || choice === null) return;
    const { agent, model, effort } = choice;
    const started = await draft.send(
      (message) =>
        startChat(host, {
          folder,
          choice: { ...choice, mode: ownMode?.id ?? null },
          ...(ownMode?.risky ? { allowRiskyModes: true } : {}),
          message,
        }),
      JSON.stringify([folder, agent, model, effort, ownMode?.id ?? null]),
    );
    // Keep the draft open with the missing files marked.
    if (started === null) return;
    allowedNewChats.delete(nest.id);
    // Don't carry edits made while the chat was starting into the next new chat.
    draft.clear(host);
    void queryClient.invalidateQueries({ queryKey: chatThreadsKey(nest.id) });
    // Send can outlast a tab switch. Open the chat only if this Nest's New chat page
    // is open now, even if you left and came back.
    const newChat = router.buildLocation(newChatLink(nestParam, null)).pathname;
    if (router.state.location.pathname !== newChat) return;
    // The chat takes this tab's place, so Back doesn't return to an empty new chat.
    void router.navigate({ ...chatLink(nestParam, started.thread.id), replace: true });
  };

  const modeShortcut = useShortcutHint("chats.nextMode");
  const announcedMode = useNextMode(boxRef, options?.modes ?? [], mode, (next) =>
    chooseMode(next, false),
  );

  const menu = {
    agents,
    choice: agentReady ? choice : null,
    // Choosing a mode puts the starting agent in the address, so compare the agent itself.
    nothingChosen:
      chosenModel === null && chosenEffort === null && agent === firstAgent(agents, threads),
    optionsOf,
    progress,
    ...favorites,
    onChange: choose,
    onInstall: installs.install,
    onCancel: installs.cancel,
    phone,
    afterClose: () => boxRef.current?.focus(),
  };

  return (
    <WorkspacePage
      crumbs={[{ label: nest.displayName, path: "." }, { label: "New chat" }]}
      handlers={files.handlers}
    >
      <div className="flex min-h-full flex-col px-5 pt-6 pb-4 max-sm:px-4 sm:justify-center sm:pb-[12vh]">
        <div className="flex flex-col items-center gap-2 text-center max-sm:flex-1 max-sm:justify-center sm:mb-6">
          <NidoLogo size={96} />
          <h1 className="text-foreground text-2xl font-semibold tracking-tight">
            What are we working on?
          </h1>
        </div>
        <div className="mx-auto flex w-full max-w-[768px] flex-col gap-1.5">
          {showCard ? (
            <div className="mb-4">
              <AgentsCard
                agents={agents}
                selected={cardAgent}
                progress={progress}
                onSelect={setCardAgent}
                onInstall={installs.install}
                onCancel={installs.cancel}
              />
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-1">
            <FolderChip
              folder={folder}
              recent={recent}
              onChange={(chosen) => goTo(chosen, chosenAgent === null ? null : choice, chosenMode)}
              onCheck={async (path) => (await checkFolder(host, { path, in: "computer" })).folder}
              afterChoose={() => boxRef.current?.focus()}
            />
            {agents.length > 0 ? <AgentMenu {...menu} /> : null}
          </div>
          <div ref={setBoxArea}>
            <ConnectionNoticeSlot />
            <MessageBox
              ref={boxRef}
              placeholder={agentReady && agentName !== null ? `Message ${agentName}` : "Message"}
              working={false}
              canSend={folder !== null && agentReady && files.canSend}
              {...files.box}
              picker={
                agentReady ? (
                  <>
                    <AgentMenu {...menu} button="model" />
                    <ModeMenu
                      modes={options?.modes ?? []}
                      mode={mode}
                      allowed={allowed}
                      onChange={chooseMode}
                      shortcut={modeShortcut}
                      phone={phone}
                      afterClose={menu.afterClose}
                    />
                  </>
                ) : null
              }
              dictation={dictation}
              notice={mode?.risky && agentShortName ? bypassingWords(agentShortName) : null}
              text={draft.text}
              onTextChange={draft.setText}
              onSend={() => files.sendWithinLimit(send)}
              onStop={() => {}}
            />
          </div>
          <p role="status" className="sr-only">
            {announcedMode}
          </p>
        </div>
      </div>
    </WorkspacePage>
  );
}
