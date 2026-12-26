export declare const SCRIPT_OUTPUT_TAIL_BYTES = 16384;
/** The two descriptors of a pipe: its read end and its write end. */
export interface ScriptOutputPipe {
    readonly read: number;
    readonly write: number;
}
/**
 * A pipe of the kernel's own for a command's output (DR-106).
 * Node's `pipe` stdio is a socket pair, and Linux refuses to open a socket
 * again by path, so a command that writes to `/dev/stderr` fails on one. A
 * FIFO opened at both ends is a pipe, and stays one once its name is gone.
 * None on native Windows, where Git's `sh` opens by path only a pipe of
 * its own making, and none where the FIFO cannot be made: the caller then
 * has the step's shell make the pipe.
 */
export declare function openScriptOutputPipe(): Promise<ScriptOutputPipe | undefined>;
/** Closes this process's copies of a pipe's two ends. */
export declare function closeScriptOutputPipe(pipe: ScriptOutputPipe | undefined): void;
/**
 * A Windows code page that serves a system as both its ANSI and its OEM
 * code page (DR-106): the label of the decoder that reads it and, where
 * its characters take one or two bytes, the bytes that open a two-byte one.
 */
export interface ScriptOutputCodePage {
    readonly label: string;
    readonly opensTwoBytes?: (byte: number) => boolean;
}
export declare const SCRIPT_OUTPUT_CODE_PAGES: Readonly<Record<string, ScriptOutputCodePage>>;
/**
 * The code page this system's script output is read in, on native Windows
 * where the system has one supported code page for both forms. A system
 * whose ANSI and OEM code pages differ has no single reading of a
 * non-UTF-8 line, so it gets none; neither does one whose registry or
 * decoder is unavailable. Neither value changes while the system runs, so
 * the registry is asked once per process.
 */
export declare function readSystemCodePage(): Promise<ScriptOutputCodePage | undefined>;
/**
 * The bounded record of what a script wrote (DR-106): the last
 * `SCRIPT_OUTPUT_TAIL_BYTES` captured bytes in arrival order, read as text
 * once. NUL goes last, so a UTF-16 line of ASCII text reads as its text and
 * no record holds U+0000.
 */
export declare function createScriptOutputTail(codePage: ScriptOutputCodePage | undefined): {
    push(chunk: Buffer): void;
    read(): {
        output: string;
        outputTruncated: boolean;
    };
};
/** The longest standard output a step may keep (playbook-runtime-116). */
export declare const KEPT_STDOUT_BYTES = 16384;
/** Whether a saved value is one that a step could have kept (recovery-2). */
export declare function isKeptStdout(value: unknown): value is string;
/** The complete standard output a step keeps (playbook-runtime-116). */
export declare function createKeptStdout(): {
    push(chunk: Buffer): void;
    /**
     * The output as text, or an error saying why it is no value. The bytes
     * cannot tell whether they are all of it, so the caller says.
     */
    read(whole: boolean): string;
};
