"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

const INTERVAL_MS = 60_000;

function shouldRefresh(path: string) {
  if (path.includes("/print/")) return false;
  return true;
}

/** Reloads admin list data once a minute while this tab is visible. */
export function AdminLiveRefresh() {
  const path = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!shouldRefresh(path)) return;

    const tick = () => {
      if (document.visibilityState !== "visible") return;
      router.refresh();
    };

    const id = window.setInterval(tick, INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [path, router]);

  return null;
}
