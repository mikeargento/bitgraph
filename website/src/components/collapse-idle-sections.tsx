"use client";

// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useSidebar } from "fumadocs-ui/components/sidebar/base";

/**
 * Two things the sidebar does not do on its own.
 *
 * Only the section in use is open. The sidebar opens a section when a page inside it is open, and the framework then
 * leaves it open for good. This closes every open section that does not hold the current page, each time the page
 * changes. A section is closed the way a reader closes it: by a click on its arrow, which the framework's own handler
 * turns into "close" without following the link.
 *
 * On a phone, a tap on a section's name keeps the menu open. The menu closes after every tap that changes the page,
 * which is right for a page and wrong for a section: the section's own page opens, the section unfolds, and the menu
 * would shut before its pages could be seen. The framework's "close on the next page change" flag is cleared for that
 * one tap.
 */
export function CollapseIdleSections() {
  const pathname = usePathname();
  const { closeOnRedirect } = useSidebar();

  useEffect(() => {
    const arrows = document.querySelectorAll<SVGElement>('aside div[data-state="open"] > :is(a, button) > svg[data-icon]');
    for (const arrow of arrows) {
      const section = arrow.parentElement?.parentElement;
      if (!section || section.querySelector('[data-active="true"]')) continue;
      arrow.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    }
  }, [pathname]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      const link = target?.closest?.<HTMLAnchorElement>("aside div[data-state] > a");
      // Not the arrow (it only folds and unfolds), and not the page already open (nothing would reset the flag).
      if (!link || target!.closest("svg[data-icon]")) return;
      if (new URL(link.href, window.location.href).pathname === window.location.pathname) return;
      closeOnRedirect.current = false;
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [closeOnRedirect]);

  return null;
}
