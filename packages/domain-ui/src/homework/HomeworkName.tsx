import { StruckText, type StruckTextProps } from "@stu/ui/StruckText";
import { Tokens } from "@stu/ui/Tokens";
import { useHeadingFit } from "@stu/ui/useHeadingFit";

/**
 * What a homework is called, in a row: struck through once it is done. At large text a long word gets a
 * little smaller before it breaks at a syllable.
 */
export function HomeworkName({
  children,
  style,
  ...props
}: Pick<StruckTextProps, "struck" | "pen" | "style"> & { readonly children: string }) {
  const fit = useHeadingFit(children, { ...Tokens.type.headline, weight: "800" });

  return (
    <StruckText
      variant="headline"
      weight="heavy"
      {...props}
      {...fit.props}
      style={[style, fit.style]}
    >
      {fit.text}
    </StruckText>
  );
}
