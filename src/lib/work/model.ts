import catalog from "./catalog.json";

export type WorkPoint = { text: string; date: string };

export type WorkRow = {
  id: string;
  lab: string;
  yy: string;
  recv: string;
  doc: string;
  no: string;
  proj: string;
  job: string;
  loc: string;
  district: string;
  who: string;
  shop: string;
  approved: string;
  place: "lab" | "field";
  mats: Record<string, string>;
  extra: Record<string, string>;
  cylN: string;
  cylDate: string;
  points: WorkPoint[];
};

export type MaterialKind = "measure" | "flag" | "cyl" | "field";

export const LAB_MATERIALS: { key: string; label: string; kind: MaterialKind; hint?: string }[] = [
  { key: "soil", label: "ดินธรรมดา", kind: "measure", hint: "ใส่ค่าได้ เช่น 1781/7.09" },
  { key: "lat", label: "ดินลูกรัง", kind: "measure", hint: "ใส่ค่าได้" },
  { key: "crush", label: "หินคลุก", kind: "measure", hint: "ใส่ค่าได้" },
  { key: "rock", label: "หินใหญ่", kind: "flag" },
  { key: "a1", label: "หินย่อยเบอร์ 1", kind: "flag" },
  { key: "a2", label: "หินย่อยเบอร์ 2", kind: "flag" },
  { key: "a34", label: "หินย่อยขนาด 3/4", kind: "flag" },
  { key: "a38", label: "หินย่อยขนาด 3/8", kind: "flag" },
  { key: "sandC", label: "ทรายหยาบ", kind: "flag" },
  { key: "sandF", label: "ทรายละเอียด", kind: "flag" },
  { key: "sandFill", label: "ทรายถม", kind: "flag" },
  { key: "mix", label: "ออกแบบอัตราส่วนผสมคอนกรีต", kind: "flag", hint: "ระบุวันเก็บตัวอย่าง" },
  { key: "cyl", label: "แท่งคอนกรีต", kind: "cyl", hint: "ระบุวันเก็บตัวอย่างและจำนวนแท่ง" },
];

export const EXTRA_LABELS: Record<string, string> = {
  sample: "วันที่เก็บตัวอย่าง",
  radio: "รายงานวิทยุ 7 วัน",
  mixR: "รายงานผล Mix",
  p7: "กด 7 วัน",
  p28: "กด 28 วัน",
  note: "หมายเหตุ",
};

export const PROVINCES = catalog.provinces;
export const AGENCIES = catalog.agencies;
export const DISTRICTS = catalog.districts as Record<string, string[]>;
export const SHOPS = catalog.shops;
export const DOC_TYPES = catalog.docs;
export const TESTERS = ["นายบุญเลิศ สุขแสวง", "นายเอกชัย ประทุมวี", "นายธรรศา จินะสะทุ่ง", "นายสุทธิชัย รุ่งเรืองศิลป์"];

const BANGKOK_MS = 7 * 60 * 60 * 1000;

export const THAI_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const THAI_MONTHS_SHORT = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function civilYear(year: number) {
  return year >= 2400 ? year - 543 : year;
}

export function todayIso() {
  const now = new Date(Date.now() + BANGKOK_MS);
  return `${now.getUTCFullYear()}-${pad2(now.getUTCMonth() + 1)}-${pad2(now.getUTCDate())}`;
}

export function thaiDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value ? value : "—";
  const month = Number(match[2]);
  if (month < 1 || month > 12) return value;
  return `${Number(match[3])} ${THAI_MONTHS_SHORT[month - 1]} ${Number(match[1]) + 543}`;
}

export function thaiStamp(iso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return "";
  return `${match[3]}/${match[2]}/${Number(match[1]) + 543}`;
}

export function maskThaiDate(text: string) {
  const digits = text.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

export function thaiToIso(text: string) {
  return readThaiDate(text).iso;
}

export function readThaiDate(text: string) {
  const raw = text.trim();
  if (!raw) return { iso: "", issue: "" };
  const parts = dateParts(raw);
  if (!parts) return { iso: "", issue: dateLooksFinished(raw) ? "ใช้รูปแบบ วว/ดด/พ.ศ." : "" };
  const { day, month, year, monthKnown } = parts;
  if (!monthKnown) return { iso: "", issue: "เดือนไม่ถูกต้อง" };
  const ce = civilYear(year);
  if (month < 1 || month > 12) return { iso: "", issue: "เดือนไม่ถูกต้อง" };
  if (ce < 1900 || ce > 2400) return { iso: "", issue: "ปีไม่ถูกต้อง" };
  if (day < 1 || day > 31) return { iso: "", issue: "วันที่ไม่มีอยู่จริง" };
  const probe = new Date(Date.UTC(ce, month - 1, day));
  if (probe.getUTCFullYear() !== ce || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return { iso: "", issue: "วันที่ไม่มีอยู่จริง" };
  }
  return { iso: `${ce}-${pad2(month)}-${pad2(day)}`, issue: "" };
}

function dateLooksFinished(raw: string) {
  return /^\d{1,2}[/.]\d{1,2}[/.]\d{4}$/.test(raw) || /^\d{8}$/.test(raw) || /^\d{4}-\d{1,2}-\d{1,2}/.test(raw) || /^\d{1,2}\s+\S+\s+\d{4}$/.test(raw);
}

function dateParts(raw: string) {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/.exec(raw);
  if (iso) return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]), monthKnown: true };
  const slash = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(raw);
  if (slash) return { day: Number(slash[1]), month: Number(slash[2]), year: Number(slash[3]), monthKnown: true };
  const named = /^(\d{1,2})\s+(\S+?)\s+(\d{4})$/.exec(raw);
  if (named) {
    const month = thaiMonth(named[2]);
    return { day: Number(named[1]), month, year: Number(named[3]), monthKnown: month > 0 };
  }
  if (/^\d{8}$/.test(raw)) return { day: Number(raw.slice(0, 2)), month: Number(raw.slice(2, 4)), year: Number(raw.slice(4)), monthKnown: true };
  return null;
}

export function parseThaiStamp(text: string) {
  return thaiToIso(text);
}

function thaiMonth(name: string) {
  const bare = name.replace(/\./g, "");
  const full = THAI_MONTHS.findIndex((item) => item === name);
  if (full >= 0) return full + 1;
  const short = THAI_MONTHS_SHORT.findIndex((item) => item.replace(/\./g, "") === bare);
  return short >= 0 ? short + 1 : 0;
}

const DATE_EXTRAS = ["sample", "radio", "mixR", "p7", "p28"];

export function normalizeRow<T extends WorkRow>(row: T): T {
  const mats = row.mats && typeof row.mats === "object" ? { ...row.mats } : {};
  const extra = row.extra && typeof row.extra === "object" ? { ...row.extra } : {};
  for (const key of DATE_EXTRAS) {
    const iso = extra[key] ? thaiToIso(extra[key]) : "";
    if (iso) extra[key] = iso;
  }
  const rawPoints = Array.isArray(row.points)
    ? row.points
    : row.points && typeof row.points === "object"
      ? (Object.values(row.points) as WorkPoint[])
      : [];
  const recv = row.recv || "";
  const approved = row.approved || "";
  const cylDate = row.cylDate || "";
  return {
    ...row,
    recv: thaiToIso(recv) || recv,
    approved: thaiToIso(approved) || approved,
    cylDate: thaiToIso(cylDate) || cylDate,
    mats,
    extra,
    points: rawPoints.map((point) => ({ ...point, date: thaiToIso(point?.date || "") || point?.date || "" })),
  };
}

export function addIsoDays(iso: string, days: number) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return "";
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

export function pressDate(row: Pick<WorkRow, "cylDate">) {
  const raw = (row.cylDate || "").trim();
  if (!raw) return "";
  const iso = /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : thaiToIso(raw);
  return iso ? addIsoDays(iso, 28) : "";
}

export function pressText(row: Pick<WorkRow, "cylDate">) {
  const due = pressDate(row);
  return due ? `กดแท่งคอนกรีต ${thaiDate(due)}` : "";
}

export function yearPair(iso: string) {
  if (!/^\d{4}/.test(iso)) return "";
  return String((Number(iso.slice(0, 4)) + 543) % 100).padStart(2, "0");
}

export function buddhistYear(row: { recv?: string; yy?: string }) {
  if (row.recv && /^\d{4}/.test(row.recv)) return Number(row.recv.slice(0, 4)) + 543;
  if (row.yy && /^\d{2}$/.test(row.yy)) return 2500 + Number(row.yy);
  return null;
}

export function yearAtMost(row: { recv?: string; yy?: string }, year: number) {
  if (row.yy && /^\d{2}$/.test(row.yy)) return 2500 + Number(row.yy) <= year;
  const value = buddhistYear(row);
  return value !== null && value <= year;
}

export function labCode(row: Pick<WorkRow, "lab" | "yy">) {
  if (!row.lab) return "—";
  return row.yy ? `${row.lab}/${row.yy}` : row.lab;
}

export type Approval = "approved" | "pending" | "cancelled" | "other";

export function approvalOf(value: string): Approval {
  const text = value.trim();
  if (!text) return "pending";
  if (text.startsWith("ยกเลิก")) return "cancelled";
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return "approved";
  return "other";
}

export function waitDays(iso: string, today = todayIso()) {
  const start = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  const end = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.round((end - start) / 86400000));
}

export function approvalText(row: WorkRow) {
  const kind = approvalOf(row.approved);
  if (kind === "pending") {
    const days = row.recv ? waitDays(row.recv) : null;
    if (days === null) return "กำลังดำเนินการ";
    if (days === 0) return "กำลังดำเนินการวันนี้";
    return `กำลังดำเนินการ ${days.toLocaleString("th-TH")} วัน`;
  }
  if (kind === "cancelled") return row.approved.trim() === "ยกเลิก" ? "ยกเลิก" : row.approved.trim();
  if (kind === "approved") return thaiDate(row.approved);
  return row.approved;
}

const EXTRA_MATERIALS: Record<string, string> = {
  steel: "เหล็กเส้นกลม, ข้ออ้อย",
  ws: "Water Stop",
  ef: "Elastic Filler",
  geo: "แผ่นใยสังเคราะห์",
  cement: "ปูนซีเมนต์ไฮดรอลิก",
  pipe: "ท่อ คสล.",
  rel: "ทราย Relative",
  gabion: "Gabion & Mattress",
  gate: "เหล็กบาน ปตร.",
};

export function chips(row: WorkRow) {
  const list: { key: string; label: string; value: string }[] = [];
  for (const item of LAB_MATERIALS) {
    if (item.key === "cyl") {
      if (row.cylN || row.cylDate || row.mats.cyl) {
        const parts = [row.cylN ? `${row.cylN} แท่ง` : "", row.cylDate ? thaiDate(row.cylDate) : ""].filter(Boolean);
        list.push({ key: "cyl", label: item.label, value: parts.join(" · ") || row.mats.cyl || "1" });
      }
      continue;
    }
    const raw = row.mats[item.key];
    if (item.key === "mix" && (raw || row.extra.sample)) {
      const chip = shownValue(item.key, item.label, raw || "1");
      if (row.extra.sample) chip.value = chip.value ? `${chip.value} · ${thaiDate(row.extra.sample)}` : thaiDate(row.extra.sample);
      list.push(chip);
      continue;
    }
    if (raw) list.push(shownValue(item.key, item.label, raw));
  }
  if (row.mats.field || row.points.some((point) => point.text || point.date)) {
    list.push({ key: "field", label: "งานทดสอบความแน่นสนาม", value: fieldValue(row) });
  }
  const known = new Set(list.map((chip) => chip.key));
  for (const [key, value] of Object.entries(row.mats)) {
    if (!value || known.has(key) || key === "field" || key === "cyl") continue;
    const label = EXTRA_MATERIALS[key];
    if (label) list.push(shownValue(key, label, value));
  }
  return list;
}

function shownValue(key: string, label: string, value: string) {
  if (key === "sandC" && value === "1") return { key, label: "ทราย", value: "" };
  if ((key === "crush" || key === "lat" || key === "soil") && value === "1") return { key, label, value: "" };
  if (key === "rock" && (value === "1" || value === "2")) return { key, label, value: "" };
  if ((key === "a1" || key === "a2" || key === "a34" || key === "a38" || value === "1") && value === "1") return { key, label, value: "" };
  return { key, label, value };
}

function fieldValue(row: WorkRow) {
  const points = row.points.filter((point) => point.text || point.date);
  if (points.length) {
    return points
      .map((point) =>
        [point.text.replace(/^ดิน(?:\s*·\s*|\s+|$)/, "").replace(/\d{4}-\d{2}-\d{2}/g, (iso) => thaiDate(iso)).trim(), point.date ? thaiDate(point.date) : ""]
          .filter(Boolean)
          .join(" "),
      )
      .filter(Boolean)
      .join(" | ");
  }
  const raw = row.mats.field ?? "";
  if (!raw || raw === "1" || raw === "ส่งรายงานได้" || raw === "งานอนุมัติแล้ว") return "";
  return raw.replace(/^ดิน(?:\s*·\s*|\s+|$)/, "").replace(/\d{4}-\d{2}-\d{2}/g, (iso) => thaiDate(iso)).trim();
}

export function sampleCount(row: WorkRow) {
  let total = 0;
  for (const chip of chips(row)) {
    if (chip.key === "cyl") {
      total += 1;
      continue;
    }
    if (/^\d+$/.test(chip.value) && Number(chip.value) > 0 && Number(chip.value) <= 40) total += Number(chip.value);
    else total += 1;
  }
  return total || 0;
}

export function problems(row: WorkRow, peers: WorkRow[] = []) {
  const found: string[] = [];
  const mark = row.place === "field" ? "Field" : "Lab";
  if (!row.lab) found.push(`ไม่มีเลขที่ ${mark}`);
  else if (!/^\d+$/.test(row.lab)) found.push(`เลขที่ ${mark} ไม่ใช่ตัวเลข`);
  if (!/^\d{2}$/.test(row.yy)) found.push(`พ.ศ. ของเลขที่ ${mark} ต้องเป็นสองหลัก`);
  else if (row.recv) {
    const fromDate = yearPair(row.recv);
    if (fromDate && row.yy !== fromDate) found.push(`พ.ศ. ของเลขที่ ${mark} ไม่ตรงวันรับเอกสาร`);
  }
  if (row.lab && /^\d{2}$/.test(row.yy) && peers.some((other) => other.id !== row.id && other.place === row.place && other.lab === row.lab && other.yy === row.yy)) {
    found.push(`เลขที่ ${mark} ${row.lab}/${row.yy} ซ้ำ`);
  }
  if (!row.recv) found.push("ไม่มีวันรับเอกสาร");
  else if (row.recv > todayIso()) found.push("วันรับเอกสารเป็นวันหน้า");
  if (approvalOf(row.approved) === "approved" && row.recv && row.approved.slice(0, 10) < row.recv) {
    found.push("วันอนุมัติก่อนวันรับเอกสาร");
  }
  if (!row.doc) found.push("ไม่มีประเภทเอกสาร");
  if (!row.proj) found.push("ไม่มีหน่วยงาน");
  if (!row.job) found.push("ไม่มีชื่องาน");
  if (!row.loc) found.push("ไม่มีที่ตั้ง");
  if (!Object.keys(row.mats).length && !row.cylN && !row.points.length) found.push("ไม่มีวัสดุ");
  if ((row.mats.cyl || row.cylN) && !row.cylDate) found.push("แท่งคอนกรีตไม่มีวันเก็บตัวอย่าง");
  if ((row.mats.cyl || row.cylDate) && !(Number(row.cylN) > 0)) found.push("จำนวนแท่งไม่ถูกต้อง");
  if (row.cylDate && row.recv && row.cylDate > row.recv) found.push("วันเก็บแท่งอยู่หลังวันรับเอกสาร");
  if (row.extra.sample && approvalOf(row.approved) === "approved") {
    const approved = row.approved.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(approved) && row.extra.sample > approved) found.push("วันเก็บตัวอย่างอยู่หลังวันอนุมัติ");
  }
  if (row.place === "field") {
    row.points.forEach((point, index) => {
      if (!point.date || !row.recv) return;
      const n = (index + 1).toLocaleString("th-TH");
      if (point.date < row.recv) found.push(`จุดที่ ${n} วันทดสอบอยู่ก่อนวันรับเอกสาร`);
      const kind = approvalOf(row.approved);
      if (kind === "approved") {
        const approved = row.approved.slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(approved) && point.date > approved) found.push(`จุดที่ ${n} วันทดสอบอยู่หลังวันอนุมัติ`);
      } else if (kind !== "cancelled") found.push(`จุดที่ ${n} ยังไม่มีวันอนุมัติ`);
    });
  }
  return found;
}

export function nextSerial(rows: WorkRow[], place: "lab" | "field", yy = yearPair(todayIso())) {
  let max = 0;
  for (const row of rows) {
    if (row.place !== place || row.yy !== yy) continue;
    const n = Number(row.lab);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return { n: max + 1, yy };
}

export function nextLab(rows: WorkRow[]) {
  return nextSerial(rows, "lab");
}
