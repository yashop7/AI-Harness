import Anthropic from "@anthropic-ai/sdk";
import type { Provider, StreamOptions, StopReason, AssistantMessage } from "../types";


export function createAnthropic(): Provider {
    const client = new Anthropic();


    return {
        name: "anthropic",
        defaultModel: "claude-sonnet-5",
        async *stream({ messages, model, system }) {
            const stream = client.messages.stream({
                model,
                max_tokens: 4096,
                system,
                messages: messages.map((m) => ({ role: m.role, content: m.content }))
            })

            let text = "";

            for await (const event of stream) {
                if (event.type === "content_block_delta" && event.delta.type == "text_delta") {
                    text += event.delta.text;
                    yield { type: "text_delta", delta: event.delta.text }
                    process.stdout.write(event.delta.text);
                }
            }


            const final = await stream.finalMessage();
            const stop_reson: StopReason = final.stop_reason == "max_tokens" ? "length" : "stop";

            const assistant_message: AssistantMessage = {
                role: "assistant",
                content: [{ type: "text", text }],   // the error now appears here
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