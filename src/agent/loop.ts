import type { AssistantMessage, Message, Provider, ToolCallBlock, Tool } from "../types"


export type AgentEvent =
    { type: "text", delta: string } |
    { type: "tool_start", call: ToolCallBlock } |
    { type: "tool_end", call: ToolCallBlock, result: string, isError: boolean } |
    { type: "turn_end", message: AssistantMessage } |
    { type: "message", message: Message }

export type AgentOptions = {
    provider: Provider
    model: string
    system?: string
    tools: Tool[]
    messages: Message[]
    maxTurns?: number;
    onEvent: (event: AgentEvent) => void
}


export async function runAgent(opts: AgentOptions): Promise<void> {
    const { provider, model, system, tools, messages, onEvent } = opts;

    const maxTurns = opts.maxTurns ?? 20;
    const push = (message: Message) => {
        messages.push(message);
        onEvent(({ type: "message", message }));
    }

    for (let turn = 1; turn <= maxTurns; turn++) {
        let assistant: AssistantMessage | undefined;
        for await (const event of provider.stream({ messages, model, system, tools })) {
            if (event.type === "text_delta") onEvent({ type: "text", delta: event.delta })
            else assistant = event.message
        }

        if(!assistant) throw new Error("assistant message is not there");
        push(assistant);
        onEvent({type : "turn_end", message : assistant});

        if(assistant.stopReason !== "toolUse") return;

        // Now we are executing the ToolCalls
        for(const call of assistant.content){
            if(call.type !== "toolCall") continue;
            onEvent({type : "tool_start", call});

            let result : string;
            let isError = false;

            try {
                // Now we will start executing the tool calls
                const tool = tools.find(t => t.name == call.name);
                if(!tool) throw new Error(`tool name is wrong: ${call.name}`);
                result = await tool.execute(call.arguments);
            }catch(e){
                const message = e instanceof Error ? e.message : String(e);
                console.error(`[tool ${call.name}] failed:`, e);
                result = `Error: ${message}`;
                isError = true;
            }
            onEvent({type:"tool_end", call, result, isError});
            push({role:"toolResult", toolCallId:call.id, toolName: call.name, content: result, isError})
        }
        throw new Error(`Hit the max Turm limit: ${maxTurns}`)

    }
}