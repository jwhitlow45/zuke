"use client";

/** Whether the page before this one is this address. The browser knows, and the ones that do not say count as no. */
export function isBefore(href: string): boolean {
  const at = window.navigation?.currentEntry?.index ?? 0, before = window.navigation?.entries()[at - 1]?.url;
  return !!before && before === new URL(href, location.href).href;
}
