// Entry for the React screens. They import only @nido/ui, the client logic and the contract's types.
export { AttachButton, BoxFiles, type BoxFile, type FileProblem } from "./Attachments";
export { ChatView } from "./ChatView";
export { MessageBubble, type TimelineHandle, type TurnReply } from "./Timeline";
export { ReplyText } from "./ReplyText";
export { ItemLinks, type ItemLinkActions, type ShownItem } from "./ItemParts";
export { ChangedItems } from "./ChangedItems";
export { KEPT_CHARACTERS, keptCharacters, resetKeptReplies } from "./kept-replies";
export { LONG_CODE_LIMIT, LONG_CODE_SHOWN_CHARACTERS } from "./CodeBlock";
export { OlderRows } from "./OlderRows";
export { useChatStream } from "./use-chat-stream";
export { JumpToLatest } from "./JumpToLatest";
export { MessageBox } from "./MessageBox";
export type { BoxDictation } from "./Dictation";
export {
  ignoreHeldEnter,
  useDoubleClickGuard,
  useSpeechInstallView,
  type DictationInstall,
} from "./DictationInstall";
export {
  accuracyOf,
  errorRateOf,
  languageCount,
  languagesFor,
  speedWords,
} from "./speech-model-facts";
export { AgentMenu, agentUnready } from "./AgentMenu";
export {
  AgentIcon,
  AgentInstallCard,
  AgentLogo,
  AgentsCard,
  InstallRow,
  type AgentLogoFiles,
  type InstallableAgent,
  LineCount,
} from "./AgentInstall";
export { MenuSheet } from "./MenuSheet";
export { ModeMenu } from "./ModeMenu";
export { FolderChip, folderName } from "./FolderChip";
export { PermissionCard, reasonOf } from "./PermissionCard";
export { StepRow } from "./StepRow";
export { SummaryRow } from "./SummaryRow";
export { ActivityMark, StatusLine, type ActivityIndicator } from "./StatusLine";
export { StepBlock, StepSheet, type LoadStep, type StepLoadError } from "./StepDetail";
export { ThinkingRow } from "./ThinkingRow";
export { TodoList, TodoStrip } from "./TodoList";
export { TurnFooter } from "./TurnFooter";
export { WaitingMessages, type UndoState } from "./WaitingMessages";
export { SpeechModelCard } from "./SpeechModelCard";
export { SpeechModelIcons } from "./SpeechModelIcons";
