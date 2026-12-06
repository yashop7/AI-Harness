import Anthropic from "@anthropic-ai/sdk";
import { parseArgs } from "node:util";
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { getProvider } from "./providers";
import type { Message, AssistantMessage } from "./types";
import { readTool } from "./tools/read";

config({
  path: fileURLToPath(new URL("../.env", import.meta.url)),
  quiet: true,
});

const tools = [readTool];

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

// Now we have to call stream


export async function callModel() : Promise<AssistantMessage> {
  for await (const event of provider.stream({messages, model, tools})){
      if (event.type == "text_delta") {
        process.stdout.write(event.delta);
      } else {
        const { usage, stopReason } = event.message;
        console.log(`\n\n ${provider.name} ... ${model} ... ${usage.input} ... ${usage.output}`);
      }
  }
  throw new Error(" Stream ended without a done event");
}

const first = await callModel();
messages.push(first);

// Then we will call the Tool
if(first.stopReason === "toolUse"){
  // we will call the tool
  for(const block of first.content){
    if(block.type != "toolCall") continue;
    console.log(`${block.name} (${JSON.stringify(block.arguments)}`);
    const result = await readTool
  }
}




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