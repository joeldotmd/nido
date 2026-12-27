import type { AgentSummary, ThreadHead } from "@nido/chats/contract";
import { agentInstalled, checkFolder, startChat } from "@nido/chats/client";
import { AgentMenu, AgentsCard, FolderChip, MessageBox, agentUnready } from "@nido/chats/screens";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useAgentInstallActions, useInstallProgress } from "@/api/agent-installs";
import {
  chatThreadsKey,
  installableAgents,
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
 * A new chat, in a tab of its own: Nido's logo over "What are we working on?", and under it the
 * folder and agent chips and the box. The folder starts as the one the Explorer had open
 * (`inFolder`, a Nest path), else the newest chat's; with neither, the chip reads "Choose folder"
 * and Send stays off. The first message makes the chat, titled by its first line, and the tab
 * becomes the chat's. On a computer it all sits in the middle; on a phone the box is at the bottom.
 * A folder or agent chosen here goes in the tab's address, so it's still there after a tab switch.
 */
export function NewChat({
  inFolder,
  chosenFolder,
  chosenAgent,
}: {
  inFolder: string | null;
  chosenFolder: string | null;
  chosenAgent: string | null;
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
  const choose = (chosen: { folder?: string; agent?: string }) =>
    void router.navigate({
      ...newChatLink(nestParam, inFolder, {
        ...(chosenFolder === null ? {} : { folder: chosenFolder }),
        ...(chosenAgent === null ? {} : { agent: chosenAgent }),
        ...chosen,
      }),
      replace: true,
    });
  // Until the Explorer's folder is known, there's no folder yet, so a quick Send can't go elsewhere.
  const explorerPending = inFolder !== null && explorer.isPending;
  const folder =
    chosenFolder ?? (explorerPending ? null : (explorer.data?.folder ?? recent[0] ?? null));
  const agent = chosenAgent ?? firstAgent(agents, threads);
  const agentName = agents.find(({ id }) => id === agent)?.name ?? null;
  const agentReady = agents.some((each) => each.id === agent && agentUnready(each) === null);
  // No agent installed yet: the card offers them, until one is chosen there and installed.
  const showCard = cardAgent !== null || (agents.length > 0 && !agents.some(agentInstalled));
  const cardEnd = cardAgent === null ? null : progress(cardAgent);

  // The agent installed from the card becomes the chat's, so Send turns on with the message kept.
  useEffect(() => {
    if (cardAgent === null || cardEnd?.kind !== "ended" || cardEnd.end.kind !== "installed") return;
    if (chosenAgent !== cardAgent) choose({ agent: cardAgent });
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
  }, [showTab, inFolder, chosenFolder, chosenAgent]);

  useEffect(() => {
    // A keyboard is there to type on at once; a phone's would cover the welcome.
    if (window.matchMedia("(pointer: fine)").matches) boxRef.current?.focus();
  }, []);

  const draft = useDraft(newChatDraft(nest.id));
  const send = async () => {
    if (folder === null || agent === null) return;
    const choice = { agent, model: null, effort: null, mode: null };
    const { thread } = await draft.send(
      (message) => startChat(host, { folder, choice, message }),
      JSON.stringify([folder, choice]),
    );
    // Don't carry edits made while the chat was starting into the next new chat.
    draft.clear();
    void queryClient.invalidateQueries({ queryKey: chatThreadsKey(nest.id) });
    // The chat takes this tab's place, so Back doesn't return to an empty new chat.
    void router.navigate({ ...chatLink(nestParam, thread.id), replace: true });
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
              onChange={(chosen) => choose({ folder: chosen })}
              onCheck={async (path) => (await checkFolder(host, { path, in: "computer" })).folder}
              afterChoose={() => boxRef.current?.focus()}
            />
            {agents.length > 0 ? (
              <AgentMenu
                agents={agents}
                agent={agentReady ? agent : null}
                progress={progress}
                onChange={(chosen) => choose({ agent: chosen })}
                onInstall={installs.install}
                onCancel={installs.cancel}
                phone={phone}
              />
            ) : null}
          </div>
          <MessageBox
            ref={boxRef}
            placeholder={agentReady && agentName !== null ? `Message ${agentName}` : "Message"}
            working={false}
            canSend={folder !== null && agentReady}
            text={draft.text}
            onTextChange={draft.setText}
            onSend={send}
            onStop={() => {}}
          />
        </div>
      </div>
    </WorkspacePage>
  );
}
