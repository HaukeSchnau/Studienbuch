import type { ReactNode } from "react";

import { outOfTabOrder } from "../../ui/out-of-tab-order.ts";
import { Demo } from "./Demo.ts";

type Tab = "today" | "week" | "grades";

const tabs = [
  {
    id: "today",
    label: "Übersicht",
    icon: "M4 11.5 12 5l8 6.5V20a1 1 0 0 1-1 1h-4.5v-5.5h-5V21H5a1 1 0 0 1-1-1z",
  },
  {
    id: "week",
    label: "Meine Woche",
    icon: "M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM4 10h16M8 3v4M16 3v4",
  },
  {
    id: "grades",
    label: "Noten",
    icon: "M12 3a5.5 5.5 0 1 1 0 11a5.5 5.5 0 0 1 0-11zM9 13.2 7.8 21 12 18.6 16.2 21 15 13.2",
  },
  {
    id: "profile",
    label: "Profil",
    icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5",
  },
] as const;

/**
 * A frameless phone around a live 390-point screen, scaled by `zoom` on the device (`--phone-zoom`)
 * while the figure carries position and rotation, which zoom would distort. Status and tab bar are
 * device chrome drawn here; in the app the operating system draws them (variant B).
 */
export function PhoneFrame({
  tab,
  wave = false,
  still = false,
  label,
  className,
  over,
  children,
}: {
  tab: Tab;
  /** The Übersicht's wave lies under the status bar, so its text is white. */
  wave?: boolean;
  /** Nothing on it answers a tap. */
  still?: boolean;
  /**
   * What the screen shows, for people who can't see it. Legal ruled the demo phone an illustration
   * (12.12.): screen readers get only this name, and the keyboard passes it by.
   */
  label: string;
  className: string;
  /** What lies over the whole screen, its tab bar too. */
  over?: ReactNode;
  children: ReactNode;
}) {
  return (
    <figure aria-label={label} className={`phone ${className}`}>
      <div aria-hidden className="phone-device" inert={still} ref={outOfTabOrder}>
        <div className="phone-screen">
          <StatusBar clock={Demo.clock} wave={wave} />
          <div className="phone-content">{children}</div>
          <div className="phone-tabs">
            {tabs.map((each) => (
              <span className="phone-tab" data-active={each.id === tab} key={each.id}>
                <svg className="phone-tab-icon" viewBox="0 0 24 24">
                  <path d={each.icon} />
                </svg>
                {each.label}
              </span>
            ))}
          </div>
          {over}
        </div>
      </div>
    </figure>
  );
}

/**
 * The top of a phone's screen as a picture inside a card, as wide as the phone and `height` points
 * tall. Nothing in it answers a tap.
 */
export function PhoneWindow({
  clock = Demo.clock,
  height,
  wave = false,
  label,
  children,
}: {
  clock?: string;
  height: number;
  /** As {@link PhoneFrame}'s. */
  wave?: boolean;
  /** What it shows, as {@link PhoneFrame}'s. */
  label: string;
  children: ReactNode;
}) {
  return (
    <figure aria-label={label} className="phone-window">
      <div aria-hidden className="phone-window-screen" inert style={{ height }}>
        <StatusBar clock={clock} wave={wave} />
        {children}
      </div>
    </figure>
  );
}

function StatusBar({ clock, wave }: { clock: string; wave: boolean }) {
  return (
    <div className="phone-status" data-wave={wave}>
      <span>{clock}</span>
      <svg className="phone-status-icons" viewBox="0 0 66 14">
        <path d="M1 13h3V9H1zM6 13h3V6.5H6zM11 13h3V4h-3zM16 13h3V1.5h-3z" />
        <path
          className="phone-status-wifi"
          d="M26 5.2a10 10 0 0 1 13 0M28.4 8a6.2 6.2 0 0 1 8.2 0M30.8 10.8a2.4 2.4 0 0 1 3.4 0"
        />
        <rect height="11" rx="3" width="21" x="43" y="1.5" />
      </svg>
    </div>
  );
}
