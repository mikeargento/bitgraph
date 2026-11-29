"use client";

// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * The sidebar opens a section when a page inside it is open, and the framework then leaves it open for good. This
 * closes every open section that does not hold the current page, each time the page changes, so only the section in
 * use is open. A section is closed the way a reader closes it: by a click on its arrow, which the framework's own
 * handler turns into "close" without following the link.
 */
export function CollapseIdleSections() {
  const pathname = usePathname();
  useEffect(() => {
    const arrows = document.querySelectorAll<SVGElement>('aside div[data-state="open"] > :is(a, button) > svg[data-icon]');
    for (const arrow of arrows) {
      const section = arrow.parentElement?.parentElement;
      if (!section || section.querySelector('[data-active="true"]')) continue;
      arrow.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    }
  }, [pathname]);
  return null;
}
