import {
  answerRequest,
  bypassingWords,
  canRetry,
  chatStatus,
  connectionStatus,
  liveTodoList,
  loadStep,
  newMessageKey,
  repliedWords,
  retryTurn,
  stopChat,
  type ChatsHost,
} from "@nido/chats/client";
import { agentInstalled } from "@nido/chats/client";
import {
  ChatView,
  AgentInstallCard,
  AgentMenu,
  JumpToLatest,
  MessageBox,
  ModeMenu,
  OlderRows,
  PermissionCard,
  TodoList,
  TodoStrip,
  TurnFooter,
  WaitingMessages,
  type TimelineHandle,
} from "@nido/chats/screens";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useAgentInstallActions, useInstallProgress } from "@/api/agent-installs";
import { useFavorites } from "@/api/chat-favorites";
import { useApiConnection } from "@/api/api-connection";
import { installableAgents, isChatsNotRunning, useChatAgents } from "@/api/chats-queries";
import { WithoutTab } from "@/routes/WithoutTab";
import { useSettings } from "@/settings/settings-context";
import { useCommandShortcuts, useShortcutHint } from "../nido/keyboard-shortcuts";
import { useInPanel } from "../nido/in-panel";
import { LoadError } from "../nido/LoadError";
import { PanelMaximizeButton } from "../nido/panel-maximize";
import { QuickSearch } from "../nido/QuickSearch";
import { openSearch, shownViews } from "../nido/source-search";
import { chatTabKey, useWorkspace } from "../nido/workspace-context";
import { useMediaQuery } from "../nido/use-media-query";
import { useToastClearance } from "../nido/use-toast-clearance";
import { WorkspacePage } from "../nido/WorkspacePage";
import { ConnectionNoticeSlot } from "../nido/connection-notice-slot";
import { ChatMenu } from "./ChatFind";
import { useChatsHost } from "./screens-host";
import { firstSent, forgetFirst } from "./sent-messages";
import { useBoxFiles } from "./use-box-files";
import { useBottomStaysPut } from "./use-bottom-stays-put";
import { useChatChoice } from "./use-chat-choice";
import { useDictation } from "./use-dictation";
import { useDraft } from "./use-draft";
import { useFindInChat } from "./use-find-in-chat";
import { useFollowReply } from "./use-follow-reply";
import { useFollowSetting, useFollowShortcut } from "./use-follow-setting";
import { useNextMode } from "./use-next-mode";
import { useOlderMessages } from "./use-older-messages";
import { useOutbox } from "./use-outbox";
import { useWaiting } from "./use-waiting";
import { useWholeReply } from "./use-whole-reply";

/**
 * A live chat in a tab named after the chat. It opens at the newest message and follows
 * the reply until the reader scrolls up. Scrolling up loads older messages and brings up
 * a button over the chat to jump back. Returning to the tab restores the reader's place.
 * The status line at the end of the chat shows the agent's activity with the indicator
 * chosen in Settings. Pending requests appear oldest first.
 * A failed load offers Try again. If the event history is lost and reloading fails, the error
 * appears above the chat and updates pause until the user retries.
 * A step opens its details from the steps route: under its row, or on a phone in a sheet.
 * The Finished replies setting determines whether notes stay visible when steps fold.
 * While the agent works, the page can show the list above the message box or show
 * a strip there and keep the list in the reply.
 * If the last reply ended early, Retry resends the message. Both attempts appear below it.
 * While the agent is missing or being installed, Chats disables Send and hides Retry.
 * Waiting messages appear below the current reply in send order. Undo send appends the full
 * message to the draft when the service returns it, even if the app retries after a disconnect.
 * Send now stops the current reply and sends that message next.
 * Use the plus button in the message box, paste files, or drop them anywhere on the chat.
 */
export function ChatPage({ chatId }: { chatId: string }) {
  const { nest, showTab } = useWorkspace();
  const host = useChatsHost(nest.id);
  const scrollRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  // Measure the whole area so toasts also clear permission requests above the box.
  const [boxArea, setBoxArea] = useState<HTMLElement | null>(null);
  useToastClearance(boxArea, { top: false, gap: 8 });
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const timelineRef = useRef<TimelineHandle>(null);
  const tabKey = chatTabKey(chatId);
  const { timeline, inFrame, drawRest, error, retry, streamDown, older, loadOlder, returning } =
    useOlderMessages(host, chatId, scrollRef, tabKey);
  const head = timeline?.head ?? null;
  const title = head?.title ?? null;
  const working = head?.state === "running" || head?.state === "waiting";
  const phone = useMediaQuery(PHONE);
  const loadChatStep = useCallback(
    (stepId: string, signal: AbortSignal) => loadStep(host, chatId, stepId, signal),
    [host, chatId],
  );
  const agents = useChatAgents();
  const {
    options,
    choice,
    choose,
    mode,
    chooseMode,
    risky,
    saved,
    error: choiceError,
  } = useChatChoice(host, nest.id, chatId, head);
  const agent = head?.next.agent ?? null;
  const nameOf = (id: string) => agents.data?.agents.find((each) => each.id === id)?.name ?? id;
  const agentName = agent === null ? null : nameOf(agent);
  const agentShortName =
    agents.data?.agents.find((each) => each.id === agent)?.shortName ?? agentName;
  /** The agent of a turn, or the chat's when the turn isn't loaded. */
  const turnAgentName = (turnId: string | null) => {
    const turnAgent = timeline?.turns.find(({ id }) => id === turnId)?.agent ?? agent;
    return turnAgent === null ? "The agent" : nameOf(turnAgent);
  };
  // Loading only the newest rows can cut off the start of the oldest visible reply.
  // Copy loads older rows until it reaches row 0 of the turn. On a retry, row 0
  // is part of the reply itself.
  const loadedIds = new Set(timeline?.items.map(({ id }) => id));
  const startsLoaded = (turnId: string) => loadedIds.has(`${turnId}:0`);
  const wholeReply = useWholeReply(timeline, loadOlder);
  /** When a denied request ends the reply, its row names the agent that stopped it. */
  const denyStopped = (turnId: string) =>
    timeline?.items.some(
      (item) => item.turnId === turnId && item.kind === "record" && item.endedTurn,
    ) ?? false;
  /** If the server couldn't save a file, it can't retry the message. Attach the file again. */
  const filesSaved = (turnId: string) =>
    !timeline?.items.some(
      (item) =>
        item.turnId === turnId &&
        item.kind === "message" &&
        item.files?.some(({ path }) => path === null),
    );
  const retryReply = useRetryReply(host, chatId);
  const draft = useDraft(chatId);
  const outbox = useOutbox(nest.id, host, chatId);
  const files = useBoxFiles(host, draft, boxRef);
  const waiting = useWaiting(host, chatId, timeline, draft, boxRef, outbox);
  const stopShortcut = useShortcutHint("chats.stop");
  const request = timeline?.requests[0] ?? null;
  const progress = useInstallProgress();
  const installs = useAgentInstallActions();
  const favorites = useFavorites();
  // The chat's agent, when its adapter is missing or being installed: its install row shows above
  // the box. Keep Send disabled and Retry hidden until installation finishes.
  const missing =
    installableAgents(agents.data?.agents ?? []).find(
      (each) =>
        each.id === agent && (!agentInstalled(each) || progress(each.id).kind === "running"),
    ) ?? null;
  const serverDown = useApiConnection() === "unreachable";
  const status =
    timeline === null
      ? null
      : connectionStatus(chatStatus(timeline, turnAgentName), { working, serverDown, streamDown });
  const replied = repliedWords(timeline?.turns.at(-1), turnAgentName);
  const settings = useSettings().snapshot?.values;
  const indicator = settings?.["chats.conversation.activityIndicator"] ?? "morphing-mark";
  const finishedReplies = settings?.["chats.conversation.finishedReplies"] ?? "answer-only";
  const todoListPlacement = settings?.["chats.conversation.todoListPlacement"] ?? "in-reply";
  const todoListLength = settings?.["chats.conversation.todoListLength"] ?? "around-current";
  const liveList =
    timeline !== null && todoListPlacement !== "in-reply"
      ? liveTodoList(timeline.items, timeline.turns)
      : null;

  const stop = () => {
    // A stop that fails leaves Stop showing, to press again.
    stopChat(host, chatId).catch(() => {});
  };
  useCommandShortcuts({
    "chats.stop": () => {
      if (!working) return false;
      stop();
    },
    "source.search": () => openSearch(document.activeElement),
  });
  const modeShortcut = useShortcutHint("chats.nextMode");
  const announcedMode = useNextMode(boxRef, options?.modes ?? [], mode, (picked) =>
    chooseMode(picked, false),
  );
  useTypingGoesToBox(boxRef, [scrollRef, footerRef]);
  const boxShows = timeline !== null && agentName !== null;
  useBottomStaysPut(scrollRef, boxShows || !returning);
  const [first] = useState(() => firstSent(chatId));
  useEffect(() => forgetFirst(chatId), [chatId]);
  const followSetting = useFollowSetting();
  // After `useBottomStaysPut`, so its observer has the last word while it follows.
  const { away, jump, stay, showSent, forgetSent, onBoxKeyDown } = useFollowReply(scrollRef, {
    ready: boxShows,
    returning,
    toTop: settings?.["chats.conversation.sentToTop"] ?? true,
    follows: followSetting.follows,
    working,
    first,
  });
  // After `useFollowReply`, so its jump already follows.
  const showNewest = useCallback(() => {
    if (working) jump();
  }, [working, jump]);
  useFollowShortcut(scrollRef, followSetting, showNewest);

  const inPanel = useInPanel();
  const find = useFindInChat({
    host,
    chatId,
    timeline,
    timelineRef,
    scrollRef,
    loadOlder,
    drawRest,
    stay,
    inPanel,
  });
  const { open: finding, openBar } = find;
  const dictation = useDictation(draft);
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    // Press Ctrl/Cmd+F again to search the page for details chat search skips.
    const open = () => {
      if (finding) return false;
      openBar();
      return true;
    };
    shownViews.set(scroller, { inPanel, open });
    return () => void shownViews.delete(scroller);
  }, [finding, openBar, inPanel]);

  useEffect(() => {
    if (title === null) return;
    showTab({ key: tabKey, label: title, kind: "file", path: null, icon: "ui.projection.chats" });
  }, [showTab, tabKey, title]);

  return (
    <WorkspacePage
      crumbs={[{ label: nest.displayName, path: "." }, { label: title ?? "" }]}
      scrollRef={scrollRef}
      tabKey={title === null ? null : tabKey}
      busy={timeline === null && error === null}
      startAtEnd
      actions={
        phone ? (
          <>
            <PanelMaximizeButton />
            <ChatMenu onFind={openBar} />
          </>
        ) : undefined
      }
      handlers={boxShows ? files.handlers : undefined}
      footer={
        boxShows ? (
          <div className="relative" onKeyDown={onBoxKeyDown}>
            {away ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-full z-10 flex justify-center px-5 pt-2 pb-2 *:pointer-events-auto max-sm:px-4">
                <JumpToLatest
                  status={status}
                  indicator={indicator}
                  onJump={({ byKeyboard }) => {
                    jump();
                    // The button disappears. Move keyboard focus to the box, but don't
                    // open the phone keyboard after a tap.
                    if (byKeyboard) boxRef.current?.focus({ preventScroll: true });
                  }}
                />
              </div>
            ) : null}
            <div ref={footerRef}>
              <div
                ref={setBoxArea}
                className="pointer-events-auto mx-auto w-full max-w-[768px] px-5 pt-1 pb-4 max-sm:px-4"
              >
                {liveList !== null ? (
                  <div className="mb-2">
                    {todoListPlacement === "above-message-box" ? (
                      <TodoList
                        key={liveList.id}
                        entries={liveList.entries}
                        length={todoListLength}
                        working={working}
                        indicator={indicator}
                        foldable
                      />
                    ) : (
                      <TodoStrip entries={liveList.entries} indicator={indicator} />
                    )}
                  </div>
                ) : null}
                {request !== null ? (
                  <PermissionCard
                    key={request.id}
                    request={request}
                    onAnswer={(answer) => answerRequest(host, chatId, request.id, answer)}
                  />
                ) : null}
                {missing !== null ? (
                  <AgentInstallCard
                    agent={missing}
                    progress={progress(missing.id)}
                    onInstall={() => installs.install(missing.id)}
                    onCancel={() => installs.cancel(missing.id)}
                  />
                ) : null}
                <ConnectionNoticeSlot />
                <MessageBox
                  ref={boxRef}
                  glass
                  canSend={missing === null && files.canSend}
                  {...files.box}
                  placeholder={`Message ${agentName}`}
                  working={working}
                  stopShortcut={stopShortcut}
                  text={draft.text}
                  onTextChange={draft.setText}
                  picker={
                    <>
                      <AgentMenu
                        button="model"
                        // The first message fixes the agent for this chat.
                        agentRow={false}
                        agents={installableAgents(agents.data?.agents ?? [])}
                        choice={choice}
                        optionsOf={(id) => (id === agent ? options : null)}
                        progress={progress}
                        {...favorites}
                        onChange={choose}
                        onInstall={installs.install}
                        onCancel={installs.cancel}
                        phone={phone}
                        afterClose={() => boxRef.current?.focus()}
                      />
                      <ModeMenu
                        modes={options?.modes ?? []}
                        mode={mode}
                        allowed={head?.riskyModesAllowed ?? false}
                        onChange={chooseMode}
                        shortcut={modeShortcut}
                        phone={phone}
                        afterClose={() => boxRef.current?.focus()}
                      />
                    </>
                  }
                  pickerError={choiceError}
                  dictation={dictation}
                  notice={risky && agentShortName ? bypassingWords(agentShortName) : null}
                  onSend={() =>
                    files.sendWithinLimit(() =>
                      draft.send(async (message) => {
                        await saved();
                        showSent(message.key);
                        try {
                          const answer = await outbox.send(message);
                          showSent(message.key);
                          return answer;
                        } catch (error) {
                          forgetSent(message.key);
                          throw error;
                        }
                      }),
                    )
                  }
                  onStop={stop}
                />
                <p role="status" className="sr-only">
                  {announcedMode}
                </p>
              </div>
            </div>
          </div>
        ) : null
      }
    >
      {timeline === null && error !== null ? (
        <WithoutTab>
          <ChatLoadError error={error} onRetry={retry} className="px-5 pt-6" />
        </WithoutTab>
      ) : (
        <>
          {/* A held chat keeps its tab, so this error isn't in `WithoutTab`. */}
          {error !== null ? (
            <ChatLoadError error={error} onRetry={retry} className="px-5 pt-6" />
          ) : null}
          <QuickSearch search={find} still />
          <div ref={find.layerRef} aria-hidden className="pointer-events-none relative h-0" />
          <ChatView
            ref={timelineRef}
            items={inFrame?.items ?? null}
            hasMore={inFrame?.hasMore}
            agentName={turnAgentName}
            working={working}
            status={status}
            replied={replied}
            indicator={indicator}
            phone={phone}
            loadStep={loadChatStep}
            stepLoadError={(stepError, retryStep) => (
              <LoadError subject="Step" error={stepError} onRetry={retryStep} />
            )}
            turns={inFrame?.turns}
            turnFooter={({ turn, text, last, complete }) => (
              <TurnFooter
                text={startsLoaded(turn.id) ? text : null}
                loadText={complete ? undefined : () => wholeReply(turn.id)}
                status={turn.status}
                stopReason={turn.stopReason}
                interruption={turn.interruption}
                agentName={nameOf(turn.agent)}
                explained={turn.status === "stopped" && denyStopped(turn.id)}
                onRetry={
                  missing === null && last && canRetry(turn) && filesSaved(turn.id)
                    ? () => retryReply(turn.id)
                    : undefined
                }
              />
            )}
            start={
              older.error !== null ? (
                <ChatLoadError
                  error={older.error}
                  message="Older messages couldn't be loaded."
                  onRetry={() => void loadOlder()}
                />
              ) : timeline?.hasMore ? (
                <OlderRows loading={older.loading} />
              ) : null
            }
            fileActions={host}
            end={<WaitingMessages {...waiting} />}
            finishedReplies={finishedReplies}
            todoListPlacement={todoListPlacement}
            todoListLength={todoListLength}
          />
        </>
      )}
    </WorkspacePage>
  );
}

/**
 * Reuse the same key for each retry of a turn in case the server started the reply
 * but its response was lost. Let the footer show any error from the request.
 */
function useRetryReply(host: ChatsHost, chatId: string) {
  const keys = useRef(new Map<string, string>());
  return async (turnId: string) => {
    const key = keys.current.get(turnId) ?? newMessageKey();
    keys.current.set(turnId, key);
    await retryTurn(host, chatId, turnId, key);
  };
}

/** What takes keys of its own: a field, a button, a link, a menu, a list, the tabs, a dialog. */
const TAKES_KEYS = [
  "input",
  "textarea",
  "select",
  "button",
  "a[href]",
  "[contenteditable]:not([contenteditable='false'])",
  ...["menu", "menubar", "listbox", "tree", "grid", "tablist", "dialog", "alertdialog"].map(
    (role) => `[role='${role}']`,
  ),
].join(", ");

/**
 * Typing a character in the chat, while nothing else that takes keys has the focus, moves the focus
 * to the box, and the character goes there.
 */
function useTypingGoesToBox(
  boxRef: RefObject<HTMLTextAreaElement | null>,
  areas: RefObject<HTMLElement | null>[],
) {
  const latestAreas = useRef(areas);
  useEffect(() => {
    latestAreas.current = areas;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const box = boxRef.current;
      if (!box || event.defaultPrevented || event.isComposing) return;
      if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
      const { target } = event;
      // In the chat, or on what holds it, such as its tab panel after a click in the chat.
      const inChat =
        target === document.body ||
        (target instanceof Node &&
          latestAreas.current.some(
            (area) => area.current?.contains(target) || target.contains(area.current),
          ));
      if (!inChat || (target instanceof Element && target.closest(TAKES_KEYS))) return;
      box.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [boxRef]);
}

const PHONE = "(max-width: 639px)";

function ChatLoadError({
  error,
  message,
  onRetry,
  className,
}: {
  error: unknown;
  message?: string;
  onRetry(): void;
  className?: string;
}) {
  return (
    <LoadError
      subject="Chat"
      error={error}
      // The API explains when Chats isn't running.
      message={isChatsNotRunning(error) ? error.message : message}
      onRetry={onRetry}
      className={className}
    />
  );
}
