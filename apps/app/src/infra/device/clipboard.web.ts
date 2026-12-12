/** Puts a text on the browser's clipboard. Outside a secure context it is missing, so this fails. */
export const writeText = (text: string) =>
  Promise.resolve().then(() => navigator.clipboard.writeText(text));
