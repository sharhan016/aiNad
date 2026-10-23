import { expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { FlyCreativeAuthRunner, bridgeDirectory, bridgeSocket } from "./flycreative-auth";
import type { TaskEnvelope } from "@ainad/contracts";

it("round-trips native messaging frames through the private socket without credential diagnostics", async () => {
  const diagnostics: string[] = [];
  const runner = new FlyCreativeAuthRunner({ FLYCREATIVE_PORTAL_USERNAME: "synthetic-user", FLYCREATIVE_PORTAL_PASSWORD: "synthetic-secret" }, value => diagnostics.push(value));
  await runner.listen();
  const host = spawn(process.execPath, ["integrations/flycreative/native-host.mjs"], { stdio: ["pipe", "pipe", "pipe"] });
  let buffer = Buffer.alloc(0);
  const received: Record<string, string>[] = [];
  const waiters: (() => void)[] = [];
  host.stdout.on("data", chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4 && buffer.length >= buffer.readUInt32LE(0) + 4) {
      const size = buffer.readUInt32LE(0);
      received.push(JSON.parse(buffer.subarray(4, size + 4).toString())); buffer = buffer.subarray(size + 4);
      waiters.splice(0).forEach(resolve => resolve());
    }
  });
  const next = async (command: string) => {
    while (!received.some(message => message.command === command)) await new Promise<void>(resolve => waiters.push(resolve));
    return received.find(message => message.command === command)!;
  };
  const send = (message: unknown) => {
    const bytes = Buffer.from(JSON.stringify(message)); const header = Buffer.alloc(4); header.writeUInt32LE(bytes.length);
    host.stdin.write(Buffer.concat([header, bytes]));
  };
  try {
    expect((await stat(bridgeDirectory())).mode & 0o777).toBe(0o700);
    expect((await stat(bridgeSocket())).mode & 0o777).toBe(0o600);
    const callbacks = { running: vi.fn(), waiting: vi.fn(), completed: vi.fn(), failed: vi.fn() };
    runner.start({ status: "confirmed", type: "open_portal", payload: { type: "open_portal", portal: { id: "flycreative", spoken: "FlyCreative" } } } as TaskEnvelope, callbacks);
    const request = await next("authenticate");
    send({ id: request.id, status: "login_required" });
    const credentials = await next("credentials");
    expect(credentials.username).toBe("synthetic-user"); expect(credentials.password).toBe("synthetic-secret");
    send({ id: request.id, status: "authenticated" });
    await next("cancel");
    expect(callbacks.completed).toHaveBeenCalledWith(["flycreative-authenticated"], null);
    expect(JSON.stringify(diagnostics)).not.toContain("synthetic-secret");
    runner.start({id:'alhind-task',status:'confirmed',type:'flight_search',payload:{type:'flight_search',portal:{id:'alhind',spoken:'Alhind'},origin:{kind:'airport',canonical:'CCJ',spoken:'Calicut'},destination:{kind:'airport',canonical:'DXB',spoken:'Dubai'},dateExpression:'2026-10-25',departureDate:'2026-10-25',timePreference:'any',timezone:'Asia/Kolkata'}} as TaskEnvelope,callbacks);
    const alhind=await next('alhind_authenticate');send({id:alhind.id,status:'authenticated'});await next('flight_search');
    send({id:alhind.id,status:'search_completed',sourceUrl:'https://agents.alhind.com/SearchResult/Fixture',cards:[{text:'SpiceJet SG-5154 CCJ 18:40 DXB 21:10 4 Hrs 0 Min INR 21999',pseudoText:'',attributes:{airline:null,flightNumber:null,departure:null,arrival:null,price:null,currency:null}}]});
    await vi.waitFor(()=>expect(callbacks.completed).toHaveBeenCalledWith(['alhind-authenticated','alhind-search'],expect.objectContaining({results:[expect.objectContaining({portalId:'alhind',price:21999})]})));

  } finally { host.stdin.end(); host.kill(); await runner.close(); }
});
