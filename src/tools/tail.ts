import { type Tool } from "../types";
import { loadTextFile, markRead, numberLines, positiveInt, resolvePath } from "./util";

const DEFAULT_LINES = 50;
const MAX_LINES = 2000;

export const tailTool: Tool = {
  name: "tail",
  description:
    `Show the last lines of a text file, with their real line numbers (default ${DEFAULT_LINES}, max ${MAX_LINES}). ` +
    "Good for logs, where the newest entries and errors are at the end.",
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
    const start = Math.max(0, lines.length - n);
    const header = start > 0 ? `[showing lines ${start + 1}-${lines.length} of ${lines.length}]\n\n` : "";
    return header + numberLines(lines.slice(start), start + 1);
  },
};
