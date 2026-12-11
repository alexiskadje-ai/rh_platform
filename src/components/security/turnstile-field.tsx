"use client";

import { useEffect, useId } from "react";

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";

declare global {
  interface Window {
    turnstile?: {
      render: (element: HTMLElement, options: { sitekey: string }) => void;
    };
  }
}

export function TurnstileField() {
  const rawId = useId();
  const boxId = `turnstile-${rawId.replace(/:/g, "")}`;

  useEffect(() => {
    if (!SITE_KEY) return;
    let cancelled = false;

    function render() {
      if (cancelled) return;
      const box = document.getElementById(boxId);
      if (!box || !window.turnstile?.render || box.dataset.rendered === "1") return;
      window.turnstile.render(box, { sitekey: SITE_KEY });
      box.dataset.rendered = "1";
    }

    if (window.turnstile?.render) {
      render();
      return;
    }

    const existing = document.getElementById("cf-turnstile-script");
    if (existing) {
      existing.addEventListener("load", render);
      return () => {
        cancelled = true;
        existing.removeEventListener("load", render);
      };
    }

    const script = document.createElement("script");
    script.id = "cf-turnstile-script";
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
    script.async = true;
    script.defer = true;
    script.onload = render;
    document.head.appendChild(script);
    return () => {
      cancelled = true;
    };
  }, [boxId]);

  if (!SITE_KEY) return null;
  return <div id={boxId} className="cf-turnstile" data-sitekey={SITE_KEY} />;
}
