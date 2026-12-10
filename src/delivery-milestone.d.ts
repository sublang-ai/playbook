import type { AnyStateMachine } from 'xstate';
import type { PlaybookDeliveryMilestone, PlaybookDeliveryRecord } from './runtime.js';
import type { XStateOutcomeAuthoritySpec } from './xstate-playbook-runtime.js';
export interface DeliveryMilestoneSelector {
    readonly name: string;
    readonly from: 'context' | 'result';
    readonly path: readonly string[];
}
export interface CompiledDeliveryMilestone {
    readonly key: string;
    readonly meaning: string;
    readonly complete: boolean;
    readonly identifiers: readonly DeliveryMilestoneSelector[];
    readonly actor: 'script' | 'player' | 'playbook';
    readonly source: string;
    /** XState's resolved invocation ID, including when the artifact omits id. */
    readonly invokeId: string;
    readonly acceptedOutcome?: string;
}
export interface CompiledDeliveryMilestones {
    readonly hasMilestones: boolean;
    /** Look up an action object from a selected XState transition. */
    get(action: unknown): CompiledDeliveryMilestone | undefined;
    /** Recognize an action validated as a path reset at compilation. */
    isReset(action: unknown): boolean;
    /** Look up a relay by its published playbook state ID. */
    relays(stateId: string): boolean;
}
/** Validate raw declarations and index relay state IDs and the action objects
 * XState retains in selected transitions, including on a machine cloned by `provide`. */
export declare function compileDeliveryMilestones(machine: AnyStateMachine, authority: XStateOutcomeAuthoritySpec): CompiledDeliveryMilestones;
/** Apply local and relayed, validated milestones in their admission order. */
export declare function mergeDeliveryMilestones(existing: readonly PlaybookDeliveryMilestone[], incoming: readonly PlaybookDeliveryMilestone[]): readonly PlaybookDeliveryMilestone[];
/** Fold validated child evidence into the parent's scope. */
export declare function mergeDeliveryRecords(parent: PlaybookDeliveryRecord, child: PlaybookDeliveryRecord, relay: boolean): PlaybookDeliveryRecord;
