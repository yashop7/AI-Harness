import { type Tool } from "../types";
import { loadTextFile, markRead, numberLines, positiveInt, resolvePath } from "./util";

const DEFAULT_LIMIT = 2000; // max lines per read

export const readTool: Tool = {
  name: "read",
  description:
    "Read a text file and return its contents with line numbers (format: '  12\\t<line>'). " +
    `Returns at most ${DEFAULT_LIMIT} lines by default; use offset/limit to page through large files. ` +
    "Line numbers are for reference only and are not part of the file. " +
    "You must read a file before you edit or overwrite it.",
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
    const fullPath = resolvePath(args.path);
    const { lines, mtimeMs } = await loadTextFile(fullPath);
    markRead(fullPath, mtimeMs); // edit/write check this

    if (lines.length === 0) return `${fullPath} is empty.`;

    const offset = positiveInt(args.offset, 1);
    const limit = positiveInt(args.limit, DEFAULT_LIMIT);
    if (offset > lines.length) {
      throw new Error(`offset ${offset} is past end of file (${lines.length} lines)`);
    }

    const slice = lines.slice(offset - 1, offset - 1 + limit);
    const end = offset + slice.length - 1;
    const footer = end < lines.length
      ? `\n\n[showing lines ${offset}-${end} of ${lines.length}; call read with offset=${end + 1} to continue]`
      : "";
    return numberLines(slice, offset) + footer;
  },
};
