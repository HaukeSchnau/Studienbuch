/** The mail a development or preview server keeps instead of sending it (`Dev.lastMail`). */
import { RunSchool } from "../school/RunSchool.ts";

export * as Mailbox from "./Mailbox.ts";

const lastTo = (email: string) =>
  RunSchool.asPersona((client) => client["Dev.lastMail"]({ to: email }));

/** The code in the newest mail to `email`. */
export const codeFor = async (email: string) => (await lastTo(email)).subject.slice(0, 6);

/** The subject of the newest mail to `email`. */
export const lastSubject = async (email: string) => (await lastTo(email)).subject;
