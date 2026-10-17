import { spawn } from "node:child_process";
/** Bounded local OCR. No image files, remote services, or diagnostic payloads. */
export function readCaptcha(image: string): Promise<string> {
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > 180000) return Promise.reject(new Error("Invalid image"));
  return new Promise((resolve, reject) => {
    const child = spawn("/opt/homebrew/bin/tesseract", ["stdin", "stdout", "--psm", "7", "-l", "eng", "-c", "tessedit_char_whitelist=ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"], { stdio: ["pipe", "pipe", "pipe"] });
    let text = "", settled = false;
    const done = (error?: Error) => {
      if (settled) return; settled = true; clearTimeout(timer);
      const value = text.replace(/\s/g, "");
      if (error || !/^[A-Z0-9]{4,8}$/.test(value)) reject(new Error("OCR unavailable or uncertain")); else resolve(value);
    };
    const timer = setTimeout(() => { child.kill(); done(new Error("OCR timeout")); }, 5000);
    child.stdout.on("data", chunk => { text += chunk; if (text.length > 1024) { child.kill(); done(new Error("Oversize output")); } });
    child.stderr.resume(); child.on("error", () => done(new Error("OCR unavailable")));
    child.on("close", code => done(code === 0 ? undefined : new Error("OCR failed")));
    child.stdin.on("error", () => done(new Error("OCR input failed")));
    child.stdin.end(Buffer.from(image.slice(image.indexOf(",") + 1), "base64"));
  });
}
