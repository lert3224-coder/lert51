export type RestoreVerdict = { ok: boolean; count: number; issue: string };

function readable(row: { id?: unknown; place?: unknown; lab?: unknown } | null) {
  return Boolean(row && typeof row.id === "string" && row.id && (row.place === "lab" || row.place === "field") && typeof row.lab === "string");
}

export function judgeRestore(
  backup: { id?: unknown; place?: unknown; lab?: unknown }[] | null,
  written: { id?: unknown; place?: unknown; lab?: unknown }[] | null,
  live: unknown,
  liveAfter: unknown,
  infoCount: number | null,
): RestoreVerdict {
  if (!backup?.length) return { ok: false, count: 0, issue: "ไม่มีสำเนาให้อ่าน" };
  if (infoCount !== null && backup.length !== infoCount) return { ok: false, count: backup.length, issue: "จำนวนในสำเนาไม่ตรงกับที่บันทึกไว้" };
  if (backup.some((row) => !readable(row))) return { ok: false, count: backup.length, issue: "สำเนามีรายการที่อ่านไม่ได้" };
  if (JSON.stringify(written) !== JSON.stringify(backup)) return { ok: false, count: backup.length, issue: "กู้แล้วข้อมูลไม่ตรงสำเนา" };
  if (JSON.stringify(liveAfter) !== JSON.stringify(live)) return { ok: false, count: backup.length, issue: "ข้อมูลจริงถูกเปลี่ยนระหว่างทดสอบ" };
  return { ok: true, count: backup.length, issue: "" };
}
