import { readFile } from "node:fs/promises";
import { type Tool } from "../types";
import { resolve } from "node:path";

// we are here reading the whole file and just returning the content
export const readTool: Tool = {
    name: "read",
    description: "read the text file and return it's contents",
    parameters: {
        type: "object",
        properties: {
            path: { type: "string", description: "part to the file, relative to the current folder" }
        },
        required: ['path']
    },
    async execute(args) {
        // used the readFile from the node promises, if used the orignal, then there will be callbacks, when readFile is execeuted
        return readFile(resolve(process.cwd(), String(args.path)), "utf8");
    }
}
