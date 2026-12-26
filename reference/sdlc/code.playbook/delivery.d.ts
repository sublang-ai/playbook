import type { PlaybookDeliveryRecord } from '../../../src/runtime.js';
export interface DeliveryProjection {
    readonly rootSessionId: string;
    readonly command: string;
    readonly complete: boolean;
    readonly milestones: PlaybookDeliveryRecord['milestones'];
}
/** The current request's milestones, in the order reached (delivered-runs-2). */
export declare function projectDelivery(rootSessionId: string, command: string, record: PlaybookDeliveryRecord | undefined): DeliveryProjection | undefined;
/** Bounded delivery lines for a stop or a normal finish (delivered-runs-3, -9). */
export declare function renderDelivery(projection: Pick<DeliveryProjection, 'command' | 'milestones'>): string[];
