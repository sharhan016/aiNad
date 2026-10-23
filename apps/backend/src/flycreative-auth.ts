import { parseAlhindExtensionResults, normalizeAlhindOtp } from "./alhind-extension";
import { normalizeSpokenOtp } from "./spoken-otp";
import { readCaptcha } from "./captcha-ocr";
import { z } from "zod";
import net, { type Socket } from "node:net";
import { mkdir, stat, chmod, unlink } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { TaskEnvelope } from "@ainad/contracts";
import { FlightSearchTaskSchema, OpenPortalTaskSchema, FlightResultSchema } from "@ainad/contracts";
import { SafeError, normalizeFlightOffers } from "@ainad/core";
import type { BrowserRunCallbacks } from "./browser-runner";

export const bridgeDirectory = () => path.join("/tmp", `ainad-flycreative-${process.getuid?.() ?? "user"}`);
export const bridgeSocket = () => path.join(bridgeDirectory(), "bridge.sock");
const messages = {
  session_expired: "FlyCreative signed you out because the session expired. Start the task again to sign in and continue the search.",
  otp_cancel_failed: "OTP Cancel did not dismiss the popup. No OTP verification was submitted; review Chrome.",
  otp_cancelled_test: "OTP test code filled and Cancel verified: the OTP popup is no longer visible. OTP Submit was not clicked.",
  waiting_otp: "FlyCreative requires a four-character OTP. Enter the code in aiNad or directly in Chrome. No code is stored or logged.",
  otp_filled: "OTP filled in FlyCreative. It has not been submitted.",
  otp_submitted: "OTP submitted once. Waiting for verified FlyCreative authentication.",
  captcha_filled_test: "CAPTCHA OCR test filled the field. Login submission is disabled; recognition is not validated by FlyCreative.",
  captcha_ocr_failed: "CAPTCHA OCR test could not read or fill this image. No login was submitted.",
  waiting_captcha: "Complete FlyCreative's CAPTCHA in ordinary Chrome, then choose Resume in aiNad.",
  waiting_verification: "Complete FlyCreative's manual verification in ordinary Chrome. aiNad is watching for sign-in confirmation.",
  submitted: "FlyCreative login submitted. Waiting for a verified signed-in state.",
  authenticated: "FlyCreative authentication confirmed in ordinary Chrome. No flight search was executed.",
  unknown: "FlyCreative authentication is unverified. Review the Chrome tab; no login fields or positive signed-in marker were found.",
  error: "FlyCreative authentication failed or the page changed. Review Chrome and start a new task; no automatic retry was attempted.",
} as const;
export type AuthStatus = keyof typeof messages | "login_required";

/** Same-user Unix socket, accessible only through the allowlisted native host.
 * No HTTP listener, browser storage, or credential logging. One active task per portal over a shared connection. */
export class FlyCreativeAuthRunner {
  private readonly children = new Set<FlyCreativeAuthRunner>();
  fork() {
    const child = new FlyCreativeAuthRunner(this.environment, this.diagnostic, this);
    this.children.add(child); return child;
  }
  private server?: net.Server;
  private peer?: Socket;
  private starting?: Promise<void>;
  private current?: { id: string; taskId: string; task: TaskEnvelope; searchStarted?: boolean; otpSubmitted?: boolean; cancelAfterOtp?: boolean; callbacks: BrowserRunCallbacks; credentialsSent: boolean; ocrStarted?: boolean; timer: NodeJS.Timeout };
  private lastStatus?: AuthStatus;
  constructor(private readonly environment: NodeJS.ProcessEnv = process.env,
    private readonly diagnostic: (status: string) => void = status => process.stderr.write(JSON.stringify({ name: "flycreative_auth", status }) + "\n"), private readonly parent?: FlyCreativeAuthRunner) {}

  async listen(): Promise<void> {
    if (this.parent) return this.parent.listen();
    if (this.starting) return this.starting;
    this.starting = this.open();
    return this.starting;
  }
  private async open() {
    await mkdir(bridgeDirectory(), { recursive: true, mode: 0o700 });
    const info = await stat(bridgeDirectory());
    if (info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) throw new Error("Unsafe bridge directory");
    // Never remove a socket belonging to a live aiNad process.
    await new Promise<void>((resolve, reject) => {
      const probe = net.connect(bridgeSocket());
      probe.once("connect", () => { probe.destroy(); reject(new Error("FlyCreative bridge already running")); });
      probe.once("error", error => {
        if (["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")) resolve(); else reject(error);
      });
    });
    await unlink(bridgeSocket()).catch(error => { if (error.code !== "ENOENT") throw error; });
    this.server = net.createServer(peer => {
      peer.setEncoding("utf8");
      let accepted = false;
      const handshakeTimeout = setTimeout(() => { if (!accepted) peer.destroy(); }, 5000);
      let buffer = "";
      peer.on("data", chunk => {
        buffer += chunk;
        if (buffer.length > 200000) { peer.destroy(); return; }
        let split;
        while ((split = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, split); buffer = buffer.slice(split + 1);
          try {
            const message = JSON.parse(line);
            if (!accepted) {
              if (message.hello !== "ainad-flycreative-v1" || (this.peer && !this.peer.destroyed)) { peer.destroy(); return; }
              accepted = true; clearTimeout(handshakeTimeout); this.peer = peer;
              this.diagnostic("extension_connected");
              if (this.current) this.sendStart(this.current.id);
              for (const child of this.children) if (child.current) child.sendStart(child.current.id);
            } else this.receive(message);
          } catch { peer.destroy(); }
        }
      });
      peer.on("error", () => {});
      peer.on("close", () => {
        clearTimeout(handshakeTimeout);
        if (this.peer !== peer) return;
        this.peer = undefined;
        if (this.current) this.finish(false, "Chrome extension disconnected. Restart the FlyCreative task after reconnecting.");
        for (const child of this.children) child.finish(false, "Chrome extension disconnected. Restart this portal search after reconnecting.");
      });
    });
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(bridgeSocket(), () => resolve());
    });
    await chmod(bridgeSocket(), 0o600);
  }

  start(task: TaskEnvelope, callbacks: BrowserRunCallbacks) {
    this.cancel();
    if (task.status !== "confirmed") throw new SafeError("automation_confirmation", "Confirm the FlyCreative task first.");
    const payload = task.type === "open_portal" ? OpenPortalTaskSchema.safeParse(task.payload) : FlightSearchTaskSchema.safeParse(task.payload);
    if (!payload.success || !["flycreative","alhind"].includes(payload.data.portal?.id ?? "")) throw new SafeError("invalid_task", "Invalid FlyCreative task.");
    const id = randomUUID();
    this.current = { id, task, taskId: task.id, callbacks, credentialsSent: false, timer: setTimeout(() => this.finish(false, "FlyCreative authentication timed out. No further login action will run."), 300_000) };
    callbacks.running([]);
    void this.listen().then(() => {
      if (this.current?.id !== id) return;
      if (this.peer || this.parent?.peer) this.sendStart(id);
      else callbacks.waiting("Connect the aiNad FlyCreative extension in ordinary Chrome. aiNad will start authentication when it connects.", []);
    }).catch(() => { if (this.current?.id === id) this.finish(false, "FlyCreative native bridge unavailable. Another aiNad instance may already own it."); });
  }

  private send(message: unknown) { if (this.parent) this.parent.send(message); else this.peer?.write(JSON.stringify(message) + "\n"); }
  private sendStart(id: string) {
    if ((this.current?.task.payload as {portal?:{id?:string}})?.portal?.id === "alhind") { this.send({command:"alhind_authenticate",id}); return; }
    this.send({ command: "authenticate", id, autoCaptcha: this.environment.AINAD_FLYCREATIVE_AUTO_CAPTCHA === "true", otpAction: this.environment.AINAD_FLYCREATIVE_OTP_ACTION || "fill", visualPauseMs: this.environment.AINAD_FLYCREATIVE_VISUAL_TEST === "1" ? 2500 : 0, loginOtpCancelTest: this.environment.AINAD_FLYCREATIVE_LOGIN_OTP_CANCEL_TEST === "1", otpFillOnly: this.environment.AINAD_FLYCREATIVE_OTP_FILL_ONLY === "1", observeOnly: this.environment.AINAD_FLYCREATIVE_OTP_INSPECT === "1", captchaTestOnly: this.environment.AINAD_FLYCREATIVE_CAPTCHA_TEST === "1", fillCredentials: this.environment.AINAD_FLYCREATIVE_CAPTCHA_TEST_FILL_CREDENTIALS === "1" }); }
  private receive(message: { id?: string; status?: AuthStatus | "captcha_image"; image?: string }) {
    const child = [...this.children].find(c => c.current?.id === message.id);
    if (child) { child.receive(message); return; }
    const run = this.current;
    if (run && message.id === run.id && (run.task.payload as {portal?:{id?:string}})?.portal?.id === "alhind") { this.receiveAlhind(message as unknown as {id:string;status:string;cards?:unknown;sourceUrl?:unknown}); return; }
    const searchMessage = message as typeof message & { results?: unknown; sourceUrl?: unknown };
    if (run && message.id === run.id && run.searchStarted && (message.status as string) === 'search_completed') {
      const parsed = z.array(FlightResultSchema).max(2000).safeParse(searchMessage.results);
      const task = FlightSearchTaskSchema.safeParse(run.task.payload);
      if (!parsed.success || !task.success || typeof searchMessage.sourceUrl !== 'string' || !/^https:\/\/(?:www\.)?flycreative\.in\/wlweb\/Flight\/Search$/i.test(searchMessage.sourceUrl)) { this.finish(false, 'FlyCreative returned invalid flight data.'); return; }
      const observedAt = new Date().toISOString();
      const resultSet = { sourceUrl: searchMessage.sourceUrl, observedAt, results: normalizeFlightOffers(parsed.data, task.data, { portalId: 'flycreative', sourceUrl: searchMessage.sourceUrl, observedAt }) };
      this.cancel(); run.callbacks.completed(['flycreative-authenticated', 'flycreative-search'], resultSet); return;
    }
    if (run && message.id === run.id && (message.status as string) === 'search_failed') { this.finish(false, 'FlyCreative search could not verify the form or finish reading results. Review the route, date and one-adult Economy settings, then start a new task.'); return; }
    if (run && message.id === run.id && (message.status as string) === 'searching') { run.callbacks.running(['flycreative-authenticated']); return; }
    if (run && message.id === run.id && message.status === "captcha_image" && (this.environment.AINAD_FLYCREATIVE_CAPTCHA_TEST === "1" || this.environment.AINAD_FLYCREATIVE_LOGIN_OTP_CANCEL_TEST === "1" || this.environment.AINAD_FLYCREATIVE_AUTO_CAPTCHA === "true")) {
      if (run.ocrStarted || typeof message.image !== "string") return;
      run.ocrStarted = true;
      const image = message.image;
      void readCaptcha(image).then(value => {
        if (this.current === run) this.send({ command: "captcha_result", id: run.id, value, image });
      }).catch(() => { if (this.current === run) run.callbacks.waiting(messages.captcha_ocr_failed, []); });
      return;
    }
    if (message.status === "captcha_image") return;
    if (!run || message.id !== run.id || !message.status || !(message.status === "login_required" || Object.hasOwn(messages, message.status))) return;
    if (this.lastStatus !== message.status) { this.diagnostic(message.status); this.lastStatus = message.status; }
    if (message.status === "login_required") {
      if (this.environment.AINAD_FLYCREATIVE_OTP_INSPECT === "1" || this.environment.AINAD_FLYCREATIVE_OTP_FILL_ONLY === "1") return;
      if (this.environment.AINAD_FLYCREATIVE_CAPTCHA_TEST === "1" && this.environment.AINAD_FLYCREATIVE_CAPTCHA_TEST_FILL_CREDENTIALS !== "1") return;
      if (run.credentialsSent) return;
      const username = this.environment.FLYCREATIVE_PORTAL_USERNAME;
      const password = this.environment.FLYCREATIVE_PORTAL_PASSWORD;
      if (!username || !password) { this.finish(false, "Configure FLYCREATIVE_PORTAL_USERNAME and FLYCREATIVE_PORTAL_PASSWORD in aiNad's backend environment."); return; }
      run.credentialsSent = true;
      this.send({ command: "credentials", id: run.id, username, password });
    } else if (message.status === "waiting_otp" && this.environment.AINAD_FLYCREATIVE_OTP_ACTION === "cancel") {
      run.callbacks.waiting("FlyCreative requires a four-character OTP. Hold Companion and say four digits. Test action: fill the code, then Cancel. OTP Submit is disabled.", []);
    } else if (message.status === "otp_filled" && run.cancelAfterOtp) {
      run.callbacks.waiting("OTP filled. Cancelling the dialog for this configured test; no OTP submission…", []);
      this.send({ command: "cancel_otp", id: run.id });
    } else if (message.status === "otp_cancelled_test" && run.cancelAfterOtp) {
      this.cancel();
      run.callbacks.completed(["flycreative-otp-cancelled"], null);
    } else if (message.status === "authenticated") {
      const task = FlightSearchTaskSchema.safeParse(run.task.payload);
      if (run.task.type === 'flight_search' && task.success) {
        if (run.searchStarted) return;
        run.searchStarted = true;
        run.callbacks.running(['flycreative-authenticated']);
        this.send({ command: 'flight_search', id: run.id, task: { origin: task.data.origin.canonical, destination: task.data.destination.canonical, date: task.data.departureDate, nonstop: ['CCJ','COK','CNN'].includes(task.data.origin.canonical) && task.data.destination.canonical === 'DXB' && this.environment.AINAD_FLYCREATIVE_NONSTOP_ONLY !== 'false' } });
      } else this.finish(true, messages.authenticated);
    } else if ((message.status === "error" || message.status === "otp_cancel_failed" || message.status === "session_expired")) {
      this.finish(false, messages[message.status]);
    } else {
      run.callbacks.waiting(messages[message.status], []);
    }
  }
  private receiveAlhind(message: {id:string;status:string;cards?:unknown;sourceUrl?:unknown}) {
    const run=this.current; if(!run||run.id!==message.id)return;
    const status=message.status;
    if(['login_required','waiting_captcha','waiting_verification','submitted','waiting_otp','otp_filled','otp_submitted','authenticated','unknown','error','session_expired'].includes(status)) this.lastStatus=status as AuthStatus;
    if(status==='login_required') {
      if(run.credentialsSent)return;
      const username=this.environment.ALHIND_PORTAL_USERNAME,password=this.environment.ALHIND_PORTAL_PASSWORD;
      if(!username||!password){run.callbacks.waiting('Sign in to Alhind in ordinary Chrome. aiNad will continue this task after authentication.',[]);return;}
      run.credentialsSent=true;this.send({command:'credentials',id:run.id,username,password});
    } else if(status==='authenticated') {
      if(run.task.type==='open_portal'){this.cancel();run.callbacks.completed(['alhind-authenticated'],null);return;}
      const task=FlightSearchTaskSchema.safeParse(run.task.payload);if(!task.success){this.finish(false,'Invalid Alhind flight task.');return;}
      if(run.searchStarted)return;run.searchStarted=true;run.callbacks.running(['alhind-authenticated']);
      this.send({command:'flight_search',id:run.id,task:{origin:task.data.origin.canonical,destination:task.data.destination.canonical,date:task.data.departureDate}});
    } else if(status==='search_completed'&&run.searchStarted) {
      try {
        const task=FlightSearchTaskSchema.parse(run.task.payload);
        if(typeof message.sourceUrl!=='string')throw new Error('source');
        const url=new URL(message.sourceUrl);if(url.origin!=='https://agents.alhind.com'||!/^\/(?:AirSearch\/SearchResult|SearchResult)(?:\/|$)/i.test(url.pathname))throw new Error('source');
        const observedAt=new Date().toISOString(),sourceUrl=url.origin+url.pathname;
        const results=normalizeFlightOffers(parseAlhindExtensionResults(message.cards),task,{portalId:'alhind',observedAt,sourceUrl});
        this.cancel();run.callbacks.completed(['alhind-authenticated','alhind-search'],{results,sourceUrl,observedAt});
      } catch { this.finish(false,'Alhind returned flight data that could not be verified.'); }
    } else if(status==='searching')run.callbacks.running(['alhind-authenticated']);
    else if(['page_unavailable','page_access_denied','page_read_failed'].includes(status)) this.finish(false, ({page_unavailable:'The Alhind tab closed or navigated away. Open Alhind and start the task again.',page_access_denied:'Chrome blocked the extension from reading Alhind. Check aiNad’s site access for agents.alhind.com.',page_read_failed:'The Alhind extension could not read the page after three checks. This does not mean you are signed out. Start the task again.'} as Record<string,string>)[status]);
    else if(['error','search_failed','session_expired'].includes(status))this.finish(false,status==='session_expired'?'Alhind session expired. Start the task again to sign in.':status==='search_failed'?'Alhind could not complete the flight search. Review the route and date in Chrome, then try again.':'The Alhind extension could not complete this page action. This does not mean you are signed out. Check Chrome, then start the task again.');
    else {
      const prompts:Record<string,string>={waiting_otp:'Alhind requires an OTP. Hold Companion to say the complete code, or enter it in Chrome.',otp_filled:'OTP filled in Alhind; it has not been submitted.',otp_submitted:'OTP submitted once. Waiting for Alhind authentication.',waiting_captcha:'Complete Alhind’s CAPTCHA manually, then Continue.',submitted:'Alhind login submitted. Waiting for authentication.',unknown:'Checking the Alhind page. Waiting for it to finish loading.'};
      if(prompts[status])run.callbacks.waiting(prompts[status],[]);
    }
  }
  canRecordOtp(taskId: string) {
    return this.current?.taskId === taskId && !this.current.otpSubmitted && ["submitted", "waiting_verification", "waiting_otp", "otp_filled"].includes(this.lastStatus ?? "");
  }
  isWaitingForOtp(taskId: string) {
    return this.current?.taskId === taskId && !this.current.otpSubmitted && ["waiting_otp", "otp_filled"].includes(this.lastStatus ?? "");
  }
  provideSpokenOtp(taskId: string, text: string) {
    if ((this.current?.task.payload as {portal?:{id?:string}})?.portal?.id === 'alhind') {
      const code=normalizeAlhindOtp(text);this.provideOtp(taskId,code,this.environment.AINAD_ALHIND_OTP_ACTION!=='fill');return code;
    }
    const action = this.environment.AINAD_FLYCREATIVE_OTP_ACTION || "fill";
    if (!["cancel", "fill", "submit"].includes(action)) throw new SafeError("otp_config", "Invalid OTP action configuration.");
    if (!this.isWaitingForOtp(taskId)) throw new SafeError("otp_not_waiting", "No matching task is waiting for an OTP.");
    const code = normalizeSpokenOtp(text);
    this.current!.cancelAfterOtp = action === "cancel";
    this.provideOtp(taskId, code, action === "submit");
    return code;
  }
  provideOtp(taskId: string, code: string, submit: boolean) {
    const run = this.current;
    if ((run?.task.payload as {portal?:{id?:string}})?.portal?.id === 'alhind') {
      if (!run || run.taskId!==taskId || !['waiting_otp','otp_filled'].includes(this.lastStatus??'') || run.otpSubmitted) throw new SafeError('otp_not_waiting','No matching Alhind task is waiting for an OTP.');
      if(!/^[A-Za-z0-9]{4,10}$/.test(code))throw new SafeError('invalid_otp','Enter the complete Alhind OTP (4–10 characters).');
      if(submit)run.otpSubmitted=true;this.send({command:'provide_otp',id:run.id,code,submit});return;
    }
    if (!run || run.taskId !== taskId || !["waiting_otp", "otp_filled"].includes(this.lastStatus ?? "") || run.otpSubmitted || this.environment.AINAD_FLYCREATIVE_OTP_INSPECT === "1" || this.environment.AINAD_FLYCREATIVE_CAPTCHA_TEST === "1")
      throw new SafeError("otp_not_waiting", "No matching FlyCreative task is waiting for an OTP.");
    if (submit && this.environment.AINAD_FLYCREATIVE_OTP_ACTION === "cancel") throw new SafeError("otp_submit_disabled", "OTP submission is disabled in Cancel test mode.");
    if (submit && this.environment.AINAD_FLYCREATIVE_LOGIN_OTP_CANCEL_TEST === "1") throw new SafeError("otp_submit_disabled", "OTP submission is disabled for this flow.");
    if (submit && this.environment.AINAD_FLYCREATIVE_OTP_FILL_ONLY === "1") throw new SafeError("otp_fill_only", "OTP submission is disabled for this test.");
    if (!/^[A-Za-z0-9]{4}$/.test(code)) throw new SafeError("invalid_otp", "Enter the four-character OTP.");
    if (submit) run.otpSubmitted = true;
    this.send({ command: "provide_otp", id: run.id, code, submit });
  }
  cancelOtpDialog(taskId: string) {
    const run = this.current;
    if (!run || run.taskId !== taskId || this.lastStatus !== "otp_filled" || (this.environment.AINAD_FLYCREATIVE_LOGIN_OTP_CANCEL_TEST !== "1" && this.environment.AINAD_FLYCREATIVE_OTP_ACTION !== "cancel")) throw new SafeError("otp_not_waiting", "No test OTP dialog is ready to cancel.");
    this.send({ command: "cancel_otp", id: run.id });
  }
  resume() { if (this.current && ((this.current.task.payload as {portal?:{id?:string}})?.portal?.id === "alhind" || this.environment.AINAD_FLYCREATIVE_CAPTCHA_TEST !== "1")) this.send({ command: "resume", id: this.current.id }); }
  cancel() {
    for (const child of this.children) child.cancel();
    this.children.clear();
    if (this.current) { clearTimeout(this.current.timer); this.send({ command: "cancel", id: this.current.id }); }
    this.current = undefined; this.lastStatus = undefined;
  }
  private finish(success: boolean, message: string) {
    const run = this.current;
    if (!run) return;
    this.cancel();
    if (success) run.callbacks.completed(["flycreative-authenticated"], null);
    else run.callbacks.failed(message, []);
  }
  async close() {
    this.cancel(); this.peer?.destroy();
    if (this.server?.listening) {
      await new Promise<void>(resolve => this.server!.close(() => resolve()));
      await unlink(bridgeSocket()).catch(() => {});
    }
  }
}
