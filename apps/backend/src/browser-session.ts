import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import { SafeError } from "@ainad/core";

type LaunchPersistent = (
  userDataDir: string,
  options: NonNullable<Parameters<typeof chromium.launchPersistentContext>[1]>,
) => Promise<BrowserContext>;

/** Owns one visible, persistent aiNad browser profile for the backend lifetime. */
export class BrowserSession {
  private context: BrowserContext | null = null;
  private opening: Promise<BrowserContext> | null = null;
  private activePage: Page | null = null;

  constructor(
    private readonly profileDir: string | undefined,
    private readonly launch: LaunchPersistent = (dir, options) =>
      chromium.launchPersistentContext(dir, options),
    private readonly headless = false,
  ) {}

  async page(): Promise<Page> {
    const context = await this.getContext();
    if (this.activePage && !this.activePage.isClosed()) return this.activePage;
    const pages = context.pages().filter((page) => !page.isClosed());
    this.activePage = pages.at(-1) ?? (await context.newPage());
    return this.activePage;
  }

  private async getContext(): Promise<BrowserContext> {
    if (this.context) return this.context;
    if (this.opening) return this.opening;
    if (!this.profileDir?.trim())
      throw new SafeError(
        "browser_profile",
        "Browser storage is unavailable. Restart the aiNad desktop app.",
      );
    this.opening = (async () => {
      await mkdir(path.resolve(this.profileDir!), { recursive: true });
      try {
        const context = await this.launch(path.resolve(this.profileDir!), {
          headless: this.headless,
          channel: "chrome",
          viewport: null,
        });
        this.context = context;
        context.on("page", (page) => {
          this.activePage = page;
        });
        context.once("close", () => {
          if (this.context === context) {
            this.context = null;
            this.activePage = null;
          }
        });
        return context;
      } catch {
        throw new SafeError(
          "browser_start",
          "Could not open aiNad’s browser. Install Google Chrome and retry.",
        );
      }
    })();
    try {
      return await this.opening;
    } finally {
      this.opening = null;
    }
  }

  async close(): Promise<void> {
    const context = this.context ?? (await this.opening?.catch(() => null));
    this.context = null;
    this.activePage = null;
    this.opening = null;
    await context?.close().catch(() => {});
  }
}
