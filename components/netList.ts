import { frontLink } from "@/lib/frontLinkRules";

/**
 * Rule 393: the networks by name, for the searches. "Where do I add the email account for the … network?" has its answer in
 * that network, so what is found is opened there. NetworkSwitcher asks for the list and keeps it here; until it has, or
 * when the networks are switched off, a search finds things in the network that shows.
 */
export type Net = { id: string; name: string; machines: number | null };
export type NetState = { front: boolean; current: string; nets: Net[]; frontUrl: string | null };

let known: NetState | null = null;
export const keepNets = (s: NetState | null): void => {
  known = s;
};
export const netsNow = (): NetState | null => known;

/** The network a question names, when it is another one than these pages show and there is a way to it. */
export const otherNet = (net?: Net): Net | undefined => (net && known && net.id !== known.current && (known.front || known.frontUrl) ? net : undefined);

/** One page of another network: on the web front in this tab, from a machine on the front in a new one (sign in there). */
export function openIn(net: Net, href: string): void {
  const link = href === "/" ? `/_front/env/${net.id}` : frontLink(net.id, href);
  if (known?.front) window.location.assign(link);
  else if (known?.frontUrl) window.open(`${known.frontUrl.replace(/\/+$/, "")}${link}`, "_blank", "noopener");
}
