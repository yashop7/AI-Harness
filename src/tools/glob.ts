import { relative } from "node:path";
import { type Tool } from "../types";
import { positiveInt, requireString, resolvePath } from "./util";

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;
const MAX_SCANNED = 20_000; // stop walking huge trees
const SKIP_DIRS = ["node_modules", ".git", "dist", "build", ".next"];

export const globTool: Tool = {
  name: "glob",
  description:
    "Find files by name pattern, e.g. 'src/**/*.ts' or '**/*.test.ts'. " +
    "Returns matching file paths, most recently modified first. " +
    `Skips ${SKIP_DIRS.join(", ")} unless the pattern names them. Use grep to search file contents.`,
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "Glob pattern, e.g. '**/*.ts'" },
      path: { type: "string", description: "Folder to search in (default: current folder)" },
      limit: { type: "number", description: `Max number of results (default ${DEFAULT_LIMIT})` },
    },
    required: ["pattern"],
  },

  async execute(args) {
    const pattern = requireString(args, "pattern");
    const cwd = args.path === undefined ? process.cwd() : resolvePath(args.path);
    const limit = positiveInt(args.limit, DEFAULT_LIMIT, MAX_LIMIT);

    let dirStats;
    try {
      dirStats = await Bun.file(cwd).stat();
    } catch {
      throw new Error(`Folder not found: ${cwd}`);
    }
    if (!dirStats.isDirectory()) throw new Error(`${cwd} is a file, not a folder`);

    // Skip heavy folders, unless the model asked for them by name
    const skip = SKIP_DIRS.filter((d) => !pattern.includes(d));
    const isSkipped = (p: string) => p.split("/").some((part) => skip.includes(part));

    const found: string[] = [];
    let hitScanLimit = false;
    for await (const p of new Bun.Glob(pattern).scan({ cwd, onlyFiles: true, dot: pattern.includes("/.") || pattern.startsWith(".") })) {
      if (isSkipped(p)) continue;
      found.push(p);
      if (found.length >= MAX_SCANNED) { hitScanLimit = true; break; }
    }
    if (found.length === 0) return `No files match ${pattern} in ${cwd}`;

    // Most recently modified first: those are usually the files being worked on
    const withTimes = await Promise.all(
      found.map(async (p) => {
        const full = `${cwd}/${p}`;
        try { return { p: full, t: (await Bun.file(full).stat()).mtimeMs }; }
        catch { return { p: full, t: 0 }; }
      }),
    );
    withTimes.sort((a, b) => b.t - a.t);

    const shown = withTimes.slice(0, limit).map(({ p }) => relative(process.cwd(), p) || p);
    let out = shown.join("\n");
    if (withTimes.length > limit) {
      out += `\n\n[showing ${limit} of ${hitScanLimit ? "more than " : ""}${withTimes.length} files; use a narrower pattern or raise limit]`;
    }
    return out;
  },
};
