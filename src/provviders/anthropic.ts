import Anthropic from "@anthropic-ai/sdk";
import type { Provider, StreamOptions, StopReason } from "../types";


export function createAnthropic() : Provider {
    const client = new Anthropic();


    return {
        name : "anthropic",
        defaultModel : "claude-sonnet-5",
        async *stream({messages, model, system}){
            const stream = client.messages.stream({
                model,
                max_tokens : 4096,
                system,
                messages : messages.map((m) => ({role : m.role, content : m.content }))
            })
        }
        
    }
}