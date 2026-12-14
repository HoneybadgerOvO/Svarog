declare module "node:test" {
  export default function test(name: string, fn: () => void | Promise<void>): void;
}

declare module "node:assert/strict" {
  const assert: {
    ok(value: unknown, message?: string): asserts value;
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    deepEqual(actual: unknown, expected: unknown, message?: string): void;
  };
  export default assert;
}

declare module "node:child_process" {
  export interface ReadableStream {
    setEncoding(enc: string): void;
    on(event: "data", cb: (chunk: string) => void): this;
  }
  export interface WritableStream {
    write(data: string): boolean;
    end(): void;
  }
  export interface ChildProcess {
    stdin: WritableStream;
    stdout: ReadableStream;
    stderr: ReadableStream;
    kill(): boolean;
    on(event: "exit", cb: (code: number | null) => void): this;
    on(event: "error", cb: (err: Error) => void): this;
  }
  export function spawn(
    command: string,
    args: string[],
    options?: { env?: Record<string, string | undefined>; stdio?: [string, string, string] }
  ): ChildProcess;
}

declare module "node:fs" {
  export function mkdtempSync(prefix: string): string;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string, encoding: "utf8"): string;
}

declare module "node:os" {
  export function tmpdir(): string;
}

declare module "node:path" {
  export function join(...paths: string[]): string;
  export function resolve(...paths: string[]): string;
}

declare const process: {
  env: Record<string, string | undefined>;
  execPath: string;
};

declare const __dirname: string;
