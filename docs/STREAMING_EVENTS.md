# Streaming: the full event lifecycle

How a streamed LLM response travels from the server to your `for await` loop,
event by event, for both providers this project uses:

1. **Anthropic** (Messages API): [src/providers/anthropic.ts](../src/providers/anthropic.ts)
2. **OpenAI-compatible** (Chat Completions): [src/providers/openai-compat.ts](../src/providers/openai-compat.ts)

Then how both get turned into **our own** `StreamEvent` ([src/types.ts](../src/types.ts)).

---

## 0. What "streaming" actually is (the wire layer)

Without streaming, you send a request and wait until the whole answer is ready.
With streaming, the server keeps the HTTP connection open and sends the answer
in small pieces as the model generates them.

The format is **SSE (Server-Sent Events)**: plain text, one event per block,
blocks separated by a blank line.

```
event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"lo"}}

```

- `event:` line = the event name (Anthropic sends it; OpenAI doesn't)
- `data:` line = a JSON object
- blank line = "this event is finished"

The SDK reads the raw bytes, splits on blank lines, does `JSON.parse(data)`,
and hands you one parsed object per loop iteration. So in your code:

```ts
for await (const event of stream) { /* event is already a JS object */ }
```

**Request → response timeline:**

```
your code ── POST /v1/messages {stream: true} ──▶ server
                                                  │ model starts thinking
your code ◀── HTTP 200 + headers ─────────────────┤
your code ◀── event 1 ────────────────────────────┤
your code ◀── event 2 ────────────────────────────┤  (tokens as they are generated)
   ...                                            │
your code ◀── last event ─────────────────────────┤
              connection closes ──────────────────┘
```

---

## 1. Anthropic: the event lifecycle

### 1.1 The order (always this shape)

```
message_start                         ← 1 time. "a message is starting"
│
├─ content_block_start   (index 0)    ← a block opens (text / tool_use / thinking)
│    content_block_delta (index 0)    ← many times: pieces of that block
│    content_block_delta (index 0)
│    ...
├─ content_block_stop    (index 0)    ← that block is complete
│
├─ content_block_start   (index 1)    ← next block (e.g. a tool call)
│    content_block_delta (index 1)
│    ...
├─ content_block_stop    (index 1)
│
message_delta                         ← 1 time. stop_reason + final output tokens
message_stop                          ← 1 time. stream is over

(ping can appear anywhere — ignore it)
(error can appear anywhere — the stream failed)
```

Think of it as **nested brackets**: a message contains blocks, a block contains deltas.
Blocks never overlap: block 0 is fully closed before block 1 opens.

### 1.2 Every event, with what it looks like

#### `message_start` (first event)

```json
{
  "type": "message_start",
  "message": {
    "id": "msg_01ABC...",
    "type": "message",
    "role": "assistant",
    "model": "claude-sonnet-5",
    "content": [],                       // empty: content arrives in blocks later
    "stop_reason": null,                 // unknown yet
    "stop_sequence": null,
    "usage": { "input_tokens": 25, "output_tokens": 1 }
  }
}
```

What you learn: message id, model, and **input token count** (known up front,
because the prompt is already counted).

#### `content_block_start`

Opens block number `index`. The block type tells you what kind of content follows.

Text block:
```json
{ "type": "content_block_start", "index": 0,
  "content_block": { "type": "text", "text": "" } }
```

Tool call block:
```json
{ "type": "content_block_start", "index": 1,
  "content_block": { "type": "tool_use", "id": "toolu_01XYZ", "name": "read_file", "input": {} } }
```
Note: the tool **id and name arrive here, complete**. Only the arguments are streamed.

Thinking block (if extended thinking is on):
```json
{ "type": "content_block_start", "index": 0,
  "content_block": { "type": "thinking", "thinking": "" } }
```

#### `content_block_delta` (the actual streaming)

The `delta.type` depends on the block type:

| Block type | `delta.type` | Field with the piece |
|---|---|---|
| `text` | `text_delta` | `delta.text` |
| `tool_use` | `input_json_delta` | `delta.partial_json` |
| `thinking` | `thinking_delta` | `delta.thinking` |
| `thinking` | `signature_delta` | `delta.signature` (comes once, before the stop) |

Text:
```json
{ "type": "content_block_delta", "index": 0,
  "delta": { "type": "text_delta", "text": "Hello, how" } }
```

Tool arguments (**partial JSON strings, not valid JSON on their own**):
```json
{ "type": "content_block_delta", "index": 1, "delta": { "type": "input_json_delta", "partial_json": "{\"pa" } }
{ "type": "content_block_delta", "index": 1, "delta": { "type": "input_json_delta", "partial_json": "th\": \"src/" } }
{ "type": "content_block_delta", "index": 1, "delta": { "type": "input_json_delta", "partial_json": "main.ts\"}" } }
```
You must **concatenate** all `partial_json` strings for that index and only
`JSON.parse` once you get `content_block_stop`:
`'{"pa' + 'th": "src/' + 'main.ts"}'` → `{"path": "src/main.ts"}`.

A chunk is **not** a word or a token; it can be part of a word, several words,
or a piece of JSON cut in the middle of a key.

#### `content_block_stop`

```json
{ "type": "content_block_stop", "index": 1 }
```
Block `index` is complete. Now it's safe to `JSON.parse` the tool arguments.

#### `message_delta` (near the end)

```json
{
  "type": "message_delta",
  "delta": { "stop_reason": "tool_use", "stop_sequence": null },
  "usage": { "output_tokens": 87 }
}
```
What you learn: **why** the model stopped, and the **final output token count**.

`stop_reason` values:

| Value | Meaning | Our `StopReason` |
|---|---|---|
| `end_turn` | model finished its answer normally | `"stop"` |
| `max_tokens` | hit your `max_tokens` limit, answer is cut off | `"length"` |
| `tool_use` | model wants you to run a tool and send the result back | `"toolUse"` |
| `stop_sequence` | hit one of your custom stop strings | `"stop"` |
| `pause_turn` / `refusal` | special cases (server tools / safety refusal) | handle or treat as stop |

#### `message_stop` (last event)

```json
{ "type": "message_stop" }
```
Nothing else will come. The loop ends.

#### `ping` (anytime)

```json
{ "type": "ping" }
```
Keep-alive so the connection doesn't time out. Ignore it.

#### `error` (anytime)

```json
{ "type": "error", "error": { "type": "overloaded_error", "message": "Overloaded" } }
```
Can arrive **after** HTTP 200, in the middle of a stream. The SDK throws an
exception inside your `for await`, so wrap the loop in `try/catch`.

### 1.3 Full real example: "read main.ts" request

The model says one sentence, then calls a tool:

```
1  message_start         usage.input_tokens = 412
2  content_block_start   index 0, type "text"
3  content_block_delta   index 0, text_delta "I'll read"
4  content_block_delta   index 0, text_delta " the file"
5  content_block_delta   index 0, text_delta " first."
6  content_block_stop    index 0
7  content_block_start   index 1, type "tool_use", id "toolu_01", name "read_file"
8  content_block_delta   index 1, input_json_delta '{"path":'
9  content_block_delta   index 1, input_json_delta ' "src/main.ts"}'
10 content_block_stop    index 1          → parse args: {path: "src/main.ts"}
11 message_delta         stop_reason "tool_use", output_tokens 54
12 message_stop
```

Final assembled message:
```json
{
  "role": "assistant",
  "content": [
    { "type": "text", "text": "I'll read the file first." },
    { "type": "tool_use", "id": "toolu_01", "name": "read_file", "input": { "path": "src/main.ts" } }
  ],
  "stop_reason": "tool_use",
  "usage": { "input_tokens": 412, "output_tokens": 54 }
}
```

### 1.4 SDK helpers you're already using

`client.messages.stream(...)` gives you the raw events above **plus**:

- `await stream.finalMessage()` → the fully assembled message (all blocks,
  parsed tool inputs, stop_reason, usage). The SDK does the accumulation for you.
- `stream.on("text", (t) => ...)` → only text pieces, if you prefer callbacks.

So the easiest correct pattern: use events for live UI (`text_delta`),
use `finalMessage()` for the final data.

---

## 2. OpenAI-compatible (Chat Completions): the chunk lifecycle

OpenAI (and Groq, OpenRouter, Ollama, DeepSeek, etc. via the compatible API)
use a **different, flatter** model: there are no named events. Every SSE item is
a **chunk** with the same shape, and you inspect what's inside.

### 2.1 The order

```
chunk 1:  delta.role = "assistant"         ← first chunk announces the role
chunk 2…: delta.content = "..."            ← text pieces
          OR delta.tool_calls[...]         ← tool call pieces
chunk N:  finish_reason = "stop" | ...     ← delta is empty here
chunk N+1: choices = [], usage = {...}     ← ONLY if stream_options.include_usage
data: [DONE]                               ← raw end marker (SDK hides it, loop just ends)
```

### 2.2 What a chunk looks like

Every chunk:
```json
{
  "id": "chatcmpl-abc123",
  "object": "chat.completion.chunk",
  "created": 1733300000,
  "model": "gpt-5",
  "choices": [
    { "index": 0, "delta": { ... }, "finish_reason": null }
  ],
  "usage": null
}
```

> **Important:** every chunk is this **full object**. `id`, `object`, `created`
> and `model` repeat with the same values in every chunk. Only the inside of
> `choices` (and `usage` at the very end) changes. The snippets below show
> only the `choices` part to save space.
>
> Full example of chunk 2 as it really arrives:
> ```json
> {"id":"chatcmpl-abc123","object":"chat.completion.chunk","created":1733300000,"model":"gpt-5",
>  "choices":[{"index":0,"delta":{"content":"Hello, how"},"finish_reason":null}],"usage":null}
> ```

First chunk:
```json
"choices": [{ "index": 0, "delta": { "role": "assistant", "content": "" }, "finish_reason": null }]
```

Text chunks:
```json
"choices": [{ "index": 0, "delta": { "content": "Hello, how" }, "finish_reason": null }]
```

Tool call chunks (note: here `index` is **inside** `tool_calls`, and `id`/`name`
only come in the **first** chunk of each tool call):
```json
"delta": { "tool_calls": [{ "index": 0, "id": "call_01", "type": "function",
                            "function": { "name": "read_file", "arguments": "" } }] }
"delta": { "tool_calls": [{ "index": 0, "function": { "arguments": "{\"path\":" } }] }
"delta": { "tool_calls": [{ "index": 0, "function": { "arguments": " \"src/main.ts\"}" } }] }
```
Same rule as Anthropic: concatenate `arguments` per `index`, parse at the end.
If the model calls 2 tools in parallel you'll see `index: 0` and `index: 1`.

Finish chunk:
```json
"choices": [{ "index": 0, "delta": {}, "finish_reason": "tool_calls" }]
```

| `finish_reason` | Meaning | Our `StopReason` |
|---|---|---|
| `stop` | normal end | `"stop"` |
| `length` | hit max tokens | `"length"` |
| `tool_calls` | model wants tools run | `"toolUse"` |
| `content_filter` | blocked by safety filter | treat as stop / error |

Usage chunk (only with `stream_options: { include_usage: true }`):
```json
{ "id": "chatcmpl-abc123", "choices": [],
  "usage": { "prompt_tokens": 412, "completion_tokens": 54, "total_tokens": 466 } }
```
**`choices` is an empty array here**, so `chunk.choices[0]` is `undefined`.
That's why your code uses `choice?.delta?.content`.

Then the raw stream sends `data: [DONE]` and the SDK ends the loop.

---

## 3. Side by side

| Concept | Anthropic | OpenAI-compatible |
|---|---|---|
| Stream started | `message_start` | first chunk with `delta.role` |
| Input tokens | in `message_start` | in the last usage chunk |
| Text piece | `content_block_delta` + `text_delta` | `delta.content` |
| Tool id + name | `content_block_start` (complete) | first `tool_calls` chunk for that index |
| Tool args piece | `input_json_delta.partial_json` | `tool_calls[i].function.arguments` |
| Block/tool boundaries | explicit `content_block_start/stop` | none, you track by `index` |
| Stop reason | `message_delta.delta.stop_reason` | `choices[0].finish_reason` |
| Output tokens | `message_delta.usage` | last usage chunk |
| Stream end | `message_stop` | `data: [DONE]` (loop just ends) |
| Keep-alive | `ping` | none (or SSE comments, SDK hides them) |

---

## 4. Our layer: turning both into one `StreamEvent`

The point of the `Provider` interface is that the agent loop doesn't care which
provider it's talking to. Each provider translates its raw events into ours:

```ts
type StreamEvent =
  | { type: "text_delta"; delta: string }          // 0..many times
  | { type: "done"; message: AssistantMessage };   // exactly 1 time, LAST
```

**The contract** (this is what every provider must guarantee):

1. Zero or more `text_delta`, in order.
2. Exactly **one** `done`, and it is the **last** thing yielded.
3. `done.message` contains the full content (text + tool calls), usage, stopReason.

Mapping:

```
Anthropic raw                    OpenAI raw                     → Ours
───────────────────────────────────────────────────────────────────────────
content_block_delta/text_delta   delta.content                  → text_delta
input_json_delta (accumulate)    tool_calls[].arguments (acc.)  → (into done.message.content as toolCall)
message_delta.stop_reason        finish_reason                  → done.message.stopReason
message_start + message_delta    usage chunk                    → done.message.usage
message_stop / finalMessage()    loop ends                      → yield done
```

### 4.1 The full flow through your app

```
main.ts                  provider.stream()               SDK                server
   │                           │                          │                    │
   │── for await ────────────▶ │── messages.stream() ───▶ │── POST stream ───▶ │
   │                           │ ◀─ message_start ────────│ ◀──── SSE ──────── │
   │                           │ ◀─ content_block_delta ──│ ◀──── SSE ──────── │
   │ ◀── text_delta ───────────│                          │                    │
   │   (print to terminal)     │ ◀─ content_block_delta ──│ ◀──── SSE ──────── │
   │ ◀── text_delta ───────────│                          │                    │
   │                           │ ◀─ message_delta ────────│                    │
   │                           │ ◀─ message_stop ─────────│                    │
   │                           │── finalMessage() ───────▶│                    │
   │ ◀── done ─────────────────│                          │                    │
   │                                                                           │
   │ if done.message.stopReason === "toolUse":                                 │
   │    run tools → push ToolResultMessage → call stream() again (agent loop)  │
   │ else: print newline, wait for next user input                             │
```

That last step is the **agent loop**: a tool call ends the stream, you execute
the tool, append the result to `messages`, and start a brand-new stream. Each
turn is a full lifecycle from `message_start` to `message_stop`.

---

## 5. Issues in the current code (worth fixing)

1. **openai-compat.ts yields `done` on every chunk.** The `yield { type: "done" ... }`
   is *inside* the `for await` loop, so you get a `done` after every single
   piece of text. It breaks contract rule 2. Move it below the loop.

2. **openai-compat.ts ignores `finish_reason: "tool_calls"`** and never collects
   `delta.tool_calls`. Fine for now (no tools yet), but needed for the agent loop.

3. **anthropic.ts prints inside the provider** (`process.stdout.write`) *and*
   yields the delta. If `main.ts` also prints, every word shows twice. Providers
   should only yield; the UI layer prints.

4. **anthropic.ts maps every stop reason except `max_tokens` to `"stop"`.**
   `tool_use` should become `"toolUse"`, or the agent loop will never run tools.

5. **anthropic.ts drops tool calls**: it builds `content` from `text` only. Use
   `final.content` from `finalMessage()` and map `tool_use` blocks to
   `{ type: "toolCall", id, name, arguments: block.input }`.

6. **`UserMessage.content: [string]`** is a one-element tuple of strings. Neither
   API accepts an array of plain strings; it should be `content: string`.

7. **No error handling.** An `error` event mid-stream throws inside `for await`.
   Wrap it in `try/catch` and decide: retry, or surface the error.

---

## 6. Cheat sheet

```
ANTHROPIC
message_start → [content_block_start → content_block_delta* → content_block_stop]+ → message_delta → message_stop
   input tokens       type/id/name          text / partial_json                       stop_reason      end
                                                                                       output tokens

OPENAI-COMPAT
role chunk → content / tool_calls chunks* → finish_reason chunk → usage chunk (opt-in) → [DONE]

OURS
text_delta* → done (exactly once, last)
```

## Harness Development

The harness built on top of this streaming layer simplifies agent‑tool interactions. It automatically accumulates partial deltas, reconstructs tool arguments, and surfaces a unified `StreamEvent` stream (`text_delta` followed by a single `done`). This enables clean separation between UI rendering and business logic, and makes it trivial to plug in new providers or custom tooling.
