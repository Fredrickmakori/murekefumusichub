import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Music, Plus, RefreshCw, Eye, EyeOff, Loader2, FileMusic } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/lib/supabase";
import { compositionService } from "@/services/api";
import { UploadComposition } from "@/app/components/UploadComposition";
import { Button } from "@/app/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/app/components/ui/dialog";
import { Input } from "@/app/components/ui/input";
import { Badge } from "@/app/components/ui/badge";
import { toast } from "sonner";

type Arrangement = {
  id: string; title: string; description?: string; price?: number;
  created_at?: string; is_published?: boolean; pdf_url?: string;
  language?: string; duration?: string;
  categories?: { name?: string | null } | null;
  composition_stats?: { views?: number; purchases?: number }[];
};

export default function ArrangerDashboard() {
  const { appUser, isLoading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Arrangement[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const loadArrangements = useCallback(async () => {
    if (!appUser?.auth_uid) return;
    setLoading(true);
    try {
      const { data: user, error: userError } = await supabase.from("users").select("id").eq("auth_uid", appUser.auth_uid).maybeSingle();
      if (userError || !user) throw new Error("Your user profile could not be found.");
      const { data: composer, error: composerError } = await supabase.from("composers").select("id").eq("user_id", user.id).single();
      if (composerError || !composer) throw new Error("An arranger profile is required to manage arrangements.");
      const { data, error } = await supabase.from("compositions")
        .select("id,title,description,price,created_at,is_published,pdf_url,language,duration,categories(name),composition_stats(views,purchases)")
        .eq("composer_id", composer.id).eq("deleted", false).order("created_at", { ascending: false });
      if (error) throw error;
      setRows((data || []).filter((item: any) => String(item?.categories?.name || "").trim().toLowerCase() === "arrangements"));
    } catch (error: any) {
      toast.error(error?.message || "Could not load your arrangements.");
      setRows([]);
    } finally { setLoading(false); }
  }, [appUser?.auth_uid]);

  useEffect(() => {
    if (authLoading) return;
    if (!appUser) { navigate("/login?next=%2Farranger", { replace: true }); return; }
    if (!appUser.roles?.some((role: string) => ["composer", "arranger", "admin"].includes(role))) {
      toast.error("You need an arranger or composer account to access this workspace.");
      navigate("/", { replace: true });
      return;
    }
    void loadArrangements();
  }, [appUser, authLoading, loadArrangements, navigate]);

  const togglePublished = async (row: Arrangement) => {
    setBusyId(row.id);
    try {
      await compositionService.update(row.id, { is_published: !row.is_published });
      setRows(previous => previous.map(item => item.id === row.id ? { ...item, is_published: !row.is_published } : item));
      toast.success(row.is_published ? "Arrangement unpublished." : "Arrangement published.");
    } catch (error: any) { toast.error(error?.message || "Could not update arrangement."); }
    finally { setBusyId(null); }
  };

  const visible = rows.filter(row => `${row.title} ${row.description || ""} ${row.language || ""}`.toLowerCase().includes(query.trim().toLowerCase()));

  if (authLoading) return <div className="flex min-h-[60vh] items-center justify-center"><Loader2 className="size-6 animate-spin" /></div>;

  return <main className="section-shell space-y-6 py-8">
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Creator workspace</p><h1 className="mt-2 text-3xl font-bold">Arranger Studio</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">Manage your arrangements independently from your original compositions. Your listings remain scoped to your arranger profile.</p></div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void loadArrangements()} disabled={loading}><RefreshCw className={`mr-2 size-4 ${loading ? "animate-spin" : ""}`} />Refresh</Button>
        <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
          <DialogTrigger asChild><Button><Plus className="mr-2 size-4" />Upload arrangement</Button></DialogTrigger>
          <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader><DialogTitle>Upload an arrangement</DialogTitle><DialogDescription>Use the existing secure PDF upload and metadata workflow.</DialogDescription></DialogHeader>
            <UploadComposition defaultCategoryName="arrangements" onClose={() => setUploadOpen(false)} />
          </DialogContent>
        </Dialog>
      </div>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Total arrangements</p><p className="mt-1 text-2xl font-bold">{rows.length}</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Published</p><p className="mt-1 text-2xl font-bold">{rows.filter(row => row.is_published).length}</p></CardContent></Card>
      <Card><CardContent className="p-4"><p className="text-sm text-muted-foreground">Drafts</p><p className="mt-1 text-2xl font-bold">{rows.filter(row => !row.is_published).length}</p></CardContent></Card>
    </div>
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Music className="size-5 text-primary" />Your arrangements</CardTitle><CardDescription>Only arrangements owned by your composer profile are shown here.</CardDescription><Input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search your arrangements…" /></CardHeader>
      <CardContent>
        {loading ? <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin" /></div> : visible.length === 0 ? <div className="py-12 text-center"><FileMusic className="mx-auto size-9 text-muted-foreground" /><p className="mt-3 font-medium">No arrangements found</p><p className="mt-1 text-sm text-muted-foreground">Upload your first arrangement or adjust your search.</p></div> : <div className="space-y-3">
          {visible.map(row => <div key={row.id} className="flex flex-col gap-4 rounded-xl border border-border/70 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{row.title}</h3><Badge variant={row.is_published ? "default" : "secondary"}>{row.is_published ? "Published" : "Draft"}</Badge></div><p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{row.description || "No description yet."}</p><p className="mt-2 text-xs text-muted-foreground">{row.language || "Language not set"} · {row.duration || "Duration not set"} · {Number(row.composition_stats?.[0]?.views || 0)} views · {Number(row.composition_stats?.[0]?.purchases || 0)} purchases</p></div>
            <div className="flex shrink-0 items-center gap-2"><Button size="sm" variant="outline" disabled={busyId === row.id} onClick={() => void togglePublished(row)}>{busyId === row.id ? <Loader2 className="mr-2 size-4 animate-spin" /> : row.is_published ? <EyeOff className="mr-2 size-4" /> : <Eye className="mr-2 size-4" />}{row.is_published ? "Unpublish" : "Publish"}</Button>{row.pdf_url ? <Button size="sm" variant="ghost" onClick={() => window.open(row.pdf_url, "_blank", "noopener,noreferrer")}>View PDF</Button> : null}</div>
          </div>)}
        </div>}
      </CardContent>
    </Card>
  </main>;
}
