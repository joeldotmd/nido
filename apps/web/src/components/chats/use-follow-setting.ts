import { useSettings } from "@/settings/settings-context";

/** Whether chats follow a growing reply. */
export function useFollowSetting(): boolean {
  return useSettings().snapshot?.values["chats.conversation.followReplies"] ?? true;
}
