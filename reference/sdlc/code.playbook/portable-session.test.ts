// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createHash, randomUUID } from 'node:crypto';
import type { StatOptions } from 'node:fs';
import { chmod, lstat, mkdtemp, readFile, mkdir, readdir, rm, stat, symlink, link, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { createSessionStore, openSessionStore, projectCaptainSessionStructure, validateSessionManifest, validateSessionContext } from './session-store.js';
import { discardSessionUncertain, openSessionHost } from './session-host.js';
import { createReplayRecordObserver } from './bin/replay-observer.js';
import { readFixtureManifest, readFixtureReplay, writeFixtureReplay, removeFixtureReplay, writeFixtureFile as writeFile } from './test-support/session-persistence.js';
const captainRuntimeId = '80000000-0000-4000-8000-000000000001';
const rootRuntimeId = '80000000-0000-4000-8000-000000000002';
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((path) => rm(path, {recursive:true,force:true}))); });
async function fixture() {
 const root = await mkdtemp(join(tmpdir(), 'portable-session-')); roots.push(root);
 const store = createSessionStore({sessionsDir:join(root,'sessions')});
 const id = randomUUID(); const lease = await store.acquire(id);
 await lease.initializeSettledWithPredecessor(freshBoundary() as any);
 return { root, store, id, lease, file:join(store.sessionsDir, `${id}.json`), stream:join(store.sessionsDir,`${id}.replay.json`) };
}
function executionProjection(
  options: {
    captainModel?: string;
    playerModel?: string;
    playerId?: string;
  } = {},
) {
  const playerId = options.playerId ?? 'dev.coder';
  return {
    schemaVersion: 2,
    captain: {
      adapter: 'claude',
      model:
        options.captainModel === undefined
          ? { kind: 'provider-default' }
          : { kind: 'value', value: options.captainModel },
      effort: { kind: 'provider-default' },
      permissions: { mode: 'auto' },
    },
    players: [
      {
        id: playerId,
        adapter: 'codex',
        model:
          options.playerModel === undefined
            ? { kind: 'provider-default' }
            : { kind: 'value', value: options.playerModel },
        effort: { kind: 'value', value: 'high' },
        permissions: { fileWrite: 'ask' },
      },
    ],
    catalog: {
      code: {
        id: 'code',
        from: '@sublang/playbook/code/registry',
        manifestCommand: 'code',
        command: 'code',
        intent: 'Implement a requested change.',
        artifactSchema: 3,
        requiredRoleIds: ['coder'],
        concurrentRoleSets: [],
        roles: {
          coder: {
            playerId,
            model:
              options.playerModel === undefined
                ? { kind: 'provider-default' }
                : { kind: 'value', value: options.playerModel },
            effort: { kind: 'value', value: 'high' },
          },
        },
        options: {},
      },
    },
  };
}


function parkedState(stateId = 'routing') {
  return {
    value: stateId,
    activeStateIds: [stateId],
    tags: ['playbook.parked'],
    status: 'active',
    quiescent: true,
    stateId,
  };
}


function effectLedger() {
  return {
    schemaVersion: 1,
    revision: 0,
    boundaries: [],
    logicalOperations: [],
  };
}


function runtimeSnapshot(playbookId = 'captain', turn = 0) {
  const state = parkedState();
  return {
    schemaVersion: 4,
    playbookId,
    machine: { value: state.value, status: state.status },
    roleResumeTokens: {},
    sequences: {
      trace: 0,
      turn,
      judgeCall: 0,
      playerCall: 0,
      playbookCall: 0,
      captainCall: 0,
    },
    state,
    pendingBossQuestions: [],
    effectLedger: effectLedger(),
  };
}


function shellSnapshot(
  execution = executionProjection(),
  turn = 0,
  token = `captain-token-${turn}`,
) {
  const structural = projectCaptainSessionStructure(execution);
  const journal = Array.from({ length: turn }, (_, index) => ({
    seq: index + 1,
    turnId: index + 1,
    kind: 'boss',
    payload: `turn-${index + 1}`,
  }));
  return {
    schemaVersion: 4,
    captain: {
      sessionId: captainRuntimeId,
      runtime: runtimeSnapshot('captain', turn),
      agent: structural.captain,
      conversation:
        turn === 0
          ? { kind: 'unopened' }
          : { kind: 'pinned', token },
    },
    playerSessions: Object.fromEntries(
      structural.players.map(({ id, ...agent }: any) => [id, agent]),
    ),
    issuedSessionIds: [captainRuntimeId],
    sequences: { turn, journal: journal.length },
    journal,
    effectLedger: effectLedger(),
    ...(turn === 0
      ? {}
      : { lastAction: 'respond', lastSettlementStatus: 'ok' }),
    mode: 'chat',
  };
}


function freshBoundary(execution = executionProjection()) {
  return {
    cwd: process.cwd(),
    structuralProjection: projectCaptainSessionStructure(execution),
    executionProjection: execution,
    snapshot: shellSnapshot(execution),
  };
}

function engagedSnapshot(turn = 1, token = 'player-live') {
 const snapshot:any = shellSnapshot(executionProjection(), turn, 'captain-live');
 snapshot.mode = 'engaged.parked';
 snapshot.issuedSessionIds.push(rootRuntimeId);
 snapshot.playerSessions['dev.coder'].resumeToken = token;
 snapshot.frames = [{playbookId:'code',sessionId:rootRuntimeId,rootSessionId:rootRuntimeId,depth:0,options:{},roleBindings:{coder:'dev.coder'},runtime:{...runtimeSnapshot('code',turn),roleResumeTokens:{coder:token}}}];
 return snapshot;
}


describe('shared portable session lifecycle', () => {
 it.each([1,2])('removes v%s private hints and job selections from known observed replay records',async(v)=>{
  const {store,id,lease,stream}=await fixture();
  const channel=createReplayRecordObserver({lease});
  const selections={'dev.coder':`private-job-${v}`};
  const hints={v,sessionId:id,checkpointSha256:'a'.repeat(64),...(v===1?{players:{'dev.coder':`private-legacy-${v}`}}:{jobs:{[rootRuntimeId]:{'dev.coder':`private-sidecar-${v}`}}}),captain:{kind:'pinned',token:`private-captain-${v}`}};
  const record={type:'captain_telemetry',timestamp:1,topic:'playbook.trace',payload:{sessionId:rootRuntimeId,rootSessionId:rootRuntimeId,callId:'logical-call',type:'player.call.started',payload:{resume:false,playerId:'dev.coder',roleId:'coder',prompt:'Keep this prompt.',playerResumeTokens:selections,hints}},playerResumeTokens:selections,hints};
  const providerHints={jobs:{[rootRuntimeId]:selections},captain:hints.captain};
  await channel.observer.onRecord({...record,providerHints,related:['public',hints]});
  const prior=await lease.read();
  await lease.beginTurn({input:'checkpoint',attemptId:randomUUID(),attemptedExecutionProjection:prior!.lastAppliedExecutionProjection});
  await lease.release();
  const bytes=await readFixtureReplay(stream,'utf8');
  expect(bytes).not.toContain('private-');expect(bytes).not.toContain('playerResumeTokens');expect(bytes).not.toContain('checkpointSha256');
  const observed=(await store.readHistory(id)).entries[1]!.record;
  expect(observed).toEqual({related:['public'],type:'captain_telemetry',timestamp:1,contextSeq:1,topic:'playbook.trace',payload:{sessionId:rootRuntimeId,rootSessionId:rootRuntimeId,callId:'logical-call',type:'player.call.started',payload:{resume:false,playerId:'dev.coder',roleId:'coder',prompt:'Keep this prompt.'}}});
  expect(record.hints).toEqual(hints);
  expect((await store.validate(id)).integrityValid).toBe(true);
 });
 it.each(['captain_event', 'player_event'])('removes provider identities from %s before replay delivery and checkpointing', async (type) => {
  const {store,id,lease,file,stream}=await fixture();
  const delivered:any[]=[];
  const channel=createReplayRecordObserver({lease,onStored:async(entry:any)=>{delivered.push(entry);}});
  const event={type:'provider:raw',agent:'codex',timestamp:1,sessionId:'secret-provider-normalized',payload:{
   session_id:'secret-provider-snake',sessionID:'secret-provider-acronym',threadId:'secret-provider-thread',thread_id:'secret-provider-thread-snake',
   conversationId:'secret-provider-conversation',conversation_id:'secret-provider-conversation-snake',
   session:{id:'secret-provider-session-object',status:'idle'},thread:{id:'secret-provider-thread-object'},conversation:{id:'secret-provider-conversation-object'},
   metadata:[{sessionId:'secret-provider-nested'}],
   input:{sessionId:'business-session',thread:{id:'business-thread'}},output:{conversationId:'business-conversation'},
   toolUseId:'logical-tool',resume:false,
  }};
  await channel.observer.onRecord({type,timestamp:1,playerId:'dev.coder',event});
  const trace={type:'captain_telemetry',timestamp:2,topic:'playbook.trace',payload:{sessionId:'logical-session',rootSessionId:'logical-root',parentSessionId:'logical-parent',callId:'logical-call',payload:{resume:false}}};
  await channel.observer.onRecord(trace);
  // Direct normalized events can also appear in stored observed payloads.
  await channel.observer.onRecord({type:'opaque_history',timestamp:3,observed:event});
  const prior=await lease.read();
  await lease.beginTurn({input:'next',attemptId:randomUUID(),attemptedExecutionProjection:prior!.lastAppliedExecutionProjection});
  await lease.release();
  const bytes=await readFixtureReplay(stream,'utf8');const manifest=await readFixtureManifest(file);
  expect(bytes).not.toContain('secret-provider-');
  expect(manifest.replay.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
  const history=await store.readHistory(id);
  expect(delivered).toEqual(history.entries.slice(1));
  expect(history.entries[1]!.record.event).toEqual({type:'provider:raw',agent:'codex',timestamp:1,payload:{
   session:{status:'idle'},thread:{},conversation:{},metadata:[{}],input:{sessionId:'business-session',thread:{id:'business-thread'}},
   output:{conversationId:'business-conversation'},toolUseId:'logical-tool',resume:false,
  }});
  expect(history.entries[2]!.record).toMatchObject(trace);
  expect(history.entries[3]!.record.observed).toEqual(history.entries[1]!.record.event);
  expect(event.sessionId).toBe('secret-provider-normalized');
  expect((await store.validate(id)).integrityValid).toBe(true);
 });
 it.each(['captain_event','player_event'])('removes native OpenCode permission identities from %s while preserving tool inputs',async(type)=>{
  const {store,id,lease,stream}=await fixture();const delivered:any[]=[];
  const channel=createReplayRecordObserver({lease,onStored:async(entry:any)=>{delivered.push(entry);}});
  const payload={requestId:'permission-request',nativeSessionId:'secret-native-session',permission:'edit',patterns:['fixture.txt'],toolUseId:'logical-tool',decision:'once',automated:true,input:{nativeSessionId:'business-session',sessionID:'business-record'}};
  await channel.observer.onRecord({type,timestamp:1,playerId:'dev.coder',event:{type:'opencode:permission_decision',agent:'opencode',timestamp:1,sessionId:'secret-normalized-session',payload}});
  const prior=await lease.read();await lease.beginTurn({input:'next',attemptId:randomUUID(),attemptedExecutionProjection:prior!.lastAppliedExecutionProjection});await lease.release();
  const history=await store.readHistory(id);expect(delivered).toEqual(history.entries.slice(1));
  const {nativeSessionId,...retained}=payload;expect(history.entries[1]!.record.event.payload).toEqual(retained);
  expect(await readFixtureReplay(stream,'utf8')).not.toContain('secret-');
  expect((await store.validate(id)).integrityValid).toBe(true);
 });
 it('refuses provider identities in an existing portable replay without changing its bytes',async()=>{
  const {store,id,lease,file,stream}=await fixture();await lease.release();
  const original=await readFixtureReplay(stream);const record={type:'captain_event',timestamp:1,event:{type:'init',agent:'claude-code',timestamp:1,sessionId:'secret-provider-existing',payload:{}}};
  const bytes=Buffer.concat([original,Buffer.from(`${JSON.stringify({v:1,seq:2,record})}\n`)]);
  await writeFixtureReplay(stream,bytes);const manifest=await readFixtureManifest(file);
  manifest.replay={seq:2,sha256:createHash('sha256').update(bytes).digest('hex'),incomplete:false};
  await writeFile(file,JSON.stringify(manifest));const manifestBytes=await readFile(file);
  const result=await store.validate(id);
  expect(result).toMatchObject({integrityValid:false,resumable:false});
  expect(result.reasons).toContain('session replay contains provider continuation fields');
  expect(result.history.entries[1]!.record).toEqual(record);
  expect(await readFixtureReplay(stream)).toEqual(bytes);expect(await readFile(file)).toEqual(manifestBytes);
 });
 it('keeps later presentation outside the saved replay checkpoint',async()=>{
  const {store,id,lease,file,stream}=await fixture();const checkpointBytes=await readFile(file);const prefix=await readFixtureReplay(stream);
  const checkpoint=(await readFixtureManifest(file)).replay;
  await lease.append({type:'captain_telemetry',timestamp:1,topic:'playbook.trace',payload:{type:'session.disposed',sessionId:captainRuntimeId}});
  await lease.release();const history=await store.readHistory(id);const bytes=await readFixtureReplay(stream);
  expect(history.lastReadableSeq).toBe(checkpoint.seq+1);
  expect(bytes.subarray(0,prefix.length)).toEqual(prefix);
  expect(createHash('sha256').update(prefix).digest('hex')).toBe(checkpoint.sha256);
  expect(createHash('sha256').update(bytes).digest('hex')).not.toBe(checkpoint.sha256);
  expect(await readFile(file)).toEqual(checkpointBytes);
  expect(await store.validate(id)).toMatchObject({integrityValid:true,resumable:true});
 });
 it('keeps valid opaque kinds and stops at damage without modifying history',async()=>{
  const {store,id,lease,stream}=await fixture(); await lease.release();
  const before=await readFixtureReplay(stream,'utf8');
  await writeFixtureReplay(stream,before+JSON.stringify({v:1,seq:2,record:{opaque:true}})+'\n'+JSON.stringify({v:1,seq:3,record:{type:'future'}})+'\n'+'{bad}\n',{mode:0o600});
  const bytes=await readFixtureReplay(stream);
  const history=await store.readHistory(id);
  expect(history.lastReadableSeq).toBe(3);expect(history.damage?.seq).toBe(4);
  expect(await readFixtureReplay(stream)).toEqual(bytes);
  expect((await store.validate(id)).resumable).toBe(false);
 });
 it('detects changed bytes even when sequence boundaries are identical',async()=>{
  const {store,id,lease,stream}=await fixture();await lease.release();
  const bytes=await readFixtureReplay(stream,'utf8'); await writeFixtureReplay(stream,bytes.replace('session_context','session_contexu'));
  const report=await store.validate(id);expect(report.resumable).toBe(false);expect(report.reasons.some(r=>r.includes('digest'))).toBe(true);
 });
 it('projects tokens out of recovery and consumes exact-checkpoint hints durably',async()=>{
  const {store,id,lease,file}=await fixture();const attemptId=randomUUID();
  await lease.beginTurn({input:'turn',attemptId,attemptedExecutionProjection:executionProjection()});
  lease.acknowledgeHint('captain','captain-live');lease.acknowledgeHint('dev.coder','player-live',rootRuntimeId);
  const snapshot=engagedSnapshot();
  await lease.settle({attemptId,snapshot,unresolvedEffects:[]});
  const bytes=await readFile(file,'utf8');expect(bytes).not.toContain('captain-live');expect(bytes).not.toContain('player-live');
  const portable=JSON.stringify(await readFixtureManifest(file));expect(portable).not.toContain('captain-live');expect(portable).not.toContain('player-live');
  const hints=await lease.readHints();expect(hints.captain).toEqual({kind:'pinned',token:'captain-live'});expect(hints.jobs[rootRuntimeId]['dev.coder']).toBe('player-live');
  expect(await lease.readHints()).toEqual(hints);
  await lease.clearHint('dev.coder',rootRuntimeId);
  expect((await lease.readHints()).jobs[rootRuntimeId]?.['dev.coder']).toBeUndefined();
  expect((await lease.readHints()).captain).toEqual(hints.captain);
  await lease.clearHint('captain');
  await lease.release();
  expect((await store.read(id)).snapshot.captain.conversation).toEqual({kind:'needsSeeding'});
 });
 it('retains unused player hints while retiring a called participant without acknowledgement',async()=>{
  const {store,id,lease,file}=await fixture();let attemptId=randomUUID();
  await lease.beginTurn({input:'first',attemptId,attemptedExecutionProjection:executionProjection()});
  lease.acknowledgeHint('captain','captain-live');lease.acknowledgeHint('dev.coder','player-unchanged',rootRuntimeId);
  await lease.settle({attemptId,snapshot:engagedSnapshot(1,'player-unchanged'),unresolvedEffects:[]});await lease.release();
  const next=await store.acquire(id);
  expect((await next.readHints()).captain).toEqual({kind:'pinned',token:'captain-live'});
  await next.clearHint('captain');
  attemptId=randomUUID();await next.beginTurn({input:'status',attemptId,attemptedExecutionProjection:executionProjection()});
  await next.settle({attemptId,snapshot:engagedSnapshot(2,'player-unchanged'),unresolvedEffects:[]});await next.release();
  const hints=JSON.parse(await readFile(join(store.sessionsDir,`${id}.hints.json`),'utf8'));
  expect(hints.jobs).toEqual({[rootRuntimeId]:{'dev.coder':'player-unchanged'}});expect(hints).not.toHaveProperty('captain');
  expect(hints.checkpointSha256).toBe(createHash('sha256').update(await readFile(file)).digest('hex'));
  expect(await readFile(file,'utf8')).not.toContain('player-unchanged');
 });
 it('observes live, dead and unprovable leases without acquiring or rewriting files',async()=>{
  const {store,id,lease,file}=await fixture();const ownerPath=join(store.sessionsDir,`.${id}.lock`,'owner.json');
  const before=await readFile(ownerPath);const manifest=await readFile(file);const names=await readdir(store.sessionsDir);
  expect(await store.readLeaseState(id)).toBe('active');
  const dead=createSessionStore({sessionsDir:store.sessionsDir,probeProcess(){throw Object.assign(new Error('dead'),{code:'ESRCH'});}});
  expect(await dead.readLeaseState(id)).toBe('idle');
  const denied=createSessionStore({sessionsDir:store.sessionsDir,probeProcess(){throw Object.assign(new Error('denied'),{code:'EPERM'});}});
  expect(await denied.readLeaseState(id)).toBe('unknown');
  expect(await createSessionStore({sessionsDir:store.sessionsDir,hostname:'another-host'}).readLeaseState(id)).toBe('unknown');
  expect(await readFile(ownerPath)).toEqual(before);expect(await readFile(file)).toEqual(manifest);expect(await readdir(store.sessionsDir)).toEqual(names);
  await lease.release();expect(await store.readLeaseState(id)).toBe('idle');
 });
 it('reports an incomplete lease as unknown without repairing it',async()=>{
  const {store,id,lease}=await fixture();await lease.release();const lock=join(store.sessionsDir,`.${id}.lock`);
  await mkdir(lock,{mode:0o700});expect(await store.readLeaseState(id)).toBe('unknown');expect(await readdir(lock)).toEqual([]);
  await writeFile(join(lock,'owner.json'),'{',{mode:0o600});expect(await store.readLeaseState(id)).toBe('unknown');expect(await readFile(join(lock,'owner.json'),'utf8')).toBe('{');
 });
 it('ignores mismatched hints without damaging portable recovery',async()=>{
  const {store,id,lease}=await fixture();const hintPath=join(store.sessionsDir,`${id}.hints.json`);
  await writeFile(hintPath,JSON.stringify({v:1,sessionId:id,checkpointSha256:'0'.repeat(64),players:{'dev.coder':'stale'}}),{mode:0o600});
  expect((await lease.readHints()).jobs).toEqual({});expect((await store.validate(id)).resumable).toBe(true);await lease.release();
 });
 it('offers module-free discard and retains the settled baseline',async()=>{
  const {store,id,lease}=await fixture();const prior=await lease.read();await lease.beginTurn({input:'interrupted',attemptId:randomUUID(),attemptedExecutionProjection:executionProjection()});await lease.release();
  const discarded=await discardSessionUncertain(store,id);expect(discarded?.state).toBe('settled');expect(discarded?.snapshot).toEqual(prior?.snapshot);
 });
 it('deletes all active session files and retains lease guards',async()=>{
  const {store,id,lease,file,stream}=await fixture();await lease.release();
  await writeFile(join(store.sessionsDir,`${id}.hints.json`),'{}',{mode:0o600});
  await store.delete(id);await store.delete(id);
  await expect(readFile(file)).rejects.toMatchObject({code:'ENOENT'});await expect(readFixtureReplay(stream)).rejects.toMatchObject({code:'ENOENT'});
  expect((await readdir(store.sessionsDir)).some(name=>name.startsWith(`.${id}.lock.retired.`))).toBe(true);
 });
 it('management leases protect unsupported and absent sessions without reading or rewriting them',async()=>{
  const {store,id,lease,file,stream}=await fixture();await lease.release();
  await writeFile(file,'{"schemaVersion":99}');await writeFixtureReplay(stream,'opaque unsafe history');const bytes=await readFixtureReplay(stream);
  const management=await store.acquireManagement(id);await expect(store.acquireManagement(id)).rejects.toMatchObject({code:'PLAYBOOK_SESSION_LEASE_ACTIVE'});await management.release();
  expect(await readFixtureReplay(stream)).toEqual(bytes);
  // An unknown physical format is never deleted: its files are not ours to name.
  await expect(store.delete(id)).rejects.toThrow(/storage schema 99 is unsupported/);
  expect(await readFile(file,'utf8')).toBe('{"schemaVersion":99}');expect(await readFixtureReplay(stream)).toEqual(bytes);
  const missing=await store.acquireManagement(randomUUID());await missing.release();
 });
 it('keeps unknown manifests inspectable without interpreting or rewriting recovery',async()=>{
  const {store,id,lease,file,stream}=await fixture();await lease.release();
  const unknown={schemaVersion:99,sessionId:id,recovery:{future:true}};
  // A later logical version inside the schema-9 manifest file.
  const bytes=JSON.stringify({...JSON.parse(await readFile(file,'utf8')),manifest:unknown});await writeFile(file,bytes);const replayBytes=await readFixtureReplay(stream);
  const validation=await store.validate(id);
  expect(validation.manifest).toEqual(unknown);expect(validation.resumable).toBe(false);
  expect(validation.reasons).toEqual(['unsupported session schema 99']);
  expect(validation.history.entries.length).toBeGreaterThan(0);
  expect(await readFile(file,'utf8')).toBe(bytes);expect(await readFixtureReplay(stream)).toEqual(replayBytes);
  await removeFixtureReplay(stream);const missing=await store.validate(id);
  expect(missing.manifest).toEqual(unknown);expect(missing.integrityValid).toBe(false);expect(missing.resumable).toBe(false);
  expect(missing.reasons).toContain('unsupported session schema 99');
  expect(await readFile(file,'utf8')).toBe(bytes);await store.delete(id);
  await expect(readFile(file)).rejects.toMatchObject({code:'ENOENT'});
 });
 it('tightens a real Git checkout created under umask022 without changing bytes',async()=>{
  const {store,id,lease,root,file,stream}=await fixture();await lease.release();
  execFileSync('git',['init','-q',root]);execFileSync('git',['-C',root,'add','sessions/'+id+'.json','sessions/'+id+'.replay']);
  execFileSync('git',['-C',root,'-c','commit.gpgsign=false','-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture']);
  const before=[await readFile(file),await readFixtureReplay(stream)];await rm(file);await removeFixtureReplay(stream);
  execFileSync('sh',['-c','umask 022; git checkout -- sessions'],{cwd:root});await chmod(store.sessionsDir,0o755);
  expect((await stat(file)).mode&0o777).toBe(0o644);expect((await openSessionStore(store.sessionsDir).list()).sessions).toHaveLength(1);
  expect((await stat(store.sessionsDir)).mode&0o777).toBe(0o700);expect((await stat(file)).mode&0o777).toBe(0o600);expect([await readFile(file),await readFixtureReplay(stream)]).toEqual(before);
 });
 it.each(['symlink','hardlink','owner-bits'])('refuses unsafe permission preparation: %s',async(kind)=>{
  const {store,lease,file,root}=await fixture();await lease.release();
  if(kind==='owner-bits') await chmod(file,0o400);
  else {const other=join(root,'outside');await writeFile(other,'{}',{mode:0o600});await rm(file);if(kind==='symlink')await symlink(other,file);else await link(other,file);}
  await expect(store.prepare()).rejects.toThrow(/unsafe/);
 });
 it('prepares an opened store again at its next operation once an unsafe entry is repaired',async()=>{
  const {store,lease,file,root}=await fixture();await lease.release();
  const bytes=await readFile(file);const twin=join(root,'twin');await link(file,twin);
  const opened=openSessionStore(store.sessionsDir);
  await expect(opened.list()).rejects.toThrow(/unsafe/);await expect(opened.list()).rejects.toThrow(/unsafe/);
  await unlink(twin);expect(await readFile(file)).toEqual(bytes);
  expect((await opened.list()).sessions).toHaveLength(1);
 });
 it('reads foreign-platform checkpoints as intact history and refuses native continuation',async()=>{
  const {store,id,lease,file,stream}=await fixture();await lease.release();const base=await readFixtureManifest(file);const replay=await readFixtureReplay(stream);
  for(const cwd of ['/another/device/project',String.raw`C:\Users\owner\project`,String.raw`\\server\share\project`]){
   await writeFile(file,JSON.stringify({...base,cwd}));const validation=await store.validate(id,{cwd:process.cwd()});expect(validation.integrityValid).toBe(true);expect(validation.resumable).toBe(false);expect((await store.readSummary(id)).cwd).toBe(cwd);expect(await readFixtureReplay(stream)).toEqual(replay);
  }
  for(const cwd of ['relative',String.raw`C:relative`,String.raw`\rooted`,String.raw`C:\a\..\b`,'/a/../b'])expect(()=>validateSessionManifest({...base,cwd})).toThrow('identity');
 });
 it('skips unsupported earlier records during discovery and fresh adoption',async()=>{
  const f=await fixture();const legacy=await f.lease.read();await f.lease.release();
  const legacyId=randomUUID();await writeFile(join(f.store.sessionsDir,`${legacyId}.json`),JSON.stringify({...legacy,sessionId:legacyId}),{mode:0o600});
  const skipped:any[]=[];expect((await f.store.latest({onLegacyRecord:r=>{skipped.push(r);}})).sessionId).toBe(f.id);
  expect(skipped.find(r=>r.sessionId===legacyId).reason).toContain('session storage schema 6 is unsupported');
  const next=await f.store.acquire(randomUUID());const record=await next.initializeSettledWithPredecessor(freshBoundary() as any);expect(record.state).toBe('settled');await next.release();
  await f.store.delete(f.id);await f.store.delete(record.sessionId);await expect(f.store.latest()).rejects.toThrow('no resumable Captain session exists');
  await expect(f.store.delete(legacyId)).rejects.toThrow(/unsupported/);
 });
 it.each(['digest','incomplete','context','path'])('refuses %s before embedding host imports or reconciliation',async(kind)=>{
  const f=await fixture();await f.lease.release();const manifest=await readFixtureManifest(f.file);
  if(kind==='digest')manifest.replay.sha256='0'.repeat(64);else if(kind==='incomplete')manifest.replay.incomplete=true;
  else if(kind==='context'){const entry=JSON.parse(await readFixtureReplay(f.stream,'utf8'));entry.record.contextVersion=99;const bytes=JSON.stringify(entry)+'\n';await writeFixtureReplay(f.stream,bytes);manifest.replay.sha256=createHash('sha256').update(bytes).digest('hex');}
  else manifest.cwd=String.raw`C:\Users\other\project`;
  await writeFile(f.file,JSON.stringify(manifest));let imports=0,hosts=0;
  await expect(openSessionHost({store:f.store,sessionId:f.id,mode:'continue',loadModule:async()=>{imports++;throw new Error('must not import');},createHostRuntime:async()=>{hosts++;throw new Error('must not start');}} as any)).rejects.toThrow();
  expect(imports).toBe(0);expect(hosts).toBe(0);expect(await f.store.readLeaseState(f.id)).toBe('idle');
 });
 it('refuses changed paths without changing checkpoints or history',async()=>{
  const {store,id,lease,file}=await fixture();await lease.release();const before=await readFile(file);const validation=await store.validate(id,{cwd:'/different/path'});expect(validation.resumable).toBe(false);expect(validation.reasons.some(r=>r.includes('relocation'))).toBe(true);expect(await readFile(file)).toEqual(before);
 });
 it('validates graph identities, context versions, and cycles',async()=>{
  const {store,id,lease}=await fixture();const context:any=structuredClone((await store.readHistory(id)).entries[0].record);
  context.graphs[0].graph={initial:'a',nodes:[{id:'a',kind:'state',tags:[]},{id:'b',kind:'final',tags:[]}],edges:[{id:'ab',from:'a',to:'b',event:''}]};expect(validateSessionContext(context)).toEqual(context);
  context.graphs[0].graph.nodes[0].parent='a';expect(()=>validateSessionContext(context)).toThrow(/cyclic/);context.contextVersion=2;expect(()=>validateSessionContext(context)).toThrow();await lease.release();
 });
 it('keeps the manifest until interrupted deletion can finish',async()=>{
  const {store,id,lease,file,stream}=await fixture();await lease.release();const hint=join(store.sessionsDir,`${id}.hints.json`);await writeFile(hint,'{}',{mode:0o600});
  const interrupted=createSessionStore({sessionsDir:store.sessionsDir,fsOps:{async unlink(path){if(path===hint)throw new Error('hint removal interrupted');return unlink(path);}}});
  await expect(interrupted.delete(id)).rejects.toThrow('hint removal interrupted');
  expect(await readFile(file)).toBeDefined();expect((await readFixtureReplay(stream)).length).toBeGreaterThan(0);expect((await store.validate(id)).integrityValid).toBe(true);
  await store.delete(id);await expect(readFile(file)).rejects.toMatchObject({code:'ENOENT'});
 });
 it('preserves incompleteness across leases and retains ownership when its save fails',async()=>{
  const {store,id,lease,file}=await fixture();await lease.release();let fail=false;
  const failing=createSessionStore({sessionsDir:store.sessionsDir,fsOps:{async rename(from,to){if(fail&&to===file)throw new Error('incomplete save failed');return rename(from,to);}}});
  const writer=await failing.acquire(id);const cyclic:any={};cyclic.self=cyclic;await expect(writer.append(cyclic)).rejects.toThrow("JSON cycle");fail=true;
  await expect(writer.release()).rejects.toThrow('incomplete save failed');await expect(store.acquireManagement(id)).rejects.toMatchObject({code:'PLAYBOOK_SESSION_LEASE_ACTIVE'});
  fail=false;await writer.release();expect((await readFixtureManifest(file)).replay.incomplete).toBe(true);
  const next=await store.acquire(id);await expect(next.assertContinuable()).rejects.toThrow('incomplete');await next.release();expect((await store.readManifest(id)).replay.incomplete).toBe(true);
 });
 it('keeps unsupported context history readable and refuses a mismatched supported context',async()=>{
  const {store,id,lease,file,stream}=await fixture();await lease.release();
  const manifest=await readFixtureManifest(file);const entry=JSON.parse(await readFixtureReplay(stream,'utf8'));
  const publish=async()=>{const bytes=JSON.stringify(entry)+'\n';await writeFixtureReplay(stream,bytes);manifest.replay.sha256=createHash('sha256').update(bytes).digest('hex');await writeFile(file,JSON.stringify(manifest));};
  entry.record.contextVersion=99;await publish();const future=await store.validate(id);expect(future.integrityValid).toBe(true);expect(future.resumable).toBe(false);expect(future.history.entries).toHaveLength(1);
  entry.record.contextVersion=1;entry.record.captainId=randomUUID();await publish();const mismatch=await store.validate(id);expect(mismatch.integrityValid).toBe(false);expect(mismatch.reasons).toContain('required session context differs from checkpoint recovery');
 });

 it('temporarily refuses an unfinished replay tail without saving damage',async()=>{
  const {store,id,lease,file,stream}=await fixture();await lease.release();const before=await readFile(file);const entry=JSON.stringify({v:1,seq:2,record:{opaque:true}});await writeFixtureReplay(stream,(await readFixtureReplay(stream,'utf8'))+entry);
  const pending=await store.validate(id);expect(pending.integrityValid).toBe(true);expect(pending.resumable).toBe(false);expect(pending.history.pendingTail).toBe(true);expect(await readFile(file)).toEqual(before);
  await writeFixtureReplay(stream,(await readFixtureReplay(stream,'utf8'))+'\n');expect((await store.validate(id)).resumable).toBe(true);expect(await readFile(file)).toEqual(before);
 });

 it('delivers internal replay records without gaps or callback deadlock',async()=>{
  const {lease}=await fixture();const delivered:any[]=[];
  const channel=createReplayRecordObserver({lease,onIncomplete:()=>{},onStored:async(entry:any)=>{delivered.push(entry);if(entry.record.type==='continuity_reset')await lease.append({type:'host_notice',timestamp:2});}});
  await lease.append({type:'continuity_reset',timestamp:1,participantId:'captain',reason:'missing_hint'});
  await channel.observer.onRecord({type:'captain_reply',timestamp:2,text:'fresh reply'});
  await channel.flushStoredRecords();
  expect(delivered.map(entry=>entry.seq)).toEqual([2,3,4]);expect(delivered.map(entry=>entry.record.type)).toEqual(['continuity_reset','captain_reply','host_notice']);await lease.release();
 });

 it('replays saved graph and configuration with the project module absent',async()=>{
  const root=await mkdtemp(join(tmpdir(),'portable-graph-history-'));roots.push(root);const store=createSessionStore({sessionsDir:join(root,'sessions')});const id=randomUUID();const execution=executionProjection();execution.catalog.code.from='file:///unavailable/project/code.registry.mjs';
  const lease=await store.acquire(id);await lease.initializeSettledWithPredecessor(freshBoundary(execution) as any);
  const context:any=structuredClone((await store.readHistory(id)).entries[0].record);context.graphs[0].graph={initial:'start',nodes:[{id:'start',kind:'state',tags:['working'],role:'coder'},{id:'done',kind:'final',tags:[]}],edges:[{id:'finish',from:'start',to:'done',event:'DONE'}]};
  const contextSeq=await lease.recordContext(context);await lease.beginTurn({input:'show graph',attemptId:randomUUID(),attemptedExecutionProjection:execution});await lease.append({type:'state_entered',timestamp:3,stateId:'start'});await lease.release();
  const history=await store.readHistory(id);expect(history.entries.find(entry=>entry.seq===contextSeq)?.record).toEqual(context);expect(history.entries.at(-1)?.record.contextSeq).toBe(contextSeq);expect((await store.validate(id)).resumable).toBe(true);
 });

});

it('checkpoints asset-only accepted input, exports its exact prefix and preserves independent copied bundles (session-storage-20)', async () => {
 const {root,store,id,lease,file,stream}=await fixture();
 const bytes=Buffer.from('portable visual evidence');
 const reference=await lease.importAsset({bytes,mimeType:'image/png',name:'evidence.png'});
 const attemptId=randomUUID();
 const accepted=await lease.beginTurn({input:'',attachments:[reference],attemptId,attemptedExecutionProjection:executionProjection()});
 expect(accepted.uncertain).toMatchObject({input:'',attachments:[reference]});
 await lease.append({type:'turn_started',timestamp:1,turnId:1,turn:{id:1,prompt:'',attachments:[reference]}});
 const snapshot:any=shellSnapshot(executionProjection(),1);snapshot.pendingAttachments=[reference];snapshot.journal[0].payload={text:'',attachments:[reference]};
 await lease.settle({attemptId,snapshot,unresolvedEffects:[]});
 const manifest=await store.readManifest(id);expect(manifest).toHaveProperty('assets',{version:1,entries:[reference]});
 const provenReplay=await readFixtureReplay(stream);await lease.append({type:'later_uncheckpointed',timestamp:2});
 const bundle=await store.exportBundle(id);
 expect(Buffer.from(bundle.manifest)).toEqual(await readFile(file));expect(Buffer.from(bundle.replay)).toEqual(provenReplay);
 expect(bundle.assets).toEqual([{assetId:reference.assetId,path:reference.assetId.slice(7),metadataPath:`${reference.assetId.slice(7)}.json`,byteLength:bytes.length}]);
 const copied=createSessionStore({sessionsDir:join(root,'copied')});await mkdir(copied.sessionsDir,{mode:0o700});await copied.prepare();
 for (const entry of bundle.files) {
  const target=join(copied.sessionsDir,entry.path);await mkdir(dirname(target),{recursive:true,mode:0o700});
  await writeFile(target,await readFile(join(store.sessionsDir,entry.path)),{mode:0o644});
 }
 const destination=join(copied.sessionsDir,`${id}.assets`);await mkdir(destination,{recursive:true,mode:0o755});await chmod(destination,0o755);
 for(const entry of bundle.assets) for(const relative of [entry.path,entry.metadataPath]) await writeFile(join(destination,relative),await readFile(join(store.sessionsDir,`${id}.assets`,relative)),{mode:0o644});
 await copied.prepare();expect((await copied.validate(id)).resumable).toBe(true);
 const reader=await copied.openAsset(id,reference);expect(Buffer.from(await reader.read({offset:9,length:6}))).toEqual(bytes.subarray(9,15));await reader.close();
 await lease.release();await expect(lease.importAsset({bytes,mimeType:'image/png'})).rejects.toThrow();
 await store.delete(id);expect(Buffer.from(await copied.readAsset(id,reference))).toEqual(bytes);
 expect((await copied.read(id)).snapshot.pendingAttachments).toEqual([reference]);
 await copied.delete(id);expect(await readdir(copied.sessionsDir)).not.toContain(`${id}.assets`);
});

it('prepares, acquires and deletes sessions past foreign entries in their asset directories (session-storage-20)', async () => {
 const {store,id,lease}=await fixture();
 const reference=await lease.importAsset({bytes:Buffer.from('kept'),mimeType:'text/plain'});await lease.release();
 const assets=join(store.sessionsDir,`${id}.assets`);await writeFile(join(assets,'.DS_Store'),'finder',{mode:0o600});
 await store.prepare();const again=await store.acquire(id);
 expect(Buffer.from(await again.readAsset(reference)).toString()).toBe('kept');await again.release();
 await store.delete(id);expect((await readdir(store.sessionsDir)).filter(name=>name.startsWith(id))).toEqual([]);
 const other=randomUUID();const otherLease=await store.acquire(other);await otherLease.initializeSettledWithPredecessor(freshBoundary() as any);
 await otherLease.importAsset({bytes:Buffer.from('gone'),mimeType:'text/plain'});await otherLease.release();
 const otherAssets=join(store.sessionsDir,`${other}.assets`);await mkdir(join(otherAssets,'nested'));await writeFile(join(otherAssets,'notes.txt'),'editor');
 await store.delete(other);expect(await readdir(otherAssets)).toEqual(['nested']);
 expect((await readdir(store.sessionsDir)).filter(name=>name.startsWith(other))).toEqual([`${other}.assets`]);
});

it('refuses undeclared, absent and corrupt session assets without discarding readable history (session-storage-20)', async()=>{
 const {store,id,lease,file}=await fixture();const reference=await lease.importAsset({bytes:Buffer.from('content'),mimeType:'text/plain'});
 const attemptId=randomUUID();await lease.beginTurn({input:'read evidence',attachments:[reference],attemptId,attemptedExecutionProjection:executionProjection()});
 await lease.append({type:'playbook_evidence',timestamp:1,turnId:1,callId:'call',origin:{kind:'player',actorId:'dev.coder'},asset:reference});
 await lease.settle({attemptId,snapshot:shellSnapshot(executionProjection(),1),unresolvedEffects:[]});await lease.release();
 const saved=await readFile(file,'utf8');const manifest=await readFixtureManifest(file);delete manifest.assets;await writeFile(file,JSON.stringify(manifest));
 expect((await store.validate(id)).reasons.join()).toContain('inventory');await expect(store.exportBundle(id)).rejects.toThrow('inventory');
 await writeFile(file,saved);const path=join(store.sessionsDir,`${id}.assets`,reference.assetId.slice(7));await writeFile(path,'corrupt');
 expect((await store.validate(id)).resumable).toBe(false);await expect(store.exportBundle(id)).rejects.toThrow('integrity');
 await rm(path);expect((await store.validate(id)).resumable).toBe(false);expect((await store.readHistory(id)).entries.some(({record})=>record.type==='playbook_evidence')).toBe(true);
});

describe('host-prepared sessions directories (session-storage-14)', () => {
 async function prepared(create = true) {
  const root=await mkdtemp(join(tmpdir(),'portable-session-'));roots.push(root);
  const clone=join(root,'clone');const sessionsDir=join(clone,'sessions');
  if(create){await mkdir(sessionsDir,{recursive:true,mode:0o700});await chmod(sessionsDir,0o700);}
  return {root,clone,sessionsDir,moved:join(root,'moved')};
 }
 const absent=async(path:string)=>{await expect(stat(path)).rejects.toMatchObject({code:'ENOENT'});};
 // Holds the acquisition's permission-preparation listing, an await before staging.
 function heldListing(sessionsDir:string){
  let reached!:()=>void;let resume!:()=>void;let held=false;
  const atHold=new Promise<void>((resolve)=>{reached=resolve;});const released=new Promise<void>((resolve)=>{resume=resolve;});
  const fsOps={async readdir(path:any,...rest:any[]){const names=await (readdir as any)(path,...rest);if(!held&&path===sessionsDir){held=true;reached();await released;}return names;}};
  return {fsOps,atHold,resume};
 }

 it('creates a missing directory and parent by default, refuses them with createSessionsDir false, and works once they exist',async()=>{
  const {root,clone,sessionsDir}=await prepared(false);const id=randomUUID();
  for(const invalid of ['no',null,0]) expect(()=>createSessionStore({sessionsDir,createSessionsDir:invalid as any})).toThrow(TypeError);
  const strict=createSessionStore({sessionsDir,createSessionsDir:false});
  for(const operation of ['acquire','acquireManagement','delete'] as const){
   await expect(strict[operation](id)).rejects.toThrow(/may not create it/);await absent(clone);
  }
  const lease=await createSessionStore({sessionsDir}).acquire(id);
  expect((await stat(sessionsDir)).mode&0o777).toBe(0o700);
  await lease.initializeSettledWithPredecessor(freshBoundary() as any);await lease.release();
  const again=await strict.acquire(id);
  const first=await again.importAsset({bytes:Buffer.from('one'),mimeType:'text/plain'});
  const second=await again.importAsset({bytes:Buffer.from('two'),mimeType:'text/plain'});
  const prior=await again.read();const attemptId=randomUUID();
  await again.beginTurn({input:'',attachments:[first,second],attemptId,attemptedExecutionProjection:prior!.lastAppliedExecutionProjection});
  await again.discard({attemptId});await again.release();
  expect((await strict.validate(id)).resumable).toBe(true);
  const management=await strict.acquireManagement(id);await management.release();
  await strict.delete(id);
  expect((await readdir(sessionsDir)).filter((name)=>name.startsWith(id))).toEqual([]);
 });

 it('keeps the default store recreating a directory removed during a held acquisition',async()=>{
  const {clone,sessionsDir}=await prepared();const hold=heldListing(sessionsDir);
  const store=createSessionStore({sessionsDir,fsOps:hold.fsOps});
  const pending=store.acquire(randomUUID());await hold.atHold;await rm(clone,{recursive:true});hold.resume();
  await (await pending).release();
  expect((await lstat(sessionsDir)).mode&0o777).toBe(0o700);
 });

 it.each([
  ['acquire','removed'],['acquire','moved'],
  ['acquireManagement','removed'],['acquireManagement','moved'],
  ['delete','removed'],['delete','moved'],
 ] as const)('%s leaves a directory %s during the held acquisition absent, then succeeds once it is restored',async(operation,change)=>{
  const {clone,sessionsDir,moved}=await prepared();const hold=heldListing(sessionsDir);
  const store=createSessionStore({sessionsDir,createSessionsDir:false,fsOps:hold.fsOps});const id=randomUUID();
  const pending=store[operation](id);await hold.atHold;
  if(change==='removed')await rm(clone,{recursive:true});else await rename(clone,moved);
  hold.resume();
  await expect(pending).rejects.toThrow(/may not create it/);await absent(clone);
  if(change==='moved')expect(await readdir(join(moved,'sessions'))).toEqual([]);
  await mkdir(sessionsDir,{recursive:true,mode:0o700});await chmod(sessionsDir,0o700);
  const retried:any=await store[operation](id);await retried?.release();
  expect((await readdir(sessionsDir)).filter((name)=>name.startsWith(`.${id}.lock.retired.`))).toHaveLength(1);
 });

 it('reports a deletion failure past the failed lease release once the directory disappears',async()=>{
  const {clone,sessionsDir}=await prepared();const id=randomUUID();const leaseDir=join(sessionsDir,`.${id}.lock`);let vanished=false;
  const store=createSessionStore({sessionsDir,createSessionsDir:false,fsOps:{async lstat(path:any,options?:StatOptions){
   if(!vanished&&path===leaseDir&&new Error().stack?.includes('assertOwner')){vanished=true;await rm(clone,{recursive:true});}
   return lstat(path,options);
  }}});
  const failure=await store.delete(id).then(()=>undefined,(error)=>error);
  expect(vanished).toBe(true);expect(failure).toBeInstanceOf(AggregateError);
  expect(failure.errors[0].code).toBe('ENOENT');expect(failure.errors).toHaveLength(2);await absent(clone);
 });

 it('refuses record and asset writes through a held lease after the directory disappears',async()=>{
  const {clone,sessionsDir}=await prepared();const id=randomUUID();const assetOwner=randomUUID();
  let vanishAtRecordWrite=false;let ownerChecks=-1;
  const ownerFile=join(sessionsDir,`.${assetOwner}.lock`,'owner.json');
  const store=createSessionStore({sessionsDir,createSessionsDir:false,fsOps:{async lstat(path:any,options?:StatOptions){
   // The record writer's directory check is the await held here.
   if(vanishAtRecordWrite&&path===sessionsDir&&new Error().stack?.includes('ensurePrivateDirectory')){vanishAtRecordWrite=false;await rm(clone,{recursive:true});}
   const result=await lstat(path,options);
   // The asset import's owner check ends with the second owner-file check.
   if(ownerChecks>=0&&path===ownerFile&&++ownerChecks===2){ownerChecks=-1;await rm(clone,{recursive:true});}
   return result;
  }}});
  const lease=await store.acquire(id);await lease.initializeSettledWithPredecessor(freshBoundary() as any);
  const prior=await lease.read();vanishAtRecordWrite=true;
  await expect(lease.beginTurn({input:'next',attemptId:randomUUID(),attemptedExecutionProjection:prior!.lastAppliedExecutionProjection})).rejects.toThrow(/may not create it/);
  expect(vanishAtRecordWrite).toBe(false);await absent(clone);
  await expect(lease.release()).rejects.toThrow();await absent(clone);
  await mkdir(sessionsDir,{recursive:true,mode:0o700});await chmod(sessionsDir,0o700);
  const owner=await store.acquire(assetOwner);ownerChecks=0;
  await expect(owner.importAsset({bytes:Buffer.from('late'),mimeType:'text/plain'})).rejects.toThrow(/ENOENT/);
  expect(ownerChecks).toBe(-1);await absent(clone);
 });

 it('reports the primary failure when the directory moves after staging',async()=>{
  const {clone,sessionsDir,moved}=await prepared();let staged=false;
  const store=createSessionStore({sessionsDir,createSessionsDir:false,fsOps:{async mkdir(path:any,options:any){
   const result=await mkdir(path,options);
   if(!staged&&String(path).includes('.lock.stage.')){staged=true;await rename(clone,moved);}
   return result;
  }}});
  const id=randomUUID();const failure=await store.acquire(id).then(()=>undefined,(error)=>error);
  expect(staged).toBe(true);expect(failure).not.toBeInstanceOf(AggregateError);
  expect(failure.message).toMatch(/^cannot acquire Captain session .* lease: ENOENT: .*chmod/);
  await absent(clone);
  await rename(moved,clone);const retried=await store.acquire(id);await retried.release();
 });
});
