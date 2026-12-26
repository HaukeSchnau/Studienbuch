// "Öffentlicher Computer" is a choice in the browser only (PublicComputerChoice.web.tsx).

export interface PublicComputerChoiceProps {
  /** It stands on a white card or a sheet rather than on the green. */
  readonly onWhite?: boolean;
}

/** The sign-in, sign-up and password-reset screens' choice to keep nothing here. Phones have none. */
export const PublicComputerChoice: (props: PublicComputerChoiceProps) => null = () => null;
