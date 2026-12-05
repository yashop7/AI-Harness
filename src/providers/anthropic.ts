import Anthropic from "@anthropic-ai/sdk";
import type { Provider, StreamOptions, StopReason, AssistantMessage, Message, ContentBlock } from "../types";


function toAnthropic(message: Message[]): Anthropic.MessageParam[] {
    return message.map((m): Anthropic.MessageParam => {
        if (m.role === "user") return { role: "user", content: m.content };
        if (m.role === 'assistant') {
            return {
                role: "assistant",
                content: m.content.map((c): Anthropic.ContentBlockParam => {
                    return c.type == "text" ? { type: "text", text: c.text } : { type: "tool_use", id: c.id, name: c.name, input: c.arguments }
                })
            }
        }

        // At the end we know what the message is a Tool Call
        return {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content, is_error: m.isError }]
        }
    })
}


export function createAnthropic(): Provider {
    const client = new Anthropic();


    return {
        name: "anthropic",
        defaultModel: "claude-sonnet-5",
        async *stream({ messages, model, system, tools = [] }) {
            const stream = client.messages.stream({
                model,
                max_tokens: 4096,
                system,
                messages: toAnthropic(messages),
                tools: tools.map((t): Anthropic.ToolUnion => ({
                    name: t.name,
                    description: t.description,
                    input_schema: t.parameters as Anthropic.Tool.InputSchema
                }))
            })

            let text = "";
            const content: ContentBlock[] = [];
            let json = "";
            for await (const event of stream) {

                // For tool use : https://platform.claude.com/docs/en/api/typescript/messages/create#raw_message_stream_event:raw_content_block_start_event.content_block:tool_use_block
                if (event.type == "content_block_start") {
                    const b = event.content_block;
                    if (b.type == "text") content.push({ type: "text", text: "" }) // we have just started
                    else if (b.type === "tool_use") {
                        content.push({ type: "toolCall", id: b.id, name: b.name, arguments: {} })
                        json = "";
                    }
                } else if (event.type === "content_block_delta") {
                    const block = content.at(-1);
                    if (event.delta.type == "text_delta" && block?.type == "text") {
                        block.text += event.delta.text; // adding delta inside our collection of text
                        yield { type: "text_delta", delta: event.delta.text }
                    } else if (event.delta.type == "input_json_delta") {
                        json += event.delta.partial_json;
                    }
                } else if (event.type === "content_block_stop") {
                    // we are at the final Block
                    const block = content.at(-1);
                    if (block?.type === "toolCall") {
                        block.arguments = json ? JSON.parse(json) : {}; // turns the string into an object
                    }
                }




                // if (event.type === "content_block_delta" && event.delta.type == "text_delta") {
                //     text += event.delta.text;
                //     yield { type: "text_delta", delta: event.delta.text }
                //     process.stdout.write(event.delta.text);
                // }
            }


            const final = await stream.finalMessage();
            const stop_reson: StopReason = final.stop_reason == "tool_use" ? "toolUse" : final.stop_reason == "max_tokens" ? "length" : "stop";

            const assistant_message: AssistantMessage = {
                role: "assistant",
                content: content,   // the error now appears here
                usage: { input: final.usage.input_tokens, output: final.usage.output_tokens },
                stopReason: stop_reson,

            };

            yield {
                type: "done",
                message: assistant_message
            }
        }
    }
}