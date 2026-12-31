"use client";

import { useEffect } from "react";

const SELECTOR = "[data-scroll-reveal]";

export default function ScrollMotion() {
  useEffect(() => {
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !("IntersectionObserver" in window)
    ) {
      return;
    }

    const reveal = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("scroll-revealed");
          reveal.unobserve(entry.target);
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -6% 0px" },
    );

    const observe = (root: ParentNode) => {
      if (root instanceof Element && root.matches(SELECTOR)) {
        reveal.observe(root);
      }
      root.querySelectorAll(SELECTOR).forEach((element) => reveal.observe(element));
    };

    observe(document);
    const changes = new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (node instanceof Element) observe(node);
        });
      }
    });
    changes.observe(document.body, { childList: true, subtree: true });

    return () => {
      changes.disconnect();
      reveal.disconnect();
    };
  }, []);

  return null;
}
