import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { FOLDER_CHANNEL, keepFolder } from "@/lib/work/store";

export const Route = createFileRoute("/pick-folder")({
  component: PickFolder,
});

function PickFolder() {
  const [note, setNote] = useState("กดปุ่มด้านล่าง แล้วเลือกโฟลเดอร์ในหน้าต่างของเบราว์เซอร์");
  const [failed, setFailed] = useState(false);
  async function allow() {
    const pick = (window as Window & { showDirectoryPicker?: (options: { mode: "readwrite" }) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
    if (!pick) {
      setFailed(true);
      setNote("เบราว์เซอร์นี้ให้เลือกโฟลเดอร์ค้างไว้ไม่ได้ ใช้ Chrome หรือ Edge บนคอมพิวเตอร์");
      return;
    }
    try {
      const handle = await pick({ mode: "readwrite" });
      const saved = await keepFolder(handle as unknown as Parameters<typeof keepFolder>[0]);
      if (!saved) {
        setFailed(true);
        setNote("เลือกโฟลเดอร์แล้ว แต่จำไว้ไม่ได้ ลองอีกครั้ง");
        return;
      }
      const payload = { type: FOLDER_CHANNEL, ok: true, name: handle.name };
      try {
        const channel = new BroadcastChannel(FOLDER_CHANNEL);
        channel.postMessage(payload);
        channel.close();
      } catch {
        /* แท็บเดิมจะอ่านโฟลเดอร์จากเครื่องนี้อยู่แล้ว */
      }
      const opener = window.opener as Window | null;
      if (opener) {
        try {
          opener.postMessage({ ...payload, handle }, window.location.origin);
        } catch {
          /* หน้าต่างเดิมถูกแยกออกแล้ว */
        }
      }
      setFailed(false);
      setNote(`อนุญาตโฟลเดอร์ ${handle.name} แล้ว กลับไปที่แอปได้`);
      window.setTimeout(() => window.close(), 700);
    } catch (error) {
      const cancel = error instanceof DOMException && error.name === "AbortError";
      setFailed(!cancel);
      setNote(cancel ? "ยังไม่ได้เลือกโฟลเดอร์ กดปุ่มแล้วเลือกอีกครั้ง" : "หน้านี้ยังเปิดหน้าต่างเลือกโฟลเดอร์ไม่ได้ เปิดแท็บใหม่ด้านล่าง แล้วกดอนุญาตอีกครั้ง");
    }
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 bg-bg px-6 text-ink">
      <p className="text-xs font-semibold text-primary">สิทธิ์เบราว์เซอร์</p>
      <h1 className="text-xl font-semibold">ขอสิทธิ์โฟลเดอร์</h1>
      <p className={`text-sm ${failed ? "font-semibold text-danger" : "text-muted"}`}>{note}</p>
      <button type="button" onClick={() => void allow()} className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg">
        อนุญาตและเลือกโฟลเดอร์
      </button>
      {failed ? (
        <button
          type="button"
          onClick={() => window.open(window.location.href, "_blank", "noopener")}
          className="min-h-11 text-left text-sm font-semibold text-primary"
        >
          เปิดแท็บใหม่ แล้วกดอนุญาตอีกครั้ง
        </button>
      ) : null}
    </main>
  );
}
