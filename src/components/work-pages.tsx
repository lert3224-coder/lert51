import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import {
  AGENCIES,
  DISTRICTS,
  DOC_TYPES,
  EXTRA_LABELS,
  LAB_MATERIALS,
  PROVINCES,
  SHOPS,
  TESTERS,
  addIsoDays,
  approvalOf,
  approvalText,
  chips,
  labCode,
  maskThaiDate,
  nextLab,
  nextSerial,
  pressDate,
  problems,
  readThaiDate,
  sampleCount,
  thaiDate,
  thaiStamp,
  THAI_MONTHS,
  todayIso,
  waitDays,
  yearPair,
  type WorkPoint,
  type WorkRow,
} from "@/lib/work/model";
import { readLedgerMeta, deleteDocFile, docStoreUsage, listDocFiles, loadBackup, readBackupInfo, readDocBlob, readRecoveryDrill, saveDocFile, testRecovery, type DocFile } from "@/lib/work/store";
import type { PermissionCode } from "@/lib/rights/model";

const PAGE = 12;
const LAST_EXPORT_KEY = "boon-ledger-last-export";
const DIRTY_AT_KEY = "boon-ledger-dirty-at";

function readStamp(key: string): string {
  if (typeof localStorage === "undefined") return "";
  return localStorage.getItem(key) || "";
}

function markLedgerDirty() {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(DIRTY_AT_KEY, new Date().toISOString());
}

function markExported() {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(LAST_EXPORT_KEY, new Date().toISOString());
}

function hasUnexportedChanges() {
  const dirty = readStamp(DIRTY_AT_KEY);
  if (!dirty) return false;
  const exported = readStamp(LAST_EXPORT_KEY);
  return !exported || dirty > exported;
}

const tabMemory = new Map<string, unknown>();

function useTabState<T>(key: string, initial: T): [T, (next: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => (tabMemory.has(key) ? (tabMemory.get(key) as T) : initial));
  function update(next: T | ((prev: T) => T)) {
    setValue((prev) => {
      const resolved = typeof next === "function" ? (next as (prev: T) => T)(prev) : next;
      tabMemory.set(key, resolved);
      return resolved;
    });
  }
  return [value, update];
}

export function WorkPages({
  page,
  rows,
  userName,
  testers,
  guard,
  onChange,
  onJump,
  canDelete = false,
}: {
  page: string;
  rows: WorkRow[] | null;
  userName: string;
  testers: string[];
  guard: (action: string, codes: PermissionCode[]) => boolean;
  onChange: (rows: WorkRow[]) => boolean | Promise<boolean>;
  onJump: (page: string) => void;
  canDelete?: boolean;
}) {
  const [editing, setEditing] = useState<WorkRow | null>(null);
  const [saved, setSaved] = useState("");
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const writing = useRef(false);
  async function commitRows(next: WorkRow[]) {
    if (writing.current) return false;
    writing.current = true;
    const previous = rowsRef.current;
    rowsRef.current = next;
    try {
      const ok = await onChange(next);
      if (ok) markLedgerDirty();
      if (!ok && rowsRef.current === next) rowsRef.current = previous;
      return ok;
    } finally {
      writing.current = false;
    }
  }
  function openEdit(row: WorkRow) {
    if (!guard("แก้ไขรายการ", ["record.edit"])) return;
    setSaved("");
    setEditing(row);
    onJump("fill");
  }
  if (page === "fill") {
    return (
      <FillForm
        key={editing?.id || "new"}
        ready={rows !== null}
        rows={rows ?? []}
        userName={userName}
        testers={testers}
        editing={editing}
        savedNote={editing ? "" : saved}
        canDelete={canDelete}
        onCancelEdit={() => {
          setEditing(null);
          setSaved("");
        }}
        onSave={async (row, isEdit) => {
          const codes: PermissionCode[] = isEdit ? ["record.edit"] : ["record.create"];
          if (!guard(isEdit ? "บันทึกการแก้ไข" : "บันทึกลงทะเบียน", codes)) return false;
          const current = rowsRef.current;
          if (!current) return false;
          const next = isEdit ? current.map((item) => (item.id === row.id ? row : item)) : [row, ...current.filter((item) => item.id !== row.id)];
          const ok = await commitRows(next);
          if (!ok) return false;
          setEditing(null);
          setSaved(isEdit ? `แก้ไข ${row.place === "field" ? "Field" : "Lab"} ${labCode(row)} แล้ว` : "");
          onJump("fill");
          return true;
        }}
        onDelete={async (row) => {
          if (!guard("ลบรายการจากฟอร์ม", ["record.delete"])) return false;
          const ok = await commitRows((rowsRef.current ?? []).filter((item) => item.id !== row.id));
          if (ok) setEditing(null);
          return ok;
        }}
      />
    );
  }
  if (rows === null) {
    return <p className="rounded-xl border border-line bg-surface px-4 py-8 text-sm text-muted">กำลังเปิดข้อมูลทะเบียน…</p>;
  }
  if (page === "lab" || page === "field") {
    return (
      <RegistryPage
        place={page === "lab" ? "lab" : "field"}
        rows={rows}
        canDelete={canDelete}
        onEdit={openEdit}
        onDelete={async (row) => {
          if (!guard("ลบรายการจากทะเบียน", ["record.delete"])) return false;
          return commitRows((rowsRef.current ?? []).filter((item) => item.id !== row.id));
        }}
      />
    );
  }
  if (page === "check") return <CheckPage rows={rows} onEdit={openEdit} />;
  if (page === "docs") return <DocsPage rows={rows} onEdit={openEdit} />;
  if (page === "edms") return <EdmsPage rows={rows} canDelete={canDelete} />;
  if (page === "stats") return <StatsPage rows={rows} />;
  if (page === "summary") {
    return (
      <SummaryPage
        rows={rows}
        testers={testers}
        canDelete={canDelete}
        onImport={async (incoming) => {
          if (!guard("นำเข้าฐานข้อมูล", ["record.create"])) return false;
          return commitRows(incoming);
        }}
        onWipe={async (keep) => {
          if (!guard("ลบฐานข้อมูล", ["record.delete"])) return false;
          return commitRows(keep);
        }}
      />
    );
  }
  return null;
}

export function ledgerStats(rows: WorkRow[] | null) {
  const lab = nextSerial(rows ?? [], "lab");
  const field = nextSerial(rows ?? [], "field");
  return {
    total: rows?.length ?? null,
    next: rows ? `${lab.n}/${lab.yy}` : null,
    nextField: rows ? `${field.n}/${field.yy}` : null,
    duePress: rows ? rows.filter((row) => row.place === "lab" && pressDue(row)).length : 0,
  };
}

function FillForm({
  rows,
  userName,
  testers,
  editing,
  savedNote,
  ready,
  canDelete,
  onCancelEdit,
  onSave,
  onDelete,
}: {
  rows: WorkRow[];
  userName: string;
  testers: string[];
  editing: WorkRow | null;
  savedNote: string;
  ready: boolean;
  canDelete: boolean;
  onCancelEdit: () => void;
  onSave: (row: WorkRow, isEdit: boolean) => boolean | Promise<boolean>;
  onDelete: (row: WorkRow) => boolean | Promise<boolean>;
}) {
  const fresh = blankDraft(userName, undefined, "", testers);
  const [draft, setDraft] = useState<Draft>(editing ? draftFrom(editing) : fresh);
  const [labTouched, setLabTouched] = useState(false);
  const [bound, setBound] = useState(editing?.id ?? "");
  const [errors, setErrors] = useState<string[]>([]);
  const [status, setStatus] = useState(savedNote);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [askCancel, setAskCancel] = useState(false);
  const [askDelete, setAskDelete] = useState(false);
  const [dateIssues, setDateIssues] = useState<Record<string, string>>({});
  const [links, setLinks] = useState<DocFile[]>([]);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkNote, setLinkNote] = useState("");
  const [pendingLink, setPendingLink] = useState("");
  const [refCode, setRefCode] = useState("");
  const linkLoad = useRef(0);
  const linkCode = draft.id && draft.book && draft.lab ? labCode({ lab: draft.lab, yy: draft.yy }) : "";
  const linkBook = draft.book === "field" ? "test" : "earth";
  useEffect(() => {
    const ticket = ++linkLoad.current;
    if (!draft.id || !draft.book || !draft.lab) {
      setLinks([]);
      return;
    }
    const place = draft.book;
    const lab = draft.lab;
    const yy = draft.yy;
    void listDocFiles().then((rows) => {
      if (ticket !== linkLoad.current) return;
      setLinks(rows.filter((file) => fileForWork(file, place, lab, yy)));
    });
  }, [draft.id, draft.book, draft.lab, draft.yy]);
  if (editing && editing.id !== bound) {
    setDraft(draftFrom(editing));
    setBound(editing.id);
    setErrors([]);
    setAskDelete(false);
    setStatus("กำลังแก้ไข บันทึกแล้วจะทับข้อมูลเดิม");
  }
  if (!editing && bound) {
    setDraft(fresh);
    setBound("");
    setLabTouched(false);
  }
  const liveNext = draft.book === "lab" || draft.book === "field" ? nextSerial(rows, draft.book, yearPair(draft.recv) || undefined) : null;
  if (!editing && ready && liveNext && !labTouched && draft.lab === "") {
    setDraft({ ...draft, lab: String(liveNext.n), yy: liveNext.yy });
  }
  const agency = AGENCIES.find((item) => item.name === draft.proj);
  const provinces = agency?.provinces ?? PROVINCES;
  const districts = DISTRICTS[draft.loc] ?? [];
  const orders = DOC_TYPES.filter((item) => !item.startsWith("สัญญา") && item !== "งานกรมดำเนินการเอง");
  const contracts = DOC_TYPES.filter((item) => item.startsWith("สัญญา") || item === "งานกรมดำเนินการเอง");
  const duplicate = rows.find(
    (row) => row.id !== draft.id && draft.book && draft.lab && row.place === draft.book && row.lab === draft.lab && row.yy === draft.yy,
  );
  const codeName = draft.book === "field" ? "Field" : "Lab";
  function pickBook(book: "lab" | "field") {
    if (draft.id) return;
    const yy = yearPair(draft.recv) || yearPair(todayIso());
    const next = nextSerial(rows, book, yy);
    setLabTouched(false);
    setDraft((current) => ({
      ...current,
      book,
      lab: String(next.n),
      yy: next.yy,
      mats: book === "field" ? {} : current.mats,
      extra: book === "field" ? {} : current.extra,
      cylOn: book === "field" ? false : current.cylOn,
      cylDate: book === "field" ? "" : current.cylDate,
      cylN: book === "field" ? "" : current.cylN,
      fieldOn: book === "field",
      points: book === "field" ? (current.points.length ? current.points : [{ text: "", date: "" }]) : [{ text: "", date: "" }],
    }));
  }

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function storeDoc(url: string, file?: File) {
    if (!linkCode || !draft.book) {
      setLinkNote("ใส่เลขที่ก่อน จึงจะเก็บลิงก์ได้");
      return;
    }
    const saved: DocFile = {
      id: `d${Date.now()}`,
      name: shownFileName(draft.book, draft.lab, draft.yy, draft.job),
      link: url || undefined,
      lab: linkCode,
      book: linkBook,
      job: draft.job,
      size: file ? fileSizeText(file.size) : "ลิงก์",
      at: todayIso(),
      type: file?.type || "link",
    };
    linkLoad.current += 1;
    void saveDocFile(saved, file).then((ok) => {
      setLinkNote(ok ? (url ? "เก็บลิงก์ Google Drive แล้ว" : "เก็บในโปรแกรมแล้ว ยังไม่เข้า Google Drive ให้อัปโหลดในโฟลเดอร์โครงการ แล้ววางลิงก์") : "บันทึกไม่ได้");
      if (!ok) return;
      setLinks((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      setLinkUrl("");
    });
  }

  function takeDrop(data: DataTransfer) {
    const file = data.files?.[0];
    if (file) {
      storeDoc("", file);
      return;
    }
    const url = urlFromText(data.getData("text/uri-list") || data.getData("text/plain"));
    if (url) storeDoc(url);
    else setLinkNote("วางไฟล์ หรือวางลิงก์ Google Drive");
  }

  function noteDate(key: string, issue: string) {
    setDateIssues((current) => {
      if (!issue) {
        if (!current[key]) return current;
        const next = { ...current };
        delete next[key];
        return next;
      }
      const text = `${issue}`;
      if (current[key] === text) return current;
      return { ...current, [key]: text };
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void save(event);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (savingRef.current || !ready) return;
    const live = liveDateIssues(draft, dateIssues);
    const found = [...Object.values(live), ...validate(draft, rows, live)];
    setErrors(found);
    if (found.length) return;
    savingRef.current = true;
    setSaving(true);
    const row = draftToRow(draft);
    const edited = Boolean(draft.id);
    try {
      const ok = await onSave(row, edited);
      if (!ok) {
        setStatus("บันทึกไม่สำเร็จ");
        return;
      }
      if (edited) return;
      const book = row.place === "field" ? "ทะเบียนทดสอบในสนาม" : "ทะเบียนทดสอบในห้อง";
      setStatus(`บันทึก ${codeName} ${labCode(row)} แล้ว อยู่ใน${book}`);
      const next = nextSerial([row, ...rows], row.place);
      setLabTouched(false);
      setDraft({ ...blankDraft(userName, next, row.place, testers), fieldOn: row.place === "field" });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function pullFromRef() {
    const typed = refCode.trim();
    const pool = draft.book ? rows.filter((item) => item.place === draft.book) : rows;
    const source = typed
      ? pool.find((item) => sameCode(item, typed)) ?? rows.find((item) => sameCode(item, typed))
      : pool[0] ?? rows[0];
    if (!source) {
      setStatus(typed ? `ไม่พบรายการเลขที่ ${typed} ในทะเบียน` : "ไม่พบรายการอ้างอิง");
      return;
    }
    const targetBook = draft.book || source.place;
    const yy = yearPair(draft.recv || todayIso()) || yearPair(todayIso());
    const next = nextSerial(rows, targetBook, yy);
    setLabTouched(false);
    setDraft((current) => ({
      ...current,
      book: targetBook,
      lab: String(next.n),
      yy: next.yy,
      doc: source.doc,
      no: source.no,
      proj: source.proj,
      loc: source.loc,
      district: source.district,
      who: source.who,
      shop: source.shop,
      fieldOn: targetBook === "field",
    }));
    setStatus(`ดึงข้อมูลจาก ${source.place === "field" ? "Field" : "Lab"} ${labCode(source)} แล้ว`);
  }

  return (
    <form onSubmit={submit} className="grid items-start gap-4 lg:grid-cols-2">
      <section className={`min-w-0 rounded-2xl border bg-surface p-4 shadow-[0_2px_10px_rgba(28,25,21,0.04)] md:p-5 ${draft.id ? "border-accent/50" : "border-line"}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold text-ink">
              {draft.id ? "แก้ไขข้อมูลการทดสอบ" : "บันทึกข้อมูลการทดสอบ"}
            </h2>
            {draft.id && draft.lab ? (
              <span className="rounded-full bg-accent/10 px-2.5 py-0.5 text-xs font-bold text-accent">
                {draft.book === "field" ? "Field" : "Lab"} {labCode({ lab: draft.lab, yy: draft.yy })}
              </span>
            ) : null}
          </div>
          {!draft.id && draft.book && rows.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={pullFromRef}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-[0_1px_2px_rgba(28,25,21,0.04)] hover:border-primary hover:text-primary"
              >
                <RefreshCw className="size-3.5" />
                <span>ดึงข้อมูลจากรายการที่</span>
              </button>
              <input
                value={refCode}
                onChange={(event) => setRefCode(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    pullFromRef();
                  }
                }}
                aria-label="เลขที่รายการที่ต้องการดึงข้อมูล"
                placeholder="เช่น 1330/69 (ว่าง=ล่าสุด)"
                className="min-h-9 w-36 rounded-xl border border-line bg-bg px-2.5 text-xs outline-none focus:border-primary"
              />
            </div>
          ) : null}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-bg p-1">
          {([
            ["lab", "ทดสอบในห้อง"],
            ["field", "ทดสอบในสนาม"],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={draft.book === id}
              disabled={Boolean(draft.id)}
              onClick={() => pickBook(id)}
              className={`min-h-10 rounded-lg px-3 text-sm font-semibold disabled:opacity-70 ${
                draft.book === id ? "bg-primary text-primary-fg shadow-sm" : "text-ink hover:text-primary"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {!draft.book ? (
          <p className="mt-3 flex items-center gap-2 rounded-xl border border-[#e6d5a8] bg-[#fcf6e3] px-3.5 py-2.5 text-sm font-medium text-[#7a5a12]">
            <AlertTriangle className="size-4 shrink-0 text-[#b47b0c]" />
            <span>เลือกทะเบียนก่อน ฟอร์มจะเปลี่ยนตามเล่ม</span>
          </p>
        ) : null}
        {status ? (
          <p className="mt-3 rounded-lg bg-tick-bg px-3 py-2 text-sm" role="status">
            {status}
          </p>
        ) : null}
        {draft.id ? (
          <div
            className="mt-3 rounded-lg bg-bg px-3 py-3"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              takeDrop(event.dataTransfer);
            }}
            onPaste={(event) => {
              const file = event.clipboardData.files?.[0];
              if (file) {
                event.preventDefault();
                storeDoc("", file);
                return;
              }
              const url = urlFromText(event.clipboardData.getData("text"));
              if (!url) return;
              event.preventDefault();
              storeDoc(url);
            }}
          >
            <p className="text-sm font-semibold">ลิงก์ไฟล์</p>
            {linkCode ? (
              <DriveTree place={draft.book === "field" ? "field" : "lab"} recv={draft.recv} project={draft.proj} />
            ) : (
              <p className="mt-1 text-sm text-muted">ใส่เลขที่ก่อน จึงจะเก็บลิงก์ได้</p>
            )}
            {links.length ? (
              <ul className="mt-3 flex flex-col gap-2">
                {links.map((file) => (
                  <li key={file.id} className="flex flex-wrap items-center justify-between gap-2">
                    <FileReadLink name={draft.book ? shownFileName(draft.book, draft.lab, draft.yy, draft.job) : file.name} link={file.link} id={file.id} />
                    {pendingLink === file.id ? (
                      <span className="flex shrink-0 gap-3 text-sm">
                        <button
                          type="button"
                          onClick={() => {
                            void deleteDocFile(file.id).then((ok) => {
                              setLinkNote(ok ? (file.link ? "ลบลิงก์แล้ว ไฟล์ใน Google Drive ยังอยู่" : "ลบลิงก์และไฟล์แล้ว") : "ลบไม่ได้");
                              if (ok) setLinks((current) => current.filter((item) => item.id !== file.id));
                              setPendingLink("");
                            });
                          }}
                          className="font-semibold text-danger"
                        >
                          ยืนยันลบ
                        </button>
                        <button type="button" onClick={() => setPendingLink("")} className="font-semibold">ไม่ลบ</button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => setPendingLink(file.id)} className="shrink-0 text-sm font-semibold text-danger">ลบ</button>
                    )}
                  </li>
                ))}
              </ul>
            ) : linkCode ? <p className="mt-2 text-sm text-muted">ไฟล์จะเข้า Google Drive ก็ต่อเมื่ออัปโหลดในโฟลเดอร์โครงการ แล้ววางลิงก์ที่นี่</p> : null}
            <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <p className="flex min-h-11 items-center text-sm font-semibold">{draft.book ? shownFileName(draft.book, draft.lab, draft.yy, draft.job) : "ชื่อไฟล์"}</p>
              <input value={linkUrl} onChange={(event) => setLinkUrl(event.target.value)} placeholder="ลิงก์ Google Drive" className="min-h-11 rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-primary" />
              <button
                type="button"
                disabled={!linkCode}
                onClick={() => {
                  const url = urlFromText(linkUrl);
                  if (!url) {
                    setLinkNote("วางลิงก์ Google Drive");
                    return;
                  }
                  storeDoc(url);
                }}
                className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg disabled:opacity-40"
              >
                เก็บลิงก์
              </button>
            </div>
            {pendingLink ? <p className="mt-2 text-sm text-danger">ลบลิงก์ในโปรแกรม ไฟล์บน Google Drive ลบที่ Drive</p> : null}
            {linkNote ? <p className="mt-2 text-sm">{linkNote}</p> : null}
          </div>
        ) : null}
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">{draft.book === "field" ? "Field No." : "Lab No."}</span>
            <span className={`flex min-h-11 overflow-hidden rounded-lg border bg-surface focus-within:border-primary ${duplicate ? "border-accent ring-2 ring-accent" : "border-line"}`}>
              <input
                inputMode="numeric"
                value={draft.lab}
                placeholder={draft.book ? `เลขที่ ${codeName}` : "เลือกทะเบียนก่อน"}
                onChange={(event) => {
                  setLabTouched(true);
                  set("lab", event.target.value.replace(/\D/g, ""));
                }}
                className="min-w-0 flex-1 bg-transparent px-3 text-sm outline-none"
              />
              <span className="flex items-center border-l border-line px-3 text-sm font-semibold text-primary">
                /
                <input
                  inputMode="numeric"
                  maxLength={2}
                  aria-label="พ.ศ. สองหลัก"
                  value={draft.yy}
                  onChange={(event) => set("yy", event.target.value.replace(/\D/g, "").slice(0, 2))}
                  className="w-8 bg-transparent outline-none"
                />
              </span>
            </span>
            {duplicate ? (
              <p className="mt-2 text-sm text-accent">เลขที่นี้ซ้ำกับ {codeName} {labCode(duplicate)}</p>
            ) : null}
          </label>
          <DateField
            label="วันที่รับเอกสาร"
            value={draft.recv}
            onChange={(value) => {
              const yy = yearPair(value);
              setDraft((current) => {
                const next = { ...current, recv: value };
                if (!yy) return next;
                next.yy = yy;
                if (!current.id && !labTouched && (current.book === "lab" || current.book === "field")) {
                  next.lab = String(nextSerial(rows, current.book, yy).n);
                }
                return next;
              });
            }}
            onYear={(yy) => {
              setDraft((current) => {
                if (current.yy === yy) return current;
                const next = { ...current, yy };
                if (current.recv && yearPair(current.recv) !== yy) {
                  const ce = 2500 + Number(yy) - 543;
                  next.recv = `${ce}${current.recv.slice(4)}`;
                }
                if (!current.id && !labTouched && (current.book === "lab" || current.book === "field")) {
                  next.lab = String(nextSerial(rows, current.book, yy).n);
                }
                return next;
              });
            }}
            onIssue={(issue) => noteDate("recv", issue ? `วันที่รับเอกสาร ${issue}` : "")}
          />
          <DateField
            label="วันที่อนุมัติ (ถ้ามี)"
            value={draft.cancelled ? "" : draft.approvedDate}
            markToday
            onChange={(value) => setDraft((current) => ({ ...current, approvedDate: value, cancelled: false }))}
            onIssue={(issue) => noteDate("approved", issue ? `วันที่อนุมัติ ${issue}` : "")}
          />
          <div className="flex items-end">
            <button
              type="button"
              aria-pressed={draft.cancelled}
              onClick={() => (draft.cancelled ? set("cancelled", false) : setAskCancel(true))}
              className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${draft.cancelled ? "bg-danger text-white" : "border border-line bg-surface"}`}
            >
              ยกเลิก
            </button>
          </div>
          {askCancel && !draft.cancelled ? (
            <div className="flex flex-wrap items-center gap-2 md:col-span-2" role="status">
              <p className="text-sm text-danger">ยกเลิกเอกสารนี้?</p>
              <button
                type="button"
                onClick={() => {
                  setDraft((current) => ({ ...current, cancelled: true, approvedDate: "" }));
                  setAskCancel(false);
                }}
                className="min-h-11 rounded-lg bg-danger px-3 text-sm font-semibold text-white"
              >
                ยืนยันยกเลิก
              </button>
              <button type="button" onClick={() => setAskCancel(false)} className="min-h-11 rounded-lg border border-line px-3 text-sm font-semibold">
                ไม่ยกเลิก
              </button>
            </div>
          ) : null}
        </div>
        <fieldset className="mt-4 min-w-0">
          <legend className="mb-2 text-sm font-semibold">ประเภทเอกสาร</legend>
          <div className="flex flex-wrap gap-2">
            {orders.map((item) => (
              <Choice key={item} pressed={draft.doc === item} onClick={() => set("doc", draft.doc === item ? "" : item)}>
                {item}
              </Choice>
            ))}
          </div>
          <div className="mt-2 flex max-w-full flex-nowrap gap-2 overflow-x-auto pb-1">
            {contracts.map((item) => (
              <Choice key={item} pressed={draft.doc === item} onClick={() => set("doc", draft.doc === item ? "" : item)}>
                {item}
              </Choice>
            ))}
          </div>
        </fieldset>
        <label className="mt-4 block">
          <span className="mb-1.5 block text-sm font-semibold">เลขที่สัญญา / ใบสั่ง</span>
          <input
            value={draft.no}
            onChange={(event) => set("no", event.target.value)}
            placeholder="เช่น คป.ศก./บซ.34/2570"
            className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-primary"
          />
        </label>
        <div className="mt-4">
          <ComboField
            label="หน่วยงาน"
            value={draft.proj}
            placeholder="ค้นหาหน่วยงาน"
            options={AGENCIES.map((item) => item.name)}
            onChange={(value) => {
              const next = AGENCIES.find((item) => item.name === value);
              setDraft((current) => ({
                ...current,
                proj: value,
                loc: next && current.loc && !next.provinces.includes(current.loc) ? "" : current.loc,
                district: next && current.loc && !next.provinces.includes(current.loc) ? "" : current.district,
              }));
            }}
          />
        </div>
        <label className="mt-4 block">
          <span className="mb-1.5 block text-sm font-semibold">ชื่องาน</span>
          <textarea
            value={draft.job}
            rows={2}
            onChange={(event) => set("job", event.target.value)}
            placeholder="ชื่องาน"
            className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
          />
        </label>
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-semibold">ที่ตั้ง</legend>
          <div className="flex flex-wrap gap-2">
            {provinces.map((item) => (
              <Choice
                key={item}
                pressed={draft.loc === item}
                onClick={() => setDraft((current) => ({ ...current, loc: current.loc === item ? "" : item, district: "" }))}
              >
                {item.replace("จังหวัด", "")}
              </Choice>
            ))}
          </div>
        </fieldset>
        {draft.loc && districts.length > 0 ? (
          <div className="mt-4">
            <ComboField label="อำเภอ (ถ้ามี)" value={draft.district} placeholder="เลือกอำเภอ" options={districts} onChange={(value) => set("district", value)} />
          </div>
        ) : null}
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-semibold">ผู้ทดสอบ</legend>
          <div className="flex flex-wrap gap-2">
            {[...new Set([...testers, draft.who].filter(Boolean))].map((item) => (
              <Choice key={item} pressed={draft.who === item} onClick={() => set("who", draft.who === item ? "" : item)}>
                {item}
              </Choice>
            ))}
          </div>
        </fieldset>
        <div className="mt-4">
          <ComboField label="ห้างร้าน (ถ้ามี)" value={draft.shop} placeholder="ค้นหา หรือพิมพ์ชื่อใหม่" options={SHOPS} allowCustom onChange={(value) => set("shop", value)} />
        </div>
      </section>
      <div className="flex min-h-0 flex-col gap-4 lg:sticky lg:top-3">
        <section className="min-h-0 flex-1 overflow-auto rounded-xl border border-line bg-surface p-4 md:p-5">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-primary">รายการที่รับทดสอบ</p>
              <h2 className="text-xl font-semibold">{draft.book === "field" ? "จุดทดสอบ" : "เลือกวัสดุ"}</h2>
            </div>
            <div className="flex items-center gap-3">
              <p className={`text-sm font-semibold ${selectedCount(draft) ? "text-accent" : "text-muted"}`}>
                เลือกแล้ว {selectedCount(draft).toLocaleString("th-TH")} รายการ
              </p>
              <button
                type="button"
                onClick={() =>
                  setDraft((current) => ({
                    ...current,
                    mats: {},
                    extra: {},
                    cylOn: false,
                    cylDate: "",
                    cylN: "",
                    fieldOn: false,
                    points: [{ text: "", date: "" }],
                  }))
                }
                className="text-sm text-muted underline-offset-2 hover:underline"
              >
                ล้างที่เลือก
              </button>
            </div>
          </div>
          <div className="mt-4 flex flex-col gap-6">
            {!draft.book ? <p className="text-sm text-muted">เลือกทะเบียนก่อน</p> : null}
            {draft.book === "lab" ? (
            <fieldset>
              <legend className="text-base font-semibold">ทดสอบในห้อง</legend>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {LAB_MATERIALS.map((item) => (
                  <MaterialCard key={item.key} item={item} draft={draft} setDraft={setDraft} onDateIssue={noteDate} />
                ))}
              </div>
            </fieldset>
            ) : null}
            {draft.book === "field" ? (
            <fieldset>
              <legend className="text-base font-semibold">ทดสอบในสนาม</legend>
              <div className="mt-3 flex flex-col gap-3">
                {draft.points.map((point, index) => (
                  <div key={index} className="grid gap-3 md:grid-cols-[minmax(0,1fr)_12rem_auto] md:items-end">
                    <label className="block">
                      <span className="mb-1 block text-xs text-muted">ข้อความ</span>
                      <input
                        value={point.text}
                        placeholder="ระบุข้อความ"
                        onChange={(event) => setPoint(setDraft, index, { ...point, text: event.target.value })}
                        className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-primary"
                      />
                    </label>
                    <DateField compact label="วันที่ทดสอบ" value={point.date} onChange={(value) => setPoint(setDraft, index, { ...point, date: value })} onIssue={(issue) => noteDate(`point-${index}`, issue ? `จุดที่ ${(index + 1).toLocaleString("th-TH")} ${issue}` : "")} />
                    {draft.points.length > 1 ? (
                      <button type="button" onClick={() => setDraft((current) => ({ ...current, points: current.points.filter((_, i) => i !== index) }))} className="min-h-11 rounded-lg border border-line px-3 text-sm font-semibold">
                        ลบจุด
                      </button>
                    ) : (
                      <span className="hidden md:block" />
                    )}
                  </div>
                ))}
                <button type="button" onClick={() => setDraft((current) => ({ ...current, points: [...current.points, { text: "", date: "" }] }))} className="min-h-11 self-start rounded-lg border border-primary px-3 text-sm font-semibold text-primary">
                  เพิ่มจุด
                </button>
              </div>
            </fieldset>
            ) : null}
          </div>
        </section>
        <div className="sticky bottom-0 z-10 rounded-xl border border-line bg-surface/95 p-4 shadow-sm backdrop-blur">
          {errors.length ? (
            <div className="mb-3 rounded-lg bg-danger/10 px-3 py-2" role="alert">
              <p className="text-sm font-semibold text-danger">ไม่ผ่าน {errors.length.toLocaleString("th-TH")} ข้อ</p>
              <ul className="mt-1 list-disc pl-5 text-sm">
                {errors.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {askDelete ? <p className="mb-3 text-sm text-danger">ลบแล้วกู้คืนไม่ได้</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={saving || !ready} className="min-h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-fg disabled:opacity-40">
              {saving ? "กำลังบันทึก" : ready ? (draft.id ? "บันทึกการแก้ไข" : "บันทึกลงทะเบียน") : "กำลังเปิดทะเบียน"}
            </button>
            {draft.id ? (
              <button
                type="button"
                onClick={onCancelEdit}
                className="min-h-11 rounded-lg border border-line bg-surface px-4 text-sm font-semibold text-ink"
              >
                ยกเลิกการแก้ไข
              </button>
            ) : null}
            {draft.id && canDelete ? (
              askDelete ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const row = draftToRow(draft);
                      void (async () => {
                        const removed = await onDelete(row);
                        if (!removed) return;
                        const code = labCode(row);
                        const book = row.place === "field" ? "test" : "earth";
                        const files = await listDocFiles();
                        await Promise.all(files.filter((file) => file.book === book && (file.lab === code || file.lab === row.lab)).map((file) => deleteDocFile(file.id)));
                        setAskDelete(false);
                      })();
                    }}
                    className="min-h-11 rounded-lg bg-danger px-4 text-sm font-semibold text-white"
                  >
                    ยืนยันการลบ
                  </button>
                  <button type="button" onClick={() => setAskDelete(false)} className="min-h-11 rounded-lg border border-line px-4 text-sm font-semibold">
                    ไม่ลบ
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setAskDelete(true)} className="min-h-11 rounded-lg border border-danger px-4 text-sm font-semibold text-danger">
                  ลบรายการนี้
                </button>
              )
            ) : null}
          </div>
        </div>
      </div>
    </form>
  );
}

function MaterialCard({
  item,
  draft,
  setDraft,
  onDateIssue,
}: {
  item: (typeof LAB_MATERIALS)[number];
  draft: Draft;
  setDraft: (value: Draft | ((current: Draft) => Draft)) => void;
  onDateIssue: (key: string, issue: string) => void;
}) {
  const on = item.key === "cyl" ? draft.cylOn : item.key in draft.mats;
  return (
    <div className={`rounded-lg border p-3 transition-colors duration-150 ${on ? "border-primary bg-tick-bg" : "border-line bg-bg"}`}>
      <button
        type="button"
        aria-pressed={on}
        onClick={() =>
          setDraft((current) => {
            if (item.key === "cyl") return { ...current, cylOn: !current.cylOn };
            const mats = { ...current.mats };
            const extra = { ...current.extra };
            if (item.key in mats) {
              delete mats[item.key];
              if (item.key === "mix") delete extra.sample;
            } else mats[item.key] = item.kind === "measure" ? "" : "1";
            return { ...current, mats, extra };
          })
        }
        className="flex w-full items-start gap-2 text-left"
      >
        <Tick on={on} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold leading-5">{item.label}</span>
          {!on && item.hint ? <span className="mt-0.5 block text-xs leading-5 text-muted">{item.hint}</span> : null}
        </span>
        {on && item.kind === "flag" && item.key !== "mix" ? (
          <span className="shrink-0 rounded-md bg-primary px-2 py-0.5 text-xs font-semibold text-primary-fg">1</span>
        ) : null}
      </button>
      {on && item.kind === "measure" ? (
        <label className="mt-3 block">
          <span className="mb-1 block text-xs text-muted">เว้นว่างได้ ระบบใส่ 1</span>
          <input
            value={draft.mats[item.key] ?? ""}
            placeholder="เช่น 1781/7.09"
            onChange={(event) => setDraft((current) => ({ ...current, mats: { ...current.mats, [item.key]: event.target.value } }))}
            className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-primary"
          />
        </label>
      ) : null}
      {on && item.key === "mix" ? (
        <div className="mt-3">
          <DateField compact label="วันที่เก็บตัวอย่าง" value={draft.extra.sample ?? ""} onChange={(value) => setDraft((current) => ({ ...current, extra: { ...current.extra, sample: value } }))} onIssue={(issue) => onDateIssue("mix", issue ? `วันที่เก็บตัวอย่าง ${issue}` : "")} />
        </div>
      ) : null}
      {on && item.kind === "cyl" ? (
        <div className="mt-3 grid gap-3">
          <DateField compact label="วันที่เก็บตัวอย่างชุดสุดท้าย" value={draft.cylDate} onChange={(value) => setDraft((current) => ({ ...current, cylDate: value }))} onIssue={(issue) => onDateIssue("cyl", issue ? `วันที่เก็บแท่งคอนกรีต ${issue}` : "")} />
          {pressDate({ cylDate: draft.cylDate }) ? <p className="text-sm font-semibold text-primary">กดแท่งคอนกรีต {thaiDate(pressDate({ cylDate: draft.cylDate }))}</p> : null}
          <label className="block">
            <span className="mb-1 block text-xs text-muted">จำนวนแท่ง</span>
            <input
              inputMode="numeric"
              value={draft.cylN}
              placeholder="ระบุจำนวน"
              onChange={(event) => setDraft((current) => ({ ...current, cylN: event.target.value.replace(/\D/g, "") }))}
              className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-primary"
            />
          </label>
        </div>
      ) : null}
    </div>
  );
}

function Choice({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm ${pressed ? "border-primary bg-tick-bg" : "border-line bg-surface"}`}
    >
      <Tick on={pressed} />
      <span>{children}</span>
    </button>
  );
}

function Tick({ on }: { on: boolean }) {
  return (
    <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-sm border ${on ? "border-primary bg-primary text-primary-fg" : "border-line bg-surface"}`} aria-hidden>
      {on ? (
        <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="3">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      ) : null}
    </span>
  );
}

function pressDue(row: WorkRow) {
  const due = pressDate(row);
  if (!due || due > todayIso()) return false;
  const kind = approvalOf(row.approved);
  return kind !== "approved" && kind !== "cancelled";
}

function pressSoon(row: WorkRow) {
  const due = pressDate(row);
  const today = todayIso();
  if (!due || due <= today) return false;
  const kind = approvalOf(row.approved);
  if (kind === "approved" || kind === "cancelled") return false;
  return due <= addIsoDays(today, 3);
}

function pressLate(row: WorkRow) {
  if (!pressDue(row)) return 0;
  return waitDays(pressDate(row)) ?? 0;
}

function PressMark({ row }: { row: WorkRow }) {
  const due = pressDate(row);
  if (!due) return null;
  const late = pressLate(row);
  const repeat = late >= 1;
  return (
    <span className={`text-sm font-semibold ${pressDue(row) ? "press-due" : ""}`}>
      {repeat ? `แจ้งเตือนซ้ำ กดแท่งคอนกรีต ${thaiDate(due)} เลย ${late.toLocaleString("th-TH")} วัน` : `กดแท่งคอนกรีต ${thaiDate(due)}`}
    </span>
  );
}

function RegistryPage({
  place,
  rows,
  canDelete,
  onEdit,
  onDelete,
}: {
  place: "lab" | "field";
  rows: WorkRow[];
  canDelete: boolean;
  onEdit: (row: WorkRow) => void;
  onDelete: (row: WorkRow) => boolean | Promise<boolean>;
}) {
  const [query, setQuery] = useTabState(`reg:${place}:q`, "");
  const [bucket, setBucket] = useTabState(`reg:${place}:bucket`, "all");
  const [from, setFrom] = useTabState(`reg:${place}:from`, "");
  const [to, setTo] = useTabState(`reg:${place}:to`, "");
  const [dateKind, setDateKind] = useTabState(`reg:${place}:dateKind`, "recv");
  const [dateMode, setDateMode] = useTabState(`reg:${place}:dateMode`, "all");
  const [page, setPage] = useTabState(`reg:${place}:page`, 0);
  const [open, setOpen] = useState<string | null>(null);
  const [openKind, setOpenKind] = useState<"all" | "pending">("all");
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [files, setFiles] = useState<DocFile[]>([]);
  const [docNote, setDocNote] = useState("");
  useEffect(() => {
    void listDocFiles().then(setFiles);
  }, []);
  const { start, end, bad } = activeSpan(dateMode, from, to);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((row) => row.place === place)
      .filter((row) => {
        if (bucket === "press") return place === "lab" && pressDue(row);
        if (bucket === "soon") return place === "lab" && pressSoon(row);
        const kind = approvalOf(row.approved);
        if (bucket === "pending") return kind === "pending";
        if (bucket === "approved") return kind === "approved";
        if (bucket === "cancelled") return kind === "cancelled";
        if (bucket === "other") return kind === "other";
        return true;
      })
      .filter((row) => rowOnDate(row, dateKind, start, end))
      .filter((row) => {
        if (!q) return true;
        return [row.lab, labCode(row), row.job, row.no, row.doc, row.proj, row.who, row.shop, approvalText(row), ...chips(row).map((chip) => `${chip.label} ${chip.value}`)]
          .join(" ")
          .toLowerCase()
          .includes(q);
      })
      .slice()
      .sort((a, b) => (a.recv < b.recv ? 1 : a.recv > b.recv ? -1 : Number(b.lab) - Number(a.lab)));
  }, [rows, place, query, bucket, dateKind, start, end]);
  const dueRows = place === "lab" ? rows.filter((row) => row.place === "lab" && pressDue(row)) : [];
  const duePress = dueRows.length;
  const repeatPress = dueRows.filter((row) => pressLate(row) >= 1).length;
  const soonPress = place === "lab" ? rows.filter((row) => row.place === "lab" && pressSoon(row)).length : 0;
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const safe = Math.min(page, pages - 1);
  const slice = filtered.slice(safe * PAGE, safe * PAGE + PAGE);
  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
        <h2 className="text-xl font-semibold">{place === "lab" ? "ทะเบียนทดสอบในห้อง" : "ทะเบียนทดสอบในสนาม"}</h2>
        <div className="mt-4 flex flex-wrap gap-2">
          {[
            ["all", "ทั้งหมด"],
            ["pending", "กำลังดำเนินการ"],
            ["approved", "อนุมัติแล้ว"],
            ["cancelled", "ยกเลิก"],
            ["other", "อื่นๆ"],
            ...(place === "lab"
              ? ([
                  ["press", `ถึงกำหนดกดคอนกรีต${duePress ? ` (${duePress.toLocaleString("th-TH")})` : ""}`],
                  ["soon", `ใกล้กดใน 3 วัน${soonPress ? ` (${soonPress.toLocaleString("th-TH")})` : ""}`],
                ] as [string, string][])
              : []),
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={bucket === id}
              onClick={() => { setBucket(id!); setPage(0); }}
              className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${
                bucket === id
                  ? "bg-primary text-primary-fg"
                  : id === "press" && duePress > 0
                    ? "bg-danger-bg text-danger"
                    : id === "soon" && soonPress > 0
                      ? "bg-[#fcf6e3] text-[#7a5a12]"
                      : "bg-bg text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="mt-4 block">
          <span className="sr-only">ค้นหา</span>
          <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder={place === "field" ? "ค้นหา Field งาน สัญญา หน่วยงาน หรือผู้ทดสอบ" : "ค้นหา Lab งาน สัญญา หน่วยงาน หรือผู้ทดสอบ"} className="min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-primary" />
        </label>
        <FilterPanel count={start || end ? 1 : 0} hint={spanText(start, end)}>
          <DateFilter
            kind={dateKind}
            mode={dateMode}
            from={from}
            to={to}
            onKind={(value) => { setDateKind(value); setPage(0); }}
            onMode={(value) => { setDateMode(value); setPage(0); }}
            onFrom={(value) => { setFrom(value); setPage(0); }}
            onTo={(value) => { setTo(value); setPage(0); }}
          />
        </FilterPanel>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted">{bad ? "วันเริ่มต้องไม่หลังวันสิ้นสุด" : `${filtered.length.toLocaleString("th-TH")} รายการ`}</p>
          {query.trim() || bucket !== "all" || dateMode !== "all" || from || to ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setBucket("all");
                setDateMode("all");
                setFrom("");
                setTo("");
                setPage(0);
              }}
              className="min-h-8 rounded-lg border border-line bg-bg px-2.5 text-xs font-semibold text-muted hover:border-primary hover:text-primary"
            >
              ล้างตัวกรองทั้งหมด
            </button>
          ) : null}
        </div>
        {docNote ? <p className="mt-2 text-sm">{docNote}</p> : null}
      </section>
      {duePress > 0 ? (
        <p className="rounded-xl border border-danger/30 bg-danger-bg px-4 py-3 text-sm font-semibold">
          <span className="press-due">แจ้งเตือน กดแท่งคอนกรีตได้แล้ว {duePress.toLocaleString("th-TH")} รายการ</span>
          {repeatPress > 0 ? <span className="mt-1 block">แจ้งเตือนซ้ำ {repeatPress.toLocaleString("th-TH")} รายการ ที่เลยวันกดแล้วและยังไม่อนุมัติ ระบบเตือนซ้ำทุกวัน</span> : null}
        </p>
      ) : null}
      {soonPress > 0 ? (
        <p className="rounded-xl border border-[#e6d5a8] bg-[#fcf6e3] px-4 py-2.5 text-sm font-semibold text-[#7a5a12]">
          ใกล้ครบกำหนดกดแท่งคอนกรีตภายใน 3 วัน {soonPress.toLocaleString("th-TH")} รายการ
        </p>
      ) : null}
      {bad || filtered.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface px-4 py-6 text-sm text-muted">{bad ? "วันเริ่มต้องไม่หลังวันสิ้นสุด" : "ไม่พบรายการในทะเบียนนี้"}</p>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_2px_12px_rgba(28,25,21,0.05)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-bg/70 px-4 py-2.5 text-xs font-semibold text-muted">
            <span>รายการ{place === "field" ? "ทดสอบในสนาม" : "ทดสอบในห้อง"} (เรียงจากล่าสุด)</span>
            <span>หน้า {(safe + 1).toLocaleString("th-TH")} / {pages.toLocaleString("th-TH")}</span>
          </div>
          <ul className="divide-y divide-line">
          {slice.map((row, index) => (
            <RecordCard
              key={row.id}
              index={index}
              row={row}
              place={place}
              open={open === row.id}
              onToggle={() => setOpen(open === row.id ? null : row.id)}
              onEdit={() => onEdit(row)}
              canDelete={canDelete}
              confirming={pendingDelete === row.id}
              onAskDelete={() => setPendingDelete(row.id)}
              onCancelDelete={() => setPendingDelete(null)}
              onDelete={() => {
                void (async () => {
                  if (await onDelete(row)) setPendingDelete(null);
                })();
              }}
              files={files.filter((file) => fileForWork(file, place, row.lab, row.yy))}
              onAttach={(name, link, file) => {
                void (async () => {
                  const saved: DocFile = {
                    id: `d${Date.now()}`,
                    name: shownFileName(place, row.lab, row.yy, row.job),
                    link: link || undefined,
                    lab: labCode(row),
                    book: place === "field" ? "test" : "earth",
                    job: row.job,
                    size: file ? fileSizeText(file.size) : "ลิงก์",
                    at: todayIso(),
                    type: file?.type || "link",
                  };
                  const ok = await saveDocFile(saved, file);
                  setDocNote(ok ? (link ? `เก็บลิงก์ Google Drive ของ ${place === "field" ? "Field" : "Lab"} ${labCode(row)} แล้ว` : `เก็บในโปรแกรมแล้ว ยังไม่เข้า Google Drive`) : "บันทึกไม่ได้");
                  if (ok) setFiles((current) => [saved, ...current]);
                })();
              }}
              onDropFile={(file) => {
                void deleteDocFile(file.id).then((ok) => {
                  setDocNote(ok ? "ลบไฟล์แล้ว" : "ลบไฟล์ไม่สำเร็จ");
                  if (ok) setFiles((current) => current.filter((item) => item.id !== file.id));
                });
              }}
            />
          ))}
          </ul>
        </div>
      )}
      <Pager page={safe} pages={pages} onPage={setPage} />
    </div>
  );
}

function RecordCard({
  row,
  index,
  place,
  open,
  onToggle,
  onEdit,
  canDelete,
  confirming,
  onAskDelete,
  onCancelDelete,
  onDelete,
  files,
  onAttach,
  onDropFile,
}: {
  row: WorkRow;
  index: number;
  place: "lab" | "field";
  open: boolean;
  onToggle: () => void;
  onEdit: () => void;
  canDelete: boolean;
  confirming: boolean;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
  files: DocFile[];
  onAttach: (name: string, link: string, file?: File) => void;
  onDropFile: (file: DocFile) => void;
}) {
  const kind = approvalOf(row.approved);
  const codeName = place === "field" ? "Field" : "Lab";
  const list = chips(row).filter((chip) => (place === "field" ? chip.key === "field" : chip.key !== "field"));
  const approvalClass = kind === "pending" ? "bg-danger-bg text-danger" : kind === "cancelled" ? "bg-bg text-muted" : "bg-ok-bg text-ink";
  const actionClass = "inline-flex min-h-8 items-center rounded-md px-2 py-1 text-xs font-semibold hover:bg-bg";
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  return (
    <li className={`row-rise px-4 py-3.5 transition-colors duration-200 hover:bg-[#f7f4ec]/80 ${open ? "bg-ok-bg/35" : ""}`} style={{ animationDelay: `${index * 30}ms` }}>
      {/* แถวที่ 1: ลำดับงาน + วันรับ + วันอนุมัติ + ปุ่มดูรายละเอียด/จัดการ */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onToggle} className="inline-flex items-center rounded-lg bg-primary/12 px-2.5 py-1 text-sm font-bold text-primary hover:bg-primary/20">
            {codeName} {labCode(row)}
          </button>
          <span className="rounded-md bg-bg px-2 py-0.5 text-xs font-semibold text-muted">
            รับ {row.recv ? thaiDate(row.recv) : "—"}
          </span>
          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${approvalClass}`}>
            {kind === "approved" ? `อนุมัติ ${thaiDate(row.approved)}` : approvalText(row)}
          </span>
        </div>
        <div className="flex flex-wrap items-center rounded-lg border border-line bg-surface p-0.5 shadow-[0_1px_2px_rgba(28,25,21,0.03)]">
          <button type="button" onClick={onToggle} className={`${actionClass} font-normal text-muted`}>{open ? "ซ่อน" : "ดูรายละเอียด"}</button>
          <button type="button" onClick={onEdit} className={`${actionClass} text-primary`}>แก้ไข</button>
          <button type="button" onClick={() => setLinkOpen((value) => !value)} className={`${actionClass} text-primary`}>ลิงก์ Drive</button>
          {canDelete && !confirming ? (
            <button type="button" onClick={onAskDelete} className={`${actionClass} text-danger`}>ลบรายการนี้</button>
          ) : null}
        </div>
      </div>
      {/* แถวที่ 2: ชื่อโครงการ/หน่วยงาน (ตัวหนา) ตามด้วย ชื่องาน + วัสดุ */}
      <div className="mt-2 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
        <p className="min-w-0 flex-1 text-sm leading-snug">
          <span className="font-semibold text-ink">{row.proj || "—"}</span>
          {row.job ? <span className="text-muted"> · {row.job}</span> : null}
        </p>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 lg:max-w-[44%] lg:justify-end">
          {list.length ? list.map((chip) => {
            const due = place === "lab" && chip.key === "cyl" ? pressDate(row) : "";
            const late = due ? pressLate(row) : 0;
            const blink = Boolean(due && pressDue(row));
            const soon = Boolean(due && pressSoon(row));
            const repeat = late >= 1;
            return (
              <span key={chip.key} className={`rounded-full px-2.5 py-1 text-xs font-medium ${blink ? "press-due bg-danger-bg font-semibold" : soon ? "border border-[#e6d5a8] bg-[#fcf6e3] font-semibold text-[#7a5a12]" : "bg-tick-bg text-ink"}`}>
                {due ? (repeat ? `แจ้งเตือนซ้ำ กดแท่งคอนกรีต เลย ${late.toLocaleString("th-TH")} วัน` : soon ? `ใกล้กดแท่งคอนกรีต ${thaiDate(due)}` : `กดแท่งคอนกรีต ${thaiDate(due)}`) : (
                  <>
                    {chip.label}
                    {chip.value ? <span className="font-semibold text-primary"> {chip.value}</span> : null}
                  </>
                )}
              </span>
            );
          }) : <span className="text-xs text-muted">ไม่ระบุวัสดุ</span>}
        </div>
      </div>
      {files.length ? (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {files.map((file) => (
            <FileReadLink key={file.id} name={shownFileName(place, row.lab, row.yy, row.job)} link={file.link} id={file.id} />
          ))}
        </div>
      ) : null}
      {confirming ? (
        <div className="mt-3 rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger">
          <p>ลบแล้วกู้คืนไม่ได้</p>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={onDelete} className="min-h-11 font-semibold">ยืนยันการลบ</button>
            <button type="button" onClick={onCancelDelete} className="min-h-11 font-semibold text-ink">ไม่ลบ</button>
          </div>
        </div>
      ) : null}
      {linkOpen ? (
        <form
          className="mx-4 mb-3 grid gap-2 rounded-lg bg-bg px-3 py-3 sm:grid-cols-[1fr_1fr_auto]"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const file = event.dataTransfer.files?.[0];
            if (file) {
              onAttach("", "", file);
              setLinkOpen(false);
              return;
            }
            const url = urlFromText(event.dataTransfer.getData("text/uri-list") || event.dataTransfer.getData("text/plain"));
            if (!url) return;
            onAttach("", url);
            setLinkUrl("");
            setLinkOpen(false);
          }}
          onPaste={(event) => {
            const file = event.clipboardData.files?.[0];
            if (file) {
              event.preventDefault();
              onAttach("", "", file);
              setLinkOpen(false);
              return;
            }
            const url = urlFromText(event.clipboardData.getData("text"));
            if (!url) return;
            event.preventDefault();
            onAttach("", url);
            setLinkUrl("");
            setLinkOpen(false);
          }}
          onSubmit={(event) => {
            event.preventDefault();
            const url = urlFromText(linkUrl);
            if (!url) return;
            onAttach("", url);
            setLinkUrl("");
            setLinkOpen(false);
          }}
        >
          <p className="text-sm text-muted sm:col-span-3">อัปโหลดในโฟลเดอร์ด้านล่าง แล้ววางลิงก์ที่นี่</p>
          <div className="sm:col-span-3">
            <DriveTree place={place} recv={row.recv} project={row.proj} />
          </div>
          <p className="flex min-h-11 items-center text-sm font-semibold">{shownFileName(place, row.lab, row.yy, row.job)}</p>
          <input value={linkUrl} onChange={(event) => setLinkUrl(event.target.value)} placeholder="ลิงก์ Google Drive" className="min-h-11 rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-primary" />
          <button type="submit" className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg">เก็บลิงก์</button>
        </form>
      ) : null}
      {open ? (
        <div className="detail-rise border-t border-line px-4 py-3">
          {files.length ? (
            <ul className="mb-3 flex flex-col gap-2">
              {files.map((file) => (
                <li key={file.id} className="flex flex-wrap items-center justify-between gap-2">
                  <FileReadLink name={shownFileName(place, row.lab, row.yy, row.job)} link={file.link} id={file.id} />
                  {canDelete ? <button type="button" onClick={() => onDropFile(file)} className="min-h-11 text-sm font-semibold text-danger">ลบ</button> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {list.length ? <MaterialChips items={list} /> : place === "lab" ? <p className="text-sm text-muted">ไม่มีรายการวัสดุ</p> : null}
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            <Fact label={codeName === "Field" ? "เลขที่ Field" : "เลขที่ Lab"} value={labCode(row)} />
            <Fact label="วันที่รับเอกสาร" value={row.recv ? thaiDate(row.recv) : ""} />
            <Fact label="วันที่อนุมัติ" value={approvalText(row)} />
            <Fact label="ประเภทเอกสาร" value={row.doc} />
            <Fact label="เลขที่สัญญา / ใบสั่ง" value={row.no} />
            <Fact label="หน่วยงาน" value={row.proj} />
            <Fact label="ชื่องาน" value={row.job} />
            <Fact label="จังหวัด" value={row.loc} />
            <Fact label="อำเภอ" value={row.district} />
            <Fact label="ผู้ทดสอบ" value={row.who} />
            <Fact label="ห้างร้าน" value={row.shop} />
            {Object.entries(row.extra).map(([key, value]) => (
              <Fact key={key} label={EXTRA_LABELS[key] ?? key} value={/^\d{4}-\d{2}-\d{2}/.test(value) ? thaiDate(value) : value} />
            ))}
          </dl>
        </div>
      ) : null}
    </li>
  );
}

function CheckPage({ rows, onEdit }: { rows: WorkRow[]; onEdit: (row: WorkRow) => void }) {
  const [book, setBook] = useTabState("check:book", "all");
  const [query, setQuery] = useTabState("check:q", "");
  const [dateKind, setDateKind] = useTabState("check:dateKind", "recv");
  const [dateMode, setDateMode] = useTabState("check:dateMode", "all");
  const [from, setFrom] = useTabState("check:from", "");
  const [to, setTo] = useTabState("check:to", "");
  const [page, setPage] = useTabState("check:page", 0);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState("");
  const { start, end, bad } = activeSpan(dateMode, from, to);
  const pool = useMemo(
    () => rows.filter((row) => (book === "all" || (book === "earth" ? row.place === "lab" : row.place === "field")) && rowOnDate(row, dateKind, start, end)),
    [rows, book, dateKind, start, end],
  );
  const checked = useMemo(() => pool.map((row) => ({ row, issues: problems(row) })).filter((item) => item.issues.length > 0), [pool]);
  const q = query.trim().toLowerCase();
  const filtered = checked.filter((item) => !q || [item.row.lab, item.row.job, item.issues.join(" ")].join(" ").toLowerCase().includes(q));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const safe = Math.min(page, pages - 1);
  const seen = pool.length;
  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-primary">ระบบตรวจสอบ</p>
            <h2 className="mt-1 text-xl font-semibold">ตรวจสอบความถูกต้อง</h2>
          </div>
          <button
            type="button"
            disabled={filtered.length === 0 || exporting}
            onClick={() => {
              setExporting(true);
              setExportMsg("");
              const issuesById = new Map(filtered.map((item) => [item.row.id, item.issues]));
              void exportSummaryExcel(
                filtered.map((item) => item.row),
                { fileName: "ตรวจสอบข้อมูล.xlsx", issuesById },
              ).then((ok) => {
                setExporting(false);
                setExportMsg(ok ? "ดาวน์โหลด ตรวจสอบข้อมูล.xlsx แล้ว" : "สร้าง Excel ไม่ได้");
              });
            }}
            className="min-h-10 rounded-xl border border-line bg-surface px-3.5 text-sm font-semibold text-ink hover:border-primary hover:text-primary disabled:opacity-40"
          >
            {exporting ? "กำลังทำ Excel..." : "ส่งออก Excel"}
          </button>
        </div>
        {exportMsg ? <p className="mt-2 text-sm text-primary">{exportMsg}</p> : null}
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <Stat label="ตรวจแล้ว" value={seen.toLocaleString("th-TH")} />
          <Stat label="พบปัญหา" value={checked.length.toLocaleString("th-TH")} warn={checked.length > 0} />
          <Stat label="ผ่าน" value={(seen - checked.length).toLocaleString("th-TH")} />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {[
            ["all", "ทั้งหมด"],
            ["earth", "ทะเบียนทดสอบในห้อง"],
            ["test", "ทะเบียนทดสอบในสนาม"],
          ].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={book === id} onClick={() => { setBook(id!); setPage(0); }} className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${book === id ? "bg-primary text-primary-fg" : "bg-bg text-ink"}`}>{label}</button>
          ))}
        </div>
        <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder="ค้นหา Lab หรือ Field งาน หรือข้อที่ไม่ผ่าน" className="mt-4 min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-primary" />
        <FilterPanel count={start || end ? 1 : 0} hint={spanText(start, end)}>
          <DateFilter
            kind={dateKind}
            mode={dateMode}
            from={from}
            to={to}
            onKind={(value) => { setDateKind(value); setPage(0); }}
            onMode={(value) => { setDateMode(value); setPage(0); }}
            onFrom={(value) => { setFrom(value); setPage(0); }}
            onTo={(value) => { setTo(value); setPage(0); }}
          />
        </FilterPanel>
        <p className="mt-3 text-sm text-muted">{bad ? "วันเริ่มต้องไม่หลังวันสิ้นสุด" : `${filtered.length.toLocaleString("th-TH")} รายการที่พบปัญหา`}</p>
      </section>
      {bad || filtered.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface px-4 py-6 text-sm text-muted">{bad ? "วันเริ่มต้องไม่หลังวันสิ้นสุด" : q ? "ไม่พบรายการ" : "ไม่พบปัญหา"}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {filtered.slice(safe * PAGE, safe * PAGE + PAGE).map((item) => (
            <li key={item.row.id} className="rounded-xl border border-line bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-primary">{item.row.place === "field" ? "Field" : "Lab"} {labCode(item.row)}</p>
                <button type="button" onClick={() => onEdit(item.row)} className="min-h-11 rounded-lg border border-line px-3 text-sm font-semibold text-primary">แก้ไข</button>
              </div>
              <p className="mt-1 text-sm">{item.row.job || "—"}</p>
              {chips(item.row).length ? <MaterialChips items={chips(item.row)} /> : <p className="mt-2 text-sm text-muted">ไม่มีรายการวัสดุ</p>}
              <ul className="mt-2 text-sm text-danger">
                {item.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <Pager page={safe} pages={pages} onPage={setPage} />
    </div>
  );
}

function DocsPage({ rows, onEdit }: { rows: WorkRow[]; onEdit: (row: WorkRow) => void }) {
  const [book, setBook] = useState("all");
  const [query, setQuery] = useState("");
  const [dateKind, setDateKind] = useState("recv");
  const [dateMode, setDateMode] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const { start, end, bad } = activeSpan(dateMode, from, to);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => book === "all" || (book === "earth" ? row.place === "lab" : row.place === "field")).filter((row) => rowOnDate(row, dateKind, start, end)).filter((row) => {
      if (!q) return true;
      return [labCode(row), row.doc, row.no, row.job, row.proj, row.who, approvalText(row)].join(" ").toLowerCase().includes(q);
    });
  }, [rows, book, query, dateKind, start, end]);
  const pending = filtered.filter((row) => approvalOf(row.approved) === "pending").length;
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const safe = Math.min(page, pages - 1);
  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
        <h2 className="text-xl font-semibold">ระบบจัดการเอกสาร</h2>
        <div className="mt-4 flex flex-wrap gap-2">
          {[
            ["all", "ทั้งหมด"],
            ["earth", "ทะเบียนทดสอบในห้อง"],
            ["test", "ทะเบียนทดสอบในสนาม"],
          ].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={book === id} onClick={() => { setBook(id!); setPage(0); }} className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${book === id ? "bg-primary text-primary-fg" : "bg-bg text-ink"}`}>{label}</button>
          ))}
        </div>
        <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder="ค้นหา Lab หรือ Field เอกสาร งาน หน่วยงาน หรือผู้ทดสอบ" className="mt-4 min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-primary" />
        <FilterPanel count={start || end ? 1 : 0} hint={spanText(start, end)}>
          <DateFilter
            kind={dateKind}
            mode={dateMode}
            from={from}
            to={to}
            onKind={(value) => { setDateKind(value); setPage(0); }}
            onMode={(value) => { setDateMode(value); setPage(0); }}
            onFrom={(value) => { setFrom(value); setPage(0); }}
            onTo={(value) => { setTo(value); setPage(0); }}
          />
        </FilterPanel>
        <p className="mt-3 text-sm text-muted">
          {bad ? "วันเริ่มต้องไม่หลังวันสิ้นสุด" : `${filtered.length.toLocaleString("th-TH")} เอกสาร · กำลังดำเนินการ ${pending.toLocaleString("th-TH")}`}
        </p>
      </section>
      {bad ? null : (
        <ul className="flex flex-col gap-3">
          {filtered.slice(safe * PAGE, safe * PAGE + PAGE).map((row) => (
            <li key={row.id} className="rounded-xl border border-line bg-surface p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-lg font-semibold text-primary">{row.place === "field" ? "Field" : "Lab"} {labCode(row)}</p>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${approvalOf(row.approved) === "pending" ? "bg-danger text-white" : "bg-tick-bg text-ink"}`}>{approvalText(row)}</span>
                  <PressMark row={row} />
                </div>
              </div>
              <p className="mt-1 font-semibold">{[row.doc, row.no].filter(Boolean).join(" ") || "ไม่ได้ระบุเอกสาร"}</p>
              <p className="mt-1">{row.job || "—"}</p>
              <p className="text-muted">{[row.proj, row.who].filter(Boolean).join(" · ")}</p>
              {chips(row).length ? <MaterialChips items={chips(row)} /> : <p className="mt-2 text-sm text-muted">ไม่มีรายการวัสดุ</p>}
              <button type="button" onClick={() => onEdit(row)} className="mt-3 min-h-11 rounded-lg border border-line px-3 text-sm font-semibold text-primary">แก้ไข</button>
            </li>
          ))}
        </ul>
      )}
      {bad ? null : <Pager page={safe} pages={pages} onPage={setPage} />}
    </div>
  );
}

type EdmsFile = DocFile;

function readLink(url: string) {
  const doc = url.match(/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([^/?]+)/);
  if (doc) return `https://docs.google.com/${doc[1]}/d/${doc[2]}/preview`;
  if (url.includes("/folders/")) return url;
  const file = url.match(/\/file\/d\/([^/?]+)/) || url.match(/[?&]id=([^&]+)/);
  if (file && url.includes("drive.google.com")) return `https://drive.google.com/file/d/${file[1]}/view`;
  return url;
}

function urlFromText(text: string) {
  return (text.match(/https?:\/\/\S+/i)?.[0] || "").replace(/[)>,.]+$/, "");
}

function FileReadLink({ name, link, id }: { name: string; link?: string; id?: string }) {
  const className = "inline-flex min-h-9 max-w-full items-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-primary hover:border-primary";
  if (link) {
    const src = readLink(link);
    return (
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => {
          const opened = window.open(src, "_blank", "noopener,noreferrer");
          if (opened) event.preventDefault();
        }}
        className={className}
      >
        <span className="truncate">{name}</span>
        <span className="shrink-0 text-xs">เปิดอ่าน</span>
      </a>
    );
  }
  if (id) {
    return (
      <button type="button" onClick={() => void readDocBlob(id).then((item) => item && handFile(item.blob, item.name, "open"))} className={className}>
        <span className="truncate">{name}</span>
        <span className="shrink-0 text-xs">เปิดอ่าน</span>
      </button>
    );
  }
  return <span className="inline-flex min-h-9 max-w-full items-center rounded-lg bg-bg px-3 text-sm font-semibold">{name}</span>;
}
function DriveTree({ place, recv, project }: { place: "lab" | "field"; recv: string; project: string }) {
  const drive = driveTarget(place, recv, project);
  return (
    <div className="mt-1 text-sm">
      <ul>
        {drive.steps.map((step, index) => (
          <li key={`${step.label}-${index}`} className={index === drive.steps.length - 1 ? "font-semibold" : "text-muted"} style={{ paddingLeft: `${index * 0.9}rem` }}>
            <a href={step.url} target="_blank" rel="noreferrer" className="text-primary">
              {index === drive.steps.length - 1 ? "อัปโหลดที่ " : ""}
              {step.label}
            </a>
          </li>
        ))}
      </ul>
      {!drive.hasYear ? (
        <p className="mt-1 text-muted">ยังไม่มีโฟลเดอร์ปี พ.ศ. นี้ เปิดโฟลเดอร์หลักแทน</p>
      ) : project.trim() && !drive.hit ? (
        <p className="mt-1 text-muted">ยังไม่มีโฟลเดอร์โครงการนี้ เปิดโฟลเดอร์ปีแทน</p>
      ) : null}
    </div>
  );
}

function driveTarget(place: "lab" | "field", recv: string, project: string) {
  const year = /^\d{4}/.test(recv) ? String(Number(recv.slice(0, 4)) + 543) : "";
  const book = place === "field" ? DRIVE_FIELD : DRIVE_LAB;
  const name = project.trim();
  const folder = place === "field" ? "ทดสอบในสนาม" : "ทดสอบในห้อง";
  const steps = [{ label: folder, url: book.root }];
  const yearUrl = year ? book.years[year] : "";
  if (yearUrl) steps.push({ label: year, url: yearUrl });
  const projectUrl = year && name ? book.projects[year]?.[name] : "";
  if (projectUrl) steps.push({ label: name, url: projectUrl });
  const url = projectUrl || yearUrl || book.root;
  const path = steps.map((step) => step.label).join(" / ");
  return { url, path, steps, hit: Boolean(projectUrl), hasYear: Boolean(yearUrl) };
}

const DRIVE_LAB = {
  root: "https://drive.google.com/drive/folders/1nXZh6Jeb-nbfVitBeads1LbbBAlOW4od",
  years: {
    "2568": "https://drive.google.com/drive/folders/1XrIkczgINo7U4lX573ZOufohIwQprPr5",
    "2569": "https://drive.google.com/drive/folders/104NnoWFqlgvBjH-WV0_dnmBXnTDae-W2",
  } as Record<string, string>,
  projects: {
    "2568": {
      "งานสำรวจกันเขต 8 ฝ่ายสำรวจกันเขตที่ 2 สำนักสำรวจฯ": "https://drive.google.com/drive/folders/1u3prbxBzbvo_1KB7FNfdeTECNwn-PSRU",
      "ฝ่ายก่อสร้างที่ 1 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/169BocSvRuXAAjZmo1BxoYkZjLGIM-4vb",
      "ฝ่ายก่อสร้างที่ 2 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1jvbJFiS3q2GpMpH9l_WuvSMmBnjGFAdo",
      "ฝ่ายก่อสร้างที่ 3 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1ONHJp8FIBQw5H_bJRYhgqTawLlddkniw",
      "ฝ่ายก่อสร้างที่ 4 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1t9HNE8nceOBeMD362w1mE_N5ucJWOrz8",
      "ฝ่ายก่อสร้างที่ 5 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1FUJuO98bUoLjkQLzwP5AACF7AAnuFf1Z",
      "ฝ่ายวิศวกรรม โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1sRcawfa4jBxGD96aewjwZ_bxbGnlVVS1",
      "สถานีทดลองการใช้น้ำชลประทานที่ 3 (ห้วยบ้านยาง)": "https://drive.google.com/drive/folders/1y-Ai8dqSo5vy44N59HrEhrK19HvYA3d0",
      "สำนักงานจัดรูปที่ดินและจัดระบบน้ำเพื่อเกษตรกรรมที่ 16": "https://drive.google.com/drive/folders/1RxWmDqhe5T7VK3wWy5zonnBPLvJCF-RB",
      "สำนักงานจัดรูปที่ดินและจัดระบบน้ำเพื่อเกษตรกรรมที่ 17": "https://drive.google.com/drive/folders/1MmcIMg08VmOlzh6ZC00Lk4LkQUecq0VY",
      "หน่วยรักษาบริเวณ": "https://drive.google.com/drive/folders/1r_6To1faXEQMBcFcnsroYCWheGmUtoLu",
      "โครงการชลประทานนครราชสีมา": "https://drive.google.com/drive/folders/1fk3WP5xqTCUhDuQRG7e31hgS7smOSPI6",
      "โครงการชลประทานบุรีรัมย์": "https://drive.google.com/drive/folders/1Wq6XiKw-7SLa8ZumfharBfY8Gpu3mBX0",
      "โครงการชลประทานศรีสะเกษ": "https://drive.google.com/drive/folders/1VZtR9vO2CKrsxkVtAUZ9qiyMXRix7hSr",
      "โครงการชลประทานสุรินทร์": "https://drive.google.com/drive/folders/13LBqRrmkm3VfzIz0JbJcnjU0ojN-1YIx",
      "โครงการส่งน้ำและบำรุงรักษาทุ่งสัมฤทธิ์": "https://drive.google.com/drive/folders/1QxM-m4-v0fjyYGmHgi46jC4mcG9QIUYo",
      "โครงการส่งน้ำและบำรุงรักษามูลกลาง": "https://drive.google.com/drive/folders/1VGziizhp1RdnnLOYixf7zBQtSANI6GeX",
      "โครงการส่งน้ำและบำรุงรักษามูลบน": "https://drive.google.com/drive/folders/1EPDRwuyxWYO6_llypY8dWJUIt4DJClLX",
      "โครงการส่งน้ำและบำรุงรักษามูลล่าง": "https://drive.google.com/drive/folders/1gnXZehxYB9LvhvMu1Qz_y9duMh2WfsQh",
      "โครงการส่งน้ำและบำรุงรักษาลำตะคอง": "https://drive.google.com/drive/folders/1ebKbd3pUnZQCAngKBvOI1j5_IKhej9U4",
      "โครงการส่งน้ำและบำรุงรักษาลำนางรอง": "https://drive.google.com/drive/folders/1h5I73tS6Keji_VpgWPXhuKRFzDYPzrN1",
      "โครงการส่งน้ำและบำรุงรักษาลำปลายมาศ": "https://drive.google.com/drive/folders/1BHVvElzQBDat8HGSXKl3q4CG02YeWQXL",
      "โครงการส่งน้ำและบำรุงรักษาลำพระเพลิง": "https://drive.google.com/drive/folders/1BGhefOg78cjR60m7WS49UDj9U7iOpmTA",
      "โครงการส่งน้ำและบำรุงรักษาลำแชะ": "https://drive.google.com/drive/folders/1neN_45qNWGREWCojVQKJthcRcCYDzbod",
      "โครงการส่งน้ำและบำรุงรักษาหัวนา": "https://drive.google.com/drive/folders/1slzMTEB4MitxE_41WQ4LQSXyibZ1muNO",
    },
    "2569": {
      "งานสำรวจกันเขต 8 ฝ่ายสำรวจกันเขตที่ 2 สำนักสำรวจฯ": "https://drive.google.com/drive/folders/1J34lz5OtpISykuUB-LdMGXRQhWfsbJXx",
      "ฝ่ายก่อสร้างที่ 1 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1oyUDPGUJRUbjopCoJ2_vxInx0rA9n6bb",
      "ฝ่ายก่อสร้างที่ 2 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/15CyL5ezUCG-7LMx06mVe7XKfgpWd_axC",
      "ฝ่ายก่อสร้างที่ 3 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/19IgNlY02dRYTvzXI9iHj1aoz8PmfNx3u",
      "ฝ่ายก่อสร้างที่ 4 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/15pccb_7dB_Tgb41T0NqLo7-ca_B9VG--",
      "ฝ่ายก่อสร้างที่ 5 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1XTKi6SZ6psvcQ3IQQckoydTDaYHAUz60",
      "ฝ่ายวิศวกรรม โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1cy3paFg2_xBjU6Yp2KyuGXWeWl9ySmnZ",
      "สถานีทดลองการใช้น้ำชลประทานที่ 3 (ห้วยบ้านยาง)": "https://drive.google.com/drive/folders/1MRqpeC_R0KLyB14a2NDYwn1sPmREZBPU",
      "สำนักงานจัดรูปที่ดินและจัดระบบน้ำเพื่อเกษตรกรรมที่ 16": "https://drive.google.com/drive/folders/1Gb4oH2USh6mzj9oCpz5o4siWevrzv4PV",
      "สำนักงานจัดรูปที่ดินและจัดระบบน้ำเพื่อเกษตรกรรมที่ 17": "https://drive.google.com/drive/folders/1Oor8cI-fNdg_JDJxFamswmJBIYPTRwCs",
      "หน่วยรักษาบริเวณ": "https://drive.google.com/drive/folders/1uzKwVjhROrcClrHNUPr030j7s3GDLm_5",
      "โครงการชลประทานนครราชสีมา": "https://drive.google.com/drive/folders/1oYXH6dFr59vNz1gLoBQT4F_u5rMFVF27",
      "โครงการชลประทานบุรีรัมย์": "https://drive.google.com/drive/folders/1tKlZb-fdnIvbEl5StFDfLAuFv7_hYYpx",
      "โครงการชลประทานศรีสะเกษ": "https://drive.google.com/drive/folders/1_u4hHwqaX4TqOwbhXaioskLaNmOZhRPG",
      "โครงการชลประทานสุรินทร์": "https://drive.google.com/drive/folders/1vO1TOArmTE23N_WS2cVV0tkOFUHkgICd",
      "โครงการส่งน้ำและบำรุงรักษาทุ่งสัมฤทธิ์": "https://drive.google.com/drive/folders/1CBxgxHQ6-ZPPSW8LiGuVabFsR8wzbRLa",
      "โครงการส่งน้ำและบำรุงรักษามูลกลาง": "https://drive.google.com/drive/folders/1ldwiZgWy2zu_h8zImRq0bonAZ78y3Y5S",
      "โครงการส่งน้ำและบำรุงรักษามูลบน": "https://drive.google.com/drive/folders/1YNs6zy3fWAfyrnwHRXJ3mBviQsd_ddmv",
      "โครงการส่งน้ำและบำรุงรักษามูลล่าง": "https://drive.google.com/drive/folders/1_v0gD94xui-rwDWR3GynT2blHI1pzAJa",
      "โครงการส่งน้ำและบำรุงรักษาลำตะคอง": "https://drive.google.com/drive/folders/1Cq3Q5Wgh9ED5usMzjYmOiCaeCjgBUh6g",
      "โครงการส่งน้ำและบำรุงรักษาลำนางรอง": "https://drive.google.com/drive/folders/1lhQhC9ApmOX3bQGzg6B7GZAqGmf3gWlO",
      "โครงการส่งน้ำและบำรุงรักษาลำปลายมาศ": "https://drive.google.com/drive/folders/1fqrP7-75ySOvKMVSSNl9uqBBPGZjhvEl",
      "โครงการส่งน้ำและบำรุงรักษาลำพระเพลิง": "https://drive.google.com/drive/folders/14Irxo7bNBs869-IzxqZbC91IS11r-TUV",
      "โครงการส่งน้ำและบำรุงรักษาลำแชะ": "https://drive.google.com/drive/folders/1Xoe_WXhDg4ZkVWAWZ1sCJutJ_Q5fHUnO",
      "โครงการส่งน้ำและบำรุงรักษาหัวนา": "https://drive.google.com/drive/folders/1rHUphLsJUxUIv_a88xgsM7RT3kzCWdRa",
    },
  } as Record<string, Record<string, string>>,
};
const DRIVE_FIELD = {
  root: "https://drive.google.com/drive/folders/1QULFBmnm1k_uokoo4ff9H-dq-vSswWlL",
  years: {
    "2568": "https://drive.google.com/drive/folders/1TlXzGvqSAI9c5I3qau2YzXuGSrGbaG-G",
    "2569": "https://drive.google.com/drive/folders/1b5_mqebykotxo93evjAxoYtL9Y3WeKi-",
  } as Record<string, string>,
  projects: {
    "2568": {
      "งานสำรวจกันเขต 8 ฝ่ายสำรวจกันเขตที่ 2 สำนักสำรวจฯ": "https://drive.google.com/drive/folders/1tv4zwcbbGk0Rc9euFdBgSx-0hq9ua4y4",
      "ฝ่ายก่อสร้างที่ 1 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/10YIlRB58q9Ax2zuwgmJIX2YnjDtT_bDY",
      "ฝ่ายก่อสร้างที่ 2 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1UKqrK-AoqLudlIWf6zbymaqvTCr5bAlJ",
      "ฝ่ายก่อสร้างที่ 3 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1JMkcZvAvaGlb3hY7aFaA9uHIB8YIvEQl",
      "ฝ่ายก่อสร้างที่ 4 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1sYiSWz4drVwhNPPPY6FlVyLVH_IurWpE",
      "ฝ่ายก่อสร้างที่ 5 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1ISschIYkluxXkMicZfbU9-LzptBwsSWa",
      "ฝ่ายวิศวกรรม โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1DFwFI0GrApjl3FqP3hSfytbJblCFvw_f",
      "สถานีทดลองการใช้น้ำชลประทานที่ 3 (ห้วยบ้านยาง)": "https://drive.google.com/drive/folders/1EPeCpkpdeiyHDOImdcGTHLb5J9Q4KoQZ",
      "สำนักงานจัดรูปที่ดินและจัดระบบน้ำเพื่อเกษตรกรรมที่ 16": "https://drive.google.com/drive/folders/1j7LKZqXGTOAAYmN7BHU5uncnoirqc26r",
      "สำนักงานจัดรูปที่ดินและจัดระบบน้ำเพื่อเกษตรกรรมที่ 17": "https://drive.google.com/drive/folders/1FH8R_C3OSNIc6HG4ZSLG9pmoiRpXachF",
      "หน่วยรักษาบริเวณ": "https://drive.google.com/drive/folders/1Ozm0KGi4TbUmCa0hCuCXb4UvNoo1UVLv",
      "โครงการชลประทานนครราชสีมา": "https://drive.google.com/drive/folders/1y3nrlikkZRVgZ2yBpEJM86dHbgr9tGtm",
      "โครงการชลประทานบุรีรัมย์": "https://drive.google.com/drive/folders/1RIb1ZLnKsKxs6TW-19Ce0BwU099tBm9H",
      "โครงการชลประทานศรีสะเกษ": "https://drive.google.com/drive/folders/1jRmWI56Aj2qQ_-rqd_JohNHPiyf5DKmQ",
      "โครงการชลประทานสุรินทร์": "https://drive.google.com/drive/folders/1YYJx26a7cTxDDVEKA14AuDAKZV40XVtV",
      "โครงการส่งน้ำและบำรุงรักษาทุ่งสัมฤทธิ์": "https://drive.google.com/drive/folders/1moW93_ghejmE_Pzn3OQelFmr0UYrQUs8",
      "โครงการส่งน้ำและบำรุงรักษามูลกลาง": "https://drive.google.com/drive/folders/1k9kN3_KxNWeKkh32F0IJPHX0s86v8fGL",
      "โครงการส่งน้ำและบำรุงรักษามูลบน": "https://drive.google.com/drive/folders/1It8xT-ZgRdUkCYL4BU4wiFkriKDeACL9",
      "โครงการส่งน้ำและบำรุงรักษามูลล่าง": "https://drive.google.com/drive/folders/1Y0Z4fkpD5c03es8ZTQ8SDNS6V1mURcNc",
      "โครงการส่งน้ำและบำรุงรักษาลำตะคอง": "https://drive.google.com/drive/folders/1Ac0ocBKZllsEPXrq2WbG-_2gvNqtqE_w",
      "โครงการส่งน้ำและบำรุงรักษาลำนางรอง": "https://drive.google.com/drive/folders/1ykXuSJhSGnLLl-BzCVGlOALRLSEuBvDo",
      "โครงการส่งน้ำและบำรุงรักษาลำปลายมาศ": "https://drive.google.com/drive/folders/1zJ-L0pw95NaBps5fuL2pVYIzdOlsd9sV",
      "โครงการส่งน้ำและบำรุงรักษาลำพระเพลิง": "https://drive.google.com/drive/folders/157m913qYro6sfynTjjagIva033hsK2aB",
      "โครงการส่งน้ำและบำรุงรักษาลำแชะ": "https://drive.google.com/drive/folders/1bm7dNq_v1QGN1Qj-EML-ASS11jbKmi7E",
      "โครงการส่งน้ำและบำรุงรักษาหัวนา": "https://drive.google.com/drive/folders/1fQRfuC6X_iezKSAyWOpjpEeMv5v7fBmd",
    },
    "2569": {
      "งานสำรวจกันเขต 8 ฝ่ายสำรวจกันเขตที่ 2 สำนักสำรวจฯ": "https://drive.google.com/drive/folders/1_oi9qMT3c3xjOwdqtqMUURmyr0lMgfas",
      "ฝ่ายก่อสร้างที่ 1 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1VBjek1gGRBzZLCGbh2_w9wEeeJeovkfC",
      "ฝ่ายก่อสร้างที่ 2 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1PtUetdWJ4hfBGZplHP8Er8_YFSiMB1Iw",
      "ฝ่ายก่อสร้างที่ 3 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1WwgwUVZ6GFFv5bXjQvyX2GSO0QjP7ySP",
      "ฝ่ายก่อสร้างที่ 4 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1LuNG_NoMbIUOhvSKDNXEFdAGzOKBluI4",
      "ฝ่ายก่อสร้างที่ 5 โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1JtYmYUdq8LE7QJ--_ClXgPBKQMCBtTbm",
      "ฝ่ายวิศวกรรม โครงการก่อสร้าง": "https://drive.google.com/drive/folders/1523-pcFz1tfJvofS3kP8StG_I1DxxU6s",
      "สถานีทดลองการใช้น้ำชลประทานที่ 3 (ห้วยบ้านยาง)": "https://drive.google.com/drive/folders/1gF91HkDNJYmBoxpw9790Z2fiGDxurzFC",
      "สำนักงานจัดรูปที่ดินและจัดระบบน้ำเพื่อเกษตรกรรมที่ 16": "https://drive.google.com/drive/folders/1JNKKarqrsLl9HbrGxbuC_pfZLkCvssDM",
      "สำนักงานจัดรูปที่ดินและจัดระบบน้ำเพื่อเกษตรกรรมที่ 17": "https://drive.google.com/drive/folders/1gZZj1cgatwOy-aVVI2od3S23wV5gqbio",
      "หน่วยรักษาบริเวณ": "https://drive.google.com/drive/folders/1WSzAo4M1bx6n93isr5P3E0BAclgeLUfh",
      "โครงการชลประทานนครราชสีมา": "https://drive.google.com/drive/folders/110OqV0j2o_Y0yMjL_exkXmqecC5SOSgf",
      "โครงการชลประทานบุรีรัมย์": "https://drive.google.com/drive/folders/1ZFq-wWZSKm5qkdmSSRc7C3RczCzwN7XP",
      "โครงการชลประทานศรีสะเกษ": "https://drive.google.com/drive/folders/1l0-Q1IwrEzIg_0fMxL84E9XfVVcALG9p",
      "โครงการชลประทานสุรินทร์": "https://drive.google.com/drive/folders/1YlzA2RndaX06-LIE0gRv4YS4lHYmM8KM",
      "โครงการส่งน้ำและบำรุงรักษาทุ่งสัมฤทธิ์": "https://drive.google.com/drive/folders/1fiJxYEXRBJO4nykcJbKh-RuM3Zgc1eYv",
      "โครงการส่งน้ำและบำรุงรักษามูลกลาง": "https://drive.google.com/drive/folders/1wxWyFnSF7KR7FoYysg9-MMLzJlBn40W3",
      "โครงการส่งน้ำและบำรุงรักษามูลบน": "https://drive.google.com/drive/folders/1xHFxOnnKb-vYZnXstUrZ2kPC_WGit3cb",
      "โครงการส่งน้ำและบำรุงรักษามูลล่าง": "https://drive.google.com/drive/folders/19iAv5i0TjMRinNaKxnkghCJ1CqInKexl",
      "โครงการส่งน้ำและบำรุงรักษาลำตะคอง": "https://drive.google.com/drive/folders/1_WvA8jfeL2EAy8xNwkc5yYdSxTq3hhF8",
      "โครงการส่งน้ำและบำรุงรักษาลำนางรอง": "https://drive.google.com/drive/folders/17FtVgdB5COG9NW0eXlGQg-5nikB8t9ef",
      "โครงการส่งน้ำและบำรุงรักษาลำปลายมาศ": "https://drive.google.com/drive/folders/1elA73izIeKA59BzV1ZDoO2oxFM_z9_uh",
      "โครงการส่งน้ำและบำรุงรักษาลำพระเพลิง": "https://drive.google.com/drive/folders/1T-CmjCDskYu6lkIAK9R2VUY1vLw6rxkH",
      "โครงการส่งน้ำและบำรุงรักษาลำแชะ": "https://drive.google.com/drive/folders/1s5qjjHG_N6Wlj8iFRiNcdu68itrvhC3k",
      "โครงการส่งน้ำและบำรุงรักษาหัวนา": "https://drive.google.com/drive/folders/1NhJge0lYikDEpZpmIV-toqlMMQNH2oL7",
    },
  } as Record<string, Record<string, string>>,
};

function fileSizeText(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("th-TH")} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString("th-TH", { maximumFractionDigits: 1 })} MB`;
}

function downloadFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function handFile(blob: Blob, name: string, mode: "open" | "save") {
  if (mode === "save") {
    const file = new File([blob], name, { type: blob.type || "application/octet-stream" });
    const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
    if (nav.share && nav.canShare?.({ files: [file] })) {
      void nav.share({ files: [file], title: name }).catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        downloadFile(blob, name);
      });
      return;
    }
    downloadFile(blob, name);
    return;
  }
  const url = URL.createObjectURL(blob);
  const opened = window.open(url, "_blank", "noopener");
  if (!opened) downloadFile(blob, name);
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function shownFileName(place: "lab" | "field", lab: string, yy: string, job: string) {
  const code = lab ? (yy ? `${lab}-${yy}` : lab) : "";
  const work = job.replace(/\s+/g, " ").trim();
  return [place === "field" ? "Field" : "Lab", code, work].filter(Boolean).join(" ").slice(0, 180);
}

function codeFromName(original: string) {
  const stem = original.replace(/\.[^.]+$/, "");
  const hit = stem.match(/(\d+)\s*[-/]\s*(\d{2})\b/);
  return hit ? `${hit[1]}/${hit[2]}` : "";
}

function fileForWork(file: DocFile, place: "lab" | "field", lab: string, yy: string) {
  const book = file.book === "test" || file.book === "field" ? "field" : file.book === "earth" || file.book === "lab" ? "lab" : "";
  if (book && book !== place) return false;
  return sameCode({ lab, yy } as WorkRow, file.lab);
}

function sameCode(row: WorkRow, raw: string) {
  const text = raw.trim().replace(/^(lab|field)\s+/i, "");
  if (!text) return false;
  if (text === labCode(row) || text === row.lab) return true;
  const digits = text.replace(/\D/g, "");
  if (!digits) return false;
  if (row.lab === digits) return true;
  return Boolean(row.yy && (digits === `${row.lab}${row.yy}` || digits === `${row.yy}${row.lab}`));
}

function docRow(rows: WorkRow[], file: DocFile) {
  const place = file.book === "test" ? "field" : "lab";
  const inBook = rows.filter((row) => row.place === place);
  return inBook.find((row) => sameCode(row, file.lab)) ?? rows.find((row) => sameCode(row, file.lab));
}

function EdmsPage({ rows, canDelete }: { rows: WorkRow[]; canDelete: boolean }) {
  const [book, setBook] = useTabState("edms:book", "all");
  const [docBook, setDocBook] = useState("earth");
  const [name, setName] = useState("");
  const [lab, setLab] = useState("");
  const [link, setLink] = useState("");
  const [query, setQuery] = useTabState("edms:q", "");
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<EdmsFile[]>([]);
  const [storedBytes, setStoredBytes] = useState(0);
  useEffect(() => {
    void listDocFiles().then(setFiles);
  }, []);
  useEffect(() => {
    void docStoreUsage().then((usage) => setStoredBytes(usage.bytes));
  }, [files]);
  const pool = rows.filter((row) => (docBook === "earth" ? row.place === "lab" : row.place === "field"));
  const typed = lab.trim();
  const match = typed ? pool.find((row) => sameCode(row, typed)) ?? rows.find((row) => sameCode(row, typed)) : undefined;
  const codeName = docBook === "test" ? "Field" : "Lab";
  async function add(event: FormEvent) {
    event.preventDefault();
    const url = link.trim();
    if (!/^https:\/\/.+/i.test(url)) {
      setNote("วางลิงก์ Google Drive");
      return;
    }
    const linked = match ? labCode(match) : typed;
    const place = match ? match.place : docBook === "test" ? "field" : "lab";
    const drive = driveTarget(place, match?.recv || "", match?.proj || "");
    const saved: DocFile = {
      id: `d${Date.now()}`,
      name: match ? shownFileName(match.place, match.lab, match.yy, match.job) : (name.trim() || "เอกสาร"),
      link: url,
      lab: linked,
      book: place === "field" ? "test" : "earth",
      job: match?.job || "",
      size: "ลิงก์",
      at: todayIso(),
      type: "link",
    };
    const ok = await saveDocFile(saved);
    if (!ok) {
      setNote("บันทึกลิงก์ไม่ได้");
      return;
    }
    setFiles((current) => [saved, ...current]);
    setName("");
    setLab("");
    setLink("");
    setNote(match ? `เก็บลิงก์แล้ว ผูกกับ ${place === "field" ? "Field" : "Lab"} ${labCode(match)} · โฟลเดอร์ ${drive.path}` : `เก็บลิงก์แล้ว · โฟลเดอร์ ${drive.path}`);
  }
  const q = query.trim().toLowerCase();
  const shown = files.filter((file) => {
    if (book === "earth" && file.book !== "earth") return false;
    if (book === "test" && file.book !== "test") return false;
    if (!q) return true;
    const row = docRow(rows, file);
    return [file.name, file.lab, file.job, row?.job, row?.proj, row?.no].join(" ").toLowerCase().includes(q);
  });
  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
        <h2 className="text-xl font-semibold">ทะเบียนเอกสาร</h2>
        <p className="mt-1 text-sm text-muted">เก็บแค่ลิงก์ Google Drive ของ lert3224@gmail.com ไม่เก็บไฟล์ในโปรแกรม</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Stat label="ไฟล์แนบ" value={files.length.toLocaleString("th-TH")} />
          <Stat label="ขนาดไฟล์" value={storedBytes < 1024 ? `${storedBytes.toLocaleString("th-TH")} B` : fileSizeText(storedBytes)} />
        </div>
      </section>
      <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
        <h2 className="text-xl font-semibold">นำเข้าเอกสาร</h2>
        <form onSubmit={add} className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            {[
              ["earth", "ทะเบียนทดสอบในห้อง"],
              ["test", "ทะเบียนทดสอบในสนาม"],
            ].map(([id, label]) => (
              <button key={id} type="button" aria-pressed={docBook === id} onClick={() => setDocBook(id!)} className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${docBook === id ? "bg-primary text-primary-fg" : "bg-bg text-ink"}`}>{label}</button>
            ))}
          </div>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">ชื่อเอกสาร</span>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="ระบุชื่อเอกสาร" className="min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-primary" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">เลขที่ {codeName} (ถ้ามี)</span>
            <input value={lab} onChange={(event) => setLab(event.target.value)} placeholder={docBook === "test" ? "เช่น 145" : "เช่น 1330"} className="min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-primary" />
          </label>
          <label className="block sm:col-span-2">
            <span className="mb-1.5 block text-sm font-semibold">ลิงก์ Google Drive</span>
            <input value={link} onChange={(event) => setLink(event.target.value)} placeholder="https://drive.google.com/..." className="min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-primary" />
            <DriveTree place={docBook === "test" ? "field" : "lab"} recv={match?.recv || ""} project={match?.proj || ""} />
          </label>
          <p className="text-sm text-muted sm:col-span-2">
            {typed && !match ? `ไม่พบเลขที่นี้ในทะเบียน` : match ? `ผูกกับ ${codeName} ${labCode(match)} · ${match.job || "ไม่ได้ระบุชื่องาน"}` : `ใส่เลขที่ ${codeName} ถ้ามี`}
          </p>
          <button type="submit" className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg sm:col-span-2 sm:w-fit">เก็บลิงก์</button>
        </form>
        {note ? <p className="mt-3 text-sm">{note}</p> : null}
      </section>
      <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
        <div className="flex flex-wrap gap-2">
          {[
            ["all", "ทั้งหมด"],
            ["earth", "ในห้อง"],
            ["test", "ในสนาม"],
          ].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={book === id} onClick={() => setBook(id!)} className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${book === id ? "bg-primary text-primary-fg" : "bg-bg text-ink"}`}>{label}</button>
          ))}
        </div>
        <label className="mt-4 block">
          <span className="sr-only">ค้นหา</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ค้นหาเลขที่ ชื่องาน หรือชื่อไฟล์" className="min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-primary" />
        </label>
        {note ? <p className="mt-3 text-sm">{note}</p> : null}
      </section>
      {shown.length === 0 ? <p className="rounded-xl border border-line bg-surface px-4 py-6 text-sm text-muted">ไม่พบเอกสาร</p> : (
        <ul className="flex flex-col gap-3">
          {shown.map((file) => {
            const row = docRow(rows, file);
            const field = file.book === "test";
            return (
              <li key={file.id} className="rounded-xl border border-line bg-surface p-4 text-sm">
                <p className="text-lg font-semibold text-primary">{field ? "Field" : "Lab"} {file.lab || "—"}</p>
                <p className="mt-1 font-semibold">{row?.job || file.job || "ไม่พบชื่องานในทะเบียน"}</p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <FileReadLink name={row ? shownFileName(row.place, row.lab, row.yy, row.job) : file.name} link={file.link} id={file.id} />
                  <span className="text-muted">{thaiDate(file.at)}</span>
                  {canDelete ? (
                    <button type="button" onClick={() => void deleteDocFile(file.id).then((ok) => {
                      setNote(ok ? "ลบไฟล์แล้ว" : "ลบไฟล์ไม่สำเร็จ");
                      if (ok) setFiles((current) => current.filter((item) => item.id !== file.id));
                    })} className="min-h-11 rounded-lg border border-danger px-3 font-semibold text-danger">ลบ</button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function monthStamp(row: WorkRow, kind: string) {
  if (kind === "recv") return row.recv?.slice(0, 10) || "";
  return approvalOf(row.approved) === "approved" ? row.approved.slice(0, 10) : "";
}

function monthGrid(rows: WorkRow[], kind: string) {
  const years = new Map<number, { lab: number[]; field: number[] }>();
  for (const row of rows) {
    const stamp = monthStamp(row, kind);
    if (!/^\d{4}-\d{2}/.test(stamp)) continue;
    const year = Number(stamp.slice(0, 4)) + 543;
    const month = Number(stamp.slice(5, 7)) - 1;
    if (month < 0 || month > 11) continue;
    let slot = years.get(year);
    if (!slot) {
      slot = { lab: Array(12).fill(0), field: Array(12).fill(0) };
      years.set(year, slot);
    }
    if (row.place === "field") slot.field[month] += 1;
    else slot.lab[month] += sampleCount(row) || 1;
  }
  return [...years.entries()].sort((a, b) => b[0] - a[0]);
}

function chartMax(peak: number) {
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(peak, 1)));
  const steps = [1, 2, 4, 5, 10].map((item) => item * magnitude);
  return steps.find((item) => item > peak) ?? peak + 1;
}

function MonthLines({ lab, field }: { lab: number[]; field: number[] }) {
  const peak = Math.max(1, ...lab, ...field);
  const max = chartMax(peak);
  const width = 720;
  const height = 260;
  const left = 48;
  const right = 16;
  const top = 20;
  const bottom = 32;
  const innerW = width - left - right;
  const innerH = height - top - bottom;
  const ticks = max % 4 === 0 ? [0, max / 4, max / 2, (max * 3) / 4, max] : max % 2 === 0 ? [0, max / 2, max] : [0, max];
  const x = (index: number) => left + (index / 11) * innerW;
  const y = (value: number) => top + innerH - (value / max) * innerH;
  const path = (values: number[]) => values.map((value, index) => `${index ? "L" : "M"}${x(index).toFixed(1)} ${y(value).toFixed(1)}`).join(" ");
  const area = (values: number[]) => `${path(values)} L${x(11).toFixed(1)} ${y(0).toFixed(1)} L${x(0).toFixed(1)} ${y(0).toFixed(1)} Z`;
  const short = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  return (
    <div className="mt-3">
      <div className="mb-2 flex flex-wrap gap-4 text-sm">
        <span className="inline-flex items-center gap-2 font-semibold text-[#15803d]"><span className="size-3 rounded-full bg-[#15803d]" />ในห้อง (ตัวอย่าง)</span>
        <span className="inline-flex items-center gap-2 font-semibold text-danger"><span className="size-3 rounded-full bg-danger" />ในสนาม</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full text-muted" role="img" aria-label="กราฟเส้นรายเดือน">
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} stroke="currentColor" strokeOpacity="0.2" />
            <text x={left - 8} y={y(tick) + 4} textAnchor="end" fill="currentColor" fontSize="12">{tick.toLocaleString("th-TH")}</text>
          </g>
        ))}
        <path d={area(lab)} fill="#15803d" fillOpacity="0.12" />
        <path d={area(field)} fill="#9f1239" fillOpacity="0.1" />
        <path d={path(lab)} fill="none" stroke="#15803d" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        <path d={path(field)} fill="none" stroke="#9f1239" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {lab.map((value, index) => (
          <circle key={`lab-${short[index]}`} cx={x(index)} cy={y(value)} r="4.5" fill="#15803d">
            <title>{`${short[index]} ในห้อง ${value.toLocaleString("th-TH")}`}</title>
          </circle>
        ))}
        {field.map((value, index) => (
          <circle key={`field-${short[index]}`} cx={x(index)} cy={y(value)} r="4.5" fill="#9f1239">
            <title>{`${short[index]} ในสนาม ${value.toLocaleString("th-TH")}`}</title>
          </circle>
        ))}
        {short.map((label, index) => (
          <text key={label} x={x(index)} y={height - 8} textAnchor="middle" fill="currentColor" fontSize="12">{label}</text>
        ))}
      </svg>
      <ol className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
        {short.map((label, index) => (
          <li key={label} className="rounded-lg bg-bg px-2 py-2 text-center">
            <span className="block text-xs text-muted">{label}</span>
            <span className="mt-1 block text-sm font-semibold text-[#15803d]">{lab[index].toLocaleString("th-TH")}</span>
            <span className="block text-sm font-semibold text-danger">{field[index].toLocaleString("th-TH")}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

const MONTH_SHORT = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

function testerMonthGrid(rows: WorkRow[], kind: string, yearBe: number) {
  const map = new Map<string, { lab: number[]; field: number[] }>();
  for (const row of rows) {
    const stamp = monthStamp(row, kind);
    if (!/^\d{4}-\d{2}/.test(stamp)) continue;
    if (Number(stamp.slice(0, 4)) + 543 !== yearBe) continue;
    const month = Number(stamp.slice(5, 7)) - 1;
    if (month < 0 || month > 11) continue;
    const name = row.who.trim() || "ไม่ได้ระบุ";
    const slot = map.get(name) ?? { lab: Array(12).fill(0), field: Array(12).fill(0) };
    if (row.place === "field") slot.field[month] += 1;
    else slot.lab[month] += sampleCount(row) || 1;
    map.set(name, slot);
  }
  return [...map.entries()]
    .map(([name, slot]) => ({
      name,
      lab: slot.lab,
      field: slot.field,
      labTotal: slot.lab.reduce((sum, n) => sum + n, 0),
      fieldTotal: slot.field.reduce((sum, n) => sum + n, 0),
    }))
    .sort((a, b) => b.labTotal + b.fieldTotal - (a.labTotal + a.fieldTotal) || a.name.localeCompare(b.name, "th"));
}

function TesterMonthBars({ people }: { people: { name: string; lab: number[]; field: number[]; labTotal: number; fieldTotal: number }[] }) {
  return (
    <div className="mt-3 flex flex-col gap-4">
      {people.map((person) => {
        const peak = Math.max(1, ...person.lab, ...person.field);
        const max = chartMax(peak);
        const width = 720;
        const height = 200;
        const left = 40;
        const right = 8;
        const top = 22;
        const bottom = 28;
        const innerW = width - left - right;
        const innerH = height - top - bottom;
        const group = innerW / 12;
        const bar = Math.min(14, group * 0.32);
        const x = (index: number) => left + index * group + group / 2;
        const y = (value: number) => top + innerH - (value / max) * innerH;
        const h = (value: number) => (value / max) * innerH;
        return (
          <article key={person.name} className="rounded-lg bg-bg px-3 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h4 className="font-semibold">{person.name}</h4>
              <p className="text-sm">
                <span className="font-semibold text-[#15803d]">ในห้อง {person.labTotal.toLocaleString("th-TH")}</span>
                <span className="mx-2 text-muted">·</span>
                <span className="font-semibold text-danger">ในสนาม {person.fieldTotal.toLocaleString("th-TH")}</span>
              </p>
            </div>
            <svg viewBox={`0 0 ${width} ${height}`} className="mt-2 w-full text-muted" role="img" aria-label={`กราฟแท่งรายเดือน ${person.name}`}>
              <line x1={left} x2={width - right} y1={top + innerH} y2={top + innerH} stroke="currentColor" strokeOpacity="0.25" />
              {person.lab.map((value, index) => {
                const field = person.field[index];
                return (
                  <g key={`lab-${MONTH_SHORT[index]}`}>
                    <rect x={x(index) - bar - 1} y={y(value)} width={bar} height={h(value)} rx="2" fill="#15803d">
                      <title>{`${MONTH_SHORT[index]} ในห้อง ${value.toLocaleString("th-TH")}`}</title>
                    </rect>
                    <rect x={x(index) + 1} y={y(field)} width={bar} height={h(field)} rx="2" fill="#9f1239">
                      <title>{`${MONTH_SHORT[index]} ในสนาม ${field.toLocaleString("th-TH")}`}</title>
                    </rect>
                    {value > 0 ? <text x={x(index) - bar / 2 - 1} y={y(value) - 4} textAnchor="middle" fill="#15803d" fontSize="11" fontWeight="700">{value.toLocaleString("th-TH")}</text> : null}
                    {field > 0 ? <text x={x(index) + bar / 2 + 1} y={y(field) - 4} textAnchor="middle" fill="#9f1239" fontSize="11" fontWeight="700">{field.toLocaleString("th-TH")}</text> : null}
                    <text x={x(index)} y={height - 8} textAnchor="middle" fill="currentColor" fontSize="12">{MONTH_SHORT[index]}</text>
                  </g>
                );
              })}
            </svg>
          </article>
        );
      })}
    </div>
  );
}

function YearBars({
  grid,
  active,
  onPick,
}: {
  grid: [number, { lab: number[]; field: number[] }][];
  active: number | null;
  onPick: (year: number) => void;
}) {
  const totals = grid.map(([year, slot]) => ({
    year,
    lab: slot.lab.reduce((sum, n) => sum + n, 0),
    field: slot.field.reduce((sum, n) => sum + n, 0),
  }));
  const peak = Math.max(1, ...totals.map((item) => item.lab + item.field));
  return (
    <div className="mt-3 flex flex-col gap-2">
      {totals.map(({ year, lab, field }) => {
        const total = lab + field;
        const on = year === active;
        return (
          <button
            key={year}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(year)}
            className={`rounded-lg px-3 py-2.5 text-left ${on ? "bg-primary/10 ring-2 ring-primary" : "bg-bg"}`}
          >
            <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
              <span className="font-semibold">พ.ศ. {year}</span>
              <span className="text-muted">{total.toLocaleString("th-TH")}</span>
            </div>
            <div className="flex h-3 overflow-hidden rounded-full bg-line">
              <div className="h-full bg-[#15803d]" style={{ width: `${(lab / peak) * 100}%` }} />
              <div className="h-full bg-danger" style={{ width: `${(field / peak) * 100}%` }} />
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs">
              <span className="font-semibold text-[#15803d]">ในห้อง {lab.toLocaleString("th-TH")}</span>
              <span className="font-semibold text-danger">ในสนาม {field.toLocaleString("th-TH")}</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function StatsPage({ rows }: { rows: WorkRow[] }) {
  const [dateKind, setDateKind] = useTabState("stats:dateKind", "recv");
  const [dateMode, setDateMode] = useTabState("stats:dateMode", "all");
  const [from, setFrom] = useTabState("stats:from", "");
  const [to, setTo] = useTabState("stats:to", "");
  const [year, setYear] = useTabState<number | null>("stats:year", null);
  const { start, end, bad } = activeSpan(dateMode, from, to);
  const picked = rows.filter((row) => rowOnDate(row, dateKind, start, end));
  const approved = picked.filter((row) => approvalOf(row.approved) === "approved").length;
  const pending = picked.filter((row) => approvalOf(row.approved) === "pending").length;
  const cancelled = picked.filter((row) => approvalOf(row.approved) === "cancelled").length;
  const other = picked.length - approved - pending - cancelled;
  const grid = monthGrid(picked, dateKind);
  const activeYear = grid.some(([value]) => value === year) ? year : (grid[0]?.[0] ?? null);
  const slot = grid.find(([value]) => value === activeYear)?.[1];
  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
        <h2 className="text-xl font-semibold">รายงานสถิติเอกสาร</h2>
        <FilterPanel count={start || end ? 1 : 0} hint={spanText(start, end)}>
          <DateFilter kind={dateKind} mode={dateMode} from={from} to={to} onKind={setDateKind} onMode={setDateMode} onFrom={setFrom} onTo={setTo} />
        </FilterPanel>
        <p className="mt-3 text-sm text-muted">{bad ? "วันเริ่มต้องไม่หลังวันสิ้นสุด" : `เอกสารในช่วงเวลานี้ ${picked.length.toLocaleString("th-TH")} รายการ`}</p>
      </section>
      {bad ? null : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="อนุมัติแล้ว" value={approved.toLocaleString("th-TH")} />
            <Stat label="กำลังดำเนินการ" value={pending.toLocaleString("th-TH")} warn={pending > 0} />
            <Stat label="ยกเลิก" value={cancelled.toLocaleString("th-TH")} />
            <Stat label="อื่นๆ" value={other.toLocaleString("th-TH")} />
          </div>
          <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
            <h3 className="text-base font-semibold">ผู้ทดสอบรายบุคคล {activeYear ? `พ.ศ. ${activeYear}` : ""}</h3>
            <p className="mt-1 text-sm text-muted">กราฟแท่งรายเดือน เขียวคือในห้อง แดงคือในสนาม</p>
            {!activeYear ? <p className="mt-3 text-sm text-muted">ไม่มีข้อมูลในช่วงเวลานี้</p> : (() => {
              const people = testerMonthGrid(picked, dateKind, activeYear);
              return people.length ? <TesterMonthBars people={people} /> : <p className="mt-3 text-sm text-muted">ไม่มีผู้ทดสอบในปีนี้</p>;
            })()}
          </section>
          <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
            <h3 className="text-base font-semibold">สรุปตามปี</h3>
            <p className="mt-1 text-sm text-muted">กดปีเพื่อดูกราฟรายเดือน แถบเขียวคือในห้อง แถบแดงคือในสนาม</p>
            {!grid.length ? <p className="mt-3 text-sm text-muted">ไม่มีข้อมูลในช่วงเวลานี้</p> : (
              <YearBars grid={grid} active={activeYear} onPick={setYear} />
            )}
          </section>
          <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
            <h3 className="text-base font-semibold">รายเดือน {activeYear ? `พ.ศ. ${activeYear}` : ""}</h3>
            {!slot ? <p className="mt-3 text-sm text-muted">ไม่มีข้อมูลในช่วงเวลานี้</p> : (
              <>
                <p className="mt-2 text-sm font-semibold">
                  <span className="text-[#15803d]">ในห้อง {slot.lab.reduce((sum, n) => sum + n, 0).toLocaleString("th-TH")} ตัวอย่าง</span>
                  <span className="mx-2 text-muted">·</span>
                  <span className="text-danger">ในสนาม {slot.field.reduce((sum, n) => sum + n, 0).toLocaleString("th-TH")}</span>
                </p>
                <MonthLines lab={slot.lab} field={slot.field} />
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function backupWhen(at: string) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return `${thaiDate(local.toISOString().slice(0, 10))} ${local.toISOString().slice(11, 16)}`;
}

const PRINT_MATERIALS: { key: string; label: string }[] = [
  { key: "soil", label: "ดินธรรมดา" },
  { key: "lat", label: "ดินลูกรัง" },
  { key: "crush", label: "หินคลุก" },
  { key: "rock", label: "หินใหญ่" },
  { key: "a1", label: "หินย่อยเบอร์ 1" },
  { key: "a2", label: "หินย่อยเบอร์ 2" },
  { key: "a34", label: "หินย่อยขนาด 3/4" },
  { key: "a38", label: "หินย่อยขนาด 3/8" },
  { key: "sandC", label: "ทรายหยาบ" },
  { key: "sandF", label: "ทรายละเอียด" },
  { key: "sandFill", label: "ทรายถม" },
  { key: "mix", label: "ออกแบบอัตราส่วนผสม" },
  { key: "cyl", label: "แท่งคอนกรีต" },
  { key: "field", label: "งานสนาม" },
];

function printMaterialCell(row: WorkRow, key: string) {
  if (key === "soil" || key === "lat" || key === "crush") {
    const value = (row.mats[key] ?? "").trim();
    return value && value !== "1" ? value : "-";
  }
  return hasPrintMaterial(row, key) ? "1" : "-";
}

function hasPrintMaterial(row: WorkRow, key: string) {
  if (key === "cyl") return Boolean(row.mats.cyl || row.cylN || row.cylDate);
  if (key === "field") return Boolean(row.mats.field || row.points.some((point) => point.text || point.date));
  if (key === "mix") return Boolean(row.mats.mix || row.extra.sample);
  return Boolean(row.mats[key]);
}

let sarabunPdf = "";

async function sarabunBase64() {
  if (sarabunPdf) return sarabunPdf;
  const url = new URL("../assets/Sarabun-Regular.ttf", import.meta.url).href;
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  sarabunPdf = btoa(binary);
  return sarabunPdf;
}

function columnUnits(value: unknown) {
  const text = String(value ?? "").replace(/\n/g, " ");
  let units = 0;
  for (const char of text) units += char.charCodeAt(0) > 255 ? 2 : 1.1;
  return Math.ceil(units);
}

async function printSummary(rows: WorkRow[]) {
  try {
    const [{ jsPDF }, autoTableModule] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
    const autoTable = autoTableModule.default;
    const ordered = [...rows].sort((a, b) => a.recv.localeCompare(b.recv) || a.place.localeCompare(b.place) || Number(a.lab) - Number(b.lab));
    const heads = [
      "ลำดับ",
      "Lab/Field",
      "วันรับ\nเอกสาร",
      "วันอนุมัติ",
      "ประเภท\nเอกสาร",
      "เลขที่\nสัญญา",
      "หน่วยงาน",
      "ชื่องาน",
      "ที่ตั้ง",
      "ผู้ทดสอบ",
      "ดิน\nธรรมดา",
      "ดิน\nลูกรัง",
      "หินคลุก",
      "หินใหญ่",
      "หินย่อย\nเบอร์ 1",
      "หินย่อย\nเบอร์ 2",
      "หินย่อย\n3/4",
      "หินย่อย\n3/8",
      "ทราย\nหยาบ",
      "ทราย\nละเอียด",
      "ทรายถม",
      "อัตราส่วน\nผสม",
      "แท่ง\nคอนกรีต",
      "งานสนาม",
      "ห้างร้าน",
    ];
    const body = ordered.map((row, index) => {
      const approved = approvalOf(row.approved) === "approved" ? thaiDate(row.approved) : approvalOf(row.approved) === "cancelled" ? "ยกเลิก" : "-";
      return [
        String(index + 1),
        `${row.place === "field" ? "Field" : "Lab"} ${labCode(row)}`,
        row.recv ? thaiDate(row.recv) : "-",
        approved,
        row.doc || "-",
        row.no || "-",
        row.proj || "-",
        row.job || "-",
        [row.loc, row.district].filter(Boolean).join(" ") || "-",
        row.who || "-",
        ...PRINT_MATERIALS.map((item) => printMaterialCell(row, item.key)),
        row.shop || "-",
      ];
    });
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    doc.addFileToVFS("Sarabun-Regular.ttf", await sarabunBase64());
    doc.addFont("Sarabun-Regular.ttf", "Sarabun", "normal");
    doc.setFont("Sarabun");
    const columnStyles: Record<number, { halign?: "center" | "left" }> = {
      0: { halign: "center" },
      2: { halign: "center" },
      3: { halign: "center" },
    };
    for (let index = 10; index < heads.length - 1; index += 1) columnStyles[index] = { halign: "center" };
    autoTable(doc, {
      head: [heads],
      body,
      startY: 12,
      margin: { top: 12, left: 8, right: 8, bottom: 8 },
      theme: "grid",
      styles: {
        font: "Sarabun",
        fontStyle: "normal",
        fontSize: 6,
        cellPadding: { top: 1, right: 0.6, bottom: 1, left: 0.6 },
        overflow: "linebreak",
        valign: "middle",
        textColor: [28, 25, 21],
        lineColor: [214, 204, 186],
        lineWidth: 0.1,
      },
      headStyles: {
        font: "Sarabun",
        fontStyle: "normal",
        fillColor: [12, 92, 76],
        textColor: 255,
        fontSize: 6,
        halign: "center",
        valign: "middle",
        cellPadding: 1,
      },
      columnStyles,
      alternateRowStyles: { fillColor: [247, 244, 236] },
      didParseCell: (data) => {
        if (data.section === "head" && data.column.index === heads.length - 1) data.cell.styles.fillColor = [138, 61, 18];
        if (data.section !== "body" || data.column.index < 10 || data.column.index >= heads.length - 1) return;
        if (String(data.cell.raw) === "1") {
          data.cell.styles.fillColor = [229, 244, 239];
          data.cell.styles.textColor = [12, 92, 76];
        } else if (String(data.cell.raw) === "-") {
          data.cell.styles.textColor = [158, 152, 142];
        }
      },
    });
    const pages = doc.getNumberOfPages();
    const width = doc.internal.pageSize.getWidth();
    const height = doc.internal.pageSize.getHeight();
    for (let page = 1; page <= pages; page += 1) {
      doc.setPage(page);
      doc.setFillColor(12, 92, 76);
      doc.rect(0, 0, width, 8, "F");
      doc.setFont("Sarabun", "normal");
      doc.setTextColor(255);
      doc.setFontSize(11);
      doc.text("สรุปงาน", 7, 5.3);
      doc.setFontSize(8);
      doc.text(`${ordered.length.toLocaleString("th-TH")} รายการ`, width - 7, 5.3, { align: "right" });
      doc.setTextColor(94, 88, 78);
      doc.setFontSize(7);
      doc.text(`${page} / ${pages}`, width - 7, height - 3.2, { align: "right" });
    }
    doc.save("สรุปงาน.pdf");
    return true;
  } catch {
    return false;
  }
}

const EXCEL_HEADS = ["ลำดับที่", "Lab/Field", "วันรับเอกสาร", "วันอนุมัติ", "ประเภทเอกสาร", "เลขที่สัญญา/ใบสั่ง", "หน่วยงาน", "ชื่องาน", "ที่ตั้ง", "ผู้ทดสอบ", ...PRINT_MATERIALS.map((item) => item.label), "ห้างร้าน"];

async function exportSummaryExcel(rows: WorkRow[], options?: { fileName?: string; issuesById?: Map<string, string[]> }) {
  try {
    const excel = await import("exceljs");
    const workbook = new excel.Workbook();
    workbook.creator = "สรุปงาน";
    const sheet = workbook.addWorksheet("สรุปงาน", {
      views: [{ state: "frozen", ySplit: 1, showGridLines: false }],
      pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    const ordered = [...rows].sort((a, b) => a.recv.localeCompare(b.recv) || a.place.localeCompare(b.place) || Number(a.lab) - Number(b.lab));
    const withIssues = Boolean(options?.issuesById);
    const heads = withIssues ? [...EXCEL_HEADS, "ปัญหาที่พบ"] : EXCEL_HEADS;
    const lastCol = heads.length;
    const shopCol = EXCEL_HEADS.length;
    const materialStart = 11;
    sheet.addRow(heads);
    ordered.forEach((row, index) => {
      const approved = approvalOf(row.approved) === "approved" ? thaiDate(row.approved) : approvalOf(row.approved) === "cancelled" ? "ยกเลิก" : "-";
      const base = [
        index + 1,
        `${row.place === "field" ? "Field" : "Lab"} ${labCode(row)}`,
        row.recv ? thaiDate(row.recv) : "-",
        approved,
        row.doc || "-",
        row.no || "-",
        row.proj || "-",
        row.job || "-",
        [row.loc, row.district].filter(Boolean).join(" ") || "-",
        row.who || "-",
        ...PRINT_MATERIALS.map((item) => printMaterialCell(row, item.key)),
        row.shop || "-",
      ];
      if (options?.issuesById) base.push(options.issuesById.get(row.id)?.join(", ") || "-");
      sheet.addRow(base);
    });
    const line = { style: "thin" as const, color: { argb: "FFD6CCBA" } };
    const border = { top: line, left: line, bottom: line, right: line };
    for (let rowNumber = 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const excelRow = sheet.getRow(rowNumber);
      for (let col = 1; col <= lastCol; col += 1) {
        const cell = excelRow.getCell(col);
        const material = col >= materialStart && col < shopCol;
        cell.border = border;
        cell.alignment = { vertical: "middle", wrapText: true, horizontal: col === 1 || material ? "center" : "left" };
        if (rowNumber === 1) {
          cell.font = { name: "Sarabun", bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: col === shopCol || (withIssues && col === lastCol) ? "FF8A3D12" : "FF0C5C4C" } };
          cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
        } else if (material && cell.value === "1") {
          cell.font = { name: "Sarabun", bold: true, color: { argb: "FF0C5C4C" }, size: 11 };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5F4EF" } };
        } else if (material && cell.value === "-") {
          cell.font = { name: "Sarabun", color: { argb: "FF9E9890" }, size: 11 };
        } else {
          cell.font = { name: "Sarabun", color: { argb: "FF1C1915" }, size: 11 };
          if (rowNumber % 2 === 1) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF7F4EC" } };
        }
      }
    }
    sheet.getRow(1).height = 32;
    for (let col = 1; col <= lastCol; col += 1) {
      let longest = 0;
      for (let rowNumber = 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
        longest = Math.max(longest, columnUnits(sheet.getRow(rowNumber).getCell(col).value));
      }
      const material = col >= materialStart && col < shopCol;
      const cap = material ? 16 : col === shopCol || col === 8 || (withIssues && col === lastCol) ? 42 : 34;
      sheet.getColumn(col).width = Math.min(cap, Math.max(material ? 11 : 12, longest + 2));
    }
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: lastCol } };
    const buffer = await workbook.xlsx.writeBuffer();
    saveLedgerFile(new File([buffer], options?.fileName || "สรุปงาน.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    return true;
  } catch {
    return false;
  }
}

function SummaryPage({ rows, testers, canDelete, onImport, onWipe }: { rows: WorkRow[]; testers: string[]; canDelete: boolean; onImport: (rows: WorkRow[]) => Promise<boolean>; onWipe: (keep: WorkRow[]) => Promise<boolean> }) {
  const [from, setFrom] = useTabState("sum:from", "");
  const [to, setTo] = useTabState("sum:to", "");
  const [status, setStatus] = useTabState("sum:status", "all");
  const [book, setBook] = useTabState("sum:book", "all");
  const [who, setWho] = useTabState("sum:who", "");
  const [query, setQuery] = useTabState("sum:q", "");
  const [open, setOpen] = useState<string | null>(null);
  const [openKind, setOpenKind] = useState<"all" | "pending">("all");
  const [busy, setBusy] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [fileName, setFileName] = useState("");
  const [exportNote, setExportNote] = useState("");
  const [importNote, setImportNote] = useState("");
  const [pendingImport, setPendingImport] = useState<{ rows: WorkRow[]; added: number; updated: number; docs: DocFile[]; docsAdded: number } | null>(null);
  const [askWipe, setAskWipe] = useState(false);
  const [askRestore, setAskRestore] = useState(false);
  const [pickAll, setPickAll] = useState(false);
  const [backup, setBackup] = useState(readBackupInfo);
  const [drill, setDrill] = useState(readRecoveryDrill);
  const [needsExport, setNeedsExport] = useState(hasUnexportedChanges);
  const fileRef = useRef<HTMLInputElement>(null);
  const ranged = pickAll || Boolean(from && to && from <= to);
  const bad = !pickAll && Boolean(from && to && from > to);
  const dated = useMemo(() => (pickAll ? rows : rows.filter((row) => rowOnDate(row, "recv", from, to))), [rows, from, to, pickAll]);
  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return rows.filter((row) => {
      if (approvalOf(row.approved) !== "approved" && status === "approved") return false;
      if (status !== "all" && status !== "approved" && approvalOf(row.approved) !== status) return false;
      if (book === "lab" && row.place !== "lab") return false;
      if (book === "field" && row.place !== "field") return false;
      if (who && row.who !== who) return false;
      if (!rowOnDate(row, "recv", from, to)) return false;
      if (!q) return true;
      return [row.lab, labCode(row), row.job, row.no, row.doc, row.proj, row.who, row.loc, row.district]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [rows, book, status, q, who, from, to]);
  const exportRows = dated;
  function openExport() {
    if (bad || busy || !ranged || exportRows.length === 0) return;
    setFileName(pickAll ? suggestedExportName("", todayIso()) : suggestedExportName(from, to));
    setExportNote("");
    setExportOpen(true);
  }
  async function saveOnDevice() {
    const name = safeFileName(fileName);
    if (!name || busy) {
      if (!name) setExportNote("ตั้งชื่อไฟล์");
      return;
    }
    setBusy("0");
    setExportNote("");
    try {
      const file = await buildLedgerFile(exportRows, name, (done, total) => {
        setBusy(`${done.toLocaleString("th-TH")}/${total.toLocaleString("th-TH")}`);
      });
      saveLedgerFile(file);
      markExported();
      setNeedsExport(false);
      setExportNote(`คัดลอกเรียบร้อยแล้ว ชื่อ ${file.name} อยู่ในโฟลเดอร์ Downloads`);
    } catch {
      setExportNote("บันทึกไม่สำเร็จ");
    } finally {
      setBusy("");
    }
  }
  async function quickBackupAll() {
    if (busy || rows.length === 0) return;
    setBusy("0");
    setImportNote("");
    try {
      const name = safeFileName(suggestedExportName("", todayIso()));
      const file = await buildLedgerFile(rows, name, (done, total) => {
        setBusy(`${done.toLocaleString("th-TH")}/${total.toLocaleString("th-TH")}`);
      });
      saveLedgerFile(file);
      markExported();
      setNeedsExport(false);
      setImportNote(`สำรองฐานข้อมูลทั้งหมดเรียบร้อยแล้ว (${file.name})`);
    } catch {
      setImportNote("สำรองไม่สำเร็จ");
    } finally {
      setBusy("");
    }
  }
  async function takeImport(file: File) {
    setImportNote("");
    setPendingImport(null);
    const parsed = parseImport(await file.text());
    if ("error" in parsed) {
      setImportNote(parsed.error);
      return;
    }
    const merged = mergeImported(rows, parsed.rows, parsed.updateExisting);
    const existingDocs = await listDocFiles();
    const docKeys = new Set(existingDocs.map((doc) => `${doc.book}|${doc.lab}|${doc.link ?? doc.name}`));
    const docsToAdd = parsed.docs.filter((doc) => !docKeys.has(`${doc.book}|${doc.lab}|${doc.link ?? doc.name}`));
    if (!merged.added && !merged.updated && !docsToAdd.length) {
      setImportNote("ไม่มีรายการใหม่หรือรายการที่เปลี่ยน");
      return;
    }
    setPendingImport({ ...merged, docs: docsToAdd, docsAdded: docsToAdd.length });
  }
  async function confirmImport() {
    if (!pendingImport) return;
    const next = pendingImport;
    const ok = await onImport(next.rows);
    let docsOk = true;
    if (ok && next.docs.length) {
      const results = await Promise.all(next.docs.map((doc) => saveDocFile(doc)));
      docsOk = results.every(Boolean);
    }
    setPendingImport(null);
    if (ok) setBackup(readBackupInfo());
    setImportNote(
      ok
        ? `นำเข้าแล้ว เพิ่ม ${next.added.toLocaleString("th-TH")} อัปเดต ${next.updated.toLocaleString("th-TH")}${next.docsAdded ? (docsOk ? ` · ลิงก์เอกสาร ${next.docsAdded.toLocaleString("th-TH")}` : " (บันทึกลิงก์เอกสารบางรายการไม่ได้)") : ""}`
        : "นำเข้าไม่สำเร็จ",
    );
  }
  const people = useMemo(() => {
    const map = new Map<string, WorkRow[]>();
    for (const row of filtered) {
      const name = row.who || "ไม่ได้ระบุผู้ทดสอบ";
      map.set(name, [...(map.get(name) ?? []), row]);
    }
    return [...map.entries()]
      .map(([name, jobs]) => ({
        name,
        jobs,
        samples: jobs.reduce((sum, row) => sum + sampleCount(row), 0),
        approved: jobs.filter((row) => approvalOf(row.approved) === "approved").length,
        pending: jobs.filter((row) => approvalOf(row.approved) === "pending").length,
        materials: countBy(jobs.flatMap((row) => chips(row)), (chip) => chip.label).slice(0, 8),
      }))
      .sort((a, b) => b.jobs.length - a.jobs.length);
  }, [filtered]);
  const samples = people.reduce((sum, person) => sum + person.samples, 0);
  const marks: { label: string; clear: () => void }[] = [];
  if (book !== "all") marks.push({ label: book === "lab" ? "ในห้อง" : "ในสนาม", clear: () => setBook("all") });
  if (status !== "all") marks.push({ label: status === "approved" ? "อนุมัติแล้ว" : status === "pending" ? "กำลังดำเนินการ" : status === "cancelled" ? "ยกเลิก" : "อื่นๆ", clear: () => setStatus("all") });
  if (q) marks.push({ label: query.trim(), clear: () => setQuery("") });
  if (who) marks.push({ label: who, clear: () => setWho("") });
  if (from || to) marks.push({ label: spanText(from, to), clear: () => { setFrom(""); setTo(""); } });
  const testerNames = [...new Set([...testers, ...rows.map((row) => row.who).filter(Boolean)])];
  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">สรุปงาน แยกตามผู้ทดสอบ</h2>
        </div>
        <div className="mt-4">
          <p className="mb-2 text-sm font-semibold">กรองงาน</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={!who} onClick={() => setWho("")} className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${who ? "bg-bg text-ink" : "bg-primary text-primary-fg"}`}>
              ทุกคน
            </button>
            {testerNames.map((name) => (
              <button key={name} type="button" aria-pressed={who === name} onClick={() => setWho(who === name ? "" : name)} className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${who === name ? "bg-primary text-primary-fg" : "bg-bg text-ink"}`}>
                {name}
              </button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold tracking-wide text-muted">ช่วงวันที่</span>
            <div className="inline-flex flex-wrap rounded-xl bg-bg p-1">
              <button
                type="button"
                aria-pressed={pickAll}
                onClick={() => {
                  setPickAll((prev) => !prev);
                  setFrom("");
                  setTo("");
                }}
                className={`min-h-9 rounded-lg px-3 text-xs font-semibold sm:text-sm ${pickAll ? "bg-primary text-primary-fg shadow-sm" : "text-ink hover:text-primary"}`}
              >
                ทั้งหมด ({rows.length.toLocaleString("th-TH")})
              </button>
              <button
                type="button"
                aria-pressed={!pickAll && from === dateSpan("month").from && to === dateSpan("month").to}
                onClick={() => {
                  const span = dateSpan("month");
                  setPickAll(false);
                  setFrom(span.from);
                  setTo(span.to);
                }}
                className={`min-h-9 rounded-lg px-3 text-xs font-semibold sm:text-sm ${!pickAll && from === dateSpan("month").from && to === dateSpan("month").to ? "bg-primary text-primary-fg shadow-sm" : "text-ink hover:text-primary"}`}
              >
                เดือนนี้
              </button>
              <button
                type="button"
                aria-pressed={!pickAll && from === dateSpan("year").from && to === dateSpan("year").to}
                onClick={() => {
                  const span = dateSpan("year");
                  setPickAll(false);
                  setFrom(span.from);
                  setTo(span.to);
                }}
                className={`min-h-9 rounded-lg px-3 text-xs font-semibold sm:text-sm ${!pickAll && from === dateSpan("year").from && to === dateSpan("year").to ? "bg-primary text-primary-fg shadow-sm" : "text-ink hover:text-primary"}`}
              >
                ปีนี้
              </button>
            </div>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <DateField label="วันตั้งแต่" value={from} onChange={(value) => { setPickAll(false); setFrom(value); }} />
            <DateField label="วันถึง" value={to} onChange={(value) => { setPickAll(false); setTo(value); }} />
          </div>
        </div>
        <p className="mt-2 text-sm text-muted">
          {backup ? `สำรองอัตโนมัติแล้ว ${backupWhen(backup.at)} · ${backup.count.toLocaleString("th-TH")} รายการ` : "ยังไม่มีสำรองอัตโนมัติ ระบบจะสำรองเองเมื่อเปิดแอป"}
        </p>
        <p className={`mt-1 text-sm ${drill && !drill.ok ? "text-danger" : "text-muted"}`}>
          {drill ? (drill.ok ? `ทดสอบกู้คืนแล้ว ${backupWhen(drill.at)} กู้ได้ ${drill.count.toLocaleString("th-TH")} รายการ และข้อมูลจริงไม่เปลี่ยน` : `ทดสอบกู้คืนไม่ผ่าน ${drill.issue}`) : "ยังไม่ได้ทดสอบกู้คืน ระบบจะทดสอบเองทุก 7 วัน"}
        </p>
        {needsExport ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e6d5a8] bg-[#fcf6e3] px-3.5 py-2.5 text-sm text-[#7a5a12]">
            <span className="font-semibold">มีการแก้ไขข้อมูลใหม่ที่ยังไม่ได้คัดลอกไฟล์ .json เก็บไว้นอกเครื่อง</span>
            <button
              type="button"
              disabled={Boolean(busy) || rows.length === 0}
              onClick={() => void quickBackupAll()}
              className="min-h-9 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-fg hover:bg-[#094a3d] disabled:opacity-40"
            >
              สำรองทั้งหมด (.json)
            </button>
          </div>
        ) : null}
        <p className="mt-2 text-sm text-muted">
          {bad ? "วันตั้งแต่ต้องไม่หลังวันถึง" : pickAll ? `เลือกทั้งหมด · ${exportRows.length.toLocaleString("th-TH")} รายการ` : ranged ? `คัดลอกหรือลบตามวันรับเอกสาร ${spanText(from, to)} · ${exportRows.length.toLocaleString("th-TH")} รายการ` : "ระบุวันตั้งแต่และวันถึง หรือกด \"ทั้งหมด\" ก่อนคัดลอกฐานข้อมูล"}
        </p>
        <div className="mt-3 flex flex-wrap gap-3">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#c7d7e8] bg-[#eff5fb] p-1.5">
            <span className="px-2 text-xs font-bold text-[#2c5282]">รายงาน</span>
            <button type="button" disabled={filtered.length === 0 || Boolean(busy)} onClick={() => { setBusy("PDF"); void printSummary(filtered).then((ok) => { setBusy(""); setImportNote(ok ? "ดาวน์โหลด สรุปงาน.pdf แล้ว" : "สร้าง PDF ไม่ได้"); }); }} className="min-h-10 rounded-lg border border-[#c7d7e8] bg-surface px-3.5 text-sm font-semibold text-ink hover:border-[#2c5282] disabled:opacity-40">
              {busy === "PDF" ? "กำลังทำ PDF" : "Print PDF"}
            </button>
            <button type="button" disabled={filtered.length === 0 || Boolean(busy)} onClick={() => { setBusy("Excel"); void exportSummaryExcel(filtered).then((ok) => { setBusy(""); if (!ok) setImportNote("สร้าง Excel ไม่ได้"); }); }} className="min-h-10 rounded-lg border border-[#c7d7e8] bg-surface px-3.5 text-sm font-semibold text-ink hover:border-[#2c5282] disabled:opacity-40">
              {busy === "Excel" ? "กำลังทำ Excel" : "Excel"}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#bce0d4] bg-[#ecf7f3] p-1.5">
            <span className="px-2 text-xs font-bold text-primary">ฐานข้อมูล</span>
            <button type="button" disabled={Boolean(bad || busy || !ranged || exportRows.length === 0)} onClick={openExport} className="min-h-10 rounded-lg bg-primary px-3.5 text-sm font-semibold text-primary-fg disabled:opacity-40">
              {busy ? `กำลังจัดไฟล์ ${busy}` : "คัดลอกฐานข้อมูล"}
            </button>
            <button type="button" onClick={() => fileRef.current?.click()} className="min-h-10 rounded-lg border border-primary bg-surface px-3.5 text-sm font-semibold text-primary">
              นำเข้าฐานข้อมูล
            </button>
          </div>
          {canDelete ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#e5d5b8] bg-[#faf3e6] p-1.5">
              <span className="px-2 text-xs font-bold text-[#8a5212]">กู้คืน / ลบ</span>
              <button type="button" onClick={() => void testRecovery().then(setDrill)} className="min-h-10 rounded-lg border border-[#e5d5b8] bg-surface px-3 text-sm font-semibold text-ink">
                ตรวจการกู้คืน
              </button>
              <button type="button" disabled={!backup} onClick={() => setAskRestore(true)} className="min-h-10 rounded-lg border border-[#e5d5b8] bg-surface px-3 text-sm font-semibold text-ink disabled:opacity-40">
                กู้คืนสำรอง
              </button>
              <button type="button" disabled={pickAll || !ranged || exportRows.length === 0} onClick={() => setAskWipe(true)} className="min-h-10 rounded-lg border border-danger bg-surface px-3 text-sm font-semibold text-danger disabled:opacity-40">
                ลบฐานข้อมูล
              </button>
            </div>
          ) : null}
          <input
            ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void takeImport(file);
              }}
            />
          </div>
        {askRestore ? (
          <div className="mt-3 rounded-lg bg-bg p-3 text-sm">
            <p>กู้คืนสำรอง {backup ? `${backup.count.toLocaleString("th-TH")} รายการ ณ ${backupWhen(backup.at)}` : ""} รายการปัจจุบันจะถูกแทนที่ ไฟล์เอกสารไม่เปลี่ยน</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const shot = await loadBackup();
                    if (!shot?.length) {
                      setImportNote("ไม่มีสำรองให้กู้");
                      setAskRestore(false);
                      return;
                    }
                    const ok = await onWipe(shot);
                    setAskRestore(false);
                    if (ok) setBackup(readBackupInfo());
                    setImportNote(ok ? `กู้คืนแล้ว ${shot.length.toLocaleString("th-TH")} รายการ` : "กู้คืนไม่สำเร็จ");
                  })();
                }}
                className="min-h-11 font-semibold text-primary"
              >
                ยืนยันกู้คืน
              </button>
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const shot = await loadBackup();
                    if (!shot?.length) {
                      setImportNote("ไม่มีสำรองให้ดาวน์โหลด");
                      return;
                    }
                    const name = safeFileName(`สำรองอัตโนมัติ-${todayIso()}`);
                    const file = await buildLedgerFile(shot, name);
                    saveLedgerFile(file);
                    setImportNote(`ดาวน์โหลดไฟล์สำรอง ${file.name} แล้ว`);
                  })();
                }}
                className="min-h-11 rounded-lg border border-primary bg-surface px-3 text-xs font-semibold text-primary"
              >
                ดาวน์โหลดสำรอง (.json)
              </button>
              <button type="button" onClick={() => setAskRestore(false)} className="min-h-11 font-semibold text-ink">ไม่กู้</button>
            </div>
          </div>
        ) : null}
        {importNote ? <p className="mt-3 text-sm">{importNote}</p> : null}
        {askWipe ? (
          <div className="mt-3 rounded-lg bg-danger-bg p-3 text-sm text-danger">
            <p>ลบ {exportRows.length.toLocaleString("th-TH")} รายการ วันรับเอกสาร {spanText(from, to)} รายการนอกช่วงนี้ยังอยู่ กู้คืนได้จากสำรองอัตโนมัติ</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  const drop = new Set(exportRows.map((row) => row.id));
                  void (async () => {
                    const ok = await onWipe(rows.filter((row) => !drop.has(row.id)));
                    setAskWipe(false);
                    if (ok) setBackup(readBackupInfo());
                    setImportNote(ok ? `ลบแล้ว ${drop.size.toLocaleString("th-TH")} รายการ` : "ลบฐานข้อมูลไม่สำเร็จ");
                  })();
                }}
                className="min-h-11 font-semibold"
              >
                ยืนยันลบฐานข้อมูล
              </button>
              <button type="button" onClick={() => setAskWipe(false)} className="min-h-11 font-semibold text-ink">ไม่ลบ</button>
            </div>
          </div>
        ) : null}
        {pendingImport ? (
          <div className="mt-3 rounded-lg border border-line bg-bg p-3">
            <p className="text-sm">
              จะเพิ่ม {pendingImport.added.toLocaleString("th-TH")} รายการ และอัปเดต {pendingImport.updated.toLocaleString("th-TH")} รายการ
              {pendingImport.docsAdded ? ` · ลิงก์เอกสาร ${pendingImport.docsAdded.toLocaleString("th-TH")} รายการ` : ""} รายการที่ไม่อยู่ในไฟล์จะไม่ถูกลบ
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={() => void confirmImport()} className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg">
                ยืนยันนำเข้า
              </button>
              <button type="button" onClick={() => setPendingImport(null)} className="min-h-11 rounded-lg border border-line bg-surface px-4 text-sm font-semibold">
                ยกเลิก
              </button>
            </div>
          </div>
        ) : null}
        {exportOpen ? (
          <ol className="mt-4 flex list-none flex-col gap-4 rounded-lg border border-line bg-bg p-3">
            <li>
              <p className={`text-sm font-semibold ${busy ? "text-muted" : "text-ink"}`}>1. ตั้งชื่อไฟล์ (.json)</p>
              <label className="mt-2 block">
                <span className="sr-only">ชื่อไฟล์</span>
                <input
                  value={fileName}
                  onChange={(event) => {
                    setFileName(event.target.value);
                    setExportNote("");
                  }}
                  className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-primary"
                />
              </label>
            </li>
            <li>
              <p className="text-sm font-semibold">2. บันทึกลงโฟลเดอร์ Downloads อัตโนมัติ</p>
              <button type="button" disabled={Boolean(busy)} onClick={() => void saveOnDevice()} className="mt-2 min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg disabled:opacity-40">
                {busy ? `กำลังจัด ${busy}` : "คัดลอกเลย"}
              </button>
              <p className="mt-2 text-sm text-muted">ไม่ต้องเลือกโฟลเดอร์ ไฟล์ไปที่ Downloads ของเบราว์เซอร์</p>
            </li>
            <li>
              <button type="button" onClick={() => { setExportOpen(false); setExportNote(""); }} className="min-h-11 text-sm font-semibold text-muted">ปิด</button>
              {exportNote ? <p className="mt-1 text-sm">{exportNote}</p> : null}
            </li>
          </ol>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-2">
          {[
            ["all", "ทั้งหมด"],
            ["lab", "ในห้อง"],
            ["field", "ในสนาม"],
          ].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={book === id} onClick={() => setBook(id!)} className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${book === id ? "bg-primary text-primary-fg" : "bg-bg text-ink"}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {[
            ["all", "ทุกสถานะ"],
            ["approved", "อนุมัติแล้ว"],
            ["pending", "กำลังดำเนินการ"],
            ["cancelled", "ยกเลิก"],
            ["other", "อื่นๆ"],
          ].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={status === id} onClick={() => setStatus(id!)} className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${status === id ? "bg-primary text-primary-fg" : "bg-bg text-ink"}`}>
              {label}
            </button>
          ))}
        </div>
        <label className="mt-4 block">
          <span className="sr-only">ค้นหา</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ค้นหา Lab หรือ Field งาน หรือสัญญา" className="min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-primary" />
        </label>
        {marks.length || pickAll ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {marks.map((mark) => (
              <button key={mark.label} type="button" onClick={mark.clear} className="min-h-10 rounded-lg bg-tick-bg px-3 text-sm">
                {mark.label} <span aria-hidden="true">×</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setBook("all");
                setStatus("all");
                setQuery("");
                setWho("");
                setFrom("");
                setTo("");
                setPickAll(false);
              }}
              className="min-h-10 rounded-lg border border-line bg-bg px-3 text-xs font-semibold text-muted hover:border-primary hover:text-primary"
            >
              ล้างตัวกรองทั้งหมด
            </button>
          </div>
        ) : null}
        <p className="mt-3 text-sm text-muted">
          {`${filtered.length.toLocaleString("th-TH")} รายการ · ${samples.toLocaleString("th-TH")} ตัวอย่าง · ผู้ทดสอบ ${people.length.toLocaleString("th-TH")} คน`}
        </p>
      </section>
      {bad || people.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface px-4 py-6 text-sm text-muted">{bad ? "วันตั้งแต่ต้องไม่หลังวันถึง" : "ไม่มีงานตามตัวกรองนี้"}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {people.map((person) => (
            <li key={person.name} className="rounded-xl border border-line bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-semibold">{person.name}</h3>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-semibold text-primary">{person.jobs.length.toLocaleString("th-TH")} รายการ</span>
                    <span className="text-ink">{person.samples.toLocaleString("th-TH")} ตัวอย่าง</span>
                    <span className="rounded-full bg-ok-bg px-2 py-0.5 text-xs font-semibold text-primary">
                      อนุมัติแล้ว {person.approved.toLocaleString("th-TH")}
                    </span>
                    {person.pending > 0 ? (
                      <button
                        type="button"
                        aria-pressed={open === person.name && openKind === "pending"}
                        onClick={() => {
                          if (open === person.name && openKind === "pending") {
                            setOpen(null);
                          } else {
                            setOpen(person.name);
                            setOpenKind("pending");
                          }
                        }}
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold transition ${
                          open === person.name && openKind === "pending"
                            ? "bg-danger text-white shadow-sm"
                            : "bg-danger-bg text-danger hover:ring-2 hover:ring-danger/30"
                        }`}
                      >
                        กำลังดำเนินการ {person.pending.toLocaleString("th-TH")} {open === person.name && openKind === "pending" ? "▲" : "▾"}
                      </button>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (open === person.name && openKind === "all") setOpen(null);
                    else {
                      setOpen(person.name);
                      setOpenKind("all");
                    }
                  }}
                  className="min-h-11 text-sm text-muted hover:text-primary"
                >
                  {open === person.name && openKind === "all" ? "ซ่อน" : "ดูรายการ"}
                </button>
              </div>
              {person.materials.length ? (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {person.materials.map((item) => (
                    <li key={item.label} className="rounded-md bg-tick-bg px-2 py-1 text-sm">
                      {item.label} <span className="font-semibold text-primary">{item.count.toLocaleString("th-TH")}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {open === person.name ? (() => {
                const shownJobs = openKind === "pending" ? person.jobs.filter((job) => approvalOf(job.approved) === "pending") : person.jobs;
                return (
                  <div className="mt-3 border-t border-line pt-3">
                    <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-muted">
                      <span>
                        {openKind === "pending"
                          ? `รายการที่กำลังดำเนินการ (${shownJobs.length.toLocaleString("th-TH")})`
                          : `รายการทั้งหมด (${shownJobs.length.toLocaleString("th-TH")})`}
                      </span>
                      {openKind === "pending" ? (
                        <button type="button" onClick={() => setOpenKind("all")} className="text-primary hover:underline">
                          ดูทั้งหมด ({person.jobs.length.toLocaleString("th-TH")})
                        </button>
                      ) : null}
                    </div>
                    <ul className="max-h-80 overflow-auto text-sm">
                      {shownJobs.map((job) => (
                        <li key={job.id} className="border-b border-line py-2 last:border-b-0">
                          <span className="font-semibold text-primary">{job.place === "field" ? "Field" : "Lab"} {labCode(job)}</span>{" "}
                          <span className={`text-xs font-semibold ${approvalOf(job.approved) === "pending" ? "text-danger" : "text-muted"}`}>
                            {approvalOf(job.approved) === "approved" ? thaiDate(job.approved) : approvalText(job)}
                          </span>
                          {" · "}
                          <span className="font-semibold text-ink">{job.proj || "—"}</span>
                          {job.job ? <span className="text-muted"> · {job.job}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })() : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function dateSpan(mode: string) {
  const today = todayIso();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (mode === "month") {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { from: `${today.slice(0, 7)}-01`, to: `${today.slice(0, 7)}-${String(last).padStart(2, "0")}` };
  }
  if (mode === "year") return { from: `${year}-01-01`, to: `${year}-12-31` };
  return { from: "", to: "" };
}

function activeSpan(mode: string, from: string, to: string) {
  if (mode === "custom") return { start: from, end: to, bad: Boolean(from && to && from > to) };
  const preset = dateSpan(mode);
  return { start: preset.from, end: preset.to, bad: false };
}

function rowOnDate(row: WorkRow, kind: string, start: string, end: string) {
  if (!start && !end) return true;
  const stamp = kind === "recv" ? row.recv : approvalOf(row.approved) === "approved" ? row.approved.slice(0, 10) : "";
  if (start && (!stamp || stamp < start)) return false;
  if (end && (!stamp || stamp > end)) return false;
  return true;
}

function spanText(start: string, end: string) {
  if (start && end) return `${thaiDate(start)} – ${thaiDate(end)}`;
  if (start) return `ตั้งแต่ ${thaiDate(start)}`;
  if (end) return `ถึง ${thaiDate(end)}`;
  return "";
}

function FilterPanel({ count, hint, children }: { count: number; hint?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-4 rounded-lg border border-line bg-bg">
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="flex min-h-11 w-full items-start justify-between gap-3 px-3 py-2 text-left text-sm font-semibold">
        <span className="min-w-0">
          <span className="block">ตัวกรองขั้นสูง{count ? ` · ${count.toLocaleString("th-TH")}` : ""}</span>
          {!open && hint ? <span className="mt-0.5 block text-xs font-normal leading-5 text-muted">{hint}</span> : null}
        </span>
        <span className="shrink-0 pt-0.5 font-normal text-muted">{open ? "ซ่อน" : "เปิด"}</span>
      </button>
      {open ? <div className="border-t border-line bg-surface px-3 py-3">{children}</div> : null}
    </div>
  );
}

function DateFilter({
  kind,
  mode,
  from,
  to,
  onKind,
  onMode,
  onFrom,
  onTo,
}: {
  kind: string;
  mode: string;
  from: string;
  to: string;
  onKind: (value: string) => void;
  onMode: (value: string) => void;
  onFrom: (value: string) => void;
  onTo: (value: string) => void;
}) {
  const { start, end } = activeSpan(mode, from, to);
  return (
    <div className="mt-4 first:mt-0">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold tracking-wide text-muted">ตัวกรองวันที่</span>
          <div className="inline-flex rounded-xl bg-bg p-1">
            {[
              ["recv", "วันรับเอกสาร"],
              ["approved", "วันอนุมัติ"],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={kind === id}
                onClick={() => onKind(id!)}
                className={`min-h-9 rounded-lg px-3 text-xs font-semibold sm:text-sm ${
                  kind === id ? "bg-primary text-primary-fg shadow-sm" : "text-ink hover:text-primary"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="inline-flex flex-wrap rounded-xl bg-bg p-1">
          {[
            ["all", "ทุกวัน"],
            ["month", "เดือนนี้"],
            ["year", "ปีนี้"],
            ["custom", "กำหนดเอง"],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              onClick={() => onMode(id!)}
              className={`min-h-9 rounded-lg px-3 text-xs font-semibold sm:text-sm ${
                mode === id ? "bg-primary text-primary-fg shadow-sm" : "text-ink hover:text-primary"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {mode === "custom" ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <DateField label="ตั้งแต่" value={from} onChange={onFrom} />
          <DateField label="ถึง" value={to} onChange={onTo} />
        </div>
      ) : mode !== "all" ? (
        <p className="mt-2.5 text-xs font-semibold text-primary">{thaiDate(start)} – {thaiDate(end)}</p>
      ) : null}
    </div>
  );
}

function suggestedExportName(start: string, end: string) {
  const stamp = start || end ? `${start || "ต้น"}-${end || todayIso()}` : todayIso();
  return `ฐานข้อมูลทดสอบวัสดุ-${stamp}`;
}

function safeFileName(value: string) {
  const base = value.trim().replace(/\.(json|csv)$/i, "").replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, " ").slice(0, 80);
  return base ? `${base}.json` : "";
}

async function buildLedgerFile(rows: WorkRow[], name: string, onStep?: (done: number, total: number) => void) {
  onStep?.(rows.length, rows.length);
  const allDocs = await listDocFiles();
  const docs = allDocs.filter((doc) => Boolean(doc.link) && rows.some((row) => fileForWork(doc, row.place, row.lab, row.yy)));
  return new File([JSON.stringify({ rows, docs }, null, 2)], name, { type: "application/json;charset=utf-8" });
}

function saveLedgerFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const IMPORT_LABELS = [
  ...LAB_MATERIALS.map((item) => [item.label, item.key] as const),
  ["ทราย", "sandC"],
  ["งานทดสอบความแน่นสนาม", "field"],
  ["เหล็กเส้นกลม, ข้ออ้อย", "steel"],
  ["Water Stop", "ws"],
  ["Elastic Filler", "ef"],
  ["แผ่นใยสังเคราะห์", "geo"],
  ["ปูนซีเมนต์ไฮดรอลิก", "cement"],
  ["ท่อ คสล.", "pipe"],
  ["ทราย Relative", "rel"],
  ["Gabion & Mattress", "gabion"],
  ["เหล็กบาน ปตร.", "gate"],
].sort((a, b) => b[0].length - a[0].length);

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < src.length; index += 1) {
    const char = src[index];
    if (quoted) {
      if (char === '"') {
        if (src[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell.replace(/\r$/, ""));
      if (row.some((item) => item.trim())) rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell || row.length) {
    row.push(cell.replace(/\r$/, ""));
    if (row.some((item) => item.trim())) rows.push(row);
  }
  return rows;
}

function matchKey(row: Pick<WorkRow, "place" | "yy" | "lab">) {
  return `${row.place}|${row.yy}|${row.lab}`;
}

function rowFromJson(value: unknown, index: number): WorkRow | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<WorkRow>;
  const labRaw = String(item.lab ?? "").trim();
  const split = /^(\d+)\s*\/\s*(\d{2})$/.exec(labRaw);
  const lab = split ? split[1] : labRaw.replace(/\D/g, "");
  const yy = String(item.yy ?? split?.[2] ?? "").replace(/\D/g, "").slice(-2);
  if (!lab) return null;
  const points = Array.isArray(item.points)
    ? item.points.map((point) => ({
        text: String(point?.text ?? ""),
        date: readThaiDate(String(point?.date ?? "")).iso || String(point?.date ?? ""),
      }))
    : [];
  const mats = item.mats && typeof item.mats === "object" ? Object.fromEntries(Object.entries(item.mats).map(([key, entry]) => [key, String(entry ?? "")])) : {};
  const extra = item.extra && typeof item.extra === "object" ? Object.fromEntries(Object.entries(item.extra).map(([key, entry]) => [key, String(entry ?? "")])) : {};
  return {
    id: String(item.id || `i${index}`),
    lab,
    yy,
    recv: readThaiDate(String(item.recv ?? "")).iso || String(item.recv ?? ""),
    doc: String(item.doc ?? ""),
    no: String(item.no ?? ""),
    proj: String(item.proj ?? ""),
    job: String(item.job ?? ""),
    loc: String(item.loc ?? ""),
    district: String(item.district ?? ""),
    who: String(item.who ?? ""),
    shop: String(item.shop ?? ""),
    approved: readThaiDate(String(item.approved ?? "")).iso || (String(item.approved ?? "") === "ยกเลิก" ? "ยกเลิก" : String(item.approved ?? "")),
    place: item.place === "field" ? "field" : "lab",
    mats,
    extra,
    cylN: String(item.cylN ?? ""),
    cylDate: readThaiDate(String(item.cylDate ?? "")).iso || String(item.cylDate ?? ""),
    points,
  };
}

function materialsFromText(text: string) {
  const mats: Record<string, string> = {};
  const extra: Record<string, string> = {};
  let cylN = "";
  let cylDate = "";
  for (const chip of text.split("|").map((item) => item.trim()).filter(Boolean)) {
    const known = IMPORT_LABELS.find(([label]) => chip === label || chip.startsWith(`${label} `));
    if (!known) continue;
    const [, key] = known;
    const value = chip === known[0] ? "1" : chip.slice(known[0].length).trim();
    if (key === "cyl") {
      const count = /^(\d+)\s*แท่ง(?:\s*·\s*(.+))?$/.exec(value);
      cylN = count?.[1] || "";
      cylDate = count?.[2] ? readThaiDate(count[2]).iso : "";
      mats.cyl = cylN || "1";
      continue;
    }
    if (key === "mix") {
      const [head, sample] = value.split("·").map((item) => item.trim());
      mats.mix = head && !readThaiDate(head).iso ? head : "1";
      const iso = readThaiDate(sample || (readThaiDate(head).iso ? head : "")).iso;
      if (iso) extra.sample = iso;
      continue;
    }
    if (key === "field") {
      mats.field = value || "1";
      continue;
    }
    mats[key] = value || "1";
  }
  return { mats, extra, cylN, cylDate };
}

function pointsFromText(text: string): WorkPoint[] {
  return text
    .split("|")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const slash = /^(.*?)(\d{1,2}\/\d{1,2}\/\d{4})$/.exec(item);
      if (slash) return { text: slash[1].trim(), date: readThaiDate(slash[2]).iso };
      const named = /^(.*?)(\d{1,2}\s+\S+\s+\d{4})$/.exec(item);
      if (named) {
        const iso = readThaiDate(named[2].trim()).iso;
        if (iso) return { text: named[1].trim(), date: iso };
      }
      return { text: item, date: "" };
    });
}

function statusFromText(text: string) {
  const value = text.trim();
  if (!value || value.startsWith("รออนุมัติ") || value.startsWith("กำลังดำเนินการ")) return "";
  if (value.startsWith("ยกเลิก")) return value;
  return readThaiDate(value).iso || value;
}

function rowFromCsv(cells: Record<string, string>, index: number): WorkRow | null {
  const code = (cells["เลขที่ Lab"] ?? "").trim();
  const split = /^(\d+)\s*\/\s*(\d{2})$/.exec(code);
  const lab = split ? split[1] : code.replace(/\D/g, "");
  if (!lab) return null;
  const materials = materialsFromText(cells["วัสดุ"] ?? "");
  const points = pointsFromText(cells["จุดทดสอบ"] ?? "");
  return {
    id: `i${index}-${lab}`,
    lab,
    yy: split?.[2] ?? "",
    recv: readThaiDate(cells["วันรับเอกสาร"] ?? "").iso,
    doc: cells["ประเภทเอกสาร"] ?? "",
    no: cells["เลขที่สัญญา"] ?? "",
    proj: cells["หน่วยงาน"] ?? "",
    job: cells["ชื่องาน"] ?? "",
    loc: cells["จังหวัด"] ?? "",
    district: cells["อำเภอ"] ?? "",
    who: cells["ผู้ทดสอบ"] ?? "",
    shop: cells["ห้างร้าน"] ?? "",
    approved: statusFromText(cells["สถานะ"] ?? ""),
    place: (cells["ทะเบียน"] ?? "").includes("สนาม") ? "field" : "lab",
    mats: materials.mats,
    extra: materials.extra,
    cylN: materials.cylN,
    cylDate: materials.cylDate,
    points,
  };
}

function docFromJson(value: unknown, index: number): DocFile | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<DocFile>;
  const link = typeof item.link === "string" ? item.link.trim() : "";
  if (!link) return null;
  return {
    id: String(item.id || `d${Date.now()}-${index}`),
    name: String(item.name || "เอกสาร"),
    lab: String(item.lab ?? ""),
    book: String(item.book || "earth"),
    size: String(item.size || "ลิงก์"),
    at: String(item.at || todayIso()),
    type: String(item.type || "link"),
    job: typeof item.job === "string" ? item.job : undefined,
    link,
  };
}

function parseImport(text: string): { rows: WorkRow[]; docs: DocFile[]; updateExisting: boolean } | { error: string } {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return { error: "ไฟล์ว่าง" };
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const data = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as { rows?: unknown }).rows) ? (data as { rows: unknown[] }).rows : null;
      if (!list) return { error: "ไฟล์ JSON ไม่ใช่รายการทะเบียน" };
      const rows = list.map((item, index) => rowFromJson(item, index)).filter((row): row is WorkRow => Boolean(row));
      if (!rows.length) return { error: "ไม่พบรายการในไฟล์" };
      const rawDocs = !Array.isArray(data) && data && typeof data === "object" && Array.isArray((data as { docs?: unknown }).docs) ? (data as { docs: unknown[] }).docs : [];
      const docs = rawDocs.map((item, index) => docFromJson(item, index)).filter((doc): doc is DocFile => Boolean(doc));
      return { rows, docs, updateExisting: true };
    } catch {
      return { error: "อ่านไฟล์ JSON ไม่ได้" };
    }
  }
  const table = parseCsv(trimmed);
  const header = table[0] ?? [];
  if (!header.includes("เลขที่ Lab")) return { error: "ไฟล์นี้ไม่ใช่ฐานข้อมูลที่ส่งออกจากแอป" };
  const rows = table.slice(1).map((line, index) => {
    const cells: Record<string, string> = {};
    header.forEach((name, column) => {
      cells[name.trim()] = line[column] ?? "";
    });
    return rowFromCsv(cells, index);
  }).filter((row): row is WorkRow => Boolean(row));
  if (!rows.length) return { error: "ไม่พบรายการในไฟล์" };
  return { rows, docs: [], updateExisting: false };
}

function mergeImported(current: WorkRow[], incoming: WorkRow[], updateExisting: boolean) {
  const next = current.slice();
  const at = new Map(next.map((row, index) => [matchKey(row), index]));
  const addedRows: WorkRow[] = [];
  let updated = 0;
  for (const row of incoming) {
    const key = matchKey(row);
    const index = at.get(key);
    if (index === undefined) {
      addedRows.push(row);
      continue;
    }
    if (!updateExisting) continue;
    next[index] = { ...row, id: next[index].id };
    updated += 1;
  }
  return { rows: [...addedRows, ...next], added: addedRows.length, updated };
}

function countBy<T>(items: T[], labelOf: (item: T) => string) {
  const map = new Map<string, number>();
  for (const item of items) {
    const label = labelOf(item);
    map.set(label, (map.get(label) ?? 0) + 1);
  }
  return [...map.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}

function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-3">
      <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)} className="min-h-11 rounded-lg border border-line bg-surface px-3 text-sm font-semibold disabled:opacity-40">ก่อนหน้า</button>
      <p className="text-sm text-muted">หน้า {(page + 1).toLocaleString("th-TH")} / {pages.toLocaleString("th-TH")}</p>
      <button type="button" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} className="min-h-11 rounded-lg border border-line bg-surface px-3 text-sm font-semibold disabled:opacity-40">ถัดไป</button>
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className={`rounded-2xl border bg-surface px-4 py-3.5 shadow-[0_2px_8px_rgba(28,25,21,0.04)] ${warn ? "border-danger/30 bg-danger-bg/30" : "border-line"}`}>
      <p className="text-xs font-semibold tracking-wide text-muted">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${warn ? "text-danger" : "text-ink"}`}>{value}</p>
    </div>
  );
}

function MaterialChips({ items }: { items: { key: string; label: string; value: string }[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-2">
      {items.map((chip) => (
        <li key={chip.key} className="rounded-md bg-tick-bg px-2 py-1 text-sm text-ink">
          {chip.label}
          {chip.value ? <span className="font-semibold text-primary"> {chip.value}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="font-semibold">{value || "—"}</dd>
    </div>
  );
}

function yearPairFromText(text: string) {
  const digits = text.replace(/\D/g, "");
  if (digits.length < 8) return "";
  const year = Number(digits.slice(4, 8));
  if (year >= 2400 && year <= 2700) return String(year % 100).padStart(2, "0");
  if (year >= 1900 && year <= 2200) return String((year + 543) % 100).padStart(2, "0");
  return "";
}

function DateField({ label, value, onChange, onIssue, onYear, compact, markToday }: { label: string; value: string; onChange: (iso: string) => void; onIssue?: (issue: string) => void; onYear?: (yy: string) => void; compact?: boolean; markToday?: boolean }) {
  const [text, setText] = useState(value ? thaiStamp(value) : "");
  const [bound, setBound] = useState(value);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [issue, setIssue] = useState("");
  const [cursor, setCursor] = useState((value || todayIso()).slice(0, 7));
  if (!focused && !issue && value !== bound) {
    setBound(value);
    setText(value ? thaiStamp(value) : "");
    if (value) setCursor(value.slice(0, 7));
  }
  const [year, month] = cursor.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const start = new Date(first);
  start.setUTCDate(1 - first.getUTCDay());
  const days = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start);
    day.setUTCDate(start.getUTCDate() + index);
    const iso = `${day.getUTCFullYear()}-${String(day.getUTCMonth() + 1).padStart(2, "0")}-${String(day.getUTCDate()).padStart(2, "0")}`;
    return { iso, n: day.getUTCDate(), inMonth: day.getUTCMonth() === month - 1 };
  });

  function commit(raw: string) {
    const reading = readThaiDate(raw.trim());
    if (reading.iso) {
      setText(thaiStamp(reading.iso));
      setBound(reading.iso);
      setIssue("");
      onIssue?.("");
      onChange(reading.iso);
      return;
    }
    if (!raw.trim()) {
      setText("");
      setBound("");
      setIssue("");
      onIssue?.("");
      onChange("");
      return;
    }
    if (reading.issue) {
      setIssue(reading.issue);
      onIssue?.(reading.issue);
      setBound("");
      onChange("");
      return;
    }
    setIssue("");
    onIssue?.("");
    setBound("");
    onChange("");
  }

  function moveCalendar(delta: number) {
    const next = shiftMonth(year, month, delta);
    setCursor(next);
    const shown = Number(next.slice(0, 4));
    const current = value ? Number(value.slice(0, 4)) : year;
    if (shown !== current) onYear?.(String((shown + 543) % 100).padStart(2, "0"));
  }

  return (
    <div className={`relative ${open ? "z-30" : ""}`}>
      <span className={`block font-semibold ${compact ? "mb-1 text-xs text-muted" : "mb-1.5 text-sm"}`}>{label}</span>
      <span className="flex gap-2">
        <input
          inputMode="numeric"
          autoComplete="off"
          placeholder="วว/ดด/พ.ศ."
          aria-invalid={issue ? true : undefined}
          value={text}
          onFocus={() => setFocused(true)}
          onClick={() => {
            if (!markToday) return;
            setCursor((value || todayIso()).slice(0, 7));
            setOpen(true);
          }}
          onBlur={() => {
            setFocused(false);
            if (!text.trim()) {
              commit("");
              return;
            }
            const reading = readThaiDate(text.trim());
            if (reading.iso) {
              setText(thaiStamp(reading.iso));
              return;
            }
            const unfinished = reading.issue || "วันที่ไม่ครบ ใช้ วว/ดด/พ.ศ.";
            setIssue(unfinished);
            onIssue?.(unfinished);
            setBound("");
            onChange("");
          }}
          onChange={(event) => {
            const raw = event.target.value;
            const direct = readThaiDate(raw.trim());
            if (direct.iso && (/[ก-๙]/.test(raw) || /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(raw.trim()))) {
              setText(thaiStamp(direct.iso));
              commit(raw);
              return;
            }
            const masked = maskThaiDate(raw);
            setText(masked);
            const typedYear = yearPairFromText(masked);
            if (typedYear) onYear?.(typedYear);
            if (masked.length === 10) commit(masked);
            else {
              setIssue("");
              onIssue?.("");
              if (!masked) onChange("");
            }
          }}
          className={`min-h-11 w-full min-w-0 flex-1 rounded-lg border bg-surface px-3 text-sm outline-none focus:border-primary ${issue ? "border-danger ring-2 ring-danger" : "border-line"}`}
        />
        {markToday ? (
          <button
            type="button"
            onClick={() => {
              const iso = todayIso();
              setText(thaiStamp(iso));
              setBound(iso);
              setCursor(iso.slice(0, 7));
              setIssue("");
              onIssue?.("");
              onChange(iso);
              setOpen(false);
            }}
            className="min-h-11 shrink-0 rounded-lg bg-primary px-3.5 text-sm font-bold text-primary-fg shadow-sm hover:bg-[#094a3d]"
          >
            วันนี้
          </button>
        ) : null}
        {compact ? null : (
          <button
            type="button"
            aria-label="เปิดปฏิทิน"
            aria-expanded={open}
            onClick={() => {
              if (value) setCursor(value.slice(0, 7));
              setOpen((current) => !current);
            }}
            className="grid size-11 shrink-0 place-items-center rounded-lg border border-line bg-surface"
          >
            <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
              <rect x="3" y="5" width="18" height="16" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <path d="M3 10h18M8 3v4M16 3v4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </span>
      {issue ? <p className="mt-1 text-sm text-danger">{issue}</p> : null}
      {open ? (
        <div className="absolute z-20 mt-1 w-full min-w-72 rounded-lg border border-line bg-surface p-3 shadow-sm">
          <div className="mb-2 flex items-center justify-between gap-2">
            <button type="button" aria-label="เดือนก่อน" onClick={() => moveCalendar(-1)} className="grid size-11 place-items-center rounded-lg">‹</button>
            <p className="text-sm font-semibold">
              {THAI_MONTHS[month - 1]} {year + 543}
              {markToday ? <span className="mt-0.5 block text-xs font-semibold text-primary">วันนี้สีเขียว</span> : null}
            </p>
            <button type="button" aria-label="เดือนถัดไป" onClick={() => moveCalendar(1)} className="grid size-11 place-items-center rounded-lg">›</button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted">
            {["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"].map((name) => (
              <span key={name} className="py-1">{name}</span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {days.map((day) => {
              const today = markToday && day.iso === todayIso();
              const selected = day.iso === value;
              return (
              <button
                key={day.iso}
                type="button"
                aria-pressed={selected}
                aria-current={today ? "date" : undefined}
                onClick={() => {
                  setText(thaiStamp(day.iso));
                  setBound(day.iso);
                  setIssue("");
                  onIssue?.("");
                  onChange(day.iso);
                  setOpen(false);
                }}
                className={`min-h-11 rounded-md text-sm ${selected && today ? "bg-primary font-bold text-primary-fg ring-2 ring-primary/40 ring-offset-1" : selected ? "bg-primary text-primary-fg" : today ? "bg-ok-bg font-bold text-primary ring-2 ring-primary" : day.inMonth ? "hover:bg-bg" : "text-muted"}`}
              >
                {day.n}
              </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function shiftMonth(year: number, month: number, delta: number) {
  const next = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
}

function ComboField({
  label,
  value,
  placeholder,
  options,
  allowCustom,
  onChange,
}: {
  label: string;
  value: string;
  placeholder: string;
  options: string[];
  allowCustom?: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const q = value.trim().toLowerCase();
  const matches = options.filter((item) => !q || item.toLowerCase().includes(q));
  return (
    <label className="relative block">
      <span className="mb-1.5 block text-sm font-semibold">{label}</span>
      <input
        value={value}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-primary"
      />
      {open && (matches.length || (allowCustom && value.trim())) ? (
        <ul className="absolute z-10 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-line bg-surface shadow-sm">
          {matches.map((item) => (
            <li key={item}>
              <button type="button" onMouseDown={() => onChange(item)} className="block min-h-11 w-full px-3 text-left text-sm hover:bg-bg">{item}</button>
            </li>
          ))}
          {allowCustom && value.trim() && !options.includes(value.trim()) ? (
            <li>
              <button type="button" onMouseDown={() => onChange(value.trim())} className="block min-h-11 w-full px-3 text-left text-sm">ใช้ “{value.trim()}”</button>
            </li>
          ) : null}
          {!matches.length && !allowCustom ? <li className="px-3 py-2 text-sm text-muted">ไม่พบรายการ</li> : null}
        </ul>
      ) : null}
    </label>
  );
}

type Draft = {
  id: string;
  lab: string;
  yy: string;
  recv: string;
  approvedDate: string;
  cancelled: boolean;
  doc: string;
  no: string;
  proj: string;
  job: string;
  loc: string;
  district: string;
  who: string;
  shop: string;
  mats: Record<string, string>;
  extra: Record<string, string>;
  cylOn: boolean;
  cylDate: string;
  cylN: string;
  fieldOn: boolean;
  points: WorkPoint[];
  book: "" | "lab" | "field";
};

function blankDraft(userName: string, next?: { n: number; yy: string }, book: Draft["book"] = "", testers: string[] = TESTERS): Draft {
  return {
    id: "",
    lab: next && next.n > 0 ? String(next.n) : "",
    yy: next?.yy || yearPair(todayIso()),
    recv: todayIso(),
    approvedDate: "",
    cancelled: false,
    doc: "",
    no: "",
    proj: "",
    job: "",
    loc: "",
    district: "",
    who: "",
    shop: "",
    mats: {},
    extra: {},
    cylOn: false,
    cylDate: "",
    cylN: "",
    fieldOn: book === "field",
    points: [{ text: "", date: "" }],
    book,
  };
}

function draftFrom(row: WorkRow): Draft {
  const mats = { ...row.mats };
  delete mats.field;
  delete mats.cyl;
  return {
    id: row.id,
    lab: /^\d+$/.test(row.lab) ? row.lab : "",
    yy: row.yy || yearPair(row.recv),
    recv: row.recv,
    approvedDate: approvalOf(row.approved) === "approved" ? row.approved.slice(0, 10) : "",
    cancelled: approvalOf(row.approved) === "cancelled",
    doc: row.doc,
    no: row.no,
    proj: row.proj,
    job: row.job,
    loc: row.loc,
    district: row.district,
    who: row.who,
    shop: row.shop,
    mats,
    extra: { ...row.extra },
    cylOn: Boolean(row.cylN || row.cylDate || row.mats.cyl),
    cylDate: row.cylDate,
    cylN: row.cylN,
    fieldOn: row.place === "field" || Boolean(row.mats.field),
    points: row.points.length ? row.points : [{ text: row.mats.field || "", date: "" }],
    book: row.place,
  };
}

function selectedCount(draft: Draft) {
  return Object.keys(draft.mats).length + (draft.cylOn ? 1 : 0) + (draft.fieldOn ? 1 : 0);
}

function setPoint(setDraft: (value: Draft | ((current: Draft) => Draft)) => void, index: number, point: WorkPoint) {
  setDraft((current) => ({ ...current, points: current.points.map((item, i) => (i === index ? point : item)) }));
}

function liveDateIssues(draft: Draft, issues: Record<string, string>) {
  const live: Record<string, string> = {};
  if (issues.recv) live.recv = issues.recv;
  if (!draft.cancelled && issues.approved) live.approved = issues.approved;
  if (draft.cylOn && issues.cyl) live.cyl = issues.cyl;
  if ("mix" in draft.mats && issues.mix) live.mix = issues.mix;
  if (draft.fieldOn) {
    draft.points.forEach((_, index) => {
      const key = `point-${index}`;
      if (issues[key]) live[key] = issues[key];
    });
  }
  return live;
}

function validate(draft: Draft, rows: WorkRow[], dateIssues: Record<string, string> = {}) {
  const found: string[] = [];
  if (!draft.book) found.push("เลือกทะเบียนในห้องหรือในสนาม");
  const codeName = draft.book === "field" ? "Field" : "Lab";
  if (!draft.lab) found.push(`ระบุเลขที่ ${codeName}`);
  else if (!/^\d+$/.test(draft.lab)) found.push(`เลขที่ ${codeName} ต้องเป็นตัวเลข`);
  if (!/^\d{2}$/.test(draft.yy)) found.push("ใส่ พ.ศ. สองหลัก เช่น 69");
  if (!draft.recv && !dateIssues.recv) found.push("เลือกวันรับเอกสาร");
  else if (draft.recv > todayIso()) found.push("วันรับเอกสารต้องไม่เป็นวันหน้า");
  if (!draft.cancelled && draft.approvedDate && draft.recv && draft.approvedDate < draft.recv) found.push("วันอนุมัติต้องไม่ก่อนวันรับเอกสาร");
  if (!draft.doc) found.push("เลือกประเภทเอกสาร");
  if (!draft.proj) found.push("เลือกหน่วยงาน");
  if (!draft.job.trim()) found.push("ระบุชื่องาน");
  if (!draft.loc) found.push("เลือกจังหวัด");
  if (draft.book === "field") {
    if (!draft.points.some((point) => point.text.trim())) found.push("ระบุจุดทดสอบอย่างน้อย 1 จุด");
  } else if (!selectedCount(draft)) found.push("เลือกวัสดุอย่างน้อย 1 รายการ");
  if (draft.cylOn) {
    if (!draft.cylDate && !dateIssues.cyl) found.push("ระบุวันเก็บแท่งคอนกรีต");
    else if (draft.recv && draft.cylDate > draft.recv) found.push("วันเก็บแท่งต้องไม่หลังวันรับเอกสาร");
    if (!(Number(draft.cylN) > 0)) found.push("จำนวนแท่งต้องมากกว่า 0");
  }
  if (draft.extra.sample && !draft.cancelled && draft.approvedDate && draft.extra.sample > draft.approvedDate) found.push("วันเก็บตัวอย่างต้องไม่หลังวันอนุมัติ");
  draft.points.forEach((point, index) => {
    if (!draft.fieldOn || !point.date || !draft.recv) return;
    const n = (index + 1).toLocaleString("th-TH");
    if (point.date < draft.recv) found.push(`จุดที่ ${n} วันทดสอบต้องไม่อยู่ก่อนวันรับเอกสาร`);
    if (!draft.cancelled && draft.approvedDate && point.date > draft.approvedDate) found.push(`จุดที่ ${n} วันทดสอบต้องไม่อยู่หลังวันอนุมัติ`);
  });
  const place = draft.book === "field" ? "field" : "lab";
  const dup = rows.find((row) => row.id !== draft.id && draft.book && row.place === place && row.lab === draft.lab && row.yy === draft.yy);
  if (dup) found.push(`เลขที่นี้ซ้ำกับ ${codeName} ${labCode(dup)}`);
  return found;
}

function draftToRow(draft: Draft): WorkRow {
  const mats: Record<string, string> = {};
  for (const [key, value] of Object.entries(draft.mats)) {
    const item = LAB_MATERIALS.find((material) => material.key === key);
    mats[key] = item?.kind === "measure" ? value.trim() || "1" : value || "1";
  }
  if (draft.cylOn) mats.cyl = draft.cylN || "1";
  const place: WorkRow["place"] = draft.book === "field" ? "field" : "lab";
  const points = place === "field" ? draft.points.filter((point) => point.text.trim() || point.date) : [];
  if (place === "field") {
    mats.field = points.map((point) => [point.text.trim(), point.date].filter(Boolean).join(" ")).join(" · ") || "1";
  }
  return {
    id: draft.id || `n${Date.now()}`,
    lab: draft.lab,
    yy: draft.yy,
    recv: draft.recv,
    doc: draft.doc,
    no: draft.no.trim(),
    proj: draft.proj,
    job: draft.job.trim(),
    loc: draft.loc,
    district: draft.district,
    who: draft.who,
    shop: draft.shop.trim(),
    approved: draft.cancelled ? "ยกเลิก" : draft.approvedDate,
    place,
    mats,
    extra: Object.fromEntries(Object.entries(draft.extra).filter(([, value]) => value)),
    cylN: draft.cylOn ? draft.cylN : "",
    cylDate: draft.cylOn ? draft.cylDate : "",
    points,
  };
}
