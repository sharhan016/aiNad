import { expect,it,vi } from 'vitest';
import type {TaskEnvelope} from '@ainad/contracts';
import type {BrowserTaskRunner} from './browser-runner';
import type {FlyCreativeAuthRunner} from './flycreative-auth';
import {PortalTaskRunner} from './task-runner';
it.each(['alhind','flycreative'])('routes active %s tasks through the shared extension bridge',portal=>{
 const browser={start:vi.fn(),resume:vi.fn(),cancel:vi.fn(),close:vi.fn()};
 const extension={start:vi.fn(),resume:vi.fn(),cancel:vi.fn(),close:vi.fn(),canRecordOtp:vi.fn().mockReturnValue(true),provideSpokenOtp:vi.fn().mockReturnValue('123456')};
 const runner=new PortalTaskRunner(browser as unknown as BrowserTaskRunner,extension as unknown as FlyCreativeAuthRunner);
 const task={id:'task',status:'confirmed',type:'flight_search',payload:{portal:{id:portal}}} as TaskEnvelope;
 const cb={running:vi.fn(),waiting:vi.fn(),completed:vi.fn(),failed:vi.fn()};
 runner.start(task,cb);runner.resume();expect(extension.start).toHaveBeenCalledWith(task,cb);expect(extension.resume).toHaveBeenCalledOnce();expect(browser.start).not.toHaveBeenCalled();
 expect(runner.canRecordOtp('task')).toBe(true);expect(runner.provideSpokenOtp('task','one two three four five six')).toBe('123456');
 runner.cancel();expect(extension.cancel).toHaveBeenCalledOnce();expect(browser.start).not.toHaveBeenCalled();
});

function parallelFixture(){
 const children=[0,1].map(()=>({start:vi.fn(),cancel:vi.fn(),resume:vi.fn(),isWaitingForOtp:vi.fn().mockReturnValue(true),canRecordOtp:vi.fn().mockReturnValue(true),provideSpokenOtp:vi.fn().mockReturnValue('1234')}));
 const extension={fork:vi.fn().mockReturnValueOnce(children[0]).mockReturnValueOnce(children[1]),cancel:vi.fn()};
 const runner=new PortalTaskRunner({start:vi.fn()} as unknown as BrowserTaskRunner,extension as unknown as FlyCreativeAuthRunner);
 const task={id:'both',status:'confirmed',type:'flight_search',payload:{portal:{id:'alhind'},portals:['alhind','flycreative']}} as TaskEnvelope;
 const cb={running:vi.fn(),waiting:vi.fn(),completed:vi.fn(),failed:vi.fn(),portalUpdate:vi.fn()};
 runner.start(task,cb);return{runner,children,cb,events:children.map(c=>c.start.mock.calls[0][1])};
}
it('starts both portals immediately and keeps successful results when the other fails',()=>{
 const f=parallelFixture();expect(f.children.every(c=>c.start.mock.calls.length===1)).toBe(true);
 f.events[1].completed(['flycreative-search'],{results:[],sourceUrl:'https://flycreative.in/results',observedAt:'2026-10-17T10:00:00.000Z'});
 expect(f.cb.completed).not.toHaveBeenCalled();
 f.events[0].failed('Login expired',[]);
 expect(f.cb.completed).toHaveBeenCalledOnce();expect(f.cb.failed).not.toHaveBeenCalled();
 expect(f.cb.portalUpdate).toHaveBeenCalledWith('alhind','failed',null,'Login expired');
});
it('keeps OTP input scoped to the portal whose prompt is displayed while the other runs',()=>{
 const f=parallelFixture();f.events[1].waiting('FlyCreative OTP',[]);f.events[0].running([]);
 expect(f.cb.waiting).toHaveBeenLastCalledWith('FlyCreative OTP',[],'flycreative');
 f.runner.provideSpokenOtp('both','one two three four');
 expect(f.children[1].provideSpokenOtp).toHaveBeenCalledOnce();expect(f.children[0].provideSpokenOtp).not.toHaveBeenCalled();
});
it('ignores stale parallel callbacks after cancellation',()=>{
 const f=parallelFixture();f.runner.cancel();f.cb.portalUpdate.mockClear();f.events[0].failed('Late error',[]);
 expect(f.cb.portalUpdate).not.toHaveBeenCalled();expect(f.cb.failed).not.toHaveBeenCalled();
});
it('locks a spoken OTP to its original portal if a second OTP prompt arrives during recording',()=>{
 const f=parallelFixture();f.events[1].waiting('FlyCreative OTP',[]);
 expect(f.runner.canRecordOtp('both')).toBe(true);
 f.events[0].waiting('Alhind OTP',[]);
 f.runner.provideSpokenOtp('both','one two three four');
 expect(f.children[1].provideSpokenOtp).toHaveBeenCalledOnce();expect(f.children[0].provideSpokenOtp).not.toHaveBeenCalled();
});
it('waits for both portal completions and merges both extracted result sets',()=>{
 const f=parallelFixture();
 f.events[0].completed(['alhind-search'],{results:[{portalId:'alhind',price:20000}],sourceUrl:'https://agents.alhind.com/results',observedAt:'2026-10-17T10:00:00.000Z'});
 expect(f.cb.completed).not.toHaveBeenCalled();
 f.events[1].completed(['flycreative-search'],{results:[{portalId:'flycreative',price:19000}],sourceUrl:'https://flycreative.in/results',observedAt:'2026-10-17T10:01:00.000Z'});
 expect(f.cb.completed).toHaveBeenCalledWith(['alhind-search','flycreative-search'],expect.objectContaining({results:[{portalId:'alhind',price:20000},{portalId:'flycreative',price:19000}]}));
});
