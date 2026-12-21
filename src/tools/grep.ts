import { relative } from "node:path";
import { type Tool } from "../types";
import { positiveInt, requireString, resolvePath } from "./util";

const DEFAULT_LIMIT = 200; // max output lines (files, matches or counts)
const MAX_LIMIT = 2000;
const TIMEOUT_MS = 30_000;

type Mode = "files" | "content" | "count";

export const grepTool: Tool = {
  name: "grep",
  description:
    "Search file contents with a regular expression (ripgrep syntax). Skips .gitignore'd files and .git. " +
    "output_mode: 'files' (default) lists matching files; 'content' shows matching lines as path:line:text; " +
    "'count' shows matches per file. Start with 'files', then use 'content' or read on the files you need.",
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "Regular expression to search for" },
      path: { type: "string", description: "File or folder to search (default: current folder)" },
      glob: { type: "string", description: "Only search files matching this glob, e.g. '*.ts' or 'src/**/*.tsx'" },
      output_mode: { type: "string", enum: ["files", "content", "count"], description: "What to return (default 'files')" },
      ignore_case: { type: "boolean", description: "Case-insensitive search (default false)" },
      context: { type: "number", description: "Lines of context around each match, content mode only (default 0)" },
      limit: { type: "number", description: `Max output lines (default ${DEFAULT_LIMIT})` },
    },
    required: ["pattern"],
  },

  async execute(args) {
    const pattern = requireString(args, "pattern");
    // relative path, so results read "src/x.ts:12" instead of a long absolute path (saves tokens on every line)
    const searchPath = args.path === undefined ? "." : relative(process.cwd(), resolvePath(args.path)) || ".";
    const mode: Mode = args.output_mode === "content" || args.output_mode === "count" ? args.output_mode : "files";
    const limit = positiveInt(args.limit, DEFAULT_LIMIT, MAX_LIMIT);

    const rgArgs = ["rg", "--color=never", "--max-columns=300", "--max-columns-preview", "--glob=!.git"];
    if (mode === "files") rgArgs.push("--files-with-matches");
    if (mode === "count") rgArgs.push("--count");
    if (mode === "content") {
      rgArgs.push("--line-number", "--no-heading", "--with-filename");
      const context = positiveInt(args.context, 0, 20);
      if (context > 0) rgArgs.push(`--context=${context}`);
    }
    if (args.ignore_case === true) rgArgs.push("--ignore-case");
    if (typeof args.glob === "string" && args.glob) rgArgs.push(`--glob=${args.glob}`);
    // -e so a pattern starting with "-" is not read as a flag; -- so the path is never a flag
    rgArgs.push("-e", pattern, "--", searchPath);

    let proc;
    try {
      proc = Bun.spawn(rgArgs, { cwd: process.cwd(), stdout: "pipe", stderr: "pipe", timeout: TIMEOUT_MS });
    } catch {
      throw new Error("ripgrep (rg) is not installed. Use bash with grep -rn instead.");
    }
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    // rg exit codes: 0 = found, 1 = nothing found, 2 = error (bad regex, missing path)
    if (proc.signalCode) throw new Error(`grep timed out after ${TIMEOUT_MS / 1000}s; narrow the path or glob`);
    if (code === 1) return `No matches for ${pattern}`;
    if (code !== 0) throw new Error(stderr.trim() || `ripgrep failed with exit code ${code}`);

    const lines = stdout.trimEnd().split("\n");
    const shown = lines.slice(0, limit).join("\n");
    return lines.length > limit
      ? `${shown}\n\n[showing ${limit} of ${lines.length} lines; narrow the pattern, path or glob, or raise limit]`
      : shown;
  },
};
