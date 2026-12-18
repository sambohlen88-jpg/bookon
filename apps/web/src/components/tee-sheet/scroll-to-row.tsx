"use client";

import { useEffect } from "react";

/** Brings a row of the day sheet into view, e.g. the time just booked. */
export function ScrollToRow({ id }: { id: string }) {
  useEffect(() => {
    document.getElementById(id)?.scrollIntoView({ block: "center" });
  }, [id]);
  return null;
}
