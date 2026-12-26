import type { Node } from '@babel/types';
type ChildFunction = Extract<Node, {
    type: 'ArrowFunctionExpression' | 'FunctionExpression' | 'ObjectMethod';
}>;
type Json = null | boolean | number | string | Json[] | {
    [key: string]: Json;
};
type Piece = {
    text: string;
    operand?: Json;
};
type ClosedText = {
    bytes: string;
    pieces?: readonly Piece[];
};
export declare function ownChildData(value: unknown, key: string): unknown;
export declare function unwrapLiteralExpression(node: Node): Node;
export declare function inspectLoadedFunction(input: unknown): ChildFunction | undefined;
export declare function createChildInputInspector(sourceText: string | undefined): (input: unknown, path: readonly string[], index: number) => InspectedChildInput;
interface CoverageInput {
    result?: Record<string, string>;
    /** Whether a script keeps its output, where the binding settles it. */
    keepStdout?: boolean;
    role?: string;
    player?: string;
    delegated?: boolean;
}
/** Recover only fields fixed at the exact loaded invocation binding. */
export declare function createCoverageInputInspector(sourceText?: string): {
    (input: unknown, actor: 'captain' | 'player' | 'script', path: readonly string[], index: number): CoverageInput;
    allowsUndefined: (fn: ChildFunction) => boolean;
};
export interface InspectedChildInput {
    fields: Record<string, unknown>;
    unknown: ReadonlySet<string>;
    text?: ClosedText;
    invalid?: boolean;
}
export declare function checkLiteralChildText(prompt: string, actual: ClosedText | undefined): {
    findings: string[];
    advisories: string[];
};
export {};
