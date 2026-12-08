"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, Pencil, RefreshCw, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api-client";
import { useJarvisStore } from "@/store/jarvis-store";
import type { ConversationDto } from "@/lib/types";
import { cn } from "@/lib/utils";

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export default function ConversationsView() {
  const setActiveConversationId = useJarvisStore((s) => s.setActiveConversationId);
  const setView = useJarvisStore((s) => s.setView);
  const bumpActivity = useJarvisStore((s) => s.bumpActivity);

  const [conversations, setConversations] = useState<ConversationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get<{ conversations: ConversationDto[] }>("/api/conversations");
      setConversations(data.conversations);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const open = (conv: ConversationDto) => {
    setActiveConversationId(conv.id);
    setView("command");
  };

  const saveRename = async (id: string) => {
    const title = renameValue.trim();
    setRenaming(null);
    if (!title) return;
    try {
      await api.patch(`/api/conversations/${id}`, { title });
      setConversations((cs) => cs.map((c) => (c.id === id ? { ...c, title } : c)));
      toast.success("Session retitled");
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const remove = async (id: string) => {
    try {
      await api.del(`/api/conversations/${id}`);
      setConversations((cs) => cs.filter((c) => c.id !== id));
      setConfirmDelete(null);
      bumpActivity();
      toast.success("Session deleted");
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  return (
    <div className="mx-auto h-full max-w-2xl overflow-y-auto p-3 pb-24 scroll-holo lg:pb-6">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-tech text-xs uppercase tracking-[0.3em] text-holo/70">Sessions</h2>
        <button
          onClick={() => void load()}
          aria-label="Refresh"
          className="text-holo/50 transition hover:text-holo"
        >
          <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
        </button>
      </div>

      {loading && conversations.length === 0 ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-holo/60" />
        </div>
      ) : conversations.length === 0 ? (
        <p className="py-10 text-center text-sm text-holo/40">No sessions yet</p>
      ) : (
        <ul className="space-y-2">
          {conversations.map((c) => (
            <li
              key={c.id}
              className="clip-corner-sm flex items-center gap-2 border border-holo/15 bg-black/25 p-2.5 transition hover:border-holo/35"
            >
              {renaming === c.id ? (
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <input
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void saveRename(c.id);
                      if (e.key === "Escape") setRenaming(null);
                    }}
                    className="min-w-0 flex-1 border-b border-holo/40 bg-transparent text-sm focus:outline-none"
                    aria-label="New session title"
                  />
                  <button onClick={() => void saveRename(c.id)} aria-label="Save title" className="text-emerald-300 hover:text-emerald-200">
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button onClick={() => setRenaming(null)} aria-label="Cancel rename" className="text-holo/50 hover:text-holo">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <>
                  <button onClick={() => open(c)} className="min-w-0 flex-1 text-left">
                    <p className="truncate text-sm font-medium text-foreground/90">{c.title}</p>
                    {c.lastMessage && (
                      <p className="truncate text-xs text-holo/45">{c.lastMessage}</p>
                    )}
                    <p className="mt-0.5 font-tech text-[9px] uppercase tracking-wider text-holo/35">
                      {c.messageCount} msgs · {timeAgo(c.updatedAt)}
                    </p>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      onClick={() => {
                        setRenaming(c.id);
                        setRenameValue(c.title);
                      }}
                      aria-label="Rename session"
                      className="p-1.5 text-holo/40 transition hover:text-holo"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    {confirmDelete === c.id ? (
                      <button
                        onClick={() => void remove(c.id)}
                        aria-label="Confirm delete"
                        className="p-1.5 font-tech text-[9px] uppercase tracking-wider text-red-400 hover:text-red-300"
                      >
                        Confirm?
                      </button>
                    ) : (
                      <button
                        onClick={() => {
                          setConfirmDelete(c.id);
                          setTimeout(() => setConfirmDelete(null), 3000);
                        }}
                        aria-label="Delete session"
                        className="p-1.5 text-holo/40 transition hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
