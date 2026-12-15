// Saving and copying a drawn printout. Inside NovaDesk the frame can't
// download or write the clipboard itself, so it asks NovaDesk (image.save puts
// it in Downloads, image.copy on the clipboard); opened on its own, the
// browser does it.
import type { Words } from "@/lib/i18n";

export function blobOf(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("no PNG"))), "image/png"));
}

export function download(blob: Blob, file: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = file;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

// Saves `name`.png; answers what to tell the reader.
export async function savePng(c: HTMLCanvasElement, name: string, w: Words): Promise<string> {
  const png = await blobOf(c);
  try {
    if (window.novadesk?.inFrame && window.novadesk.image) {
      const r = await window.novadesk.image.save(png, name);
      return r?.path ? `${w.savedTo}: ${r.path}` : w.savedTo;
    }
  } catch {
    // an older NovaDesk: fall back to the browser
  }
  download(png, `${name}.png`);
  return w.savedTo;
}

export async function copyPng(c: HTMLCanvasElement, w: Words): Promise<string> {
  const png = await blobOf(c);
  try {
    if (window.novadesk?.inFrame && window.novadesk.image) {
      await window.novadesk.image.copy(png);
      return w.copied;
    }
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    return w.copied;
  } catch (e) {
    return `${w.failed}: ${(e as Error).message}`;
  }
}
