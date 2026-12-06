import OpenAI from "openai";
import type { Provider, StreamOptions, StopReason, AssistantMessage, Usage, Message, ContentBlock } from "../types";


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
                messages: system ? [{ role: "system", content: system }, ...chat] : chat,
                tools: tools.length > 0 ? tools.map(t => ({
                    type: "function" as const,
                    function: { name: t.name, description: t.description, parameters: t.parameters }
                })) : undefined
            });

            let text = "";
            let usage: Usage = { input: 0, output: 0 };
            let stopReason: StopReason = "stop";
            const calls: { id: string, name: string, args: string }[] = []; // this is for storing tool Calls
            for await (const chunk of stream) {
                const choice = chunk.choices[0];
                if (choice?.delta?.content) {
                    text += choice.delta.content;
                    yield { type: "text_delta", delta: choice.delta.content }
                }

                // Tool calls we will store in calls
                for (const tc of choice?.delta?.tool_calls ?? []) {
                    // the first piece of a call brings id & name, later pieces only bring more arguments
                    const call = (calls[tc.index] ??= { id: tc.id ?? `call${tc.index}`, name: tc.function?.name ?? "", args: "" });
                    call.args += tc.function?.arguments ?? "";
                }


                if (choice?.finish_reason === "length") stopReason = "length"
                else if (choice?.finish_reason === "tool_calls") stopReason = "toolUse"; // Tool Call by LLM, 

                // tracking usage
                if (chunk.usage) {
                    usage = { input: chunk.usage.prompt_tokens, output: chunk.usage.completion_tokens }
                }
            }

            const content : ContentBlock[] = text ? [{type : "text", text}] : [];
            // storing the calls inside the content ToolCalls
            for(const c of calls){
                content.push({type : "toolCall", id : c.id, name : c.name, arguments : c.args ? JSON.parse(c.args) : {}});
            }


            // checking if anything satisfies the condition
            if(content.some(t => t.type === "toolCall")) stopReason = "toolUse";

            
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