import { createFileRoute } from "@tanstack/react-router";

import { Datenformate } from "#/features/legal/Datenformate.tsx";
import legalCss from "#/features/legal/legal.css?url";

export const Route = createFileRoute("/datenformate")({
  head: () => ({
    meta: [{ title: "Datenformate · Studienbuch" }],
    links: [{ rel: "stylesheet", href: legalCss }],
  }),
  component: Datenformate,
});
