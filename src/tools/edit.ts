import { type Tool } from "../types";
import { assertReadAndUnchanged, loadTextFile, markRead, numberLines, requireString, resolvePath } from "./util";

const CONTEXT_LINES = 3; // lines shown above and below the change in the result

export const editTool: Tool = {
  name: "edit",
  description:
    "Replace an exact piece of text in a file. old_string must match the file exactly, " +
    "including whitespace and indentation, and must not include the line numbers shown by read. " +
    "old_string must appear exactly once unless replace_all is true; add surrounding lines to make it unique. " +
    "The file must be read first.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to the file, absolute or relative to the current folder" },
      old_string: { type: "string", description: "The exact text to replace" },
      new_string: { type: "string", description: "The text to put in its place (empty string deletes old_string)" },
      replace_all: { type: "boolean", description: "Replace every occurrence (default false)" },
    },
    required: ["path", "old_string", "new_string"],
  },

  async execute(args) {
    const fullPath = resolvePath(args.path);
    const oldString = requireString(args, "old_string");
    const newString = requireString(args, "new_string");
    const replaceAll = args.replace_all === true;

    if (oldString === "") throw new Error("old_string must not be empty. To create a file, use write.");
    if (oldString === newString) throw new Error("old_string and new_string are the same; nothing to change.");

    await assertReadAndUnchanged(fullPath);
    const { text } = await loadTextFile(fullPath);

    const count = text.split(oldString).length - 1;
    if (count === 0) {
      throw new Error("old_string was not found in the file. Read the file again and copy the text exactly.");
    }
    if (count > 1 && !replaceAll) {
      throw new Error(
        `old_string appears ${count} times. Include more surrounding lines to make it unique, or set replace_all to true.`,
      );
    }

    // split/join instead of String.replace: replace() treats "$&", "$1" in new_string as special patterns
    const firstIndex = text.indexOf(oldString);
    const updated = text.split(oldString).join(newString);

    await Bun.write(fullPath, updated);
    markRead(fullPath, (await Bun.file(fullPath).stat()).mtimeMs);

    // Show the first changed spot with a few lines around it, so the model can check its work
    const updatedLines = updated.split("\n");
    if (updatedLines.length > 1 && updatedLines.at(-1) === "") updatedLines.pop(); // trailing newline is not a line
    const startLine = text.slice(0, firstIndex).split("\n").length; // 1-based line where the change starts
    const changedLineCount = newString.split("\n").length;
    const from = Math.max(1, startLine - CONTEXT_LINES);
    const to = Math.min(updatedLines.length, startLine + changedLineCount - 1 + CONTEXT_LINES);
    const snippet = numberLines(updatedLines.slice(from - 1, to), from);

    const what = count > 1 ? `Replaced ${count} occurrences` : "Edited";
    return `${what} in ${fullPath}. ${count > 1 ? "First change" : "Result"}:\n${snippet}`;
  },
};
