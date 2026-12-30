import type { ChatActionName } from "@nido/chats/contract";
import type { ActionName } from "@nido/core/actions";

export type RouteAction = ActionName | ChatActionName;

/**
 * A route can do more than one thing. For example, a move with Replace also sends the
 * existing item to the trash. On some reads, `entry` selects a trashed item.
 */
export const ROUTE_ACTIONS: Readonly<Record<string, RouteAction | readonly RouteAction[]>> = {
  "GET /v1/home": "home",
  "GET /v1/nests": "nests",
  "GET /v1/nests/:nestId": "nests",
  "GET /v1/nests/:nestId/events": "watch",

  "GET /v1/nests/:nestId/content/inspect": "inspect",
  "GET /v1/nests/:nestId/content/list": "list",
  "GET /v1/nests/:nestId/content/tree": "tree",
  // If the path is missing, try the last item trashed from that path.
  "GET /v1/nests/:nestId/content/read": ["read", "trash show"],
  "GET /v1/nests/:nestId/projects": "projects",
  "GET /v1/nests/:nestId/pages": "pages",
  "GET /v1/nests/:nestId/raw": ["preview", "download", "trash show"],
  "GET /v1/nests/:nestId/archive": "archive",
  "GET /v1/nests/:nestId/html-preview": ["preview", "trash show"],

  "GET /v1/items": "item",
  "GET /v1/items/:id": "item",
  "GET /v1/nests/:nestId/items": ["list", "trash show"],
  "GET /v1/nests/:nestId/items/by-path": ["item", "trash show"],
  "GET /v1/nests/:nestId/items/search": "find",
  "GET /v1/nests/:nestId/items/collection": "items",
  "GET /v1/nests/:nestId/items/fields": "fields",
  "GET /v1/nests/:nestId/items/text": ["read", "trash show"],
  "GET /v1/nests/:nestId/items/document": ["read", "trash show"],
  "GET /v1/nests/:nestId/items/document/links": ["read", "trash show"],
  "GET /v1/nests/:nestId/items/audio-details": ["preview", "trash show"],
  "GET /v1/nests/:nestId/items/audio-cover": ["preview", "trash show"],
  "GET /v1/nests/:nestId/items/captions": ["preview", "trash show"],

  "POST /v1/nests/:nestId/items/create": [
    "create page",
    "create project",
    "create folder",
    "create file",
  ],
  "POST /v1/nests/:nestId/items/identify": "identify",
  "POST /v1/nests/:nestId/items/title": "rename",
  "POST /v1/nests/:nestId/items/document/edits": "text edit",
  "POST /v1/nests/:nestId/items/fields/value": ["set", "unset"],
  "POST /v1/nests/:nestId/items/fields/change": "fields change",
  "POST /v1/nests/:nestId/items/collection/change": "collection change",
  // Restore the original page from the trash when it is still there.
  "POST /v1/nests/:nestId/items/document/restore": ["text restore", "trash restore"],
  "POST /v1/nests/:nestId/uploads": ["upload", "trash add"],
  "POST /v1/nests/:nestId/uploads/clashes": "upload check",

  "POST /v1/nests/:nestId/moves": "move preview",
  "GET /v1/nests/:nestId/moves/:id": "move status",
  "GET /v1/nests/:nestId/moves/:id/edits": "move edits",
  "POST /v1/nests/:nestId/moves/:id/run": ["move", "trash add"],
  "POST /v1/nests/:nestId/copies": "copy preview",
  "GET /v1/nests/:nestId/copies/:id": "copy status",
  "GET /v1/nests/:nestId/copies/:id/edits": "copy edits",
  "POST /v1/nests/:nestId/copies/:id/run": ["copy", "trash add"],
  "GET /v1/nests/:nestId/transfers": "recover list",
  "POST /v1/nests/:nestId/transfers/:id/recover": "recover",

  "POST /v1/nests/:nestId/trash": "trash add",
  "GET /v1/nests/:nestId/trash": "trash list",
  "DELETE /v1/nests/:nestId/trash": "trash empty",
  "GET /v1/nests/:nestId/trash/:entryId/item": "trash show",
  "POST /v1/nests/:nestId/trash/:entryId/restore": ["trash restore", "trash add"],
  "GET /v1/nests/:nestId/trash/:entryId/delete-preview": "delete preview",
  "DELETE /v1/nests/:nestId/trash/:entryId": "trash delete",
  "GET /v1/nests/:nestId/items/delete-preview": "delete preview",
  "POST /v1/nests/:nestId/items/delete": "delete",

  "POST /v1/nests/:nestId/undos": "undo",
  "GET /v1/nests/:nestId/undos/:id": "undo status",

  "GET /v1/devices": "devices",
  "DELETE /v1/devices/:id": "device sign out",
  "POST /v1/devices/codes": "device add",
  "GET /v1/devices/codes/:id": "device add status",
  "DELETE /v1/devices/codes/:id": "device add cancel",

  "GET /v1/settings": "settings list",
  "PATCH /v1/settings": ["settings set own", "settings set home", "settings set computer"],
  "GET /v1/settings/events": "settings watch",

  "GET /v1/nests/:nestId/chats/threads": "chat list",
  // Both POST and PATCH can carry `allowRiskyModes: true` for this chat.
  "POST /v1/nests/:nestId/chats/threads": ["chat start", "chat mode approve"],
  "POST /v1/nests/:nestId/chats/attachments": "chat attach",
  "POST /v1/nests/:nestId/chats/folders": "chat folder check",
  "GET /v1/nests/:nestId/chats/events": "chat watch",
  "GET /v1/nests/:nestId/chats/threads/:id": "chat read",
  "PATCH /v1/nests/:nestId/chats/threads/:id": ["chat change", "chat mode", "chat mode approve"],
  "GET /v1/nests/:nestId/chats/threads/:id/options": "chat options",
  "GET /v1/nests/:nestId/chats/threads/:id/timeline": "chat read",
  "GET /v1/nests/:nestId/chats/threads/:id/search": "chat search",
  "GET /v1/nests/:nestId/chats/threads/:id/steps/:stepId": "chat read",
  "POST /v1/nests/:nestId/chats/threads/:id/messages": "chat send",
  "GET /v1/nests/:nestId/chats/threads/:id/queue/:key": "chat read",
  "DELETE /v1/nests/:nestId/chats/threads/:id/queue/:key": "chat undo send",
  "POST /v1/nests/:nestId/chats/threads/:id/queue/:key/send-now": "chat send now",
  "POST /v1/nests/:nestId/chats/threads/:id/turns/:turnId/retry": "chat retry",
  "POST /v1/nests/:nestId/chats/threads/:id/stop": "chat stop",
  "POST /v1/nests/:nestId/chats/threads/:id/requests/:requestId": "chat answer",
  "GET /v1/chats/agents": "agent list",
  "GET /v1/chats/agents/events": "agent watch",
  "GET /v1/chats/agents/:agentId/options": "agent options",
  "POST /v1/chats/agents/:agentId/install": "agent install",
  "DELETE /v1/chats/agents/:agentId/install": "agent install cancel",
  "GET /v1/chats/speech": "speech list",
  "POST /v1/chats/speech/models/:modelId/install": "speech install",
  "DELETE /v1/chats/speech/models/:modelId/install": "speech install cancel",
  "DELETE /v1/chats/speech/models/:modelId": "speech remove",
  "POST /v1/chats/speech/dictations": "speech dictate",
  "POST /v1/chats/speech/dictations/:id/sound": "speech dictate",
  "POST /v1/chats/speech/dictations/:id/finish": "speech dictate",
  "DELETE /v1/chats/speech/dictations/:id": "speech dictate",
};
