"use client";

import { useEffect, useState } from "react";

// Dropdown over the user's past conversations (titled server-side from
// each thread's first message). The thread being viewed may not exist
// server-side yet -- threads are only created on their first message -- so
// it gets a synthetic "New conversation" entry until then.
export function ThreadSwitcher({
  currentThreadId,
  refreshTick,
  onSwitch,
}: {
  currentThreadId: string;
  refreshTick: number;
  onSwitch: (id: string) => void;
}) {
  const [threads, setThreads] = useState<{ id: string; title: string }[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/chat/threads", { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : { threads: [] }))
      .then((data) => {
        if (!controller.signal.aborted) setThreads(data?.threads ?? []);
      })
      .catch(() => {});
    return () => {
      controller.abort();
    };
  }, [refreshTick]);

  const known = threads.some((t) => t.id === currentThreadId);

  return (
    <select
      value={currentThreadId}
      onChange={(e) => {
        if (e.target.value !== currentThreadId) onSwitch(e.target.value);
      }}
      aria-label="Conversation"
      style={{
        maxWidth: 260,
        minWidth: 0,
        background: "var(--bg-elev-2)",
        color: "var(--text)",
        border: "1px solid var(--border)",
        borderRadius: "4px",
        padding: "0.2rem 0.35rem",
        fontSize: "0.75rem",
        fontFamily: "inherit",
        textOverflow: "ellipsis",
      }}
    >
      {!known && <option value={currentThreadId}>New conversation</option>}
      {threads.map((t) => (
        <option key={t.id} value={t.id}>
          {t.title.length > 48 ? `${t.title.slice(0, 48)}…` : t.title}
        </option>
      ))}
    </select>
  );
}
