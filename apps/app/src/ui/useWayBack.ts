import { useStableCallback } from "@stu/ui/useStableCallback";

/** The phones have no Escape key to go back by (useWayBack.web.ts). */
export const useWayBack = () => ({ remember: useStableCallback(() => undefined) });
