import type { AgentLogoFiles } from "@nido/chats/screens";
import claudeSpark from "./claude-spark-clay.svg";

// Each agent's official logo, by Chats' agent ID: the owner's files as they are (see NOTICE.md).
// An agent missing here shows Nido's neutral mark.
export const agentLogos: Readonly<Record<string, AgentLogoFiles>> = {
  // The Claude Spark comes in clay only, for light and dark backgrounds alike.
  "claude-code": { light: claudeSpark, dark: claudeSpark },
};
