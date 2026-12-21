import { type Tool } from "../types";
import { loadTextFile, markRead, numberLines, positiveInt, resolvePath } from "./util";

const DEFAULT_LINES = 50;
const MAX_LINES = 2000;

export const headTool: Tool = {
  name: "head",
  description:
    `Show the first lines of a text file, with line numbers (default ${DEFAULT_LINES}, max ${MAX_LINES}). ` +
    "Good for a quick look at imports, headers or the start of a log.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to the file, absolute or relative to the current folder" },
      lines: { type: "number", description: `How many lines to show (default ${DEFAULT_LINES})` },
    },
    required: ["path"],
  },

  async execute(args) {
    const fullPath = resolvePath(args.path);
    const { lines, mtimeMs } = await loadTextFile(fullPath);
    markRead(fullPath, mtimeMs);
    if (lines.length === 0) return `${fullPath} is empty.`;

    const n = positiveInt(args.lines, DEFAULT_LINES, MAX_LINES);
    const slice = lines.slice(0, n);
    const footer = slice.length < lines.length
      ? `\n\n[showing lines 1-${slice.length} of ${lines.length}]`
      : "";
    return numberLines(slice, 1) + footer;
  },
};
