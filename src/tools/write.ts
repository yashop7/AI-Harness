import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { type Tool } from "../types";
import { assertReadAndUnchanged, markRead, requireString, resolvePath } from "./util";

export const writeTool: Tool = {
  name: "write",
  description:
    "Create a new file, or replace an existing file's whole content. " +
    "To change part of a file, use edit instead. " +
    "An existing file must be read first. Missing parent folders are created.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to the file, absolute or relative to the current folder" },
      content: { type: "string", description: "The full content to write" },
    },
    required: ["path", "content"],
  },

  async execute(args) {
    const fullPath = resolvePath(args.path);
    const content = requireString(args, "content");

    const file = Bun.file(fullPath);
    const existed = await file.exists();
    if (existed) {
      if ((await file.stat()).isDirectory()) throw new Error(`${fullPath} is a directory`);
      await assertReadAndUnchanged(fullPath); // never overwrite a file the model has not seen
    }

    await mkdir(dirname(fullPath), { recursive: true });
    await Bun.write(fullPath, content);
    markRead(fullPath, (await file.stat()).mtimeMs); // the model knows the new content, so later edits are allowed

    const lineCount = content === "" ? 0 : content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
    return `${existed ? "Overwrote" : "Created"} ${fullPath} (${lineCount} lines)`;
  },
};
