/** The folder an upload's request names in its plan, as the API reads it; throws without one. */
export function uploadFolder(form: FormData): string {
  const plan: unknown = JSON.parse(String(form.get("plan")));
  if (typeof plan === "object" && plan !== null && "folder" in plan) {
    if (typeof plan.folder === "string") return plan.folder;
  }
  throw new Error("The upload's plan names no folder.");
}
