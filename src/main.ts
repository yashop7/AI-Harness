import Anthropic from "@anthropic-ai/sdk";
import { parseArgs } from "node:util";
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { getProvider } from "./providers";
import type { Message, AssistantMessage } from "./types";
import { readTool } from "./tools/read";
import { bashTool } from "./tools/bash";
import { writeTool } from "./tools/write";
import { editTool } from "./tools/edit";
import { grepTool } from "./tools/grep";
import { globTool } from "./tools/glob";
import { headTool } from "./tools/head";
import { tailTool } from "./tools/tail";
import { runAgent } from "./agent/loop";

config({
  path: fileURLToPath(new URL("../.env", import.meta.url)),
  quiet: true,
});

const tools = [readTool, writeTool, editTool, grepTool, globTool, headTool, tailTool, bashTool];

//Use -- for full option names and - for one-letter short names:
const { values } = parseArgs({
  options: {
    prompt: { type: "string", short: "p" },
    provider: { type: "string", default: "anthropic" },
    model: { type: "string", short: "m" }
  }
})


if (!values.prompt) {
  console.error("Please provide some prompt");
  process.exit(1);
}


const provider = getProvider(values.provider);
const model = values.model ?? provider.defaultModel;
const messages: Message[] = [{ role: "user", content: values.prompt }];



await runAgent({
  provider,
  model,
  tools,
  messages,
  onEvent(event) {
    if (event.type === "text") process.stdout.write(event.delta);
    else if (event.type == "tool_start") console.log(`\n ${event.call.name}`);
    else if (event.type == "tool_end") {
      const lines = event.result.split("\n").length;
      console.log(`\n ${event.isError ? event.result : lines}`);
    } else if (event.type === "turn_end") {
      const { usage, stopReason } = event.message;
      console.log(
        `\n\n  ${provider.name} ... ${model} ... ${usage.input} ... ${usage.output} ... ${stopReason}`,
      );
    }
  },
});





export async function callModel(): Promise<AssistantMessage> {
  for await (const event of provider.stream({ messages, model, tools })) {
    if (event.type == "text_delta") {
      process.stdout.write(event.delta);
    } else {
      const { usage, stopReason } = event.message;
      console.log(`\n\n ${provider.name} ... ${model} ... ${usage.input} ... ${usage.output}`);
      return event.message;
    }
  }
  throw new Error(" Stream ended without a done event");
}


// try {
//   const first = await callModel();
//   messages.push(first);

//   if (first.stopReason === "toolUse") {
//     for (const block of first.content) {
//       if (block.type != "toolCall") continue;
//       console.log(`${block.name} (${JSON.stringify(block.arguments)}`);
//       const result = await readTool.execute(block.arguments);
//       messages.push({ role: "toolResult", toolCallId: block.id, toolName: block.name, content: result, isError: false })
//     }

//     messages.push(await callModel());
//   }
// }
// catch (err) {
//   console.error("Model call failed:", (err as Error).message);
// }




// for await (const event of provider.stream({ messages, model })) {
//   if (event.type == "text_delta") {
//     process.stdout.write(event.delta);
//   } else {
//     const { usage, stopReason } = event.message;
//     console.log(`\n\n ${provider.name} ... ${model} ... ${usage.input} ... ${usage.output}`);
//   }
// }







// const client = new Anthropic({apiKey: process.env["ANTHROPIC_API_KEY"]});

// const stream = client.messages.stream({
//   max_tokens: 1024,
//   messages: [{ content: values.prompt, role: "user" }],
//   model: values.model
// });


// for await(const event of stream){
//   if(event.type === "content_block_delta" && event.delta.type == "text_delta"){
//     process.stdout.write(event.delta.text);
//   }
// }

// const final  = await stream.finalMessage();
// console.log(final);
// console.log(final.usage.input_tokens);
// console.log(final.usage.output_tokens);
// console.log(final.stop_reason);