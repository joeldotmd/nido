import type { ApiError } from "@/api/api-client";

/**
 * For `item-gone`, a 409 means the original item is gone. Keep the 404 message when the subsequent
 * lookup by ID finds nothing.
 */
export function goneText(error: ApiError): string | null {
  if (error.code !== "item-gone") return null;
  return error.status === 409
    ? "The original item is no longer here. Refresh the list."
    : error.message;
}
