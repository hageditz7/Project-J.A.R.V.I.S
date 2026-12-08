"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api-client";
import { useJarvisStore } from "@/store/jarvis-store";
import type { MemoryCategory, MemoryDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const CATEGORIES: { key: MemoryCategory; label: string }[] = [
  { key: "fact", label: "Fact" },
  { key: "preference", label: "Preference" },
  { key: "contact", label: "Contact" },
  { key: "procedure", label: "Procedure" },
];

export default function MemoryView() {
  const bumpActivity = useJarvisStore((s) => s.bumpActivity);
  const [memories, setMemories] = useState<MemoryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | MemoryCategory>("all");
  const [content, setContent] = useState("");
  const [category, setCategory] = useState<MemoryCategory>("fact");
  const [importance, setImportance] = useState(3);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.get<{ memories: MemoryDto[] }>("/api/memory");
      setMemories(data.memories);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = content.trim();
    if (!text) return;
    setSaving(true);
    try {
      await api.post("/api/memory", { content: text, category, importance });
      setContent("");
      bumpActivity();
      toast.success("Memory added");
      await load();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await api.del(`/api/memory/${id}`);
      setMemories((ms) => ms.filter((m) => m.id !== id));
      setConfirmDelete(null);
      bumpActivity();
      toast.info("Memory deleted");
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const filtered = filter === "all" ? memories : memories.filter((m) => m.category === filter);

  return (
    <div className="mx-auto h-full max-w-2xl overflow-y-auto p-3 pb-24 scroll-holo lg:pb-6">
      <form onSubmit={add} className="hud-panel clip-corner mb-3 space-y-3 p-4">
        <Input
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="New memory"
          aria-label="New memory"
          maxLength={500}
          className="border-holo/25 bg-black/40 placeholder:text-holo/30"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Select value={category} onValueChange={(v) => setCategory(v as MemoryCategory)}>
            <SelectTrigger className="w-[130px] border-holo/25 bg-black/40 text-xs" aria-label="Memory category">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-holo/25 bg-popover/95">
              {CATEGORIES.map((c) => (
                <SelectItem key={c.key} value={c.key}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="flex items-center gap-1" role="radiogroup" aria-label="Importance">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setImportance(n)}
                aria-label={`Importance ${n}`}
                aria-pressed={importance === n}
                className={cn(
                  "p-0.5 transition",
                  n <= importance ? "text-gold" : "text-holo/25 hover:text-holo/50"
                )}
              >
                <Star className={cn("h-4 w-4", n <= importance && "fill-current")} />
              </button>
            ))}
          </div>

          <span className="flex-1" />

          <Button
            type="submit"
            disabled={!content.trim() || saving}
            className="clip-corner-sm gap-1.5 bg-primary/90 font-semibold uppercase tracking-wider text-primary-foreground hover:bg-primary"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Add
          </Button>
        </div>
      </form>

      <div className="mb-3 flex flex-wrap gap-1">
        {[{ key: "all" as const, label: "All" }, ...CATEGORIES].map((c) => (
          <button
            key={c.key}
            onClick={() => setFilter(c.key)}
            className={cn(
              "clip-corner-sm px-2.5 py-1 font-tech text-[9px] uppercase tracking-[0.15em] transition",
              filter === c.key
                ? "border border-holo/40 bg-holo/20 text-holo-bright"
                : "border border-holo/15 text-holo/45 hover:text-holo/80"
            )}
          >
            {c.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-holo/60" />
        </div>
      ) : filtered.length === 0 ? (
        <p className="py-10 text-center text-sm text-holo/40">No memories yet</p>
      ) : (
        <ul className="space-y-2">
          {filtered.map((m) => (
            <li
              key={m.id}
              className="clip-corner-sm flex items-start gap-3 border border-holo/15 bg-black/25 p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm leading-relaxed text-foreground/85">{m.content}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span className="border border-holo/30 px-1.5 py-0.5 font-tech text-[8px] uppercase tracking-[0.15em] text-holo/80">
                    {m.category}
                  </span>
                  <span className="flex items-center gap-0.5 text-gold/70" aria-label={`Importance ${m.importance}`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <Star
                        key={n}
                        className={cn("h-3 w-3", n <= m.importance ? "fill-current" : "text-holo/20")}
                      />
                    ))}
                  </span>
                  <span className="font-tech text-[9px] text-holo/35">
                    {new Date(m.createdAt).toLocaleDateString()}
                  </span>
                </div>
              </div>
              {confirmDelete === m.id ? (
                <button
                  onClick={() => void remove(m.id)}
                  className="shrink-0 font-tech text-[9px] uppercase tracking-wider text-red-400 hover:text-red-300"
                >
                  Confirm?
                </button>
              ) : (
                <button
                  onClick={() => {
                    setConfirmDelete(m.id);
                    setTimeout(() => setConfirmDelete(null), 3000);
                  }}
                  aria-label="Delete memory"
                  className="shrink-0 text-holo/40 transition hover:text-red-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
