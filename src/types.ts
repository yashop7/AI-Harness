export type Usage = { input: number; output: number };
export type StopReason = "stop" | "length" | "toolUse";
// tooluse : tool call concluded
// length : max token




export type UserMessage = { role: "user"; content: string };


export type TextBlock = { type: "text", text: string };
// response by AI assistant, to call Tool
export type ToolCallBlock = { type: "toolCall", id: string, name: string, arguments: Record<string, unknown> };
export type ContentBlock = TextBlock | ToolCallBlock;

export type AssistantMessage = {
  role: "assistant";
  content: ContentBlock[],
  usage: Usage;
  stopReason: StopReason;
};

// Tool result we return to the LLM
export type ToolResultMessage = { role: "toolResult", toolCallId: string, toolName: string, content: string, isError: boolean }

export type Message = UserMessage | AssistantMessage | ToolResultMessage;
// export type Message = UserMessage | AssistantMessage;

// Tool schema, we pass to LLM
export type ToolSpec = { name: string, description: string, parameters: Record<string, unknown> }
export type Tool = ToolSpec & { execute(args: Record<string, unknown>): Promise<string> }


// stream Event, we can parse
export type StreamEvent =
  | { type: "text_delta"; delta: string }
  | { type: "done"; message: AssistantMessage };

// this is what we will give to LLM
export type StreamOptions = {
  messages: Message[];
  model: string;
  system?: string; // system prompt
  tools?: ToolSpec[]
  max_tokens?: number;
};

// OUR Provider can be any model
export interface Provider {
  name: string;
  defaultModel: string;
  stream(opts: StreamOptions): AsyncIterable<StreamEvent>;
}
