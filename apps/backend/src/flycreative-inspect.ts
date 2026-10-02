import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { PortalRegistry, SafeError } from "@ainad/core";

try {
  process.loadEnvFile(path.join(process.cwd(), ".env"));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

function defaultBrowserProfile() {
  if (process.platform === "darwin")
    return path.join(
      homedir(),
      "Library",
      "Application Support",
      "org.ainad.desktop",
      "browser-profile",
    );
  if (process.platform === "win32")
    return path.join(
      process.env.APPDATA ?? path.join(homedir(), "AppData", "Roaming"),
      "org.ainad.desktop",
      "browser-profile",
    );
  return path.join(
    process.env.XDG_DATA_HOME ?? path.join(homedir(), ".local", "share"),
    "org.ainad.desktop",
    "browser-profile",
  );
}

function chromeExecutable() {
  const configured = process.env.AINAD_CHROME_EXECUTABLE?.trim();
  const candidates = configured
    ? [configured]
    : process.platform === "darwin"
      ? [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          path.join(
            homedir(),
            "Applications",
            "Google Chrome.app",
            "Contents",
            "MacOS",
            "Google Chrome",
          ),
        ]
      : process.platform === "win32"
        ? [
            path.join(
              process.env.PROGRAMFILES ?? "C:\\Program Files",
              "Google",
              "Chrome",
              "Application",
              "chrome.exe",
            ),
            path.join(
              process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)",
              "Google",
              "Chrome",
              "Application",
              "chrome.exe",
            ),
            path.join(
              process.env.LOCALAPPDATA ?? "",
              "Google",
              "Chrome",
              "Application",
              "chrome.exe",
            ),
          ]
        : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"];
  const executable = candidates.find((candidate) => existsSync(candidate));
  if (!executable)
    throw new SafeError(
      "chrome_missing",
      "Google Chrome was not found. Set AINAD_CHROME_EXECUTABLE to its executable path.",
    );
  return executable;
}

function option(name: string, fallback: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1]
    ? process.argv[index + 1]
    : fallback;
}

function validateIata(value: string, name: string) {
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized))
    throw new SafeError(
      "invalid_argument",
      `${name} must be a 3-letter IATA code.`,
    );
  return normalized;
}

function validateDate(value: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new SafeError("invalid_argument", "Date must use YYYY-MM-DD.");
  return value;
}

try {
  const targetSearch = {
    origin: validateIata(option("--origin", "CCJ"), "Origin"),
    destination: validateIata(option("--destination", "DXB"), "Destination"),
    departureDate: validateDate(option("--date", "2026-10-01")),
  };
  const portal = new PortalRegistry(process.env).get("flycreative");
  const profileDir =
    process.env.AINAD_BROWSER_PROFILE_DIR?.trim() || defaultBrowserProfile();
  const child = spawn(
    chromeExecutable(),
    [
      `--user-data-dir=${path.resolve(profileDir)}`,
      "--new-window",
      portal.url.href,
    ],
    { detached: true, stdio: "ignore" },
  );
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  child.unref();
  process.stdout.write(
    [
      "FlyCreative opened in ordinary Chrome without a DevTools connection.",
      `Inspection target: ${targetSearch.origin} -> ${targetSearch.destination} on ${targetSearch.departureDate}`,
      "Use the portal normally and record the landing, dashboard, search and results screens for adapter design.",
      "",
    ].join("\n"),
  );
} catch (error) {
  const message =
    error instanceof Error ? error.message : "FlyCreative inspection failed.";
  process.stderr.write(
    `${message}\nClose aiNad and any Chrome window using its dedicated profile, then retry.\n`,
  );
  process.exitCode = 1;
}
