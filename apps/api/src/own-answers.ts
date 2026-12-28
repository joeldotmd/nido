import type { FastifyReply, FastifyRequest } from "fastify";

export const OWN_ANSWER_HEADERS = {
  "cross-origin-resource-policy": "same-origin",
  "x-frame-options": "SAMEORIGIN",
  "content-security-policy": "frame-ancestors 'self'",
} as const;

export async function keepAnswersOwn(_request: FastifyRequest, reply: FastifyReply): Promise<void> {
  // Live updates and Chats write directly to the raw response. A route can replace the
  // content security policy and still keep X-Frame-Options.
  for (const [name, value] of Object.entries(OWN_ANSWER_HEADERS)) reply.raw.setHeader(name, value);
}
