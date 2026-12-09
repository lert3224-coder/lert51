export const PERMISSIONS = [
  { code: "record.create", label: "บันทึกใหม่", kind: "action" },
  { code: "record.edit", label: "แก้ไขรายการ", kind: "action" },
  { code: "record.delete", label: "ลบรายการ", kind: "action" },
  { code: "registry.lab", label: "ทะเบียนในห้อง", kind: "menu" },
  { code: "registry.field", label: "ทะเบียนในสนาม", kind: "menu" },
  { code: "check.view", label: "ตรวจสอบข้อมูล", kind: "menu" },
  { code: "docs.manage", label: "จัดการเอกสาร", kind: "action" },
  { code: "docs.view", label: "ทะเบียนเอกสาร", kind: "menu" },
  { code: "stats.view", label: "รายงานสถิติ", kind: "menu" },
  { code: "summary.view", label: "สรุปงาน", kind: "menu" },
  { code: "rights.manage", label: "จัดการสิทธิ์", kind: "action" },
] as const;

export type PermissionCode = (typeof PERMISSIONS)[number]["code"];
export type OverrideEffect = "grant" | "revoke";

const ALL = PERMISSIONS.map((item) => item.code);

export const ROLES = [
  { id: "admin", label: "ผู้ดูแลระบบ", grants: ALL },
  {
    id: "chief",
    label: "หัวหน้าฝ่าย",
    grants: ALL.filter((code) => code !== "record.delete" && code !== "rights.manage"),
  },
  {
    id: "tester",
    label: "ผู้ทดสอบ",
    grants: ["record.create", "record.edit", "registry.lab", "registry.field"] as PermissionCode[],
  },
  {
    id: "clerk",
    label: "ผู้บันทึก",
    grants: ["record.create", "registry.lab", "registry.field"] as PermissionCode[],
  },
  {
    id: "auditor",
    label: "ผู้ตรวจสอบ",
    grants: ["registry.lab", "registry.field", "check.view", "docs.view", "stats.view", "summary.view"],
  },
];

export type RoleId = (typeof ROLES)[number]["id"];

export type UserAccount = {
  id: string;
  name: string;
  email: string;
  pinSalt: string;
  pinHash: string;
  active: boolean;
  roleId: RoleId;
  overrides: Partial<Record<PermissionCode, OverrideEffect>>;
};

export type SampleRecord = {
  id: string;
  lab: string;
  job: string;
  place: "lab" | "field";
  testerId: string;
};

export type DocFile = {
  id: string;
  name: string;
  ref: string;
};

export type Lockout = { n: number; until: number };

export type RightsDB = {
  users: UserAccount[];
  samples: SampleRecord[];
  files: DocFile[];
  lockouts: Record<string, Lockout>;
};

export type CheckRow = {
  code: PermissionCode;
  label: string;
  kind: "menu" | "action";
  fromRole: boolean;
  override: OverrideEffect | null;
  decision: "allow" | "deny";
  because: string;
};

export type CheckResult = {
  action: string;
  at: number;
  userName: string;
  roleLabel: string;
  allowed: boolean;
  rows: CheckRow[];
};

export const MENUS: { id: string; label: string; requires: PermissionCode[] }[] = [
  { id: "fill", label: "บันทึกข้อมูล", requires: ["record.create"] },
  { id: "lab", label: "ทะเบียนทดสอบในห้อง", requires: ["registry.lab"] },
  { id: "field", label: "ทะเบียนทดสอบในสนาม", requires: ["registry.field"] },
  { id: "check", label: "ตรวจสอบข้อมูล", requires: ["check.view"] },
  { id: "edms", label: "ทะเบียนเอกสาร", requires: ["docs.view"] },
  { id: "stats", label: "รายงานสถิติ", requires: ["stats.view"] },
  { id: "summary", label: "สรุปงาน", requires: ["summary.view"] },
  { id: "rights", label: "สิทธิ์ผู้ใช้งาน", requires: ["rights.manage"] },
];

const FAIL_LIMIT = 5;
const LOCK_MS = 5 * 60 * 1000;

export function roleById(id: string) {
  return ROLES.find((role) => role.id === id);
}

export function permissionByCode(code: PermissionCode) {
  return PERMISSIONS.find((item) => item.code === code)!;
}

export function decide(user: UserAccount, code: PermissionCode): CheckRow {
  const perm = permissionByCode(code);
  const role = roleById(user.roleId);
  const fromRole = ((role?.grants ?? []) as readonly PermissionCode[]).includes(code);
  const override = user.overrides[code] ?? null;
  let allowed = false;
  let because = "";
  if (!user.active) {
    because = "บัญชีนี้ถูกระงับ จึงไม่ใช้ทั้งบทบาทและการทับ";
  } else if (!role) {
    because = "ยังไม่ได้กำหนดบทบาท";
  } else if (override === "revoke") {
    because = fromRole
      ? `บทบาท${role.label} ให้สิทธิ์นี้ แต่ถูกตัดออก`
      : `บทบาท${role.label} ไม่ได้ให้สิทธิ์นี้ และถูกตัดออกซ้ำ`;
  } else if (override === "grant") {
    allowed = true;
    because = fromRole
      ? `บทบาท${role.label} ให้สิทธิ์นี้อยู่แล้ว และมีการให้เพิ่ม`
      : `บทบาท${role.label} ไม่ได้ให้ แต่มีการให้เพิ่ม`;
  } else if (fromRole) {
    allowed = true;
    because = `บทบาท${role.label} ให้สิทธิ์นี้ และไม่มีการตัดออก`;
  } else {
    because = `บทบาท${role.label} ไม่ได้ให้สิทธิ์นี้ และไม่มีการให้เพิ่ม`;
  }
  return {
    code,
    label: perm.label,
    kind: perm.kind,
    fromRole,
    override,
    decision: allowed ? "allow" : "deny",
    because,
  };
}

export function inspect(user: UserAccount, codes: PermissionCode[], action: string, at = Date.now()): CheckResult {
  const rows = codes.map((code) => decide(user, code));
  return {
    action,
    at,
    userName: user.name,
    roleLabel: roleById(user.roleId)?.label ?? "ไม่ทราบบทบาท",
    allowed: rows.length > 0 && rows.every((row) => row.decision === "allow"),
    rows,
  };
}

export function allows(user: UserAccount, codes: PermissionCode[]) {
  return inspect(user, codes, "").allowed;
}

export function isManager(user: UserAccount) {
  return allows(user, ["rights.manage"]);
}

export function managerCount(users: UserAccount[]) {
  return users.filter((user) => user.active && isManager(user)).length;
}

export function seedDB(): RightsDB {
  const people: { id: string; name: string; roleId: RoleId }[] = [
    { id: "u-boon", name: "นายบุญเลิศ สุขแสวง", roleId: "admin" },
    { id: "u-ek", name: "นายเอกชัย ประทุมวี", roleId: "tester" },
    { id: "u-tat", name: "นายธรรศา จินะสะทุ่ง", roleId: "tester" },
    { id: "u-sut", name: "นายสุทธิชัย รุ่งเรืองศิลป์", roleId: "tester" },
  ];
  return {
    users: people.map((person) => ({
      ...person,
      email: "",
      pinSalt: "",
      pinHash: "",
      active: true,
      overrides: {},
    })),
    samples: [
      { id: "s1", lab: "69/0142", job: "ถนนเข้าโครงการส่งน้ำ", place: "lab", testerId: "u-ek" },
      { id: "s2", lab: "69/0148", job: "คันคลองสาย 2", place: "field", testerId: "u-tat" },
    ],
    files: [{ id: "f1", name: "สัญญาจ้างทดสอบความแน่น.pdf", ref: "สัญญา 12/2569" }],
    lockouts: {},
  };
}

export function lockMinutesLeft(lock: Lockout | undefined, now = Date.now()) {
  if (!lock || lock.until <= now) return 0;
  return Math.ceil((lock.until - now) / 60000);
}

export function noteFailure(lock: Lockout | undefined, now = Date.now()): Lockout {
  const expired = !!lock && lock.until > 0 && lock.until <= now;
  const base = !lock || expired ? 0 : lock.n;
  const n = base + 1;
  if (n >= FAIL_LIMIT) return { n: 0, until: now + LOCK_MS };
  return { n, until: 0 };
}

export function clearLock(): Lockout {
  return { n: 0, until: 0 };
}
