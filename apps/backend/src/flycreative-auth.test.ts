import { describe, expect, it, vi } from "vitest";
import { FlyCreativeAuthRunner } from "./flycreative-auth";
import type { TaskEnvelope } from "@ainad/contracts";

const task = { id: "task", revision: 1, status: "confirmed", type: "open_portal", payload: { type: "open_portal", portal: { id: "flycreative", spoken: "FlyCreative" } } } as TaskEnvelope;
const callbacks = () => ({ running: vi.fn(), waiting: vi.fn(), completed: vi.fn(), failed: vi.fn() });
function fixture(environment: NodeJS.ProcessEnv = { FLYCREATIVE_PORTAL_USERNAME: "test-user", FLYCREATIVE_PORTAL_PASSWORD: "test-secret" }, requestedTask = task) {
  const diagnostics: string[] = [];
  const runner = new FlyCreativeAuthRunner(environment, status => diagnostics.push(status));
  vi.spyOn(runner, "listen").mockResolvedValue();
  const internals = runner as unknown as { current?: { id: string }; peer: { write: ReturnType<typeof vi.fn> }; receive(message: unknown): void };
  internals.peer = { write: vi.fn() };
  const cb = callbacks(); runner.start(requestedTask, cb);
  return { runner, internals, cb, diagnostics };
}
describe("FlyCreative credential boundary", () => {
  it("ignores stale requests and sends credentials only once for the active login", () => {
    const f = fixture();
    f.internals.receive({ id: "stale", status: "login_required" });
    expect(f.internals.peer.write).not.toHaveBeenCalled();
    f.internals.receive({ id: f.internals.current!.id, status: "login_required" });
    f.internals.receive({ id: f.internals.current!.id, status: "login_required" });
    expect(f.internals.peer.write).toHaveBeenCalledTimes(1);
    expect(f.internals.peer.write.mock.calls[0][0]).toContain('"command":"credentials"');
    expect(JSON.stringify(f.cb.running.mock.calls) + JSON.stringify(f.diagnostics)).not.toContain("test-secret");
    f.runner.cancel();
  });
  it("reports CAPTCHA as waiting, and reports authentication only on explicit positive status", () => {
    const f = fixture(); const id = f.internals.current!.id;
    f.internals.receive({ id, status: "waiting_captcha" });
    expect(f.cb.waiting.mock.calls[0][0]).toContain("CAPTCHA");
    expect(f.cb.completed).not.toHaveBeenCalled();
    f.internals.receive({ id, status: "authenticated" });
    expect(f.cb.completed).toHaveBeenCalledWith(["flycreative-authenticated"], null);
    expect(f.internals.current).toBeUndefined();
  });
  it("fails safely when credentials are missing, and ignores messages after cancel", () => {
    const f = fixture({ FLYCREATIVE_PORTAL_USERNAME: "", FLYCREATIVE_PORTAL_PASSWORD: "" });
    const id = f.internals.current!.id;
    f.internals.receive({ id, status: "login_required" });
    expect(f.cb.failed).toHaveBeenCalledOnce();
    expect(f.internals.peer.write.mock.calls.some(([line]) => line.includes('"command":"credentials"'))).toBe(false);
    f.internals.receive({ id, status: "authenticated" });
    expect(f.cb.completed).not.toHaveBeenCalled();
  });
});

it("accepts OTPs only for the matching waiting task and keeps them out of status diagnostics", () => {
  const f = fixture(); const id = f.internals.current!.id;
  expect(() => f.runner.provideOtp('task', 'A1B2', false)).toThrow('waiting');
  f.internals.receive({ id, status: 'waiting_otp' });
  expect(() => f.runner.provideOtp('stale', 'A1B2', false)).toThrow('waiting');
  expect(() => f.runner.provideOtp('task', 'too-long', false)).toThrow('four-character');
  f.runner.provideOtp('task', 'A1B2', false);
  expect(f.internals.peer.write.mock.calls.at(-1)![0]).toContain('"command":"provide_otp"');
  expect(JSON.stringify(f.diagnostics) + JSON.stringify(f.cb.waiting.mock.calls)).not.toContain('A1B2');
  f.runner.provideOtp('task', 'A1B2', true);
  expect(() => f.runner.provideOtp('task', 'A1B2', true)).toThrow('waiting');
  f.runner.cancel();
});

it("normal spoken OTP mode uses supplied digits and cancels only after the fill acknowledgement", () => {
  const f = fixture({ AINAD_FLYCREATIVE_OTP_ACTION: 'cancel' });
  const id = f.internals.current!.id;
  f.internals.receive({ id, status: 'waiting_otp' });
  f.runner.provideSpokenOtp('task', 'five four three one');
  const line = JSON.parse(f.internals.peer.write.mock.calls.at(-1)![0]);
  expect(line).toMatchObject({ command: 'provide_otp', code: '5431', submit: false });
  expect(f.internals.peer.write.mock.calls.some(([s]) => s.includes('cancel_otp'))).toBe(false);
  f.internals.receive({ id, status: 'otp_filled' });
  expect(JSON.parse(f.internals.peer.write.mock.calls.at(-1)![0]).command).toBe('cancel_otp');
  f.internals.receive({ id, status: 'otp_cancelled_test' });
  expect(f.cb.completed).toHaveBeenCalledWith(['flycreative-otp-cancelled'], null);
  expect(JSON.stringify(f.diagnostics) + JSON.stringify(f.cb.waiting.mock.calls)).not.toContain('5431');
});
it("spoken OTP submission is separately configurable and disabled in Cancel mode", () => {
  const f = fixture({ AINAD_FLYCREATIVE_OTP_ACTION: 'submit' });
  f.internals.receive({ id: f.internals.current!.id, status: 'waiting_otp' });
  f.runner.provideSpokenOtp('task', '5 4 3 1');
  expect(JSON.parse(f.internals.peer.write.mock.calls.at(-1)![0])).toMatchObject({ code: '5431', submit: true });
  f.runner.cancel();
  const cancel = fixture({ AINAD_FLYCREATIVE_OTP_ACTION: 'cancel' });
  cancel.internals.receive({ id: cancel.internals.current!.id, status: 'waiting_otp' });
  expect(() => cancel.runner.provideOtp('task', '5431', true)).toThrow('disabled');
  cancel.runner.cancel();
});

it("continues an authenticated flight task into search and returns validated offers", () => {
  const flight = { ...task, type: 'flight_search', payload: { type:'flight_search', portal:{id:'flycreative',spoken:'FlyCreative'}, origin:{kind:'airport',canonical:'CNN',spoken:'Kannur'}, destination:{kind:'airport',canonical:'DXB',spoken:'Dubai'}, dateExpression:'2026-10-21',departureDate:'2026-10-21',timePreference:'any',timezone:'Asia/Kolkata' } } as TaskEnvelope;
  const f = fixture({},flight), id=f.internals.current!.id;
  f.internals.receive({id,status:'authenticated'});
  f.internals.receive({id,status:'authenticated'});
  const sent=f.internals.peer.write.mock.calls.map(([line])=>JSON.parse(line));
  expect(sent.filter(m=>m.command==='flight_search')).toHaveLength(1);
  expect(sent.find(m=>m.command==='flight_search').task).toEqual({origin:'CNN',destination:'DXB',date:'2026-10-21',nonstop:true});
  expect(f.cb.completed).not.toHaveBeenCalled();
  f.internals.receive({id,status:'search_completed',sourceUrl:'https://flycreative.in/wlweb/Flight/Search',results:[{airline:'Air India Express',flightNumber:'IX747',departure:'2026-10-21 09:10',arrival:'11:35',price:22490,currency:'INR',durationMinutes:235,stops:0}]});
  expect(f.cb.completed).toHaveBeenCalledWith(['flycreative-authenticated','flycreative-search'],expect.objectContaining({results:[expect.objectContaining({portalId:'flycreative',price:22490,origin:'CNN',destination:'DXB'})]}));
  expect(f.internals.current).toBeUndefined();
});

it("multiplexes concurrent portal UUIDs over one peer without crossing credentials or cancellations",async()=>{
 const root=new FlyCreativeAuthRunner({ALHIND_PORTAL_USERNAME:'alhind-test',ALHIND_PORTAL_PASSWORD:'alhind-secret',FLYCREATIVE_PORTAL_USERNAME:'fly-test',FLYCREATIVE_PORTAL_PASSWORD:'fly-secret'},()=>{});
 vi.spyOn(root,'listen').mockResolvedValue();
 const peer={write:vi.fn()};
 const internal=root as any;internal.peer=peer;
 const alhind=root.fork(),fly=root.fork();
 const a=callbacks(),f=callbacks();
 alhind.start({...task,id:'both',payload:{type:'open_portal',portal:{id:'alhind',spoken:'Alhind'}}},a);
 fly.start({...task,id:'both'},f);
 await Promise.resolve();await Promise.resolve();
 const aid=(alhind as any).current.id,fid=(fly as any).current.id;
 expect(aid).not.toBe(fid);
 internal.receive({id:aid,status:'login_required'});internal.receive({id:fid,status:'login_required'});
 const packets=peer.write.mock.calls.map(([s])=>JSON.parse(s));
 expect(packets.find(p=>p.id===aid && p.command==='credentials').username).toBe('alhind-test');
 expect(packets.find(p=>p.id===fid && p.command==='credentials').username).toBe('fly-test');
 internal.receive({id:aid,status:'authenticated'});
 expect(a.completed).toHaveBeenCalledOnce();expect((fly as any).current.id).toBe(fid);
 internal.receive({id:fid,status:'authenticated'});expect(f.completed).toHaveBeenCalledOnce();root.cancel();
});
