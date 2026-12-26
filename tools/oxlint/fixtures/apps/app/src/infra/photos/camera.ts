import { SealedBlob } from "@stu/e2ee";

// oxlint-disable-next-line studienbuch/one-photo-seal -- fixture: a photo sealed with its metadata
export const sealed = SealedBlob.seal(new Uint8Array(4));

export const opened = SealedBlob.open("key", new Uint8Array(4));
