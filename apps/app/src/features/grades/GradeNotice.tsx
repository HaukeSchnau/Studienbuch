import { Card } from "@stu/ui/Card";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import type { ReactNode } from "react";

/** Why a Noten screen shows no grades, or no way to enter one, in a card. */
export function GradeNotice({
  title,
  text,
  action,
}: {
  readonly title: string;
  readonly text: string;
  readonly action?: ReactNode;
}) {
  const { color } = Theme.useTheme();

  return (
    <Card padded accessibilityLiveRegion="polite">
      <Text variant="headline" weight="bold">
        {title}
      </Text>
      <Text variant="callout" style={{ color: color.inkSoft }}>
        {text}
      </Text>
      {action}
    </Card>
  );
}

/** What the Noten screens say while the device has no key to the notebook. */
export const locked = {
  title: "Dein Notizbuch ist gesperrt",
  text: "Deine Noten sind verschlüsselt. Entsperr dein Notizbuch, dann stehen sie hier.",
} as const;
