import OpenAI from "openai";
import type { Provider, StreamOptions, StopReason, AssistantMessage, Usage, Message } from "../types";


function toOpenAI(messages: Message[]): OpenAI.ChatCompletionMessageParam[] {
    return messages.map((m): OpenAI.ChatCompletionMessageParam => {
        if (m.role === "user") {
            return { role: "user", content: m.content }
        } else if (m.role === "assistant") {

            // we have to seperate the text and tool Calls
            const text = m.content.filter(m => m.type === "text").map(b => b.text).join("");
            const toolCalls = m.content.filter(m => m.type === "toolCall");

            return {
                role: "assistant",
                content: text || null,
                tool_calls: toolCalls.length > 0 ? toolCalls.map(t => ({
                    id: t.id,
                    type: "function" as const,
                    function: { name: t.name, arguments: JSON.stringify(t.arguments) }
                })) : undefined
            }
        }

        // Tool result will get's it own role in case of Open AI
        return { role: "tool", tool_call_id: m.toolCallId, content: m.content }
    })
}

export function createOpenAICompact(name: string, baseURL: string, apiKey: string, defaultModel: string): Provider {
    const client = new OpenAI({ baseURL, apiKey });

    return {
        name,
        defaultModel,
        async *stream({ messages, model, system, tools = [] }) {
            const chat: OpenAI.ChatCompletionMessageParam[] = toOpenAI(messages);
            const stream = await client.chat.completions.create({
                model,
                stream: true,
                stream_options: { include_usage: true }, // usage comes in the last chunk
                messages: system ? [{ role: "system", content: system }, ...chat] : chat
            });

            let text = "";
            let usage: Usage = { input: 0, output: 0 };
            let stopReason: StopReason = "stop";

            for await (const chunk of stream) {
                const choice = chunk.choices[0];
                if (choice?.delta?.content) {
                    text += choice.delta.content;
                    yield { type: "text_delta", delta: choice.delta.content }
                }

                if (choice?.finish_reason === "length") stopReason = "length";
                if (chunk.usage) {
                    usage = { input: chunk.usage.prompt_tokens, output: chunk.usage.completion_tokens }
                }
            }

            // emit "done" once, after the whole stream has finished
            yield {
                type: "done", message: {
                    role: "assistant",
                    usage,
                    stopReason,
                    content: [{ type: "text", text }]
                }
            }
        }
    }
}