import { Links } from "../../ui/Links.ts";

export * as Feedback from "./Feedback.ts";

/** Legacy's feedback mail. */
export const mail = Links.supportMail(
  "Feedback zum Studienbuch",
  "Moin, ich habe folgenden Verbesserungsvorschlag:",
);
