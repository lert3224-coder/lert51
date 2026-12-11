import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeftRight,
  BarChart3,
  ClipboardList,
  Cloud,
  CloudOff,
  FileText,
  FlaskConical,
  FolderOpen,
  Lock,
  MapPin,
  PencilLine,
  RefreshCw,
  Shield,
  ShieldCheck,
  User,
} from "lucide-react";
import {
  MENUS,
  PERMISSIONS,
  ROLES,
  allows,
  clearLock,
  inspect,
  isManager,
  lockMinutesLeft,
  managerCount,
  noteFailure,
  roleById,
  seedDB,
  type CheckResult,
  type OverrideEffect,
  type PermissionCode,
  type RightsDB,
  type RoleId,
  type UserAccount,
} from "@/lib/rights/model";
import { hashPin, makeSalt, pinShapeOk } from "@/lib/rights/pin";
import { WorkPages, ledgerStats } from "@/components/work-pages";
import { normalizeRow, yearAtMost, type WorkRow } from "@/lib/work/model";
import { pushLedgerChangesToCloud, syncLedgerWithCloud, type CloudSyncState } from "@/lib/work/cloud-sync";
import { applyJournal, backupLedger, loadLedger, markOldYearsDrop, noteBaseline, oldYearsDropDone, recoveryDrillDue, saveLedger, seedLedger, stampLedger, testRecovery, withoutOldYears } from "@/lib/work/store";

const DB_KEY = "boon-rights-db-v1";
const SESSION_KEY = "boon-rights-session";
const UNLOCK_KEY = "boon-rights-unlocked";
const ADMIN_PIN = "3224";
const PIN_RESET_KEY = "boon-rights-pins-cleared";

function loadDB(): RightsDB {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (!raw) {
      localStorage.setItem(PIN_RESET_KEY, "1");
      return seedDB();
    }
    const parsed = JSON.parse(raw) as RightsDB;
    if (!parsed.users?.length) return seedDB();
    if (localStorage.getItem(PIN_RESET_KEY) === "1") return parsed;
    const cleared: RightsDB = {
      ...parsed,
      users: parsed.users.map((user) => ({ ...user, pinSalt: "", pinHash: "" })),
      lockouts: {},
    };
    localStorage.setItem(DB_KEY, JSON.stringify(cleared));
    localStorage.setItem(PIN_RESET_KEY, "1");
    return cleared;
  } catch {
    return seedDB();
  }
}

function saveDB(db: RightsDB) {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
}

export function RightsDesk() {
  const [db, setDb] = useState<RightsDB>(seedDB);
  const [sessionId, setSessionId] = useState<string | null>(() => seedDB().users.find((user) => user.active)?.id ?? null);
  const [unlocked, setUnlocked] = useState(false);
  const [gateUserId, setGateUserId] = useState<string>("u-boon");
  const [gatePin, setGatePin] = useState("");
  const [gateError, setGateError] = useState("");
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetPin, setResetPin] = useState("");
  const [resetError, setResetError] = useState("");
  const [menu, setMenu] = useState("fill");
  const [lastRegistry, setLastRegistry] = useState("lab");
  const [lastReport, setLastReport] = useState("stats");
  const [switching, setSwitching] = useState(false);
  const [switchId, setSwitchId] = useState<string | null>(null);
  const [switchPin, setSwitchPin] = useState("");
  const [switchError, setSwitchError] = useState("");
  const [trace, setTrace] = useState<CheckResult | null>(null);
  const [notice, setNotice] = useState("");
  const [ledger, setLedger] = useState<WorkRow[] | null>(null);
  const [rightsOpen, setRightsOpen] = useState(false);
  const [rightsPin, setRightsPin] = useState("");
  const [rightsError, setRightsError] = useState("");
  const [cloudState, setCloudState] = useState<CloudSyncState>("idle");
  const [cloudAt, setCloudAt] = useState(0);
  const [cloudErr, setCloudErr] = useState("");
  const pendingOlder = useRef<WorkRow[]>([]);
  const ledgerRef = useRef<WorkRow[] | null>(null);
  const syncBusyRef = useRef(false);

  useEffect(() => {
    ledgerRef.current = ledger;
  }, [ledger]);

  async function runCloudSync(baseRows?: WorkRow[]) {
    const source = baseRows ?? ledgerRef.current;
    if (syncBusyRef.current || !source) return;
    syncBusyRef.current = true;
    setCloudState("syncing");
    try {
      const res = await syncLedgerWithCloud(source);
      if (res.changed) {
        const waiting = pendingOlder.current;
        pendingOlder.current = [];
        const have = new Set(res.rows.map((row) => row.id));
        const merged = waiting.length ? [...res.rows, ...waiting.filter((row) => !have.has(row.id))] : res.rows;
        ledgerRef.current = merged;
        setLedger(merged);
        stampLedger(merged);
        noteBaseline(merged);
        await saveLedger(merged);
      }
      setCloudState(res.status);
      setCloudErr(res.error ?? "");
      if (res.updatedAt) setCloudAt(res.updatedAt);
    } finally {
      syncBusyRef.current = false;
    }
  }

  function openFirst(rows: WorkRow[]) {
    const ready = applyJournal(rows.map(normalizeRow));
    const rank = (yy: string) => (yy === "69" ? 0 : yy === "68" ? 1 : /^\d{2}$/.test(yy) ? 100 - Number(yy) : 9);
    const byYear = (a: WorkRow, b: WorkRow) => rank(a.yy) - rank(b.yy);
    const first = ready.filter((row) => row.yy === "69" || row.yy === "68").sort(byYear);
    const older = ready.filter((row) => row.yy !== "68" && row.yy !== "69").sort(byYear);
    pendingOlder.current = older;
    const shown = first.length ? first : ready;
    stampLedger(shown);
    setLedger(shown);
    void backupLedger(ready).then(() => {
      if (recoveryDrillDue()) void testRecovery();
    });
    window.setTimeout(() => noteBaseline(shown), 0);
    if (!older.length || !first.length) return ready;
    window.setTimeout(() => {
      const waiting = pendingOlder.current;
      pendingOlder.current = [];
      if (!waiting.length) return;
      let next: WorkRow[] | null = null;
      setLedger((current) => {
        const base = current ?? shown;
        const have = new Set(base.map((row) => row.id));
        const add = waiting.filter((row) => !have.has(row.id));
        next = add.length ? [...base, ...add] : base;
        return next;
      });
      if (next) {
        stampLedger(next);
        noteBaseline(next);
      }
    }, 0);
    return ready;
  }

  useEffect(() => {
    const next = loadDB();
    setDb(next);
    const savedId = sessionStorage.getItem(SESSION_KEY);
    const id =
      (savedId && next.users.find((user) => user.id === savedId && user.active)?.id) ??
      next.users.find((user) => user.id === "u-boon" && user.active)?.id ??
      next.users.find((user) => user.active)?.id ??
      null;
    if (id) {
      sessionStorage.setItem(SESSION_KEY, id);
      setGateUserId(id);
    }
    setSessionId(id);
    setUnlocked(sessionStorage.getItem(UNLOCK_KEY) === "1" && Boolean(id));
    setMenu("fill");
  }, []);

  useEffect(() => {
    let gone = false;
    async function pullRest(base: WorkRow[]) {
      const response = await fetch("/ledger-rest.json");
      if (!response.ok || gone) return;
      const extra = ((await response.json()) as WorkRow[]).map(normalizeRow).filter((row) => !yearAtMost(row, 2567));
      const rank = (yy: string) => (/^\d{2}$/.test(yy) ? 100 - Number(yy) : 9);
      const waiting = extra.filter((row) => !base.some((item) => item.id === row.id)).sort((a, b) => rank(a.yy) - rank(b.yy));
      if (!waiting.length || gone) return;
      pendingOlder.current = [];
      let merged: WorkRow[] | null = null;
      setLedger((current) => {
        const rows = current ?? base;
        const have = new Set(rows.map((row) => row.id));
        const add = waiting.filter((row) => !have.has(row.id));
        merged = add.length ? [...rows, ...add] : rows;
        return merged;
      });
      if (!merged) return;
      stampLedger(merged);
      noteBaseline(merged);
      await saveLedger(merged);
    }
    (async () => {
      try {
        const cached = await loadLedger();
        if (gone) return;
        if (cached?.length) {
          const dropped = withoutOldYears(cached);
          const ready = openFirst(dropped.rows);
          if (dropped.removed) {
            const ok = await saveLedger(dropped.rows, true);
            if (ok) markOldYearsDrop();
            if (!gone && ok) setNotice(`ลบข้อมูลปี 2567 ลงไปแล้ว ${dropped.removed.toLocaleString("th-TH")} รายการ`);
          } else {
            markOldYearsDrop();
          }
          const hasOlder = ready.some((row) => row.yy === "63" || row.yy === "64" || row.yy === "65" || row.yy === "66" || row.yy === "67");
          if (!hasOlder) await pullRest(dropped.rows);
          if (!gone) void runCloudSync(ledgerRef.current ?? ready);
          return;
        }
        const response = await fetch("/ledger-now.json");
        if (!response.ok) throw new Error("ledger");
        const now = withoutOldYears(((await response.json()) as WorkRow[]).map(normalizeRow)).rows;
        if (gone) return;
        openFirst(now);
        await seedLedger(now);
        markOldYearsDrop();
        await pullRest(now);
        if (!gone) void runCloudSync(ledgerRef.current ?? now);
      } catch {
        if (gone) return;
        stampLedger([]);
        setLedger([]);
      }
    })();
    return () => {
      gone = true;
    };
  }, []);

  useEffect(() => {
    const syncIfVisible = () => {
      if (document.visibilityState === "visible") void runCloudSync();
    };
    const timer = window.setInterval(syncIfVisible, 30000);
    window.addEventListener("focus", syncIfVisible);
    window.addEventListener("online", syncIfVisible);
    document.addEventListener("visibilitychange", syncIfVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", syncIfVisible);
      window.removeEventListener("online", syncIfVisible);
      document.removeEventListener("visibilitychange", syncIfVisible);
    };
  }, []);

  function commit(next: RightsDB, userId = sessionId) {
    saveDB(next);
    setDb(next);
    if (userId) sessionStorage.setItem(SESSION_KEY, userId);
  }

  const user = db.users.find((item) => item.id === sessionId) ?? null;
  const legacyOnce = useRef(false);
  if (!legacyOnce.current && ledger?.some((row) => yearAtMost(row, 2567)) && !oldYearsDropDone()) {
    legacyOnce.current = true;
    const dropped = withoutOldYears(ledger);
    pendingOlder.current = pendingOlder.current.filter((row) => !yearAtMost(row, 2567));
    setLedger(dropped.rows);
    void saveLedger(dropped.rows, true).then((ok) => {
      if (!ok) return;
      markOldYearsDrop();
      setNotice(`ลบข้อมูลปี 2567 ลงไปแล้ว ${dropped.removed.toLocaleString("th-TH")} รายการ`);
    });
  }

  function enterAs(id: string) {
    sessionStorage.setItem(SESSION_KEY, id);
    setSessionId(id);
    setSwitching(false);
    setSwitchId(null);
    setSwitchPin("");
    setSwitchError("");
    setTrace(null);
    setNotice("");
    setRightsOpen(false);
    setRightsPin("");
    setRightsError("");
  }

  async function confirmSwitch(event: FormEvent) {
    event.preventDefault();
    const target = db.users.find((item) => item.id === switchId && item.active);
    if (!target) return;
    if (!target.pinHash || !target.pinSalt) {
      setSwitchError("คนนี้ยังไม่ได้ตั้งรหัส");
      return;
    }
    const lock = db.lockouts[target.id];
    const wait = lockMinutesLeft(lock);
    if (wait > 0) {
      setSwitchError(`รหัสผิดหลายครั้ง รอ ${wait.toLocaleString("th-TH")} นาที`);
      return;
    }
    const hash = await hashPin(switchPin.trim(), target.pinSalt);
    if (hash !== target.pinHash) {
      const nextLock = noteFailure(lock);
      commit({ ...db, lockouts: { ...db.lockouts, [target.id]: nextLock } });
      setSwitchPin("");
      setSwitchError(nextLock.until ? "รหัสผิดหลายครั้ง ล็อก 5 นาที" : "รหัสไม่ถูกต้อง");
      return;
    }
    commit({ ...db, lockouts: { ...db.lockouts, [target.id]: clearLock() } }, target.id);
    enterAs(target.id);
  }

  function openRights(event: FormEvent) {
    event.preventDefault();
    if (rightsPin.trim() !== ADMIN_PIN) {
      setRightsError("รหัสผ่านไม่ถูกต้อง");
      setRightsOpen(false);
      return;
    }
    setRightsError("");
    setRightsPin("");
    setRightsOpen(true);
  }

  function lockProgram() {
    sessionStorage.removeItem(UNLOCK_KEY);
    setUnlocked(false);
    setGatePin("");
    setGateError("");
    setGateUserId(sessionId ?? db.users.find((item) => item.active)?.id ?? "u-boon");
  }

  async function unlockProgram(event: FormEvent) {
    event.preventDefault();
    const activeUsers = db.users.filter((item) => item.active);
    const target = activeUsers.find((item) => item.id === gateUserId) ?? activeUsers[0];
    if (!target) {
      setGateError("ยังไม่มีผู้ใช้ที่ใช้งานได้");
      return;
    }
    const lock = db.lockouts[target.id];
    const wait = lockMinutesLeft(lock);
    if (wait > 0) {
      setGateError(`รหัสผิดหลายครั้ง รอ ${wait.toLocaleString("th-TH")} นาที`);
      return;
    }
    const pin = gatePin.trim();
    const ok =
      target.pinHash && target.pinSalt
        ? (await hashPin(pin, target.pinSalt)) === target.pinHash
        : pin === ADMIN_PIN;
    if (!ok) {
      const nextLock = noteFailure(lock);
      commit({ ...db, lockouts: { ...db.lockouts, [target.id]: nextLock } });
      setGatePin("");
      setGateError(nextLock.until ? "รหัสผิดหลายครั้ง ล็อก 5 นาที" : "รหัสไม่ถูกต้อง");
      return;
    }
    commit({ ...db, lockouts: { ...db.lockouts, [target.id]: clearLock() } }, target.id);
    sessionStorage.setItem(UNLOCK_KEY, "1");
    setUnlocked(true);
    setGatePin("");
    setGateError("");
    enterAs(target.id);
  }

  function resetUserPinWithAdmin(event: FormEvent) {
    event.preventDefault();
    if (resetPin.trim() !== ADMIN_PIN) {
      setResetError("รหัสกู้คืนไม่ถูกต้อง");
      return;
    }
    const activeUsers = db.users.filter((item) => item.active);
    const target = activeUsers.find((item) => item.id === gateUserId) ?? activeUsers[0];
    if (!target) {
      setResetError("ยังไม่มีผู้ใช้ที่ใช้งานได้");
      return;
    }
    const nextUsers = db.users.map((item) =>
      item.id === target.id ? { ...item, pinSalt: "", pinHash: "" } : item,
    );
    commit({ ...db, users: nextUsers, lockouts: { ...db.lockouts, [target.id]: clearLock() } }, target.id);
    sessionStorage.setItem(UNLOCK_KEY, "1");
    setUnlocked(true);
    setForgotOpen(false);
    setResetPin("");
    setResetError("");
    setGatePin("");
    setGateError("");
    enterAs(target.id);
    setNotice(`ล้างรหัสส่วนตัวของ ${target.name} และเข้าสู่ระบบแล้ว (ใช้รหัสกลางได้ทันที)`);
  }

  const counts = useMemo(() => ledgerStats(ledger), [ledger]);

  if (!unlocked) {
    const activeUsers = db.users.filter((item) => item.active);
    const selectedGateUser = activeUsers.find((item) => item.id === gateUserId) ?? activeUsers[0] ?? null;
    return (
      <div className="min-h-screen text-ink">
        <div className="h-1.5 bg-gradient-to-r from-primary via-[#137a66] to-accent" />
        <main className="mx-auto flex min-h-[calc(100vh-0.375rem)] max-w-md flex-col justify-center px-4 py-10">
          <section className="overflow-hidden rounded-2xl border border-line/80 bg-surface shadow-[0_12px_36px_rgba(12,92,76,0.1)]">
            <div className="border-b border-line/60 bg-gradient-to-br from-ok-bg/70 via-surface to-surface px-6 py-5">
              <div className="flex items-center gap-3.5">
                <Mark />
                <div>
                  <span className="inline-block rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                    ฝ่ายตรวจสอบและวิเคราะห์ด้านวิศวกรรม
                  </span>
                  <h1 className="mt-1 text-xl font-bold leading-tight text-ink">ระบบบันทึกข้อมูลการทดสอบวัสดุ</h1>
                  <p className="text-xs text-muted">สำนักงานชลประทานที่ 8 ส่วนวิศวกรรม</p>
                </div>
              </div>
            </div>
            <form onSubmit={(event) => void unlockProgram(event)} className="flex flex-col gap-4 p-6">
              <p className="text-sm text-muted">เลือกชื่อผู้ใช้งานและใส่รหัสผ่าน (PIN) เพื่อเข้าสู่ระบบ</p>
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold">ผู้ใช้งาน</span>
                <select
                  value={selectedGateUser?.id ?? ""}
                  onChange={(event) => {
                    setGateUserId(event.target.value);
                    setGateError("");
                  }}
                  className="min-h-11 w-full rounded-xl border border-line bg-bg px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                >
                  {activeUsers.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {roleById(item.roleId)?.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold">รหัสผ่าน (PIN)</span>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  autoFocus
                  value={gatePin}
                  onChange={(event) => {
                    setGatePin(event.target.value.replace(/\D/g, "").slice(0, 8));
                    setGateError("");
                  }}
                  placeholder="ใส่รหัสผ่าน 4–8 หลัก"
                  className="min-h-11 w-full rounded-xl border border-line bg-bg px-3 text-sm tracking-widest outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                />
              </label>
              {gateError ? <p className="rounded-lg bg-danger-bg px-3 py-2 text-sm font-semibold text-danger">{gateError}</p> : null}
              <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-fg shadow-sm hover:bg-[#094a3d]">
                เข้าสู่โปรแกรม
              </button>
              <button
                type="button"
                onClick={() => {
                  setForgotOpen((prev) => !prev);
                  setResetPin("");
                  setResetError("");
                }}
                className="self-center text-xs font-semibold text-muted underline-offset-2 hover:text-primary hover:underline"
              >
                {forgotOpen ? "ซ่อนตัวเลือกกู้คืนรหัส" : "ลืมรหัสผ่าน?"}
              </button>
            </form>
            {forgotOpen ? (
              <form onSubmit={resetUserPinWithAdmin} className="mx-6 mb-6 flex flex-col gap-2.5 rounded-xl border border-line bg-bg/70 p-3.5">
                <p className="text-xs font-semibold text-ink">
                  ใส่รหัสกลางของผู้ดูแลระบบ เพื่อล้างรหัสส่วนตัวของ {selectedGateUser?.name ?? "ผู้ใช้นี้"} แล้วเข้าใช้งาน
                </p>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={resetPin}
                  onChange={(event) => {
                    setResetPin(event.target.value.replace(/\D/g, "").slice(0, 8));
                    setResetError("");
                  }}
                  placeholder="รหัสกลางผู้ดูแลระบบ"
                  className="min-h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-primary"
                />
                {resetError ? <p className="text-xs font-semibold text-danger">{resetError}</p> : null}
                <button type="submit" className="min-h-10 rounded-lg border border-primary bg-surface px-3 text-xs font-semibold text-primary hover:bg-ok-bg">
                  ล้างรหัสและเข้าสู่ระบบ
                </button>
              </form>
            ) : null}
          </section>
        </main>
      </div>
    );
  }

  if (!user) {
    return <p className="px-4 py-10 text-center text-sm text-muted">ยังไม่มีผู้ใช้ที่ใช้งานได้</p>;
  }

  const openMenus = MENUS.filter((item) => allows(user, item.requires));
  const current = openMenus.some((item) => item.id === menu) ? menu : (openMenus[0]?.id ?? "none");
  const registryIds = ["lab", "field", "check"];
  const registryMenus = openMenus.filter((item) => registryIds.includes(item.id));
  const inRegistry = registryIds.includes(current);
  const reportIds = ["stats", "summary"];
  const reportMenus = openMenus.filter((item) => reportIds.includes(item.id));
  const inReports = reportIds.includes(current);
  const topMenus: { id: string; label: string; requires: PermissionCode[]; active: boolean }[] = [];
  for (const id of ["fill", "registry", "edms", "reports"]) {
    if (id === "registry") {
      if (registryMenus.length > 0) {
        topMenus.push({
          id: "registry",
          label: "ทะเบียนการทดสอบ",
          requires: registryMenus[0]!.requires,
          active: inRegistry,
        });
      }
      continue;
    }
    if (id === "reports") {
      if (reportMenus.length > 0) {
        topMenus.push({
          id: "reports",
          label: "รายงานและสรุป",
          requires: reportMenus[0]!.requires,
          active: inReports,
        });
      }
      continue;
    }
    const found = openMenus.find((item) => item.id === id);
    if (found) topMenus.push({ ...found, active: current === found.id });
  }

  function menuIcon(id: string) {
    const cls = "size-4 shrink-0";
    switch (id) {
      case "fill": return <PencilLine className={cls} />;
      case "registry": return <FlaskConical className={cls} />;
      case "reports": return <BarChart3 className={cls} />;
      case "check": return <ShieldCheck className={cls} />;
      case "lab": return <FlaskConical className={cls} />;
      case "field": return <MapPin className={cls} />;
      case "edms": return <FolderOpen className={cls} />;
      case "stats": return <BarChart3 className={cls} />;
      case "summary": return <ClipboardList className={cls} />;
      case "rights": return <Shield className={cls} />;
      default: return <FileText className={cls} />;
    }
  }

  return (
    <div className="min-h-screen text-ink">
      <header className="relative overflow-hidden bg-gradient-to-b from-[#0a3652] via-[#0f5c7e] to-[#1d8aa8] pb-12 pt-5 text-white shadow-sm">
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          {/* แสงอุ่นยามเช้าจากมุมขวาบน */}
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_10%,rgba(254,243,199,0.28),transparent_50%)]" />
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(255,255,255,0.1),transparent_60%)]" />
          {/* ท้องฟ้ายามเช้า: ดวงอาทิตย์ + ลำแสงนุ่มนวล + เมฆหมอกธรรมชาติ */}
          <svg viewBox="0 0 1440 320" preserveAspectRatio="none" className="absolute inset-0 size-full">
            <defs>
              <radialGradient id="morning-sun" cx="0.5" cy="0.5" r="0.5">
                <stop offset="0%" stopColor="#fffbeb" stopOpacity="0.65" />
                <stop offset="35%" stopColor="#fef08a" stopOpacity="0.32" />
                <stop offset="70%" stopColor="#fde68a" stopOpacity="0.1" />
                <stop offset="100%" stopColor="#fde68a" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="sun-ray-soft" x1="0.8" y1="0" x2="0.3" y2="1">
                <stop offset="0%" stopColor="#fffbeb" stopOpacity="0.28" />
                <stop offset="45%" stopColor="#fef08a" stopOpacity="0.12" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="cloud-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.26" />
                <stop offset="60%" stopColor="#ecfdf5" stopOpacity="0.12" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="cloud-warm" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fef9c3" stopOpacity="0.28" />
                <stop offset="65%" stopColor="#ffffff" stopOpacity="0.12" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>
              <filter id="ray-blur" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="12" />
              </filter>
              <filter id="cloud-blur" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="8" />
              </filter>
              <filter id="mist-blur" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="22" />
              </filter>
            </defs>
            {/* รัศมีดวงอาทิตย์ยามเช้า */}
            <circle cx="1160" cy="36" r="190" fill="url(#morning-sun)" />
            {/* ลำแสงอาทิตย์นุ่มนวลกระจายเฉียง */}
            <g filter="url(#ray-blur)">
              <polygon points="1140,0 1200,0 740,320 560,320" fill="url(#sun-ray-soft)" />
              <polygon points="1175,0 1235,0 980,320 840,320" fill="url(#sun-ray-soft)" opacity="0.9" />
              <polygon points="1220,0 1290,0 1220,320 1100,320" fill="url(#sun-ray-soft)" opacity="0.7" />
              <polygon points="1095,0 1140,0 500,320 360,320" fill="url(#sun-ray-soft)" opacity="0.6" />
              <polygon points="1050,0 1085,0 280,320 160,320" fill="url(#sun-ray-soft)" opacity="0.4" />
            </g>
            {/* หมอกจางลอยคลอช่วงบน-กลาง */}
            <g filter="url(#mist-blur)">
              <ellipse cx="260" cy="82" rx="260" ry="44" fill="#ffffff" fillOpacity="0.13" />
              <ellipse cx="740" cy="126" rx="340" ry="38" fill="#e0f2fe" fillOpacity="0.11" />
              <ellipse cx="1180" cy="96" rx="260" ry="44" fill="#fef3c7" fillOpacity="0.14" />
            </g>
            {/* ก้อนเมฆธรรมชาติฟุ้งนุ่ม (ขอบบนสว่าง ฐานล่างจางกลืนกับหมอก) */}
            <g filter="url(#cloud-blur)">
              {/* กลุ่มเมฆซ้าย */}
              <ellipse cx="170" cy="88" rx="95" ry="28" fill="url(#cloud-grad)" />
              <circle cx="135" cy="74" r="34" fill="url(#cloud-grad)" />
              <circle cx="185" cy="64" r="42" fill="url(#cloud-grad)" />
              <circle cx="235" cy="78" r="30" fill="url(#cloud-grad)" />
              {/* กลุ่มเมฆกลาง-ซ้าย */}
              <ellipse cx="470" cy="116" rx="110" ry="24" fill="url(#cloud-grad)" opacity="0.8" />
              <circle cx="430" cy="104" r="28" fill="url(#cloud-grad)" opacity="0.8" />
              <circle cx="480" cy="96" r="36" fill="url(#cloud-grad)" opacity="0.8" />
              <circle cx="530" cy="108" r="26" fill="url(#cloud-grad)" opacity="0.8" />
              {/* กลุ่มเมฆขวาต้องแสงอาทิตย์ */}
              <ellipse cx="1220" cy="84" rx="120" ry="30" fill="url(#cloud-warm)" />
              <circle cx="1165" cy="70" r="36" fill="url(#cloud-warm)" />
              <circle cx="1225" cy="58" r="46" fill="url(#cloud-warm)" />
              <circle cx="1285" cy="74" r="32" fill="url(#cloud-warm)" />
              {/* กลุ่มเมฆกลาง-ขวา */}
              <ellipse cx="920" cy="128" rx="95" ry="22" fill="url(#cloud-warm)" opacity="0.75" />
              <circle cx="890" cy="116" r="26" fill="url(#cloud-warm)" opacity="0.75" />
              <circle cx="935" cy="110" r="32" fill="url(#cloud-warm)" opacity="0.75" />
            </g>
          </svg>
          {/* คลื่นน้ำทะเลสีฟ้าไล่เฉด 4 ชั้นด้านล่าง */}
          <svg
            viewBox="0 0 1440 260"
            preserveAspectRatio="none"
            className="absolute bottom-0 left-0 h-44 w-full md:h-52"
          >
            <path
              d="M0,96 C260,168 520,32 780,104 C1040,176 1260,64 1440,108 L1440,260 L0,260 Z"
              fill="#bae6fd"
              fillOpacity="0.1"
            />
            <path
              d="M0,132 C320,68 620,188 940,118 C1180,66 1340,148 1440,126 L1440,260 L0,260 Z"
              fill="#7dd3fc"
              fillOpacity="0.13"
            />
            <path
              d="M0,168 C240,218 540,112 840,166 C1120,216 1290,128 1440,164 L1440,260 L0,260 Z"
              fill="#38bdf8"
              fillOpacity="0.14"
            />
            <path
              d="M0,204 C360,164 680,238 1020,192 C1220,164 1350,214 1440,198 L1440,260 L0,260 Z"
              fill="#ffffff"
              fillOpacity="0.18"
            />
          </svg>
        </div>
        <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-col items-center gap-3.5 px-4 md:px-6">
          <div className="flex flex-col items-center text-center">
            <HeroMark />
            <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-white">ระบบบันทึกข้อมูลการทดสอบวัสดุ</h1>
            <p className="mt-1 text-xs font-semibold text-emerald-50 md:text-sm">สำนักงานชลประทานที่ 8</p>
            <p className="text-xs text-emerald-100/85 md:text-sm">ส่วนวิศวกรรม ฝ่ายตรวจสอบและวิเคราะห์ด้านวิศวกรรม</p>
          </div>
          <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-3.5 backdrop-blur-sm md:px-5">
            <div className="flex items-center gap-3.5">
              <div className="relative grid size-11 shrink-0 place-items-center rounded-full border border-white/25 bg-white/10">
                <User className="size-5 text-white" />
                <span className="absolute bottom-0 right-0 size-2.5 rounded-full border-2 border-[#0f5c7e] bg-[#34d399]" aria-hidden="true" />
              </div>
              <div className="text-left">
                <p className="text-base font-bold leading-tight text-white">{user.name}</p>
                <span className="mt-1 inline-block rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-50">
                  {roleById(user.roleId)?.label}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => { setSwitching((open) => !open); setSwitchId(null); setSwitchPin(""); setSwitchError(""); }}
                aria-expanded={switching}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3.5 text-xs font-semibold text-white hover:bg-white/20"
              >
                <ArrowLeftRight className="size-3.5" />
                <span>สลับผู้ใช้</span>
              </button>
              <button
                type="button"
                onClick={lockProgram}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3.5 text-xs font-semibold text-emerald-50 hover:bg-white/20"
              >
                <Lock className="size-3.5" />
                <span>ล็อกหน้าจอ</span>
              </button>
            </div>
          </div>
          {switching ? (
            <div className="flex w-full flex-col items-center gap-3 rounded-2xl border border-white/20 bg-white/95 p-4 text-ink shadow-lg">
              <div className="flex flex-wrap justify-center gap-2">
                {db.users.filter((item) => item.active).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={item.id === switchId || (item.id === user.id && !switchId)}
                    onClick={() => {
                      if (item.id === user.id) {
                        setSwitching(false);
                        setSwitchId(null);
                        return;
                      }
                      setSwitchId(item.id);
                      setSwitchPin("");
                      setSwitchError("");
                    }}
                    className={`min-h-10 rounded-xl border px-3 text-sm font-semibold ${item.id === user.id ? "border-primary bg-primary text-primary-fg" : "border-line bg-surface hover:border-primary"}`}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
              {switchId ? (
                <form onSubmit={(event) => void confirmSwitch(event)} className="flex w-full max-w-xs flex-col gap-2">
                  <label className="block text-left">
                    <span className="mb-1.5 block text-sm font-semibold">รหัสของ {db.users.find((item) => item.id === switchId)?.name}</span>
                    <input value={switchPin} onChange={(event) => setSwitchPin(event.target.value.replace(/\D/g, "").slice(0, 8))} inputMode="numeric" autoComplete="off" className="min-h-11 w-full rounded-xl border border-line bg-bg px-3 text-sm outline-none focus:border-primary" />
                  </label>
                  {switchError ? <p className="text-sm text-danger">{switchError}</p> : null}
                  <button type="submit" className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-fg">ยืนยันสลับผู้ใช้</button>
                </form>
              ) : null}
              {allows(user, ["rights.manage"]) ? (
                <div className="flex w-full items-center justify-center border-t border-line pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      setMenu("rights");
                      setTrace(inspect(user, ["rights.manage"], "เปิดเมนูสิทธิ์ผู้ใช้งาน"));
                      setNotice("");
                      setSwitching(false);
                      setSwitchId(null);
                      setRightsOpen(false);
                      setRightsPin("");
                      setRightsError("");
                    }}
                    className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-4 text-sm font-semibold ${
                      current === "rights"
                        ? "border-primary bg-primary text-primary-fg"
                        : "border-line bg-surface text-primary hover:border-primary"
                    }`}
                  >
                    <Shield className="size-4" />
                    <span>จัดการสิทธิ์ผู้ใช้งาน</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </header>
      <div className="relative z-20 mx-auto -mt-7 w-full max-w-6xl px-4 md:px-6">
        <div className="grid w-full grid-cols-3 divide-x divide-line rounded-2xl border border-line/70 bg-surface py-3.5 text-center shadow-[0_8px_24px_rgba(12,92,76,0.12)]">
          <div className="px-2">
            <p className="inline-flex items-center justify-center gap-1 text-xs font-semibold text-muted">
              <FileText className="size-3.5" />
              <span>ทะเบียน</span>
            </p>
            <p className="mt-0.5 text-lg font-bold tabular-nums text-ink md:text-xl">
              {counts.total === null ? "…" : counts.total.toLocaleString("th-TH")}
            </p>
          </div>
          <div className="px-2">
            <p className="inline-flex items-center justify-center gap-1 text-xs font-semibold text-muted">
              <FlaskConical className="size-3.5" />
              <span>Lab ถัดไป</span>
            </p>
            <p className="mt-0.5 text-lg font-bold tabular-nums text-ink md:text-xl">{counts.next ?? "…"}</p>
          </div>
          <div className="px-2">
            <p className="inline-flex items-center justify-center gap-1 text-xs font-semibold text-muted">
              <MapPin className="size-3.5" />
              <span>Field ถัดไป</span>
            </p>
            <p className="mt-0.5 text-lg font-bold tabular-nums text-ink md:text-xl">{counts.nextField ?? "…"}</p>
          </div>
        </div>
        <div className="mt-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-sm font-bold text-ink md:text-base">
              <span className="size-2.5 rounded-full bg-primary" aria-hidden="true" />
              <span>เมนูหลัก</span>
            </p>
            <button
              type="button"
              onClick={() => void runCloudSync()}
              disabled={cloudState === "syncing"}
              title="กดเพื่อซิงก์ข้อมูลออนไลน์กับเครื่องอื่นทันที"
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition ${
                cloudState === "error"
                  ? "border-danger/40 bg-danger/10 text-danger"
                  : cloudState === "offline"
                    ? "border-amber-300 bg-amber-50 text-amber-800"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
              }`}
            >
              {cloudState === "offline" ? (
                <CloudOff className="size-3.5" />
              ) : cloudState === "syncing" ? (
                <RefreshCw className="size-3.5 animate-spin" />
              ) : (
                <Cloud className="size-3.5" />
              )}
              <span>
                {cloudState === "syncing"
                  ? "กำลังซิงก์..."
                  : cloudState === "offline"
                    ? "ออฟไลน์"
                    : cloudState === "error"
                      ? `ซิงก์ไม่สำเร็จ${cloudErr ? ` (${cloudErr})` : ""} · แตะลองใหม่`
                      : cloudAt
                        ? `ซิงก์ออนไลน์แล้ว ${new Date(cloudAt).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })}`
                        : "ซิงก์ออนไลน์"}
              </span>
            </button>
          </div>
          <nav className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {topMenus.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.active}
                onClick={() => {
                  if (item.id === "registry") {
                    const target = registryMenus.find((sub) => sub.id === lastRegistry) ?? registryMenus[0]!;
                    setMenu(target.id);
                    setLastRegistry(target.id);
                    setTrace(inspect(user, target.requires, `เปิดเมนู${target.label}`));
                    setNotice("");
                    return;
                  }
                  if (item.id === "reports") {
                    const target = reportMenus.find((sub) => sub.id === lastReport) ?? reportMenus[0]!;
                    setMenu(target.id);
                    setLastReport(target.id);
                    setTrace(inspect(user, target.requires, `เปิดเมนู${target.label}`));
                    setNotice("");
                    return;
                  }
                  setMenu(item.id);
                  setTrace(inspect(user, item.requires, `เปิดเมนู${item.label}`));
                  setNotice("");
                }}
                className={`group flex min-h-14 items-center justify-between gap-1.5 rounded-2xl border px-2.5 py-2.5 text-left text-xs font-bold sm:gap-2 sm:px-4 sm:text-base ${
                  item.active
                    ? "border-primary bg-gradient-to-br from-primary to-[#0f705c] text-primary-fg shadow-[0_6px_16px_rgba(12,92,76,0.28)]"
                    : "border-line bg-surface text-ink shadow-[0_2px_6px_rgba(28,25,21,0.05)] hover:border-primary/50 hover:text-primary"
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
                  <span
                    className={`grid size-7 shrink-0 place-items-center rounded-lg sm:size-9 sm:rounded-xl ${
                      item.active ? "bg-white/15 text-white" : "bg-ok-bg/80 text-primary group-hover:bg-ok-bg"
                    }`}
                  >
                    {menuIcon(item.id)}
                  </span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === "registry" && allows(user, ["registry.lab"]) && counts.duePress > 0 ? (
                  <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none sm:px-2 sm:text-xs ${item.active ? "bg-white/20 text-primary-fg" : "bg-danger-bg text-danger"}`}>
                    {counts.duePress.toLocaleString("th-TH")}
                  </span>
                ) : null}
              </button>
            ))}
          </nav>
        </div>
      </div>
      <div className={`mx-auto grid w-full max-w-6xl gap-4 px-4 py-4 md:px-6 md:py-6 ${current === "rights" && rightsOpen ? "lg:grid-cols-[minmax(0,1.4fr)_minmax(18rem,0.8fr)]" : ""}`}>
        <div className="flex min-w-0 flex-col gap-4">
          {inRegistry && registryMenus.length > 0 ? (
            <div className="grid grid-cols-1 gap-2 rounded-2xl border border-line bg-surface p-2 shadow-[0_2px_8px_rgba(28,25,21,0.04)] sm:grid-cols-3">
              {registryMenus.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  aria-pressed={current === sub.id}
                  onClick={() => {
                    setMenu(sub.id);
                    setLastRegistry(sub.id);
                    setTrace(inspect(user, sub.requires, `เปิดเมนู${sub.label}`));
                    setNotice("");
                  }}
                  className={`flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 text-xs font-semibold sm:text-sm ${
                    current === sub.id
                      ? "bg-primary text-primary-fg shadow-sm"
                      : "bg-bg/70 text-ink hover:bg-ok-bg/60 hover:text-primary"
                  }`}
                >
                  {menuIcon(sub.id)}
                  <span>{sub.label}</span>
                  {sub.id === "lab" && counts.duePress > 0 ? (
                    <span className={`rounded-full px-1.5 py-0.5 text-xs leading-none ${current === sub.id ? "bg-white/20 text-primary-fg" : "bg-danger-bg text-danger"}`}>
                      {counts.duePress.toLocaleString("th-TH")}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}
          {inReports && reportMenus.length > 0 ? (
            <div className="grid grid-cols-2 gap-2 rounded-2xl border border-line bg-surface p-2 shadow-[0_2px_8px_rgba(28,25,21,0.04)]">
              {reportMenus.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  aria-pressed={current === sub.id}
                  onClick={() => {
                    setMenu(sub.id);
                    setLastReport(sub.id);
                    setTrace(inspect(user, sub.requires, `เปิดเมนู${sub.label}`));
                    setNotice("");
                  }}
                  className={`flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 text-xs font-semibold sm:text-sm ${
                    current === sub.id
                      ? "bg-primary text-primary-fg shadow-sm"
                      : "bg-bg/70 text-ink hover:bg-ok-bg/60 hover:text-primary"
                  }`}
                >
                  {menuIcon(sub.id)}
                  <span>{sub.label}</span>
                </button>
              ))}
            </div>
          ) : null}
          {notice && current !== "rights" ? <p className="rounded-lg bg-tick-bg px-3 py-2 text-sm">{notice}</p> : null}
          {current === "rights" ? null : (
            <WorkPages
              page={current}
              rows={ledger}
              userName={user.name}
              testers={db.users.filter((item) => item.active && allows(item, ["record.create"])).map((item) => item.name)}
              onJump={setMenu}
              guard={(action, codes) => {
                const result = inspect(user, codes, action);
                setTrace(result);
                setNotice(result.allowed ? "" : "ทำไม่ได้ ไม่มีสิทธิ์");
                return result.allowed;
              }}
              canDelete={allows(user, ["record.delete"])}
              onChange={async (rows) => {
                const prev = ledgerRef.current ?? rows;
                const waiting = pendingOlder.current;
                pendingOlder.current = [];
                const have = new Set(rows.map((row) => row.id));
                const next = waiting.length ? [...rows, ...waiting.filter((row) => !have.has(row.id))] : rows;
                ledgerRef.current = next;
                setLedger(next);
                const ok = await saveLedger(next);
                if (!ok) setNotice("บันทึกไม่ลงเครื่อง ลองอีกครั้ง");
                void pushLedgerChangesToCloud(prev, next).then((res) => {
                  setCloudState(res.status);
                  if (res.updatedAt) setCloudAt(res.updatedAt);
                });
                return ok;
              }}
            />
          )}
          {current === "rights" ? (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setMenu("fill");
                  setRightsOpen(false);
                  setNotice("");
                }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink hover:border-primary hover:text-primary"
              >
                ← กลับหน้าบันทึกข้อมูล
              </button>
            </div>
          ) : null}
          {current === "rights" && !rightsOpen ? (
            <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
              <h2 className="text-xl font-semibold">สิทธิ์ผู้ใช้งาน</h2>
              <p className="mt-1 text-sm text-muted">ผู้ดูแลระบบใส่รหัสผ่านก่อนจัดการ</p>
              <form onSubmit={openRights} className="mt-4 flex max-w-xs flex-col gap-3">
                <label className="block">
                  <span className="mb-1.5 block text-sm font-semibold">รหัสผ่าน</span>
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    value={rightsPin}
                    onChange={(event) => {
                      setRightsPin(event.target.value);
                      setRightsError("");
                    }}
                    className="min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-primary"
                  />
                </label>
                {rightsError ? <p className="text-sm text-danger">{rightsError}</p> : null}
                <button type="submit" className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg">เข้าจัดการ</button>
              </form>
            </section>
          ) : null}
          {current === "rights" && rightsOpen ? (
            <RightsPane
              db={db}
              actor={user}
              onReject={(result, message) => {
                setTrace(result);
                setNotice(message);
              }}
              onChange={(next, result, message) => {
                commit(next);
                setTrace(result);
                setNotice(message);
              }}
            />
          ) : null}
          {current === "none" ? (
            <p className="rounded-xl border border-line bg-surface px-4 py-10 text-center text-sm text-muted">
              ผู้ใช้นี้ยังไม่ได้รับสิทธิ์เปิดเมนูใดเลย
            </p>
          ) : null}
        </div>
        {current === "rights" && rightsOpen ? <TraceCard trace={trace} notice={notice} /> : null}
      </div>
    </div>
  );
}

function RightsPane({
  db,
  actor,
  onChange,
  onReject,
}: {
  db: RightsDB;
  actor: UserAccount;
  onChange: (next: RightsDB, result: CheckResult, message: string) => void;
  onReject: (result: CheckResult, message: string) => void;
}) {
  const [selectedId, setSelectedId] = useState(actor.id);
  const [name, setName] = useState("");
  const [nextPin, setNextPin] = useState("");
  const [againPin, setAgainPin] = useState("");
  const [askDelete, setAskDelete] = useState(false);
  const selected = db.users.find((user) => user.id === selectedId) ?? db.users[0];

  function guard(nextUsers: UserAccount[], action: string) {
    const gate = inspect(actor, ["rights.manage"], action);
    if (!gate.allowed) {
      onReject(gate, "ทำไม่ได้ ไม่มีสิทธิ์จัดการ");
      return null;
    }
    if (managerCount(nextUsers) < 1) {
      onReject(gate, "ต้องมีผู้จัดการสิทธิ์อย่างน้อย 1 คน");
      return null;
    }
    return gate;
  }

  function apply(nextUsers: UserAccount[], action: string, message: string) {
    const gate = guard(nextUsers, action);
    if (!gate) return;
    onChange({ ...db, users: nextUsers }, gate, message);
  }

  if (!selected) return null;

  return (
    <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
      <h2 className="text-xl font-semibold">ตรวจสิทธิ์แบบละเอียด</h2>
      <p className="mt-1 text-sm text-muted">ผลที่ใช้จริงมาจากบทบาท แล้วบวกการให้เพิ่ม และหักการตัดออก ทีละสิทธิ์</p>
      <label className="mt-4 block">
        <span className="mb-1.5 block text-sm font-semibold">ผู้ใช้</span>
        <select
          value={selected.id}
          onChange={(event) => {
            setSelectedId(event.target.value);
            setAskDelete(false);
          }}
          className="min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm"
        >
          {db.users.map((user) => (
            <option key={user.id} value={user.id}>
              {user.name}
              {user.active ? "" : " · ระงับ"}
            </option>
          ))}
        </select>
      </label>
      <label className="mt-3 block">
        <span className="mb-1.5 block text-sm font-semibold">บทบาท</span>
        <select
          value={selected.roleId}
          onChange={(event) => {
            const roleId = event.target.value as RoleId;
            apply(
              db.users.map((user) => (user.id === selected.id ? { ...user, roleId } : user)),
              `กำหนดบทบาท${roleById(roleId)?.label} ให้${selected.name}`,
              `กำหนดบทบาทให้${selected.name} แล้ว`,
            );
          }}
          className="min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm"
        >
          {ROLES.map((role) => (
            <option key={role.id} value={role.id}>
              {role.label}
            </option>
          ))}
        </select>
      </label>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line text-muted">
              <th className="py-2 pr-3 font-semibold">สิทธิ์</th>
              <th className="py-2 pr-3 font-semibold">จากบทบาท</th>
              <th className="py-2 pr-3 font-semibold">การทับ</th>
              <th className="py-2 font-semibold">ผล</th>
            </tr>
          </thead>
          <tbody>
            {PERMISSIONS.map((item) => {
              const row = inspect(selected, [item.code], item.label).rows[0]!;
              return (
                <tr key={item.code} className="border-b border-line">
                  <td className="py-2 pr-3">
                    <span className="font-semibold">{item.label}</span>
                    <span className="mt-0.5 block text-muted">{row.because}</span>
                  </td>
                  <td className="py-2 pr-3">{row.fromRole ? "ให้" : "ไม่ให้"}</td>
                  <td className="py-2 pr-3">
                    <select
                      aria-label={`การทับ${item.label}`}
                      value={selected.overrides[item.code] ?? ""}
                      onChange={(event) => {
                        const value = event.target.value as OverrideEffect | "";
                        const overrides = { ...selected.overrides };
                        if (!value) delete overrides[item.code];
                        else overrides[item.code] = value;
                        apply(
                          db.users.map((user) => (user.id === selected.id ? { ...user, overrides } : user)),
                          `ปรับ${item.label} ของ${selected.name}`,
                          `ปรับ ${item.label} แล้ว`,
                        );
                      }}
                      className="min-h-11 rounded-lg border border-line bg-bg px-2"
                    >
                      <option value="">ตามบทบาท</option>
                      <option value="grant">ให้เพิ่ม</option>
                      <option value="revoke">ตัดออก</option>
                    </select>
                  </td>
                  <td className={`py-2 font-semibold ${row.decision === "allow" ? "text-primary" : "text-danger"}`}>
                    {row.decision === "allow" ? "อนุญาต" : "ปฏิเสธ"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            const nextUsers = db.users.map((user) =>
              user.id === selected.id ? { ...user, active: !user.active } : user,
            );
            const action = selected.active ? `ระงับ${selected.name}` : `เปิดใช้${selected.name}`;
            apply(nextUsers, action, `${action}แล้ว`);
          }}
          className="min-h-11 rounded-lg border border-line px-4 text-sm font-semibold"
        >
          {selected.active ? "ระงับผู้ใช้นี้" : "เปิดใช้ผู้ใช้นี้"}
        </button>
        <button type="button" onClick={() => setAskDelete(true)} className="min-h-11 rounded-lg border border-danger px-4 text-sm font-semibold text-danger">
          ลบผู้ใช้นี้
        </button>
      </div>
      {askDelete ? (
        <div className="mt-3 rounded-lg bg-danger-bg p-3 text-sm text-danger">
          <p>ลบ {selected.name} ออกจากสิทธิ์ผู้ใช้งาน ชื่อนี้จะหายจากรายชื่อผู้ทดสอบ รายการงานเดิมยังอยู่</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                if (selected.id === actor.id) {
                  onReject(inspect(actor, ["rights.manage"], "ลบผู้ใช้"), "ลบบัญชีที่กำลังใช้อยู่ไม่ได้");
                  setAskDelete(false);
                  return;
                }
                const nextUsers = db.users.filter((user) => user.id !== selected.id);
                const gate = guard(nextUsers, `ลบ${selected.name}`);
                if (!gate) return;
                const lockouts = { ...db.lockouts };
                delete lockouts[selected.id];
                setSelectedId(nextUsers[0]?.id ?? "");
                setAskDelete(false);
                onChange({ ...db, users: nextUsers, lockouts }, gate, `ลบ${selected.name} แล้ว`);
              }}
              className="min-h-11 font-semibold"
            >
              ยืนยันการลบ
            </button>
            <button type="button" onClick={() => setAskDelete(false)} className="min-h-11 font-semibold text-ink">ไม่ลบ</button>
          </div>
        </div>
      ) : null}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">รหัสใหม่</span>
          <input
            value={nextPin}
            onChange={(event) => setNextPin(event.target.value.replace(/\D/g, "").slice(0, 8))}
            inputMode="numeric"
            autoComplete="off"
            className="min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-primary"
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">ยืนยันรหัส</span>
          <input
            value={againPin}
            onChange={(event) => setAgainPin(event.target.value.replace(/\D/g, "").slice(0, 8))}
            inputMode="numeric"
            autoComplete="off"
            className="min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-primary"
          />
        </label>
        <button
          type="button"
          onClick={() => {
            void (async () => {
              if (!pinShapeOk(nextPin)) {
                onReject(inspect(actor, ["rights.manage"], "ตั้งรหัส"), "ใส่รหัส 4–8 หลัก");
                return;
              }
              if (nextPin !== againPin) {
                onReject(inspect(actor, ["rights.manage"], "ตั้งรหัส"), "รหัสยืนยันไม่ตรง");
                return;
              }
              const pinSalt = makeSalt();
              const pinHash = await hashPin(nextPin, pinSalt);
              const nextUsers = db.users.map((user) => (user.id === selected.id ? { ...user, pinSalt, pinHash } : user));
              const gate = guard(nextUsers, `ตั้งรหัสของ${selected.name}`);
              if (!gate) return;
              onChange(
                { ...db, users: nextUsers, lockouts: { ...db.lockouts, [selected.id]: clearLock() } },
                gate,
                `ตั้งรหัสของ${selected.name} แล้ว`,
              );
              setNextPin("");
              setAgainPin("");
            })();
          }}
          className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg sm:col-span-2 sm:w-fit"
        >
          ตั้งรหัส
        </button>
      </div>
      <form
        className="mt-5 flex flex-col gap-2 border-t border-line pt-4 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = name.trim();
          if (!trimmed) return;
          if (db.users.some((user) => user.name === trimmed)) {
            onReject(inspect(actor, ["rights.manage"], "เพิ่มผู้ใช้"), "มีชื่อผู้ใช้นี้อยู่แล้ว");
            return;
          }
          const created: UserAccount = {
            id: `u${Date.now()}`,
            name: trimmed,
            email: "",
            pinSalt: "",
            pinHash: "",
            active: true,
            roleId: "clerk",
            overrides: {},
          };
          const gate = guard([...db.users, created], `เพิ่ม${trimmed}`);
          if (!gate) return;
          onChange({ ...db, users: [...db.users, created] }, gate, `เพิ่ม${trimmed} เป็นผู้บันทึกแล้ว`);
          setName("");
          setSelectedId(created.id);
        }}
      >
        <label className="min-w-0 flex-1">
          <span className="sr-only">ชื่อผู้ใช้ใหม่</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="ชื่อผู้ใช้ใหม่"
            className="min-h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-primary"
          />
        </label>
        <button type="submit" className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg">
          เพิ่มผู้ใช้
        </button>
      </form>
      {db.users.filter((item) => item.active && isManager(item)).length === 1 ? (
        <p className="mt-3 text-sm text-muted">เหลือผู้จัดการสิทธิ์ 1 คน จะปลดหรือระงับคนนี้ไม่ได้</p>
      ) : null}
    </section>
  );
}

function TraceCard({ trace, notice }: { trace: CheckResult | null; notice: string }) {
  const headline = useMemo(() => {
    if (!trace) return "ยังไม่ได้ตรวจ";
    return trace.allowed ? "ผ่านทุกข้อ" : "ไม่ผ่าน";
  }, [trace]);
  return (
    <aside className="h-fit rounded-xl border border-line bg-surface p-4 lg:sticky lg:top-3">
      <div className="flex items-start gap-2">
        {trace?.allowed ? <ShieldMark ok /> : <ShieldMark />}
        <div>
          <h2 className="text-base font-semibold">ผลการตรวจล่าสุด</h2>
          <p className={`text-sm font-semibold ${trace?.allowed ? "text-primary" : "text-danger"}`}>{headline}</p>
        </div>
      </div>
      {notice ? <p className="mt-3 text-sm">{notice}</p> : <p className="mt-3 text-sm text-muted">กดเมนูหรือปุ่ม แล้วจะเห็นว่าแต่ละสิทธิ์มาจากไหน</p>}
      {trace ? (
        <ol className="mt-3 flex flex-col gap-2">
          {trace.rows.map((row) => (
            <li key={row.code} className={`rounded-lg px-3 py-2 text-sm ${row.decision === "allow" ? "bg-ok-bg" : "bg-danger-bg"}`}>
              <p className="font-semibold">
                {row.label}
                <span className="font-normal text-muted"> · {row.decision === "allow" ? "อนุญาต" : "ปฏิเสธ"}</span>
              </p>
              <p className="text-muted">{row.because}</p>
            </li>
          ))}
        </ol>
      ) : null}
    </aside>
  );
}


function ShieldMark({ ok = false }: { ok?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={`mt-0.5 size-5 ${ok ? "text-primary" : "text-danger"}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      {ok ? <path d="m9 12 2 2 4-4" /> : <path d="m14.5 9.5-5 5M9.5 9.5l5 5" />}
    </svg>
  );
}

function HeroMark() {
  return (
    <img
      src="/rid-logo.webp"
      alt="ตรากรมชลประทาน"
      className="size-[4.5rem] shrink-0 object-contain drop-shadow-[0_4px_12px_rgba(0,0,0,0.28)]"
    />
  );
}

function Mark() {
  return (
    <img
      src="/rid-logo.webp"
      alt="ตรากรมชลประทาน"
      className="size-12 shrink-0 object-contain drop-shadow-sm"
    />
  );
}
