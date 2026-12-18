import type {
  AccountKey,
  AccountRecord,
  DirectUploadAttachment,
  GroupChatMessage,
  GroupChatRecord,
  GroupMemberRole,
  ManagerSnapshot,
  PickedLocalAttachment,
  ThemeMode,
} from "../types";
import { IC } from "./icons";
import "./ui.css";

export interface AkVpnProfile { id: string; name: string; endpoint: string }
export interface AkVpnState {
  enabled: boolean;
  killSwitch: boolean;
  selectedId: string | null;
  profiles: AkVpnProfile[];
  status: "off" | "connecting" | "connected" | "error";
  exitIp: string | null;
  exitLocation: string | null;
  error: string | null;
}

export interface AkCtx {
  call(cmd: string, args?: Record<string, unknown>): Promise<boolean>;
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  renderText(content: string, aliases: string[]): string;
  aliases(s: ManagerSnapshot, g: GroupChatRecord): string[];
  tokenPct(a: AccountRecord): number | null;
  tb(text: string): string;
  unread(key: string): number;
  clearUnread(key: string): void;
  vpn(): AkVpnState | null;
  vpnBusy(): boolean;
  vpnError(): string | null;
  refreshVpn(): void;
  protocolOn(): boolean;
  vpnCall(cmd: string, args: Record<string, unknown>, okMsg?: string): Promise<void>;
  themeMode(): ThemeMode;
  cycleTheme(): void;
  openAccountPage(a: AccountRecord): Promise<void>;
  openSettings(): void;
  openProxyPool(): void;
  openAddAccount(): void;
}

type Open = { k: "d"; key: AccountKey } | { k: "g"; id: string } | null;
type Flow = "seq" | "par" | "turn";
interface ModeCfg { all: boolean; targets: string[]; flow: Flow; turn: number }
interface MsgMeta { r?: string; pin?: boolean; star?: boolean }
type Sheet =
  | { t: "mode" } | { t: "ginfo" } | { t: "addm" } | { t: "gmenu" }
  | { t: "msg"; id: string } | { t: "agent"; key: AccountKey }
  | { t: "newg" } | { t: "vpn" } | { t: "tpl" } | { t: "attach" } | { t: "member"; key: AccountKey };

const K_MODE = "agenku.mode.v1";
const K_MSG = "agenku.msgMeta.v1";
const K_PIN = "agenku.pins.v1";
const K_DRAFT = "agenku.draft.v1";
const K_ADMIN = "agenku.groupMeta.v1";

const st = {
  tab: "chat" as "chat" | "tools" | "me",
  top: "all" as "all" | "groups" | "agents",
  open: null as Open,
  sheet: null as Sheet | null,
  chatSearchOn: false,
  chatSearch: "",
  listSearch: "",
  reply: null as { id: string; text: string } | null,
  atts: [] as PickedLocalAttachment[],
  pickQ: null as string | null,
  busy: false,
  newgSel: [] as string[],
  newgName: "",
  forceBottom: false,
};

let S: ManagerSnapshot;
let C: AkCtx;
let root: HTMLElement;
let toastTimer = 0;
let selfBack = 0;
let lastChatKey = "";
let modeCfg: Record<string, ModeCfg> = load(K_MODE, {});
let msgMeta: Record<string, MsgMeta> = load(K_MSG, {});
let pins: string[] = load(K_PIN, []);
let drafts: Record<string, string> = load(K_DRAFT, {});
let adminMeta: Record<string, string[]> = load(K_ADMIN, {});

function load<T>(key: string, def: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : def;
  } catch {
    return def;
  }
}
function save(key: string, v: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* penyimpanan penuh */ }
}
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const ks = (k: AccountKey): string => `${k.providerId}:${k.uuid}`;
const same = (a?: AccountKey | null, b?: AccountKey | null): boolean =>
  !!a && !!b && a.providerId === b.providerId && a.uuid === b.uuid;
const PAL = ["#00a884", "#378ADD", "#D85A30", "#7F77DD", "#D4537E", "#1D9E75", "#BA7517", "#185FA5"];
function colorOf(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return PAL[h % PAL.length];
}
const initial = (n: string): string => (n.trim()[0] ?? "?").toUpperCase();
function hhmm(ms: number): string {
  return new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }).replace(".", ":");
}
function dayLabel(ms: number): string {
  const d = new Date(ms);
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const diff = Math.round((t0.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
  if (diff === 0) return "Hari ini";
  if (diff === 1) return "Kemarin";
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
}
function listTime(ms: number): string {
  const diff = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86400000);
  if (diff === 0) return hhmm(ms);
  if (diff === 1) return "Kemarin";
  return new Date(ms).toLocaleDateString("id-ID", { day: "numeric", month: "short" });
}
function plain(s: string): string {
  return s.replace(/```[\s\S]*?```/g, "[kode]").replace(/[*_`#>|]/g, "").replace(/\s+/g, " ").trim();
}

function accs(): AccountRecord[] {
  const m = S.accounts.filter((a) => a.providerId === "muse");
  return m.length > 0 ? m : S.accounts;
}
function findAcc(k: AccountKey): AccountRecord | undefined {
  return S.accounts.find((a) => same(a, k));
}
function nameOfAcc(a: AccountRecord | undefined): string {
  if (!a) return "Agen";
  const al = (a.alias || "").trim();
  if (al) return al.includes("@") ? al.split("@")[0] || al : al;
  const i = accs().findIndex((x) => same(x, a));
  return `Muse ${i + 1}`;
}
function nameOfKey(k: AccountKey): string {
  const a = findAcc(k);
  if (a) return nameOfAcc(a);
  const ext = S.externalAgents.find((e) => e.id === k.uuid);
  return ext?.name ?? k.uuid.slice(0, 6);
}
function roleOf(g: GroupChatRecord, k: AccountKey): string {
  return g.memberRoles.find((r) => same(r.member, k))?.role?.trim() ?? "";
}
function directOf(a: AccountRecord) {
  return S.cueDirectChats?.find((c) => (c.providerId ?? "cue") === a.providerId && c.accountUuid === a.uuid);
}
function groupById(id: string): GroupChatRecord | undefined {
  return S.groupChats.find((g) => g.id === id);
}
const chatKey = (o: NonNullable<Open>): string => (o.k === "g" ? `group:${o.id}` : `direct:${o.key.providerId}:${o.key.uuid}`);
const unreadKey = (o: NonNullable<Open>): string => (o.k === "g" ? `group:${o.id}` : `acc:${o.key.providerId}:${o.key.uuid}`);
const PENDING = new Set(["queued", "sending", "streaming"]);

function avatar(name: string, seed: string, cls = ""): string {
  return `<div class="ak2-av ${cls}" style="background:${colorOf(seed)}">${esc(initial(name))}</div>`;
}
const clampPct = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));
const tone = (p: number): string => (p <= 15 ? "low" : p <= 35 ? "mid" : "");
function bar(p: number): string {
  return `<div class="ak2-tok ${tone(p)}"><i style="width:${p}%"></i></div>`;
}
/** Sisa token utama + token tambahan. full=true menambah nilai dan waktu reset. */
function tokenBar(a: AccountRecord, full = false): string {
  const d = a.quotaDetail;
  const main = C.tokenPct(a);
  const reset = d?.planSubtext ? C.tb(d.planSubtext) : "";
  const extraPct = d && d.extraUsedPercent != null ? clampPct(100 - d.extraUsedPercent) : null;
  const extraVal = d?.extraValue ? C.tb(d.extraValue) : "";
  const extraSub = d?.extraSubtext ? C.tb(d.extraSubtext) : "";
  const hasExtra = extraPct !== null || !!extraVal;
  const sub = full ? "ak2-sub wrap" : "ak2-sub";
  let out = "";
  if (main !== null) {
    out += `${bar(main)}<div class="${sub}" style="margin-top:2px">Token utama ${main}%${full && d?.planValue ? ` · ${esc(C.tb(d.planValue))}` : ""}${reset ? ` · ${esc(reset)}` : ""}</div>`;
  } else if (!hasExtra) {
    out += `<div class="ak2-sub">${esc(a.quotaText || "Sisa token belum tersinkron")}</div>`;
  }
  if (hasExtra) {
    out += `<div style="margin-top:6px">${extraPct !== null ? bar(extraPct) : ""}<div class="${sub}" style="margin-top:2px">Token tambahan${extraPct !== null ? ` ${extraPct}%` : ""}${extraVal ? ` · ${esc(extraVal)}` : ""}${full && extraSub ? ` · ${esc(extraSub)}` : ""}</div></div>`;
  }
  return out;
}

/* ---------------- daftar ---------------- */
interface Item {
  id: string; kind: "g" | "d"; name: string; seed: string; prev: string; err: boolean;
  ts: number; unread: number; pinned: boolean; open: NonNullable<Open>;
}
function lastPreview(msgs: GroupChatMessage[], group: boolean): { prev: string; err: boolean; ts: number } {
  const m = msgs[msgs.length - 1];
  if (!m) return { prev: "Belum ada pesan", err: false, ts: 0 };
  if (PENDING.has(m.status) && !m.content.trim()) return { prev: `${group && m.role !== "user" && m.senderName ? m.senderName + " " : ""}sedang mengetik…`, err: false, ts: m.createdAtMs };
  if (m.status === "error" || m.status === "needs_auth") return { prev: m.status === "needs_auth" ? "Perlu login ulang" : "Pesan gagal dikirim", err: true, ts: m.createdAtMs };
  const who = group && m.role !== "user" ? `${m.senderName}: ` : m.role === "user" ? "Anda: " : "";
  const txt = plain(m.content) || (m.media && m.media.length > 0 ? "Lampiran" : "");
  return { prev: who + txt, err: false, ts: m.createdAtMs };
}
function buildItems(): Item[] {
  const out: Item[] = [];
  if (st.top !== "agents") {
    for (const g of S.groupChats) {
      const p = lastPreview(g.messages, true);
      const o: NonNullable<Open> = { k: "g", id: g.id };
      out.push({ id: `g:${g.id}`, kind: "g", name: g.name, seed: g.id, ...p, ts: p.ts || g.createdAtMs, unread: C.unread(unreadKey(o)), pinned: pins.includes(`g:${g.id}`), open: o });
    }
  }
  if (st.top === "all") {
    for (const a of accs()) {
      const d = directOf(a);
      const p = { prev: a.authState === "authenticated" ? "Ketuk untuk membuka Muse" : "Perlu login ulang", err: a.authState !== "authenticated", ts: lastPreview(d?.messages ?? [], false).ts };
      const o: NonNullable<Open> = { k: "d", key: { providerId: a.providerId, uuid: a.uuid } };
      out.push({ id: `d:${ks(a)}`, kind: "d", name: nameOfAcc(a), seed: ks(a), ...p, ts: p.ts, unread: C.unread(unreadKey(o)), pinned: pins.includes(`d:${ks(a)}`), open: o });
    }
  }
  const q = st.listSearch.trim().toLowerCase();
  const f = q ? out.filter((i) => i.name.toLowerCase().includes(q) || i.prev.toLowerCase().includes(q)) : out;
  return f.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.ts - a.ts);
}
function renderList(): string {
  if (st.top === "agents") return renderAgents();
  const items = buildItems();
  const search = "";
  if (items.length === 0) {
    const msg = st.top === "groups"
      ? `<b>Belum ada grup</b>Ketuk tombol hijau untuk membuat grup agen.`
      : `<b>Belum ada obrolan</b>Tambahkan akun Muse di tab Agen, lalu mulai mengobrol.`;
    return `${search}<div class="ak2-empty">${msg}</div>`;
  }
  return search + items.map((i) => `
    <button class="ak2-row" data-act="open" data-id="${esc(i.id)}">
      ${i.kind === "g" ? avatar(i.name, i.seed) : avatar(i.name, i.seed)}
      <div class="ak2-mid"><div class="ak2-name">${i.kind === "g" ? "" : ""}${esc(i.name)}</div>
        <div class="ak2-sub ${i.err ? "err" : ""}">${esc(i.prev)}</div></div>
      <div class="ak2-meta"><span>${i.ts ? listTime(i.ts) : ""}</span>
        ${i.unread > 0 ? `<span class="ak2-badge">${i.unread > 99 ? "99+" : i.unread}</span>` : i.pinned ? `<span style="width:16px;height:16px;display:inline-flex">${IC.pin}</span>` : ""}</div>
    </button>`).join("");
}
function renderAgents(): string {
  const list = accs();
  if (list.length === 0) return `<div class="ak2-empty"><b>Belum ada agen</b>Ketuk tombol hijau untuk menambahkan akun Muse.</div>`;
  return list.map((a) => {
    const n = nameOfAcc(a);
    const out = a.authState !== "authenticated";
    return `<button class="ak2-row" data-act="agent" data-k="${esc(ks(a))}">
      ${avatar(n, ks(a))}
      <div class="ak2-mid"><div class="ak2-name">${esc(n)}</div>
        ${out ? `<div class="ak2-sub err">Perlu login</div>` : tokenBar(a)}</div>
      <div class="ak2-meta">${out ? `<span class="ak2-pill err">Keluar</span>` : `<span class="ak2-pill ok">Aktif</span>`}</div>
    </button>`;
  }).join("");
}

/* ---------------- tab Tools & Saya ---------------- */
function renderTools(): string {
  const tool = (act: string, ic: string, tt: string, sub: string) =>
    `<button class="ak2-opt" data-act="${act}"><span class="ak2-ic">${ic}</span><span class="grow">${tt}<small>${sub}</small></span></button>`;
  const g = S.groupChats.length;
  return `
    <div class="ak2-sh">Grup</div>
    <div class="ak2-card">
      ${tool("tool-newg", IC.groupPlus, "Buat grup baru", "Pilih agen dan beri nama")}
      ${tool("tool-members", IC.users, "Info dan anggota grup", g ? `${g} grup` : "Belum ada grup")}
    </div>
    <div class="ak2-sh">Bantuan percakapan</div>
    <div class="ak2-card">
      ${tool("tool-sum", IC.sum, "Ringkas", "Minta ringkasan percakapan terakhir")}
      ${tool("tool-concl", IC.note, "Kesimpulan", "Minta kesimpulan dan langkah lanjut")}
      ${tool("tool-find", IC.find, "Cari pesan", "Cari di percakapan yang terbuka")}
      ${tool("tool-export", IC.export, "Ekspor", "Salin percakapan sebagai teks")}
      ${tool("tool-tpl", IC.tpl, "Template perintah", "Sisipkan perintah siap pakai")}
    </div>`;
}
function renderMe(): string {
  const v = C.vpn();
  let vpn = "";
  if (!v) {
    vpn = `<div class="ak2-sh">VPN</div><div class="ak2-card"><div class="ak2-vpnhead"><span class="ak2-ic">${IC.shield}</span>
      <div class="ak2-mid"><div class="ak2-name">VPN</div><div class="ak2-sub err">Belum bisa dimuat${C.vpnError() ? `: ${esc(C.vpnError() ?? "")}` : ""}</div></div></div>
      <button class="ak2-opt" data-act="vpn-reload"><span class="grow">Coba muat lagi</span></button></div>`;
  } else {
    const sel = v.profiles.find((p) => p.id === v.selectedId) ?? v.profiles[0];
    const pill = v.status === "connected" ? `<span class="ak2-pill ok">Terhubung</span>` : v.status === "connecting" ? `<span class="ak2-pill">Menyambung</span>` : v.status === "error" ? `<span class="ak2-pill err">Gagal</span>` : `<span class="ak2-pill">Mati</span>`;
    vpn = `
    <div class="ak2-sh">VPN</div>
    <div class="ak2-card">
      <div class="ak2-vpnhead"><span class="ak2-ic">${IC.shield}</span>
        <div class="ak2-mid"><div class="ak2-name">VPN</div>
          <div class="ak2-sub">${sel ? esc(sel.name) : "Belum ada konfigurasi"}${v.exitIp ? ` · ${esc(v.exitIp)}` : ""}</div></div>
        ${pill}
        <button class="ak2-sw ${v.enabled ? "on" : ""}" data-act="vpn-toggle" aria-label="Nyalakan VPN"></button></div>
      ${v.error ? `<div class="ak2-opt" style="color:var(--danger)"><span class="grow">${esc(v.error)}</span></div>` : ""}
      <div class="ak2-opt"><span class="grow">Blokir bila VPN putus<small>Koneksi diputus jika VPN mati</small></span>
        <button class="ak2-sw ${v.killSwitch ? "on" : ""}" data-act="vpn-kill" aria-label="Blokir bila VPN putus"></button></div>
      <button class="ak2-opt" data-act="vpn-open"><span class="ak2-ic">${IC.globe}</span><span class="grow">Kelola konfigurasi<small>${v.profiles.length} tersimpan · impor .conf WireGuard</small></span></button>
    </div>`;
  }
  const dark = document.documentElement.dataset.theme === "dark";
  const tm = C.themeMode();
  return `
    <div class="ak2-center">${avatar("Fhan", "fhan", "lg")}<div class="ak2-name">Fhan</div><div class="ak2-sub">AgenKu</div></div>
    ${vpn}
    <div class="ak2-sh">Pengaturan</div>
    <div class="ak2-card">
      <button class="ak2-opt" data-act="theme"><span class="ak2-ic">${dark ? IC.moon : IC.sun}</span><span class="grow">Tampilan<small>${tm === "system" ? "Ikuti sistem" : tm === "dark" ? "Gelap" : "Terang"} · ketuk untuk ganti</small></span></button>
      <button class="ak2-opt" data-act="proxy"><span class="ak2-ic">${IC.globe}</span><span class="grow">Proxy per agen<small>Pool proxy dan node</small></span></button>
      <button class="ak2-opt" data-act="settings"><span class="ak2-ic">${IC.lock}</span><span class="grow">Keamanan dan sinkronisasi<small>Pengaturan lengkap aplikasi</small></span></button>
    </div>`;
}

/* ---------------- layar utama ---------------- */
function paintHome(): void {
  const title = st.tab === "chat" ? "AgenKu" : st.tab === "tools" ? "Tools" : "Saya";
  q("#ak2-htitle").textContent = title;
  const dark = document.documentElement.dataset.theme === "dark";
  q("#ak2-hact").innerHTML = `<button class="ak2-ib" data-act="theme" aria-label="Ganti tampilan">${dark ? IC.sun : IC.moon}</button>`;
  q("#ak2-tabs").innerHTML = st.tab === "chat"
    ? (["all", "groups", "agents"] as const).map((t) => `<button class="ak2-tab ${st.top === t ? "on" : ""}" data-act="top" data-v="${t}">${t === "all" ? "Obrolan" : t === "groups" ? "Grup" : "Agen"}</button>`).join("")
    : "";
  const body = q("#ak2-body");
  const keep = body.scrollTop;
  const sw = q("#ak2-sw");
  sw.hidden = !(st.tab === "chat" && st.top !== "agents");
  body.innerHTML = st.tab === "chat" ? renderList() : st.tab === "tools" ? renderTools() : renderMe();
  body.scrollTop = keep;
  const fab = q("#ak2-fab");
  const showFab = st.tab === "chat";
  fab.hidden = !showFab;
  fab.innerHTML = st.top === "groups" ? IC.groupPlus : st.top === "agents" ? IC.userPlus : IC.chatPlus;
  fab.setAttribute("aria-label", st.top === "groups" ? "Buat grup" : st.top === "agents" ? "Tambah agen" : "Obrolan baru");
  const v = C.vpn();
  q("#ak2-nav").innerHTML = ([
    ["chat", IC.chat, "Chat"], ["tools", IC.tools, "Tools"], ["me", IC.me, "Saya"],
  ] as const).map(([k, ic, lb]) => `<button class="${st.tab === k ? "on" : ""}" data-act="tab" data-v="${k}">${ic}<span>${lb}</span>${k === "me" && v?.enabled && v.status === "connected" ? `<i class="ak2-dot"></i>` : ""}</button>`).join("");
}
function q(sel: string): HTMLElement {
  return root.querySelector<HTMLElement>(sel) as HTMLElement;
}

/* ---------------- layar percakapan ---------------- */
interface ChatView {
  title: string; sub: string; seed: string; msgs: GroupChatMessage[]; group: GroupChatRecord | null; acc: AccountRecord | null;
}
function chatView(): ChatView | null {
  const o = st.open;
  if (!o) return null;
  if (o.k === "g") {
    const g = groupById(o.id);
    if (!g) return null;
    const names = g.members.map((m) => nameOfKey(m));
    return { title: g.name, sub: names.length > 4 ? `${names.slice(0, 4).join(", ")} +${names.length - 4}` : names.join(", "), seed: g.id, msgs: g.messages, group: g, acc: null };
  }
  const a = findAcc(o.key);
  if (!a) return null;
  const out = a.authState !== "authenticated";
  return { title: nameOfAcc(a), sub: out ? "Perlu login" : (C.tokenPct(a) !== null ? `Sisa token ${C.tokenPct(a)}%` : "Muse"), seed: ks(a), msgs: directOf(a)?.messages ?? [], group: null, acc: a };
}
function modeOf(g: GroupChatRecord): ModeCfg {
  const m = modeCfg[g.id];
  const valid = m?.targets.filter((t) => g.members.some((x) => ks(x) === t)) ?? [];
  const flow: Flow = m?.flow === "turn" ? "turn" : g.workflowMode === "a2a_relay" ? "seq" : "par";
  return { all: m ? m.all || valid.length === 0 : true, targets: valid, flow, turn: m?.turn ?? 0 };
}
function modeLabel(g: GroupChatRecord): string {
  const m = modeOf(g);
  const who = m.all ? "Semua" : m.targets.length === 1 ? nameOfKey(g.members.find((x) => ks(x) === m.targets[0]) as AccountKey) : `${m.targets.length} agen`;
  const how = m.flow === "seq" ? "Estafet" : m.flow === "turn" ? "Bergantian" : "Sekaligus";
  return `<b>${esc(who)}</b> · ${how}`;
}
function msgHtml(m: GroupChatMessage, v: ChatView, prevDay: { d: string }, aliases: string[]): string {
  let out = "";
  const d = dayLabel(m.createdAtMs);
  if (d !== prevDay.d) { prevDay.d = d; out += `<div class="ak2-day">${esc(d)}</div>`; }
  const mine = m.role === "user";
  const meta = msgMeta[m.id] ?? {};
  const g = v.group;
  const who = g && !mine ? `<div class="ak2-who" style="color:${colorOf(m.sender ? ks(m.sender) : m.senderName)}">${esc(m.senderName || (m.sender ? nameOfKey(m.sender) : "Agen"))}${m.sender && roleOf(g, m.sender) ? `<span class="ak2-role">${esc(roleOf(g, m.sender))}</span>` : ""}${(m.hopDepth ?? 0) > 0 ? `<span class="ak2-role">Estafet ${m.hopDepth}</span>` : ""}</div>` : "";
  const quoted = m.replyToId ? v.msgs.find((x) => x.id === m.replyToId) : undefined;
  const quote = quoted ? `<div class="ak2-quote">${esc(plain(quoted.content).slice(0, 90))}</div>` : "";
  const media = (m.media ?? []).map((x) => `<div class="ak2-chip">${IC.clip.replace('<svg ', '<svg style="width:15px;height:15px" ')}${esc(x.name || x.kind)}</div>`).join("");
  const pending = PENDING.has(m.status);
  const body = m.content ? C.renderText(m.content, aliases) : pending ? `<span style="color:var(--tx2)">Sedang menulis…</span>` : "";
  const bad = m.status === "error" || m.status === "needs_auth";
  const err = bad ? `<div class="ak2-errtxt">${esc(m.status === "needs_auth" ? "Perlu login ulang untuk agen ini." : (m.error || "Pesan gagal diproses."))}</div>
    <button class="ak2-retry" data-act="retry" data-id="${esc(m.id)}">${IC.retry.replace('<svg ', '<svg style="width:16px;height:16px" ')}Coba lagi</button>` : "";
  out += `<div class="ak2-m ${mine ? "out" : "in"} ${meta.pin ? "pin" : ""}" data-mid="${esc(m.id)}">
    <div class="ak2-bub">${who}${quote}<div class="ak2-txt ak2-sel" data-mtxt>${body}</div>${media}${err}
      <div class="ak2-foot">${meta.star ? "★" : ""}${meta.pin ? "Disematkan" : ""}<span>${hhmm(m.createdAtMs)}</span></div></div>
    ${meta.r ? `<div class="ak2-react">${esc(meta.r)}</div>` : ""}</div>`;
  return out;
}
function paintChat(): void {
  const v = chatView();
  const scr = q("#ak2-chat");
  if (!st.open || !v) { scr.hidden = true; q("#ak2-home").hidden = false; return; }
  q("#ak2-home").hidden = true;
  scr.hidden = false;
  const key = chatKey(st.open);
  const first = key !== lastChatKey;
  if (first) {
    lastChatKey = key;
    st.forceBottom = true;
    st.reply = null; st.atts = []; st.pickQ = null; st.chatSearchOn = false; st.chatSearch = "";
    const ta = q("#ak2-ta") as HTMLTextAreaElement;
    ta.value = drafts[key] ?? "";
    autosize(ta);
  }
  C.clearUnread(unreadKey(st.open));
  q("#ak2-ctop").innerHTML = `
    <button class="ak2-ib" data-act="back" aria-label="Kembali">${IC.back}</button>
    <button class="ak2-chat-id" data-act="${v.group ? "ginfo" : "agent-open"}">
      ${avatar(v.title, v.seed, "sm")}
      <div class="ak2-mid" style="min-width:0"><div class="ak2-name">${esc(v.title)}</div><div class="ak2-sub">${esc(v.sub)}</div></div></button>
    <button class="ak2-ib" data-act="csearch" aria-label="Cari pesan">${IC.search}</button>
    <button class="ak2-ib" data-act="${v.group ? "gmenu" : "dmenu"}" aria-label="Menu">${IC.more}</button>`;
  q("#ak2-csearch").innerHTML = st.chatSearchOn
    ? `<div class="ak2-sbar"><input id="ak2-cs" placeholder="Cari di percakapan ini" value="${esc(st.chatSearch)}"><button class="ak2-ib" style="color:var(--tx2)" data-act="csearch-x" aria-label="Tutup pencarian">${IC.x}</button></div>` : "";
  if (st.chatSearchOn && first === false && document.activeElement?.id !== "ak2-cs") (q("#ak2-cs") as HTMLInputElement | null)?.focus();
  const pinned = v.msgs.filter((m) => msgMeta[m.id]?.pin).slice(-1)[0];
  q("#ak2-pinbar").innerHTML = pinned ? `<div class="ak2-pinbar">${IC.pin.replace('<svg ', '<svg style="width:16px;height:16px" ')}<span>${esc(plain(pinned.content).slice(0, 120))}</span></div>` : "";

  const box = q("#ak2-msgs");
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
  const aliases = v.group ? C.aliases(S, v.group) : [];
  const needle = st.chatSearch.trim().toLowerCase();
  let list = v.msgs.slice(-200);
  if (needle) list = list.filter((m) => m.content.toLowerCase().includes(needle));
  const pd = { d: "" };
  box.dataset.chatKey = key;
  box.innerHTML = list.length === 0
    ? `<div class="ak2-empty" style="margin:auto"><b>${needle ? "Tidak ada hasil" : "Belum ada pesan"}</b>${needle ? "Coba kata kunci lain." : v.group ? "Tulis pesan atau ketik @ untuk menyebut agen." : "Tulis pesan untuk memulai."}</div>`
    : list.map((m) => msgHtml(m, v, pd, aliases)).join("");
  const wantBottom = st.forceBottom || (atBottom && !needle);
  st.forceBottom = false;

  const pend = v.msgs.filter((m) => m.role !== "user" && PENDING.has(m.status));
  const ty = q("#ak2-typing");
  if (pend.length > 0) {
    const names = Array.from(new Set(pend.map((m) => m.senderName || v.title)));
    ty.hidden = false;
    ty.innerHTML = `<span class="dots"><i></i><i></i><i></i></span><span>${esc(names.slice(0, 3).join(", "))}${names.length > 3 ? ` +${names.length - 3}` : ""} sedang mengetik…</span>${v.acc ? `<button class="ak2-stop" data-act="stop" data-id="${esc(pend[pend.length - 1].id)}">${IC.stop}Stop</button>` : ""}`;
  } else { ty.hidden = true; ty.innerHTML = ""; }

  const x: string[] = [];
  if (st.reply) x.push(`<div class="ak2-replybar">${IC.reply.replace('<svg ', '<svg style="width:18px;height:18px" ')}<span>${esc(st.reply.text)}</span><button class="ak2-ib" style="width:30px;height:30px" data-act="reply-x" aria-label="Batalkan balasan">${IC.x}</button></div>`);
  if (st.atts.length > 0) x.push(`<div class="ak2-atts">${st.atts.map((a, i) => `<span class="ak2-chip">${esc(a.name)}<button data-act="att-x" data-i="${i}" aria-label="Hapus lampiran" style="width:18px;height:18px;display:inline-flex">${IC.x}</button></span>`).join("")}</div>`);
  if (v.group && modeOf(v.group).flow === "seq") x.push(`<div class="ak2-hand"><span>Serahkan ke:</span>${v.group.members.map((mm) => `<button data-act="hand" data-k="${esc(ks(mm))}">${esc(nameOfKey(mm))}</button>`).join("")}</div>`);
  if (v.group) x.push(`<button class="ak2-modebtn" data-act="mode">${IC.users}<span>Dijawab: ${modeLabel(v.group)}</span></button>`);
  q("#ak2-compx").innerHTML = x.join("");
  if (wantBottom) box.scrollTop = box.scrollHeight;
  const ta = q("#ak2-ta") as HTMLTextAreaElement;
  ta.placeholder = v.group ? "Ketik pesan atau @" : "Ketik pesan";
  paintPicker(v);
}
function paintPicker(v: ChatView): void {
  const w = q("#ak2-pickw");
  if (st.pickQ === null || !v.group) { w.innerHTML = ""; return; }
  const needle = st.pickQ.toLowerCase();
  const opts: { label: string; ins: string; sub: string }[] = [{ label: "semua", ins: "@semua ", sub: "Semua agen menjawab" }];
  for (const m of v.group.members) {
    const a = findAcc(m);
    const alias = (a?.alias || nameOfKey(m)).trim();
    opts.push({ label: nameOfKey(m), ins: `@${alias.replace(/\s+/g, "_")} `, sub: roleOf(v.group, m) || "Agen" });
  }
  const f = opts.filter((o) => o.label.toLowerCase().includes(needle));
  w.innerHTML = f.length === 0 ? "" : `<div class="ak2-pick">${f.map((o) => `<button data-act="pick" data-ins="${esc(o.ins)}">${avatar(o.label, o.label, "sm")}<span><b>@${esc(o.label)}</b><br><span class="ak2-sub">${esc(o.sub)}</span></span></button>`).join("")}</div>`;
}
function autosize(ta: HTMLTextAreaElement): void {
  ta.style.height = "24px";
  ta.style.height = `${Math.min(ta.scrollHeight, 112)}px`;
}

/* ---------------- sheet ---------------- */
function opt(act: string, extra: string, label: string, sub = "", cls = ""): string {
  return `<button class="ak2-opt ${cls}" data-act="${act}" ${extra}><span class="grow">${label}${sub ? `<small>${sub}</small>` : ""}</span></button>`;
}
function renderSheet(): string {
  const sh = st.sheet;
  if (!sh) return "";
  let inner = "";
  const v = chatView();
  if (sh.t === "mode" && v?.group) {
    const g = v.group; const m = modeOf(g);
    inner = `<div class="ak2-sh">Siapa yang menjawab</div>
      <button class="ak2-opt" data-act="m-all"><span class="ak2-radio ${m.all ? "on" : ""}"></span><span class="grow">Semua agen</span></button>
      ${g.members.map((x) => `<div class="ak2-opt"><button class="ak2-opt" style="padding:0;min-height:0;width:auto;flex:1" data-act="m-tog" data-k="${esc(ks(x))}"><span class="ak2-chk ${!m.all && m.targets.includes(ks(x)) ? "on" : ""}"></span><span class="grow">${esc(nameOfKey(x))}${roleOf(g, x) ? `<small>${esc(roleOf(g, x))}</small>` : ""}</span></button><button class="ak2-pill" data-act="m-only" data-k="${esc(ks(x))}">Dia saja</button></div>`).join("")}
      <div class="ak2-sh">Cara menjawab</div>
      ${([["seq", "Estafet", "Agen boleh memanggil rekan dengan menulis @nama di akhir jawabannya"], ["par", "Sekaligus", "Pendapat terpisah, agen tidak saling memanggil"], ["turn", "Bergantian", "Satu agen per pesan, hemat token"]] as const).map(([f, l, s]) => `<button class="ak2-opt" data-act="m-flow" data-v="${f}"><span class="ak2-radio ${m.flow === f ? "on" : ""}"></span><span class="grow">${l}<small>${s}</small></span></button>`).join("")}
      ${m.flow === "seq" ? `<div class="ak2-sh">Maksimal estafet berantai</div>${[1, 2, 3].map((n) => `<button class="ak2-opt" data-act="m-hops" data-v="${n}"><span class="ak2-radio ${(g.maxRelayHops ?? 2) === n ? "on" : ""}"></span><span class="grow">${n} kali<small>${n === 1 ? "Satu agen memanggil satu rekan" : n === 2 ? "A memanggil B, B memanggil C" : "Rantai terpanjang (3 sambungan)"}</small></span></button>`).join("")}` : ""}
      <div class="ak2-btns"><button class="ak2-btn" data-act="sheet-x">Selesai</button></div>`;
  } else if (sh.t === "ginfo" && v?.group) {
    const g = v.group; const adm = adminMeta[g.id] ?? [];
    inner = `<div class="ak2-center">${avatar(g.name, g.id, "lg")}<div class="ak2-name" style="font-size:19px">${esc(g.name)}</div><div class="ak2-sub">${g.members.length} anggota</div></div>
      <label class="ak2-field">Nama grup<input id="ak2-gname" value="${esc(g.name)}" maxlength="60"></label>
      <div class="ak2-btns"><button class="ak2-btn ghost" data-act="g-rename">Simpan nama</button></div>
      <div class="ak2-sh">Anggota</div>
      ${g.members.map((x) => `<button class="ak2-opt" data-act="member" data-k="${esc(ks(x))}">${avatar(nameOfKey(x), ks(x), "sm")}<span class="grow">${esc(nameOfKey(x))}<small>${esc(roleOf(g, x) || "Agen")}</small></span>${adm.includes(ks(x)) ? `<span class="ak2-pill ok">Admin</span>` : ""}</button>`).join("")}
      ${opt("addm-open", "", "Tambah anggota")}
      ${opt("mode", "", "Mode jawaban", modeLabel(g).replace(/<[^>]+>/g, ""))}
      ${opt("g-clear", "", "Hapus semua pesan", "", "danger")}
      ${opt("g-del", "", "Hapus grup", "", "danger")}`;
  } else if (sh.t === "member" && v?.group) {
    const g = v.group; const adm = adminMeta[g.id] ?? []; const k = ks(sh.key);
    inner = `<div class="ak2-center">${avatar(nameOfKey(sh.key), k, "lg")}<div class="ak2-name" style="font-size:18px">${esc(nameOfKey(sh.key))}</div></div>
      ${opt("m-admin", `data-k="${esc(k)}"`, adm.includes(k) ? "Turunkan dari admin" : "Jadikan admin")}
      ${opt("agent", `data-k="${esc(k)}"`, "Atur peran dan nama agen")}
      ${opt("m-remove", `data-k="${esc(k)}"`, "Keluarkan dari grup", "", "danger")}`;
  } else if (sh.t === "addm" && v?.group) {
    const g = v.group;
    const cand = accs().filter((a) => !g.members.some((m) => same(m, a)));
    inner = `<div class="ak2-sh">Tambah anggota</div>${cand.length === 0 ? `<div class="ak2-empty">Semua agen sudah menjadi anggota.</div>` : cand.map((a) => `<button class="ak2-opt" data-act="addm-do" data-k="${esc(ks(a))}">${avatar(nameOfAcc(a), ks(a), "sm")}<span class="grow">${esc(nameOfAcc(a))}</span></button>`).join("")}`;
  } else if (sh.t === "newg") {
    inner = `<div class="ak2-sh">Grup baru</div>
      <label class="ak2-field">Nama grup<input id="ak2-ngname" value="${esc(st.newgName)}" maxlength="60" placeholder="Contoh: Tim riset"></label>
      <div class="ak2-sh">Pilih agen</div>
      ${accs().map((a) => `<button class="ak2-opt" data-act="ng-tog" data-k="${esc(ks(a))}"><span class="ak2-chk ${st.newgSel.includes(ks(a)) ? "on" : ""}"></span><span class="grow">${esc(nameOfAcc(a))}</span></button>`).join("") || `<div class="ak2-empty">Belum ada agen.</div>`}
      <div class="ak2-btns"><button class="ak2-btn ghost" data-act="sheet-x">Batal</button><button class="ak2-btn" data-act="ng-do">Buat grup</button></div>`;
  } else if (sh.t === "msg") {
    const id = sh.id; const mt = msgMeta[id] ?? {};
    inner = `<div style="display:flex;justify-content:space-around;padding:6px 12px 10px">${["👍", "❤️", "😂", "🙏", "🔥"].map((e) => `<button data-act="react" data-id="${esc(id)}" data-e="${e}" style="font-size:28px;padding:6px">${e}</button>`).join("")}</div>
      ${opt("m-reply", `data-id="${esc(id)}"`, "Balas")}
      ${opt("m-pin", `data-id="${esc(id)}"`, mt.pin ? "Lepas sematan" : "Sematkan")}
      ${opt("m-copy", `data-id="${esc(id)}"`, "Salin")}
      ${opt("m-star", `data-id="${esc(id)}"`, mt.star ? "Hapus bintang" : "Beri bintang")}`;
  } else if (sh.t === "agent") {
    const a = findAcc(sh.key);
    if (a) {
      const role = S.groupChats.map((g) => roleOf(g, a)).find((r) => r) ?? "";
      inner = `<div class="ak2-center">${avatar(nameOfAcc(a), ks(a), "lg")}<div class="ak2-name" style="font-size:18px">${esc(nameOfAcc(a))}</div><div style="width:88%">${a.authState === "authenticated" ? tokenBar(a, true) : `<div class="ak2-sub err">Perlu login</div>`}</div></div>
        <label class="ak2-field">Nama agen<input id="ak2-aname" value="${esc(nameOfAcc(a))}" maxlength="40"></label>
        <label class="ak2-field">Peran dan instruksi untuk grup<textarea id="ak2-arole" rows="3" placeholder="Contoh: Penulis, bahasa santai, maksimal 3 paragraf">${esc(role)}</textarea></label>
        <div class="ak2-btns"><button class="ak2-btn" data-act="a-save" data-k="${esc(ks(a))}">Simpan</button></div>
        ${opt("a-page", `data-k="${esc(ks(a))}"`, "Buka halaman Muse", "Obrolan pribadi dengan tampilan Muse asli")}`;
    }
  } else if (sh.t === "gmenu") {
    inner = `${opt("csearch", "", "Cari pesan")}${opt("ginfo", "", "Info dan anggota grup")}${opt("mode", "", "Mode jawaban")}${opt("pin-chat", "", pins.includes(`g:${st.open && st.open.k === "g" ? st.open.id : ""}`) ? "Lepas sematan obrolan" : "Sematkan obrolan")}`;
  } else if (sh.t === "attach") {
    const it = (v: string, ic: string, lb: string, c: string) => `<button class="ak2-attitem" data-act="att-pick" data-v="${v}"><span class="ak2-attic" style="background:${c}">${ic}</span><span>${lb}</span></button>`;
    inner = `<div class="ak2-sh">Lampirkan</div><div class="ak2-attgrid">${it("gallery", IC.image, "Galeri", "#7F77DD")}${it("camera", IC.camera, "Kamera", "#D85A30")}${it("doc", IC.file, "Dokumen", "#378ADD")}${it("audio", IC.audio, "Audio", "#1D9E75")}</div>`;
  } else if (sh.t === "tpl") {
    inner = `<div class="ak2-sh">Template perintah</div>${["Ringkas percakapan ini dalam 5 poin.", "Buat daftar langkah berikutnya beserta penanggung jawabnya.", "Berikan kritik jujur terhadap jawaban sebelumnya.", "Jelaskan dengan bahasa sederhana dan beri contoh."].map((t, i) => `<button class="ak2-opt" data-act="tpl-do" data-i="${i}"><span class="grow">${esc(t)}</span></button>`).join("")}`;
  } else if (sh.t === "vpn") {
    const vp = C.vpn();
    inner = `<div class="ak2-sh">Konfigurasi VPN</div>
      ${vp && vp.profiles.length > 0 ? vp.profiles.map((p) => `<div class="ak2-opt"><button class="ak2-opt" style="padding:0;min-height:0;flex:1" data-act="vpn-sel" data-id="${esc(p.id)}"><span class="ak2-radio ${vp.selectedId === p.id ? "on" : ""}"></span><span class="grow">${esc(p.name)}<small>${esc(p.endpoint)}</small></span></button><button class="ak2-ib" style="color:var(--danger)" data-act="vpn-del" data-id="${esc(p.id)}" aria-label="Hapus konfigurasi">${IC.trash}</button></div>`).join("") : `<div class="ak2-empty" style="padding:18px">Belum ada konfigurasi.</div>`}
      <div class="ak2-sh">Impor WireGuard (.conf)</div>
      <label class="ak2-field">Nama<input id="ak2-vname" placeholder="Contoh: Proton Free"></label>
      <label class="ak2-field">Isi file .conf<textarea id="ak2-vtext" rows="5" placeholder="Tempel isi file di sini"></textarea></label>
      <div class="ak2-btns"><button class="ak2-btn ghost" data-act="vpn-file">Pilih file</button><button class="ak2-btn" data-act="vpn-imp">Impor</button></div>
      <input type="file" id="ak2-vfile" accept=".conf,text/plain" hidden>`;
  }
  const needsClose = ["attach", "ginfo", "member", "addm", "agent", "tpl", "vpn", "gmenu", "msg"].includes(sh.t);
  const close = needsClose ? `<div class="ak2-btns"><button class="ak2-btn ghost" data-act="sheet-x">Tutup</button></div>` : "";
  return `<div class="ak2-veil" data-act="sheet-veil"><div class="ak2-sheet"><div class="ak2-grab"></div>${inner}${close}</div></div>`;
}
function paintSheet(): void {
  const w = q("#ak2-sheetw");
  const ae = document.activeElement;
  if (ae && w.contains(ae) && /^(INPUT|TEXTAREA)$/.test(ae.tagName) && st.sheet) return;
  const html = renderSheet();
  if (w.innerHTML !== html) w.innerHTML = html;
}
function toast(msg: string): void {
  const el = q("#ak2-toast");
  el.textContent = msg;
  el.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.hidden = true; }, 3200);
}

/* ---------------- aksi ---------------- */
function repaint(): void {
  paintHome(); paintChat(); paintSheet();
}
function setSheet(s: Sheet | null): void {
  st.sheet = s;
  paintSheet();
}
async function openMusePage(a: AccountRecord): Promise<void> {
  st.sheet = null; paintSheet();
  if (a.authState === "authenticated" && a.lightweightChat) {
    if (!C.protocolOn()) { toast("Nyalakan \"Protokol langsung\" di Pengaturan dulu agar grup tetap berjalan."); return; }
    if (!(await C.call("set_account_lightweight_chat", { providerId: a.providerId, uuid: a.uuid, enabled: false }))) return;
  }
  await C.openAccountPage(a);
}
function openById(id: string): void {
  if (id.startsWith("d:")) {
    const rest = id.slice(2); const i = rest.indexOf(":");
    const a = findAcc({ providerId: rest.slice(0, i), uuid: rest.slice(i + 1) });
    if (a) void openMusePage(a);
    return;
  }
  st.open = { k: "g", id: id.slice(2) };
  try { history.pushState({ ak2: 1 }, ""); } catch { /* abaikan */ }
  st.sheet = null;
  repaint();
}
function closeChat(): void {
  if (!st.open) return;
  const key = chatKey(st.open);
  const ta = q("#ak2-ta") as HTMLTextAreaElement;
  if (ta.value.trim()) drafts[key] = ta.value; else delete drafts[key];
  save(K_DRAFT, drafts);
  st.open = null; st.sheet = null; st.pickQ = null; lastChatKey = "";
  repaint();
  const hs = history.state as { ak2?: number } | null;
  if (hs && hs.ak2) { selfBack++; try { history.back(); } catch { selfBack--; } }
}
function parseKey(s: string): AccountKey {
  const i = s.indexOf(":");
  return { providerId: s.slice(0, i), uuid: s.slice(i + 1) };
}
function msgById(id: string): GroupChatMessage | undefined {
  return chatView()?.msgs.find((m) => m.id === id);
}
async function send(): Promise<void> {
  if (st.busy || !st.open) return;
  const o = st.open;
  const ta = q("#ak2-ta") as HTMLTextAreaElement;
  const text = ta.value.trim();
  if (!text && st.atts.length === 0) { toast("Tulis pesan dulu."); return; }
  const block = st.atts.filter((f) => !f.isBinary && f.textContent != null)
    .map((f) => `[Lampiran: ${f.name}]\n\`\`\`\n${(f.textContent ?? "").trimEnd()}\n\`\`\``).join("\n\n");
  const content = [text, block].filter(Boolean).join("\n\n");
  const uploads: DirectUploadAttachment[] = st.atts.filter((f) => f.isBinary && (f.dataBase64 != null || Boolean(f.localPath)))
    .map((f) => ({ name: f.name, mimeType: f.mimeType, dataBase64: f.dataBase64 ?? "", size: f.size, localPath: f.localPath }));
  const key = chatKey(o);
  st.busy = true;
  let ok = false;
  try {
    if (o.k === "g") {
      const g = groupById(o.id);
      if (!g) return;
      const m = modeOf(g);
      let targets: AccountKey[] | null = null;
      const explicit = /(^|\s)@\S/.test(text);
      if (!explicit) {
        if (m.flow === "turn" && g.members.length > 1) {
          let pick = g.members[m.turn % g.members.length];
          for (let i = 0; i < g.members.length; i++) {
            const cand = g.members[(m.turn + i) % g.members.length];
            const a = findAcc(cand);
            if (!a || a.authState === "authenticated") { pick = cand; break; }
          }
          targets = [pick];
        } else if (!m.all) {
          targets = g.members.filter((x) => m.targets.includes(ks(x)));
        }
      }
      if (targets && (targets.length === 0 || targets.length >= g.members.length)) targets = null;
      ok = await C.call("send_group_message", {
        groupId: g.id, content, targetMembers: targets, autoChannels: null,
        attachments: uploads.length > 0 ? uploads : undefined, replyToId: st.reply?.id ?? null,
      });
      if (ok && m.flow === "turn") {
        modeCfg[g.id] = { ...m, turn: (m.turn + 1) % Math.max(1, g.members.length) };
        save(K_MODE, modeCfg);
      }
    } else {
      ok = await C.call("send_direct_message", {
        providerId: o.key.providerId, uuid: o.key.uuid, content,
        attachments: uploads.length > 0 ? uploads : undefined,
      });
    }
  } finally {
    st.busy = false;
  }
  if (ok) {
    ta.value = ""; autosize(ta);
    delete drafts[key]; save(K_DRAFT, drafts);
    st.reply = null; st.atts = []; st.pickQ = null; st.forceBottom = true;
  }
  repaint();
}
async function ensureFlow(g: GroupChatRecord, flow: Flow): Promise<void> {
  const want = flow === "seq" ? "a2a_relay" : "parallel";
  if (g.workflowMode === want) return;
  await C.call("update_group_workflow", {
    groupId: g.id, workflowMode: want, maxRelayHops: g.maxRelayHops ?? 2,
    commander: g.commander ?? null, crossMemberContext: g.crossMemberContext !== false,
  });
}
function setMode(g: GroupChatRecord, patch: Partial<ModeCfg>): void {
  modeCfg[g.id] = { ...modeOf(g), ...patch };
  save(K_MODE, modeCfg);
}
async function saveAgent(a: AccountRecord): Promise<void> {
  const nameEl = root.querySelector<HTMLInputElement>("#ak2-aname");
  const roleEl = root.querySelector<HTMLTextAreaElement>("#ak2-arole");
  const name = (nameEl?.value ?? "").trim();
  const role = (roleEl?.value ?? "").trim();
  if (!name) { toast("Nama agen tidak boleh kosong."); return; }
  if (/[@\r\n]/.test(name)) { toast("Nama agen tidak boleh memuat @ atau baris baru, supaya bisa disebut dengan @nama."); return; }
  if (name !== nameOfAcc(a)) {
    const ok = await C.call("rename_account", {
      providerId: a.providerId, uuid: a.uuid, alias: name, proxyUrl: a.proxyUrl ?? "",
      timezone: a.timezone ?? "", proxyPoolId: a.proxyPoolId ?? "", proxyPoolNodeId: a.proxyPoolNodeId ?? "",
      proxyViaRelay: a.proxyViaRelay ?? false,
    });
    if (!ok) { toast("Nama belum tersimpan."); return; }
  }
  const key: AccountKey = { providerId: a.providerId, uuid: a.uuid };
  for (const g of S.groupChats.filter((x) => x.members.some((m) => same(m, key)))) {
    const cur = g.memberRoles.find((r) => same(r.member, key));
    if ((cur?.role ?? "") === role) continue;
    const roles: GroupMemberRole[] = g.memberRoles.filter((r) => !same(r.member, key));
    if (role) roles.push({ member: key, role, cueAgentUid: cur?.cueAgentUid ?? null });
    await C.call("update_group_knowledge", { groupId: g.id, sharedContext: g.sharedContext, sharedSkills: g.sharedSkills, memberRoles: roles });
  }
  toast("Tersimpan.");
  setSheet(null);
}
const MAX_FILE = 20 * 1024 * 1024;
function readPicked(f: File): Promise<PickedLocalAttachment | null> {
  return new Promise((resolve) => {
    if (f.size > MAX_FILE) { toast(`${f.name} terlalu besar (maksimal 20 MB).`); resolve(null); return; }
    const mime = f.type || "application/octet-stream";
    const media = /^(image|video|audio)\//.test(mime);
    const bin = (): void => {
      const r = new FileReader();
      r.onerror = () => { toast(`Gagal membaca ${f.name}.`); resolve(null); };
      r.onload = () => {
        const url = String(r.result);
        resolve({ name: f.name || "file", mimeType: mime, size: f.size, isBinary: true, dataBase64: url.slice(url.indexOf(",") + 1), previewDataUrl: mime.startsWith("image/") && f.size <= 12 * 1024 * 1024 ? url : undefined });
      };
      r.readAsDataURL(f);
    };
    if (!media && f.size <= 60 * 1024) {
      f.text().then((txt) => {
        if (txt.includes("\u0000")) bin();
        else resolve({ name: f.name || "file", mimeType: mime, size: f.size, isBinary: false, textContent: txt });
      }).catch(bin);
    } else bin();
  });
}
function exportText(v: ChatView): string {
  return v.msgs.map((m) => `[${new Date(m.createdAtMs).toLocaleString("id-ID")}] ${m.role === "user" ? "Anda" : m.senderName || v.title}: ${m.content}`).join("\n\n");
}
function afterPick(then: string): void {
  const ta = q("#ak2-ta") as HTMLTextAreaElement;
  const v = chatView();
  if (then === "sum" || then === "concl") {
    ta.value = then === "sum" ? "Ringkas percakapan ini dalam 5 poin." : "Tuliskan kesimpulan dan langkah berikutnya dari percakapan ini.";
    autosize(ta); ta.focus();
  } else if (then === "find") { st.chatSearchOn = true; paintChat(); }
  else if (then === "export" && v) {
    void navigator.clipboard?.writeText(exportText(v)).then(() => toast("Percakapan disalin.")).catch(() => toast("Tidak bisa menyalin."));
  } else if (then === "tpl") setSheet({ t: "tpl" });
  else if (then === "info") setSheet({ t: "ginfo" });
}
let pendingThen = "";
let confirmAct = "";

async function onAct(el: HTMLElement, ev: Event): Promise<void> {
  const act = el.dataset.act ?? "";
  const v = chatView();
  const g = v?.group ?? null;
  switch (act) {
    case "tab": st.tab = el.dataset.v as typeof st.tab; if (st.tab === "me") C.refreshVpn(); repaint(); return;
    case "vpn-reload": C.refreshVpn(); toast("Memuat ulang VPN..."); return;
    case "top": st.top = el.dataset.v as typeof st.top; repaint(); return;
    case "open": openById(el.dataset.id ?? ""); return;
    case "back": closeChat(); return;
    case "theme": C.cycleTheme(); return;
    case "fab":
      if (st.top === "agents") { C.openAddAccount(); return; }
      if (st.top === "groups") { st.newgName = ""; st.newgSel = []; setSheet({ t: "newg" }); return; }
      setSheet({ t: "newg" }); st.newgName = ""; st.newgSel = []; paintSheet(); return;
    case "sheet-x": confirmAct = ""; setSheet(null); return;
    case "sheet-veil": if (ev.target === el) { confirmAct = ""; setSheet(null); } return;
    case "agent": { const a = findAcc(parseKey(el.dataset.k ?? "")); if (a) setSheet({ t: "agent", key: { providerId: a.providerId, uuid: a.uuid } }); return; }
    case "agent-open": if (v?.acc) setSheet({ t: "agent", key: { providerId: v.acc.providerId, uuid: v.acc.uuid } }); return;
    case "a-save": { const a = findAcc(parseKey(el.dataset.k ?? "")); if (a) await saveAgent(a); return; }
    case "a-chat": case "a-page": { const a = findAcc(parseKey(el.dataset.k ?? "")); if (a) await openMusePage(a); return; }
    case "csearch": st.chatSearchOn = true; st.sheet = null; paintChat(); paintSheet(); (q("#ak2-cs") as HTMLInputElement | null)?.focus(); return;
    case "csearch-x": st.chatSearchOn = false; st.chatSearch = ""; paintChat(); return;
    case "gmenu": setSheet({ t: "gmenu" }); return;
    case "dmenu": if (v?.acc) setSheet({ t: "agent", key: { providerId: v.acc.providerId, uuid: v.acc.uuid } }); return;
    case "ginfo": setSheet({ t: "ginfo" }); return;
    case "mode": setSheet({ t: "mode" }); return;
    case "pin-chat": {
      if (!st.open) return;
      const id = st.open.k === "g" ? `g:${st.open.id}` : `d:${ks(st.open.key)}`;
      pins = pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id];
      save(K_PIN, pins); setSheet(null); return;
    }
    case "m-all": if (g) { setMode(g, { all: true, targets: [] }); paintSheet(); paintChat(); } return;
    case "m-tog": if (g) {
      const k = el.dataset.k ?? ""; const m = modeOf(g);
      const cur = m.all ? [] : m.targets;
      const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
      setMode(g, { all: next.length === 0, targets: next }); paintSheet(); paintChat();
    } return;
    case "m-only": if (g) { setMode(g, { all: false, targets: [el.dataset.k ?? ""] }); paintSheet(); paintChat(); } return;
    case "m-hops": if (g) { await C.call("update_group_workflow", { groupId: g.id, workflowMode: "a2a_relay", maxRelayHops: Number(el.dataset.v), commander: g.commander ?? null, crossMemberContext: g.crossMemberContext !== false }); paintSheet(); } return;
    case "hand": if (g) {
      const k = parseKey(el.dataset.k ?? ""); const al = findAcc(k)?.alias?.trim() || nameOfKey(k);
      const ta = q("#ak2-ta") as HTMLTextAreaElement;
      const line = `Kerjakan dulu, lalu serahkan ke @${al} dengan menulis @${al} di akhir jawabanmu.`;
      ta.value = ta.value.trim() ? `${ta.value.trim()}\n${line}` : line; autosize(ta); ta.focus();
    } return;
    case "m-flow": if (g) {
      const f = el.dataset.v as Flow; setMode(g, { flow: f }); paintSheet(); paintChat();
      await ensureFlow(g, f);
    } return;
    case "g-rename": if (g) {
      const n = (root.querySelector<HTMLInputElement>("#ak2-gname")?.value ?? "").trim();
      if (!n) { toast("Nama grup tidak boleh kosong."); return; }
      if (await C.call("update_group_chat", { groupId: g.id, name: n, members: g.members })) toast("Nama grup diperbarui.");
    } return;
    case "g-clear": if (g) {
      if (confirmAct !== "clear") { confirmAct = "clear"; el.querySelector(".grow")!.textContent = "Ketuk lagi untuk menghapus semua pesan"; return; }
      confirmAct = ""; await C.call("clear_group_messages", { groupId: g.id }); setSheet(null);
    } return;
    case "g-del": if (g) {
      if (confirmAct !== "del") { confirmAct = "del"; el.querySelector(".grow")!.textContent = "Ketuk lagi untuk menghapus grup"; return; }
      confirmAct = ""; const id = g.id; st.sheet = null; closeChat(); await C.call("delete_group_chat", { groupId: id });
    } return;
    case "addm-open": setSheet({ t: "addm" }); return;
    case "addm-do": if (g) { const k = parseKey(el.dataset.k ?? ""); if (await C.call("update_group_chat", { groupId: g.id, name: g.name, members: [...g.members, k] })) setSheet({ t: "ginfo" }); } return;
    case "member": setSheet({ t: "member", key: parseKey(el.dataset.k ?? "") }); return;
    case "m-admin": if (g) {
      const k = el.dataset.k ?? ""; const cur = adminMeta[g.id] ?? [];
      adminMeta[g.id] = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
      save(K_ADMIN, adminMeta); setSheet({ t: "ginfo" });
    } return;
    case "m-remove": if (g) {
      const k = el.dataset.k ?? "";
      if (g.members.length <= 1) { toast("Grup harus punya minimal satu anggota."); return; }
      if (await C.call("update_group_chat", { groupId: g.id, name: g.name, members: g.members.filter((x) => ks(x) !== k) })) setSheet({ t: "ginfo" });
    } return;
    case "ng-tog": { const k = el.dataset.k ?? ""; st.newgName = root.querySelector<HTMLInputElement>("#ak2-ngname")?.value ?? st.newgName; st.newgSel = st.newgSel.includes(k) ? st.newgSel.filter((x) => x !== k) : [...st.newgSel, k]; const w = q("#ak2-sheetw"); w.innerHTML = renderSheet(); return; }
    case "ng-do": {
      const name = (root.querySelector<HTMLInputElement>("#ak2-ngname")?.value ?? "").trim();
      if (!name) { toast("Beri nama grup dulu."); return; }
      if (st.newgSel.length === 0) { toast("Pilih minimal satu agen."); return; }
      const before = new Set(S.groupChats.map((x) => x.id));
      const ok = await C.call("create_group_chat", { name, members: st.newgSel.map(parseKey) });
      if (ok) {
        st.sheet = null; st.newgName = ""; const ids = st.newgSel; st.newgSel = []; void ids;
        const created = S.groupChats.find((x) => !before.has(x.id));
        if (created) {
          await C.call("update_group_workflow", { groupId: created.id, workflowMode: "a2a_relay", maxRelayHops: 3, commander: null, crossMemberContext: true });
          openById(`g:${created.id}`);
        } else { st.top = "groups"; repaint(); }
      }
      return;
    }
    case "react": { const id = el.dataset.id ?? ""; const e = el.dataset.e ?? ""; const mt = msgMeta[id] ?? {}; mt.r = mt.r === e ? undefined : e; msgMeta[id] = mt; save(K_MSG, msgMeta); setSheet(null); paintChat(); return; }
    case "m-reply": { const m = msgById(el.dataset.id ?? ""); if (m) st.reply = { id: m.id, text: plain(m.content).slice(0, 80) }; setSheet(null); paintChat(); (q("#ak2-ta") as HTMLTextAreaElement).focus(); return; }
    case "m-pin": case "m-star": {
      const id = el.dataset.id ?? ""; const mt = msgMeta[id] ?? {};
      if (act === "m-pin") mt.pin = !mt.pin; else mt.star = !mt.star;
      msgMeta[id] = mt; save(K_MSG, msgMeta); setSheet(null); paintChat(); return;
    }
    case "m-copy": { const m = msgById(el.dataset.id ?? ""); setSheet(null); if (m) void navigator.clipboard?.writeText(m.content).then(() => toast("Pesan disalin.")).catch(() => toast("Tidak bisa menyalin.")); return; }
    case "retry": {
      const id = el.dataset.id ?? ""; const o = st.open;
      if (!o) return;
      if (o.k === "g") await C.call("retry_group_message", { groupId: o.id, msgId: id });
      else await C.call("retry_direct_message", { providerId: o.key.providerId, uuid: o.key.uuid, msgId: id });
      return;
    }
    case "stop": { const o = st.open; if (o && o.k === "d") await C.call("cancel_direct_message", { providerId: o.key.providerId, uuid: o.key.uuid, msgId: el.dataset.id ?? "" }); return; }
    case "send": await send(); return;
    case "attach": setSheet({ t: "attach" }); return;
    case "att-pick": {
      const inp = root.querySelector<HTMLInputElement>("#ak2-file");
      if (!inp) return;
      const kind = el.dataset.v ?? "doc";
      inp.value = ""; inp.removeAttribute("capture");
      inp.multiple = kind !== "camera";
      inp.accept = kind === "gallery" ? "image/*,video/*" : kind === "camera" ? "image/*" : kind === "audio" ? "audio/*" : ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.json,.md,.zip,application/*,text/*";
      if (kind === "camera") inp.setAttribute("capture", "environment");
      inp.click();
      setSheet(null);
      return;
    }
    case "att-x": st.atts.splice(Number(el.dataset.i), 1); paintChat(); return;
    case "reply-x": st.reply = null; paintChat(); return;
    case "pick": {
      const ta = q("#ak2-ta") as HTMLTextAreaElement;
      const pos = ta.selectionStart ?? ta.value.length;
      const before = ta.value.slice(0, pos).replace(/@[^\s@]*$/, el.dataset.ins ?? "");
      ta.value = before + ta.value.slice(pos); autosize(ta);
      st.pickQ = null; paintChat(); ta.focus(); return;
    }
    case "jump": { const b = q("#ak2-msgs"); b.scrollTop = b.scrollHeight; return; }
    case "tool-newg": st.newgName = ""; st.newgSel = []; setSheet({ t: "newg" }); return;
    case "tool-members": pendingThen = "info"; if (S.groupChats.length === 0) { toast("Belum ada grup."); return; } st.top = "groups"; st.tab = "chat"; repaint(); toast("Pilih grup, lalu ketuk namanya di atas."); return;
    case "tool-sum": case "tool-concl": case "tool-find": case "tool-export": case "tool-tpl":
      pendingThen = act.slice(5); st.tab = "chat"; st.top = "all"; repaint(); toast("Pilih percakapan untuk dipakai."); return;
    case "tpl-do": {
      const t = ["Ringkas percakapan ini dalam 5 poin.", "Buat daftar langkah berikutnya beserta penanggung jawabnya.", "Berikan kritik jujur terhadap jawaban sebelumnya.", "Jelaskan dengan bahasa sederhana dan beri contoh."][Number(el.dataset.i)] ?? "";
      const ta = q("#ak2-ta") as HTMLTextAreaElement; ta.value = t; autosize(ta); setSheet(null); ta.focus(); return;
    }
    case "vpn-toggle": { const vp = C.vpn(); if (vp) await C.vpnCall("set_vpn_enabled", { enabled: !vp.enabled }, vp.enabled ? "VPN dimatikan." : "VPN dinyalakan."); return; }
    case "vpn-kill": { const vp = C.vpn(); if (vp) await C.vpnCall("set_vpn_kill_switch", { killSwitch: !vp.killSwitch }); return; }
    case "vpn-open": setSheet({ t: "vpn" }); return;
    case "vpn-sel": await C.vpnCall("select_vpn_profile", { profileId: el.dataset.id ?? "" }); paintSheet(); return;
    case "vpn-del": await C.vpnCall("delete_vpn_profile", { profileId: el.dataset.id ?? "" }, "Konfigurasi dihapus."); return;
    case "vpn-file": root.querySelector<HTMLInputElement>("#ak2-vfile")?.click(); return;
    case "vpn-imp": {
      const text = root.querySelector<HTMLTextAreaElement>("#ak2-vtext")?.value ?? "";
      const name = (root.querySelector<HTMLInputElement>("#ak2-vname")?.value ?? "").trim();
      if (!text.trim()) { toast("Tempel isi file .conf dulu."); return; }
      await C.vpnCall("import_vpn_config", { name: name || null, fileName: null, text }, "Konfigurasi VPN diimpor.");
      return;
    }
    case "proxy": C.openProxyPool(); return;
    case "settings": C.openSettings(); return;
    default: return;
  }
}

/* ---------------- pemasangan ---------------- */
const SHELL = `
<div class="ak2" id="ak2">
  <section class="ak2-screen" id="ak2-home">
    <div class="ak2-top">
      <div class="ak2-bar"><div class="ak2-title" id="ak2-htitle"></div><div id="ak2-hact"></div></div>
      <div class="ak2-tabs" id="ak2-tabs"></div>
    </div>
    <div class="ak2-sbar" id="ak2-sw" hidden><input id="ak2-lsearch" placeholder="Cari obrolan" autocomplete="off"></div>
    <div class="ak2-scroll" id="ak2-body"></div>
    <button class="ak2-fab" id="ak2-fab" data-act="fab"></button>
    <nav class="ak2-nav" id="ak2-nav"></nav>
  </section>
  <section class="ak2-screen" id="ak2-chat" hidden>
    <div class="ak2-chat-top" id="ak2-ctop"></div>
    <div id="ak2-csearch"></div>
    <div id="ak2-pinbar"></div>
    <div class="ak2-msgs" id="ak2-msgs"></div>
    <div class="ak2-typing" id="ak2-typing" hidden></div>
    <button class="ak2-jump" id="ak2-jump" data-act="jump" hidden aria-label="Ke pesan terbawah">${IC.down}</button>
    <div class="ak2-composer">
      <div id="ak2-compx" style="display:flex;flex-direction:column;gap:6px"></div>
      <div class="ak2-inrow">
        <div class="ak2-box">
          <textarea id="ak2-ta" rows="1" placeholder="Ketik pesan" autocomplete="off"></textarea>
          <button class="ak2-ib" data-act="attach" aria-label="Lampirkan file">${IC.clip}</button>
        </div>
        <button class="ak2-send" data-act="send" aria-label="Kirim">${IC.send}</button>
      </div>
      <div id="ak2-pickw"></div>
    </div>
  </section>
  <input type="file" id="ak2-file" hidden>
  <div id="ak2-sheetw"></div>
  <div class="ak2-toast" id="ak2-toast" hidden></div>
  <div id="ak2-hid" hidden></div>
  <div id="ak2-modal"></div>
</div>`;

let wired = false;
function wire(): void {
  if (wired) return;
  wired = true;
  root.addEventListener("click", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!el || !root.contains(el)) return;
    if (el.closest("#ak2-modal")) return;
    void onAct(el, e).then(() => {
      if (el.dataset.act === "open" && pendingThen) { const t = pendingThen; pendingThen = ""; afterPick(t); }
    });
  });
  root.addEventListener("input", (e) => {
    const t = e.target as HTMLElement;
    if (t.id === "ak2-lsearch") { st.listSearch = (t as HTMLInputElement).value; paintHome(); return; }
    if (t.id === "ak2-cs") { st.chatSearch = (t as HTMLInputElement).value; paintChat(); return; }
    if (t.id === "ak2-ta" && st.open) {
      const ta = t as HTMLTextAreaElement;
      autosize(ta);
      const key = chatKey(st.open);
      if (ta.value) drafts[key] = ta.value; else delete drafts[key];
      save(K_DRAFT, drafts);
      const m = /(^|\s)@([^\s@]*)$/.exec(ta.value.slice(0, ta.selectionStart ?? ta.value.length));
      const nq = st.open.k === "g" && m ? m[2] : null;
      if (nq !== st.pickQ) { st.pickQ = nq; const v = chatView(); if (v) paintPicker(v); }
    }
  });
  root.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === "ak2-file") {
      const files = Array.from(t.files ?? []);
      t.value = "";
      void (async () => {
        for (const f of files) {
          if (st.atts.length >= 6) { toast("Maksimal 6 lampiran."); break; }
          const r = await readPicked(f);
          if (r) st.atts.push(r);
        }
        paintChat();
      })();
      return;
    }
    if (t.id !== "ak2-vfile" || !t.files || !t.files[0]) return;
    const f = t.files[0];
    void f.text().then((txt) => {
      const ta = root.querySelector<HTMLTextAreaElement>("#ak2-vtext");
      const nm = root.querySelector<HTMLInputElement>("#ak2-vname");
      if (ta) ta.value = txt;
      if (nm && !nm.value) nm.value = f.name.replace(/\.conf$/i, "");
    });
  });
  const msgs = q("#ak2-msgs");
  let lp = 0, sx = 0, sy = 0, smid = "";
  const stopLp = (): void => { if (lp) { window.clearTimeout(lp); lp = 0; } };
  msgs.addEventListener("touchstart", (e) => {
    const m = (e.target as HTMLElement).closest<HTMLElement>("[data-mid]");
    smid = m?.dataset.mid ?? "";
    if (!smid || e.touches.length !== 1) return;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    lp = window.setTimeout(() => { lp = 0; const id = smid; smid = ""; setSheet({ t: "msg", id }); }, 450);
  }, { passive: true });
  msgs.addEventListener("touchmove", (e) => {
    if (!smid) return;
    const dx = e.touches[0].clientX - sx, dy = e.touches[0].clientY - sy;
    if (Math.abs(dy) > 12 || Math.abs(dx) > 12) stopLp();
    if (dx > 70 && Math.abs(dy) < 30) {
      const m = msgById(smid); smid = "";
      if (m) { st.reply = { id: m.id, text: plain(m.content).slice(0, 80) }; paintChat(); }
    }
  }, { passive: true });
  msgs.addEventListener("touchend", () => { stopLp(); smid = ""; }, { passive: true });
  msgs.addEventListener("touchcancel", () => { stopLp(); smid = ""; }, { passive: true });
  msgs.addEventListener("contextmenu", (e) => {
    const m = (e.target as HTMLElement).closest<HTMLElement>("[data-mid]");
    if (m) { e.preventDefault(); setSheet({ t: "msg", id: m.dataset.mid ?? "" }); }
  });
  msgs.addEventListener("scroll", () => {
    q("#ak2-jump").hidden = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 160;
  }, { passive: true });
  window.addEventListener("popstate", () => {
    if (selfBack > 0) { selfBack--; return; }
    if (st.sheet) { st.sheet = null; paintSheet(); return; }
    if (st.open) closeChat();
  });
}

export function updateAgenKu(host: HTMLElement, s: ManagerSnapshot, ctx: AkCtx, modalHtml: string): void {
  S = s; C = ctx;
  let r = host.querySelector<HTMLElement>("#ak2");
  if (!r) {
    host.innerHTML = SHELL;
    r = host.querySelector<HTMLElement>("#ak2") as HTMLElement;
    wired = false;
  }
  root = r;
  wire();
  if (st.open) {
    const gone = st.open.k === "g" ? !groupById(st.open.id) : !findAcc(st.open.key);
    if (gone) { st.open = null; st.sheet = null; lastChatKey = ""; }
  }
  repaint();
  q("#ak2-hid").innerHTML = `<button id="settings-btn" type="button"></button><button id="add-account-btn" type="button"></button><button data-ak-open-proxy="1" type="button"></button>`;
  const mw = q("#ak2-modal");
  if (mw.innerHTML !== modalHtml) mw.innerHTML = modalHtml;
}

export function akStreamUpdate(key: string, id: string, content: string): void {
  if (!root || !S) return;
  const box = root.querySelector<HTMLElement>("#ak2-msgs");
  if (!box || box.dataset.chatKey !== key) return;
  const node = box.querySelector<HTMLElement>(`[data-mid="${CSS.escape(id)}"] [data-mtxt]`);
  if (!node) return;
  const gid = key.startsWith("group:") ? key.slice(6) : "";
  const g = gid ? groupById(gid) : undefined;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
  node.innerHTML = C.renderText(content, g ? C.aliases(S, g) : []);
  if (atBottom) box.scrollTop = box.scrollHeight;
}
