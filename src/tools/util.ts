import { resolve } from "node:path";

// Shared helpers for the file tools, so every tool resolves paths, numbers lines
// and reports errors the same way.

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // refuse to load files bigger than this
export const MAX_LINE_LENGTH = 2000;            // cut absurdly long lines (minified code)

// Turn the model's path (relative or absolute) into an absolute path
export function resolvePath(path: unknown): string {
  if (typeof path !== "string" || !path.trim()) {
    throw new Error("`path` must be a non-empty string");
  }
  return resolve(process.cwd(), path);
}

// Read a required string argument, or throw a clear error for the model
export function requireString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string") throw new Error(`\`${key}\` must be a string`);
  return value;
}

// Read an optional positive integer argument (bad values fall back to the default)
export function positiveInt(value: unknown, fallback: number, max = Infinity): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

// ---------------------------------------------------------------------------
// "Has the model read this file?" record.
// edit and write refuse to change a file the model has not read, or one that
// changed on disk after it was read (so we never overwrite the user's changes).
// ---------------------------------------------------------------------------
const readFiles = new Map<string, number>(); // absolute path -> mtime (ms) when read

export function markRead(fullPath: string, mtimeMs: number) {
  readFiles.set(fullPath, mtimeMs);
}

export async function assertReadAndUnchanged(fullPath: string) {
  const readAt = readFiles.get(fullPath);
  if (readAt === undefined) {
    throw new Error(`You must read ${fullPath} before changing it. Use the read tool first.`);
  }
  const { mtimeMs } = await Bun.file(fullPath).stat();
  if (mtimeMs !== readAt) {
    throw new Error(`${fullPath} changed on disk since you read it. Read it again before changing it.`);
  }
}

// ---------------------------------------------------------------------------
// Loading a text file with all the safety checks
// ---------------------------------------------------------------------------
export type LoadedFile = { text: string; lines: string[]; mtimeMs: number };

export async function loadTextFile(fullPath: string): Promise<LoadedFile> {
  const file = Bun.file(fullPath);
  let stats;
  try {
    stats = await file.stat();
  } catch {
    throw new Error(`File not found: ${fullPath}`);
  }
  if (stats.isDirectory()) {
    throw new Error(`${fullPath} is a directory, not a file. Use glob or bash ls to list it.`);
  }
  if (stats.size > MAX_FILE_BYTES) {
    throw new Error(`File is ${(stats.size / 1e6).toFixed(1)} MB; too large. Use grep, head or tail instead.`);
  }

  const text = await file.text();
  if (text.includes("\0")) throw new Error(`${fullPath} appears to be a binary file; not shown.`);

  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop(); // the newline at the end of the file is not an extra line
  return { text, lines, mtimeMs: stats.mtimeMs };
}

// Format lines like `cat -n`: right-aligned line number, a tab, then the line
export function numberLines(lines: string[], firstLineNumber: number): string {
  const width = String(firstLineNumber + lines.length - 1).length;
  return lines
    .map((line, i) => {
      const l = line.length > MAX_LINE_LENGTH ? line.slice(0, MAX_LINE_LENGTH) + " …[line truncated]" : line;
      return `${String(firstLineNumber + i).padStart(width)}\t${l}`;
    })
    .join("\n");
}
