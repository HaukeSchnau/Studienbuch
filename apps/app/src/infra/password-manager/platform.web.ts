import * as Option from "effect/Option";

import type { PasswordManager } from "./PasswordManager.ts";

/** Browsers save passwords only from forms, too unreliably for the Notfallkarte (recovery.md, 3). */
export const passwordManager = Option.none<PasswordManager.Store>();
