import type { AgentSummary, RecentChoice, ThreadHead } from "@nido/chats/contract";
import { agentInstalled, checkFolder, currentModel, startChat } from "@nido/chats/client";
import { AgentMenu, AgentsCard, FolderChip, MessageBox, agentUnready } from "@nido/chats/screens";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useAgentInstallActions, useInstallProgress } from "@/api/agent-installs";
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
import { NEW_CHAT_TAB_KEY, useWorkspace } from "../nido/workspace-context";
import { WorkspacePage } from "../nido/WorkspacePage";
import { ConnectionNoticeSlot } from "../nido/connection-notice-slot";
import { useChatsHost } from "./screens-host";
import { newChatDraft, useDraft } from "./use-draft";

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
 * The tab's address keeps the folder, agent, model, and effort across tab switches.
 * The first message creates the chat in this tab and its first line becomes the title.
 */
export function NewChat({
  inFolder,
  chosenFolder,
  chosenAgent,
  chosenModel,
  chosenEffort,
}: {
  inFolder: string | null;
  chosenFolder: string | null;
  chosenAgent: string | null;
  chosenModel: string | null;
  chosenEffort: string | null;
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
  // The agent chosen in the card for adding agents: while one is, the card stays, to show its install.
  const [cardAgent, setCardAgent] = useState<string | null>(null);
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
  const goTo = (folderPath: string | null, next: RecentChoice | null) =>
    void router.navigate({
      ...newChatLink(nestParam, inFolder, {
        ...(folderPath === null ? {} : { folder: folderPath }),
        ...(next === null ? {} : { agent: next.agent }),
        ...(next?.model ? { model: next.model } : {}),
        ...(next?.effort ? { effort: next.effort } : {}),
      }),
      replace: true,
    });
  // Until the Explorer's folder is known, there's no folder yet, so a quick Send can't go elsewhere.
  const explorerPending = inFolder !== null && explorer.isPending;
  const folder =
    chosenFolder ?? (explorerPending ? null : (explorer.data?.folder ?? recent[0] ?? null));
  const agent = chosenAgent ?? firstAgent(agents, threads);
  const optionsOf = useAgentOptions(agents.filter(agentInstalled).map(({ id }) => id));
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
  const choose = (next: RecentChoice) => goTo(chosenFolder, next);
  const agentName = agents.find(({ id }) => id === agent)?.name ?? null;
  const agentReady = agents.some((each) => each.id === agent && agentUnready(each) === null);
  // No agent installed yet: the card offers them, until one is chosen there and installed.
  const showCard = cardAgent !== null || (agents.length > 0 && !agents.some(agentInstalled));
  const cardEnd = cardAgent === null ? null : progress(cardAgent);

  // The agent installed from the card becomes the chat's, so Send turns on with the message kept.
  useEffect(() => {
    if (cardAgent === null || cardEnd?.kind !== "ended" || cardEnd.end.kind !== "installed") return;
    if (chosenAgent !== cardAgent) choose({ agent: cardAgent, model: null, effort: null });
  });

  // Shown again as the address takes a choice, so the tab comes back with it.
  useEffect(() => {
    showTab({
      key: NEW_CHAT_TAB_KEY,
      label: "New chat",
      kind: "file",
      path: null,
      icon: "ui.projection.chats",
    });
  }, [showTab, inFolder, chosenFolder, chosenAgent, chosenModel, chosenEffort]);

  useEffect(() => {
    // A keyboard is there to type on at once; a phone's would cover the welcome.
    if (window.matchMedia("(pointer: fine)").matches) boxRef.current?.focus();
  }, []);

  const draft = useDraft(newChatDraft(nest.id));
  const send = async () => {
    if (folder === null || choice === null) return;
    const { agent, model, effort } = choice;
    const { thread } = await draft.send(
      (message) => startChat(host, { folder, choice: { ...choice, mode: null }, message }),
      JSON.stringify([folder, agent, model, effort]),
    );
    // Don't carry edits made while the chat was starting into the next new chat.
    draft.clear();
    void queryClient.invalidateQueries({ queryKey: chatThreadsKey(nest.id) });
    // The chat takes this tab's place, so Back doesn't return to an empty new chat.
    void router.navigate({ ...chatLink(nestParam, thread.id), replace: true });
  };

  const menu = {
    agents,
    choice: agentReady ? choice : null,
    optionsOf,
    progress,
    onChange: choose,
    onInstall: installs.install,
    onCancel: installs.cancel,
    phone,
    afterClose: () => boxRef.current?.focus(),
  };

  return (
    <WorkspacePage crumbs={[{ label: nest.displayName, path: "." }, { label: "New chat" }]}>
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
              onChange={(chosen) => goTo(chosen, chosenAgent === null ? null : choice)}
              onCheck={async (path) => (await checkFolder(host, { path, in: "computer" })).folder}
              afterChoose={() => boxRef.current?.focus()}
            />
            {agents.length > 0 ? <AgentMenu {...menu} /> : null}
          </div>
          <div>
            <ConnectionNoticeSlot />
            <MessageBox
              ref={boxRef}
              placeholder={agentReady && agentName !== null ? `Message ${agentName}` : "Message"}
              working={false}
              canSend={folder !== null && agentReady}
              picker={agentReady ? <AgentMenu {...menu} button="model" /> : null}
              text={draft.text}
              onTextChange={draft.setText}
              onSend={send}
              onStop={() => {}}
            />
          </div>
        </div>
      </div>
    </WorkspacePage>
  );
}
