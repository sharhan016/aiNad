import type { TaskEnvelope } from "@ainad/contracts";
import { BrowserTaskRunner, type BrowserRunCallbacks } from "./browser-runner";
import { SafeError } from "@ainad/core";
import { FlyCreativeAuthRunner } from "./flycreative-auth";

/** FlyCreative authentication is isolated from the Alhind Playwright runner. */
export class PortalTaskRunner {
  private active?: BrowserTaskRunner | FlyCreativeAuthRunner;
  constructor(private readonly browser: BrowserTaskRunner, private readonly flycreative = new FlyCreativeAuthRunner()) {}
  start(task: TaskEnvelope, callbacks: BrowserRunCallbacks) {
    this.cancel();
    const portal = (task.payload as { portal?: { id?: string } }).portal?.id;
    this.active = portal === "flycreative" ? this.flycreative : this.browser;
    this.active.start(task, callbacks);
  }
  canRecordOtp(taskId: string) { return this.active === this.flycreative && this.flycreative.canRecordOtp(taskId); }
  isWaitingForOtp(taskId: string) { return this.active === this.flycreative && this.flycreative.isWaitingForOtp(taskId); }
  provideSpokenOtp(taskId: string, text: string) {
    if (this.active !== this.flycreative) throw new SafeError("otp_not_waiting", "No active FlyCreative OTP task.");
    this.flycreative.provideSpokenOtp(taskId, text);
  }
  provideOtp(taskId: string, code: string, submit: boolean) {
    if (this.active !== this.flycreative) throw new SafeError("otp_not_waiting", "No active FlyCreative OTP task.");
    this.flycreative.provideOtp(taskId, code, submit);
  }
  cancelOtpDialog(taskId: string) {
    if (this.active !== this.flycreative) throw new SafeError("otp_not_waiting", "No active FlyCreative OTP task.");
    this.flycreative.cancelOtpDialog(taskId);
  }
  resume() { this.active?.resume(); }
  cancel() { this.active?.cancel(); this.active = undefined; }
  async close() { this.cancel(); await this.flycreative.close(); await this.browser.close(); }
}
