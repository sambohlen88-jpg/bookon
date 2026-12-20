"use client";

import { useState } from "react";
import { primaryButton } from "@/components/ui";

/**
 * Send a link with the phone's share sheet (Messages, WhatsApp, email), or copy it where there's
 * no share sheet (Milestone 32: the playing partners' link to pay their share).
 */
export function ShareLink({ url, title, text }: { url: string; title: string; text: string }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, text, url });
        return;
      } catch (error) {
        // Closed the share sheet: nothing to do.
        if ((error as Error).name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      window.prompt("Copy this link", url);
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={share} className={primaryButton}>
        {copied ? "Link copied" : "Send the link to your group"}
      </button>
      <p className="break-all text-center text-xs text-muted" aria-live="polite">
        {url}
      </p>
    </div>
  );
}
