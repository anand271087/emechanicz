import { formatDate } from "../../lib/inr";
import type { Pursuit } from "./pursuitLogic";

/** Traffic light for an open enquiry's next follow-up: blinking red once it is due (until a follow-up is added),
 * amber while one is planned for later, nothing when none is planned. */
export default function FollowUpLight({ p, className = "" }:
  { p: Pick<Pursuit, "status" | "next_follow_up" | "follow_up_due">; className?: string }) {
  if (p.status !== "open" || !p.next_follow_up) return null;
  const label = p.follow_up_due ? `Follow-up due ${formatDate(p.next_follow_up)}` : `Follow-up planned for ${formatDate(p.next_follow_up)}`;
  return (
    <span role="img" aria-label={label} title={label}
      className={`inline-block size-3 shrink-0 rounded-full ${p.follow_up_due
        ? "animate-blink bg-danger shadow-[0_0_0_3px_rgb(180_35_24/0.25)] motion-reduce:animate-none" : "bg-amber-400"} ${className}`} />
  );
}
