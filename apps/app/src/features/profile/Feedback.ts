import { BuildInfo } from "../../infra/updates/BuildInfo.ts";
import { Links } from "../../ui/Links.ts";

export * as Feedback from "./Feedback.ts";

/**
 * Legacy's feedback mail: its subject, a greeting to start from, and which app it is about, as
 * "Studienbuch 2.0.0 (12), iOS 18.2", so a reply knows which app the student means.
 */
export const mail = Links.mail(
  "Feedback zum Studienbuch",
  `Moin, ich habe folgenden Verbesserungsvorschlag:\n\n\n\nStudienbuch ${BuildInfo.label}, ${BuildInfo.system}`,
);
