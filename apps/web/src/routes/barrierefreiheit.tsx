import { createFileRoute } from "@tanstack/react-router";

import { Barrierefreiheit } from "#/features/legal/Barrierefreiheit.tsx";
import legalCss from "#/features/legal/legal.css?url";

export const Route = createFileRoute("/barrierefreiheit")({
  head: () => ({
    meta: [{ title: "Erklärung zur Barrierefreiheit · Studienbuch" }],
    links: [{ rel: "stylesheet", href: legalCss }],
  }),
  component: Barrierefreiheit,
});
