import { resolve } from "node:path";
import { type Tool } from "../types";

const DEFAULT_LIMIT = 2000;     // max lines per read
const MAX_LINE_LENGTH = 2000;   // truncate absurdly long lines
const MAX_BYTES = 10 * 1024 * 1024;

export const readTool: Tool = {
  name: "read",
  description:
    "Read a text file and return its contents with line numbers (format: '  12\\t<line>'). " +
    `Returns at most ${DEFAULT_LIMIT} lines by default; use offset/limit to page through large files. ` +
    "Line numbers are for reference only and are not part of the file.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to the file, absolute or relative to the current folder" },
      offset: { type: "number", description: "1-based line number to start from (default 1)" },
      limit: { type: "number", description: `Max number of lines to return (default ${DEFAULT_LIMIT})` },
    },
    required: ["path"],
  },

  async execute(args) {
    if (typeof args.path !== "string" || !args.path.trim()) {
      throw new Error("`path` must be a non-empty string");
    }
    const fullPath = resolve(process.cwd(), args.path);
    const file = Bun.file(fullPath);

    if (!(await file.exists())) {
      throw new Error(`File not found: ${fullPath}`); // Bun.file().exists() is false for directories too
    }
    if (file.size > MAX_BYTES) {
      throw new Error(`File is ${(file.size / 1e6).toFixed(1)} MB; too large. Use bash (head/grep) instead.`);
    }

    const text = await file.text();
    if (text.includes("\0")) return `${fullPath} appears to be a binary file; not shown.`;
    if (text.length === 0) return `${fullPath} is empty.`;

    const lines = text.split("\n"); // Breaking into lines
    if (lines.at(-1) === "") lines.pop(); // trailing newline

    const offset = Math.max(1, Math.floor(Number(args.offset) || 1));
    const limit = Math.max(1, Math.floor(Number(args.limit) || DEFAULT_LIMIT));
    if (offset > lines.length) {
      throw new Error(`offset ${offset} is past end of file (${lines.length} lines)`);
    }

    const slice = lines.slice(offset - 1, offset - 1 + limit); // Example: offset=10, limit=5 → slice(9, 14) → lines 10 se 14 tak.
    const width = String(offset + slice.length - 1).length;
    const body = slice
      .map((line, i) => {
        const l = line.length > MAX_LINE_LENGTH ? line.slice(0, MAX_LINE_LENGTH) + " …[line truncated]" : line;
        return `${String(offset + i).padStart(width)}\t${l}`;
      })
      .join("\n");

    const end = offset + slice.length - 1;
    const footer = end < lines.length
      ? `\n\n[showing lines ${offset}-${end} of ${lines.length}; call read with offset=${end + 1} to continue]`
      : "";
    return body + footer;
  },
};