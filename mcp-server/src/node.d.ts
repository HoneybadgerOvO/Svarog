declare module "node:fs" {
  export interface Dirent {
    name: string;
    isDirectory(): boolean;
    isFile(): boolean;
  }
  export interface Stats {
    size: number;
    mtimeMs: number;
    isDirectory(): boolean;
    isFile(): boolean;
  }
  export function existsSync(path: string): boolean;
  export function statSync(path: string): Stats;
  export function mkdirSync(path: string, opts?: { recursive?: boolean }): void;
  export function readdirSync(path: string, opts?: { withFileTypes?: boolean }): Dirent[];
  export function readFileSync(path: string, encoding: "utf8" | "utf-8"): string;
  export function writeFileSync(path: string, data: string, encoding?: "utf8" | "utf-8"): void;
  export function rmSync(path: string, opts?: { force?: boolean; recursive?: boolean }): void;
}

declare module "node:path" {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export function dirname(p: string): string;
  export function basename(p: string): string;
  export function relative(from: string, to: string): string;
}

declare module "node:readline" {
  export interface Interface {
    on(event: "line", cb: (line: string) => void): this;
    on(event: "close", cb: () => void): this;
  }
  export function createInterface(opts: { input: unknown; crlfDelay?: number }): Interface;
}

declare var __dirname: string;

declare var process: {
  argv: string[];
  cwd(): string;
  env: Record<string, string | undefined>;
  stdin: unknown;
  stdout: { write(chunk: string): boolean };
  stderr: { write(chunk: string): boolean };
  exit(code?: number): never;
};
