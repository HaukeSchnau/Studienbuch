import { Heading, type HeadingProps } from "@stu/ui/Heading";

/** "Hausaufgaben" as a title in white, in a line of `room` points. */
export function HomeworkTitle({
  size,
  style,
  ...props
}: Omit<HeadingProps, "children" | "weight"> & { readonly size: number; readonly room: number }) {
  return (
    <Heading
      weight="black"
      style={[{ color: "#FFFFFF", fontSize: size, lineHeight: Math.round(size * 1.25) }, style]}
      {...props}
    >
      {"Haus\u00ADaufgaben"}
    </Heading>
  );
}
