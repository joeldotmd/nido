import type { ThreadHead } from "@nido/chats/contract";
import { ListHeader } from "@nido/ui";
import { useMatch } from "@tanstack/react-router";
import { useState } from "react";
import { isChatsNotRunning, useChatThreads } from "@/api/chats-queries";
import { cn } from "@/lib/utils";
import { CHAT_ROUTE, chatLink } from "@/routes/chat-address";
import { useAppWindow } from "../nido/app-window";
import { ItemContextMenu } from "../nido/ItemContextMenu";
import { useShortcutHint } from "../nido/keyboard-shortcuts";
import { LoadError } from "../nido/LoadError";
import { NewItemButton, NewItemFloat, useNewItemFloats } from "../nido/new-item/NewItemButton";
import { openButtonHandlers, useOpenInWorkspace, type OpenOptions } from "../nido/open-item";
import { SidebarEntry } from "../nido/SidebarEntry";
import { rememberedRows, useRememberRows } from "../nido/list-shapes";
import { SidebarRowsSkeleton, TITLE_ROWS } from "../nido/SidebarRowsSkeleton";
import { useClock } from "../nido/use-minute-clock";
import { chatTabKey, useWorkspace } from "../nido/workspace-context";
import { chatTime } from "./chat-time";
import { useNewChat } from "./use-new-chat";

const SECOND_MS = 1000;
const MINUTE_MS = 60_000;

/** The chats whose titles hold `filter`, ignoring case. */
function filteredChats(chats: readonly ThreadHead[], filter: string): readonly ThreadHead[] {
  const wanted = filter.trim().toLocaleLowerCase();
  if (wanted === "") return chats;
  return chats.filter((chat) => chat.title.toLocaleLowerCase().includes(wanted));
}

/**
 * The Nest's chats, newest activity first. While a search narrows the list, a line under the rows
 * says how many match. New chat opens a new tab; its tooltip names the shortcut only in an app
 * window, and on a phone the button floats over the list.
 */
export function ChatsList({
  filter,
  onFilterChange,
}: {
  filter: string;
  onFilterChange(filter: string): void;
}) {
  const floats = useNewItemFloats();
  const appWindow = useAppWindow();
  const shortcut = useShortcutHint("chats.new");
  const newProps = {
    label: "New chat",
    onNew: useNewChat(),
    shortcut: appWindow ? shortcut : undefined,
  };
  return (
    <>
      <ListHeader filterLabel="Search chats" filter={filter} onFilterChange={onFilterChange}>
        {floats ? null : <NewItemButton {...newProps} phone={false} />}
      </ListHeader>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <ChatRows filter={filter} />
        {floats ? <NewItemFloat {...newProps} /> : null}
      </div>
    </>
  );
}

function ChatRows({ filter }: { filter: string }) {
  const { nest, nestParam } = useWorkspace();
  const threads = useChatThreads(nest.id);
  const openInWorkspace = useOpenInWorkspace();
  const shownChat = useMatch({ from: CHAT_ROUTE, shouldThrow: false })?.params.chatId;
  const chats = threads.data?.threads ?? [];
  // Seconds show only under a minute, so the clock ticks each second only while a chat is that new.
  const [step, setStep] = useState(MINUTE_MS);
  const now = useClock(step);
  const newest = Math.max(0, ...chats.map((chat) => Date.parse(chat.lastActivityAt)));
  const wanted = now.getTime() - newest < MINUTE_MS ? SECOND_MS : MINUTE_MS;
  if (wanted !== step) setStep(wanted);

  const activeIndex = chats.findIndex((chat) => chat.id === shownChat);
  useRememberRows(
    nest.id,
    "chats",
    threads.data ? chats.map((chat) => ({ ...TITLE_ROWS[0]!, length: chat.title.length })) : null,
    shownChat === undefined || activeIndex < 0 ? null : { key: shownChat, index: activeIndex },
  );

  if (threads.isPending) {
    return (
      <SidebarRowsSkeleton
        label="Loading chats"
        rows={TITLE_ROWS}
        {...rememberedRows(nest.id, "chats", shownChat ?? null)}
        end
        className="px-1.5"
      />
    );
  }
  if (threads.isError) {
    // Chats not started: the API's own sentence says so.
    const notRunning = isChatsNotRunning(threads.error) ? threads.error : null;
    return (
      <LoadError
        subject="Chats"
        error={threads.error}
        message={notRunning?.message}
        onRetry={() => void threads.refetch()}
        className="px-3.5"
      />
    );
  }
  if (chats.length === 0) {
    return <p className="text-navigation text-muted-foreground px-3.5">No chats yet</p>;
  }
  const shown = filteredChats(chats, filter);
  if (shown.length === 0) {
    return <p className="text-navigation text-muted-foreground px-3.5 py-2">No matches</p>;
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
      {/* The Explorer's row shape (`depth`): its indent and the arrow's space, then the name. */}
      <ul aria-label="Chats">
        {shown.map((chat) => {
          const time = chatTime(chat.lastActivityAt, now);
          const open = (options: OpenOptions) =>
            openInWorkspace({ id: chatTabKey(chat.id) }, chatLink(nestParam, chat.id), options);
          const active = chat.id === shownChat;
          return (
            <li key={chat.id}>
              <ItemContextMenu
                label={`Actions for ${chat.title}`}
                onOpenInNewTab={() => open({ newTab: true })}
              >
                <SidebarEntry
                  depth={0}
                  label={chat.title}
                  active={active}
                  aria-current={active ? "page" : undefined}
                  {...openButtonHandlers((gesture) => open({ gesture }))}
                  end={
                    <span
                      className={cn("text-sub tabular-nums", !active && "text-muted-foreground")}
                    >
                      <span aria-hidden="true">{time.text}</span>
                      <span className="sr-only">, {time.spoken}</span>
                    </span>
                  }
                />
              </ItemContextMenu>
            </li>
          );
        })}
      </ul>
      {shown.length < chats.length ? (
        <p role="status" className="text-sub text-muted-foreground px-2 pt-2">
          {shown.length} of {chats.length} chats
        </p>
      ) : null}
    </div>
  );
}
