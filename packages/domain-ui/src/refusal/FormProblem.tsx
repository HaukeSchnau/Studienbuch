import { Alert } from "@stu/ui/Alert";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet } from "react-native";

/** Why this device refused a sheet's last save, above its buttons. */
export function FormProblem({ problem }: { readonly problem: string }) {
  const { color } = Theme.useTheme();

  return (
    <Alert announcement={problem} style={[styles.problem, { backgroundColor: color.dangerTint }]}>
      <Icon name="alertCircle" color={color.danger} size={22} />
      <Text variant="callout" style={[styles.shrink, { color: color.danger }]}>
        {problem}
      </Text>
    </Alert>
  );
}

const styles = StyleSheet.create({
  problem: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.sm,
    borderRadius: Tokens.radius.field,
    padding: Tokens.space.md,
  },
  shrink: { flexShrink: 1 },
});
