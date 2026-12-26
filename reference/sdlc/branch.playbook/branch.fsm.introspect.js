// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
function rawConfig(machine) {
    return machine.config;
}
function arms(value) {
    if (value === undefined || value === null)
        return [];
    return (Array.isArray(value) ? value : [value]);
}
function targetName(target) {
    const value = String(target ?? '');
    return value.startsWith('#') ? value.slice(1) : value;
}
function transitions(value) {
    return arms(value).map((arm, index) => ({
        index,
        target: targetName(arm.target),
        ...(arm.guard === undefined ? {} : { guard: arm.guard }),
        actions: arm.actions,
    }));
}
const EMPTY_CONTEXT = {};
function enumerateStates(machine, actor) {
    const states = rawConfig(machine).states ?? {};
    return Object.entries(states).flatMap(([stateId, state]) => {
        const invoke = state.invoke;
        if (invoke?.src !== actor || invoke.input === undefined)
            return [];
        const getInput = (context) => invoke.input?.({ context });
        const input = getInput(EMPTY_CONTEXT);
        return [
            {
                stateId,
                sourceItem: input.sourceItem,
                getInput,
                transitions: transitions(invoke.onDone),
            },
        ];
    });
}
export function enumeratePlayerStates(machine) {
    return enumerateStates(machine, 'player');
}
export function enumerateScriptStates(machine) {
    return enumerateStates(machine, 'script');
}
export function enumerateAwaitBossReply(machine) {
    const on = rawConfig(machine).states?.awaitBossReply?.on ?? {};
    return {
        stateId: 'awaitBossReply',
        bossReplyTransitions: transitions(on.BOSS_REPLY),
    };
}
/** What each parked state takes a request with, and where it leads. */
export function enumerateRequestEvents(machine) {
    return Object.fromEntries(Object.entries(rawConfig(machine).states ?? {}).flatMap(([stateId, state]) => Object.entries(state.on ?? {})
        .filter(([event]) => event !== 'BOSS_REPLY')
        .map(([event, value]) => [
        stateId,
        { event, target: targetName(arms(value)[0]?.target) },
    ])));
}
/**
 * The state that cites `item`. A compile may name its states anew while the
 * item numbers stay, so the suites tell calls apart by item.
 */
export function stateOf(machine, item) {
    const found = [
        ...enumeratePlayerStates(machine),
        ...enumerateScriptStates(machine),
    ].filter(({ sourceItem }) => sourceItem.toLowerCase() === item);
    if (found.length !== 1)
        throw new Error(`${found.length} states cite ${item}`);
    return found[0].stateId;
}
