import { useEffect, useMemo, useState } from "react";
import { FileUp, Loader2, Plus, Trash2, CheckCircle2, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { uploadFile } from "@/services/supabaseStorage";
import { API_BASE_URL } from "@/lib/apiBase";
import { categoryService, compositionService } from "@/services/api";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Textarea } from "@/app/components/ui/textarea";

type UploadRow = {
  id: string; file: File; title: string; description: string; language: string;
  duration: string; accompaniment: string; voiceParts: string; price: string;
  status: "ready" | "uploading" | "saved" | "failed"; error?: string; analysisNote?: string; selected: boolean; categoryId?: string; midiFile?: File | null; coverFile?: File | null;
};
type Category = { id: number; name: string };

const makeRow = (file: File): UploadRow => ({
  id: `${file.name}-${file.size}-${file.lastModified}`, file,
  title: file.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " "),
  description: "", language: "English", duration: "", accompaniment: "A cappella",
  voiceParts: "Soprano, Alto, Tenor, Bass", price: "0", status: "ready", selected: true, midiFile: null, coverFile: null,
});

export function BulkCompositionUpload({ onClose, defaultCategoryName = "compositions" }: {
  onClose: () => void; defaultCategoryName?: "arrangements" | "compositions";
}) {
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [sharedLanguage, setSharedLanguage] = useState("");
  const [sharedPrice, setSharedPrice] = useState("");
  const readyRows = useMemo(() => rows.filter(row => row.status === "ready" || row.status === "failed"), [rows]);
  useEffect(() => {
    if (!categoryId) return;
    setRows(previous => previous.map(row => row.categoryId ? row : { ...row, categoryId }));
  }, [categoryId]);

  useEffect(() => {
    let active = true;
    categoryService.getAll().then((data: any) => {
      if (!active) return;
      const allowed = (Array.isArray(data) ? data : []).filter((item: any) =>
        ["arrangements", "compositions"].includes(String(item?.name || "").toLowerCase())
      );
      setCategories(allowed);
      const match = allowed.find((item: any) => String(item.name).toLowerCase() === defaultCategoryName);
      if (match) setCategoryId(String(match.id));
    }).catch(() => toast.error("Could not load upload categories."));
    return () => { active = false; };
  }, [defaultCategoryName]);

  const updateRow = (id: string, patch: Partial<UploadRow>) =>
    setRows(previous => previous.map(row => row.id === id ? { ...row, ...patch } : row));

  const analyzePdfFile = async (row: UploadRow) => {
    try {
      const { data: refreshed } = await supabase.auth.refreshSession();
      const { data: current } = await supabase.auth.getSession();
      const token = refreshed.session?.access_token || current.session?.access_token;
      if (!token) throw new Error("Sign in again to analyze PDF metadata.");
      const body = new FormData();
      body.append("file", row.file);
      const response = await fetch(`${API_BASE_URL}/compositions/analyze-pdf`, {
        method: "POST", headers: { Authorization: `Bearer ${token}` }, body,
      });
      if (!response.ok) {
        const failure: any = await response.json().catch(() => ({}));
        throw new Error(failure?.message || "PDF metadata analysis failed.");
      }
      const result = await response.json();
      if (!result?.success || !result?.metadata) throw new Error("No metadata was detected in this PDF.");
      const metadata = result.metadata;
      updateRow(row.id, {
        title: metadata.title || row.title,
        description: metadata.description || row.description,
        duration: metadata.duration || row.duration,
        language: metadata.language || row.language,
        accompaniment: Array.isArray(metadata.accompaniment) ? metadata.accompaniment.join(", ") : metadata.accompaniment || row.accompaniment,
        voiceParts: Array.isArray(metadata.voiceParts) && metadata.voiceParts.length ? metadata.voiceParts.join(", ") : row.voiceParts,
        analysisNote: "AI suggestions loaded — review and edit before saving.",
      });
    } catch (error: any) {
      updateRow(row.id, { analysisNote: error?.message || "AI analysis unavailable; enter metadata manually." });
    }
  };

  const addFiles = (files: FileList | File[]) => {
    const incoming = Array.from(files).filter(file => file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"));
    if (!incoming.length) { toast.error("Choose PDF score files only."); return; }
    const additions = incoming.map(makeRow);
    setRows(previous => {
      const existing = new Set(previous.map(row => row.id));
      return [...previous, ...additions.filter(row => !existing.has(row.id))];
    });
    additions.forEach(row => { void analyzePdfFile(row); });
  };

  const submit = async (targetIds?: string[]) => {
    if (!categoryId && !rows.some(row => row.categoryId)) { toast.error("Choose a category first."); return; }
    if (!rows.some(row => row.status === "ready" || row.status === "failed")) return;
    setBusy(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const authUid = sessionData.session?.user?.id;
      if (!authUid) throw new Error("Please sign in again before uploading.");
      const { data: user, error: userError } = await supabase.from("users").select("id").eq("auth_uid", authUid).maybeSingle();
      if (userError || !user) throw new Error("Your user profile could not be found.");
      const { data: composer, error: composerError } = await supabase.from("composers").select("id").eq("user_id", user.id).single();
      if (composerError || !composer) throw new Error("A composer profile is required to upload scores.");

      const pending = rows.filter(row => (!targetIds || targetIds.includes(row.id)) && (row.status === "ready" || row.status === "failed"));
      let savedCount = 0;
      let failedCount = 0;
      for (const row of pending) {
        updateRow(row.id, { status: "uploading", error: undefined });
        try {
          if (!row.title.trim() || !row.description.trim() || !row.duration.trim() || !row.language.trim() || !row.accompaniment.trim() || !row.voiceParts.trim()) {
            throw new Error("Complete title, description, language, duration, accompaniment and voice parts.");
          }
          const uploaded = await uploadFile(row.file, { bucket: "compositions" });
          const midiUpload = row.midiFile ? await uploadFile(row.midiFile, { bucket: "compositions" }) : null;
          const coverUpload = row.coverFile ? await uploadFile(row.coverFile, { bucket: "thumbnails" }) : null;
          const created: any = await compositionService.create({
            title: row.title.trim(), description: row.description.trim(), category_id: Number(row.categoryId || categoryId),
            price: Math.max(0, Number(row.price || 0)), price_currency: "KES",
            pdf_url: uploaded.url, midi_url: midiUpload?.url, thumbnail_url: coverUpload?.url, duration: row.duration.trim(), language: row.language.trim(),
            accompaniment: row.accompaniment.trim(),
            voice_parts: row.voiceParts.split(",").map(part => part.trim()).filter(Boolean),
            composer_id: composer.id, is_published: false,
          });
          const createdId = created?.id || created?.composition?.id || created?.data?.id;
          if (createdId) await compositionService.update(String(createdId), { is_published: false });
          savedCount += 1;
          updateRow(row.id, { status: "saved" });
        } catch (error: any) {
          failedCount += 1;
          updateRow(row.id, { status: "failed", error: error?.message || "Upload failed" });
        }
      }
      if (failedCount === 0) toast.success(`${savedCount} score file(s) saved as unpublished drafts.`);
      else toast.info(`${savedCount} saved; ${failedCount} failed. Review failed rows and retry them.`);
    } catch (error: any) {
      toast.error(error?.message || "Bulk upload could not start.");
    } finally { setBusy(false); }
  };

  return <div className="space-y-4">
    <div className="rounded-xl border border-dashed border-primary/50 bg-primary/5 p-5 text-center"
      onDragOver={event => { event.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={event => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files); }}
      data-dragging={dragging}>
      <FileUp className="mx-auto mb-2 size-8 text-primary" />
      <p className="font-medium">Drop multiple PDF scores here</p>
      <p className="mt-1 text-xs text-muted-foreground">Each PDF becomes a separate unpublished draft.</p>
      <label className="mt-3 inline-flex cursor-pointer items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
        <Plus className="mr-2 size-4" /> Choose PDF files
        <input type="file" accept=".pdf,application/pdf" multiple className="sr-only" onChange={event => { if (event.target.files) addFiles(event.target.files); event.currentTarget.value = ""; }} />
      </label>
    </div>
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted-foreground">{rows.length} file(s) selected · {rows.filter(row => row.status === "saved").length} saved</p>
      <select className="rounded-md border border-border bg-background px-3 py-2 text-sm" value={categoryId} onChange={event => setCategoryId(event.target.value)}>
        <option value="">Choose category</option>
        {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
      </select>
    </div>
    <div className="grid gap-2 rounded-xl border border-border/70 bg-muted/20 p-3 sm:grid-cols-[1fr_1fr_auto]">
      <Input value={sharedLanguage} onChange={event => setSharedLanguage(event.target.value)} placeholder="Shared language (optional)" />
      <Input type="number" min="0" value={sharedPrice} onChange={event => setSharedPrice(event.target.value)} placeholder="Shared price in KES (optional)" />
      <Button type="button" variant="outline" disabled={!rows.some(row => row.selected && row.status !== "saved")} onClick={() => setRows(previous => previous.map(row => row.selected && row.status !== "saved" ? { ...row, language: sharedLanguage || row.language, price: sharedPrice || row.price } : row))}>Apply to selected</Button>
    </div>
    {rows.map((row, index) => <div key={row.id} className="space-y-3 rounded-xl border border-border/70 p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2"><input type="checkbox" aria-label={`Select ${row.file.name}`} checked={row.selected} disabled={row.status === "saved"} onChange={event => updateRow(row.id, { selected: event.target.checked })} /><div className="min-w-0"><p className="truncate text-sm font-semibold">{row.file.name}</p><p className="text-xs text-muted-foreground">{(row.file.size / 1024 / 1024).toFixed(2)} MB</p></div></div>
        <div className="flex shrink-0 items-center gap-2 text-xs">
          {row.status === "saved" ? <><CheckCircle2 className="size-4 text-emerald-600" /> Draft saved</> : row.status === "uploading" ? <><Loader2 className="size-4 animate-spin" /> Uploading</> : row.status === "failed" ? <><AlertCircle className="size-4 text-destructive" /> Failed <Button size="sm" variant="outline" disabled={busy} onClick={() => void submit([row.id])}>Retry</Button></> : "Ready"}
          <Button size="icon" variant="ghost" disabled={busy || row.status === "saved"} onClick={() => setRows(previous => previous.filter(item => item.id !== row.id))}><Trash2 className="size-4" /></Button>
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <select aria-label={`Category ${index + 1}`} className="rounded-md border border-border bg-background px-3 py-2 text-sm" value={row.categoryId || categoryId} onChange={event => updateRow(row.id, { categoryId: event.target.value })}>
          <option value="">Choose category</option>
          {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select>
        <Input aria-label={`Title ${index + 1}`} value={row.title} onChange={event => updateRow(row.id, { title: event.target.value })} placeholder="Title" />
        <Input aria-label={`Language ${index + 1}`} value={row.language} onChange={event => updateRow(row.id, { language: event.target.value })} placeholder="Language" />
        <Input aria-label={`Duration ${index + 1}`} value={row.duration} onChange={event => updateRow(row.id, { duration: event.target.value })} placeholder="Duration (e.g. 3:45)" />
        <Input aria-label={`Accompaniment ${index + 1}`} value={row.accompaniment} onChange={event => updateRow(row.id, { accompaniment: event.target.value })} placeholder="Accompaniment" />
        <Input aria-label={`Voice parts ${index + 1}`} value={row.voiceParts} onChange={event => updateRow(row.id, { voiceParts: event.target.value })} placeholder="Voice parts, comma separated" />
        <Input aria-label={`Price ${index + 1}`} type="number" min="0" value={row.price} onChange={event => updateRow(row.id, { price: event.target.value })} placeholder="Price (KES)" />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-muted-foreground">Optional MIDI file<input type="file" accept=".mid,.midi,audio/midi,audio/x-midi" className="mt-1 block w-full text-sm" onChange={event => updateRow(row.id, { midiFile: event.target.files?.[0] || null })} /></label>
        <label className="text-xs text-muted-foreground">Optional cover image<input type="file" accept="image/*" className="mt-1 block w-full text-sm" onChange={event => updateRow(row.id, { coverFile: event.target.files?.[0] || null })} /></label>
      </div>
      <Textarea value={row.description} onChange={event => updateRow(row.id, { description: event.target.value })} placeholder="Description" rows={2} />
      {row.analysisNote ? <p className="text-xs text-muted-foreground">{row.analysisNote}</p> : null}
      {row.error ? <p className="text-xs text-destructive">{row.error}</p> : null}
    </div>)}
    <div className="flex flex-wrap justify-end gap-2 border-t border-border/60 pt-3">
      <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Close</Button>
      <Button type="button" onClick={() => void submit()} disabled={busy || readyRows.length === 0 || (!categoryId && !rows.some(row => row.categoryId))}>
        {busy ? <><Loader2 className="mr-2 size-4 animate-spin" />Uploading…</> : `Upload ${readyRows.length} draft(s)`}
      </Button>
    </div>
  </div>;
}
