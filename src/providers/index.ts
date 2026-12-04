import { type Provider } from "../types";
import { createAnthropic } from "./anthropic";
import { createOpenAICompact } from "./openai-compat";


const provider: Record<string, () => Provider> = {
    anthropic: createAnthropic,
    "anthropic-openai": () => createOpenAICompact("anthopic-openai", "https://api.anthropic.com/v1/" , process.env.ANTHROPIC_API_KEY!, "claude-sonnet-5")

}


export function getProvider(name: string): Provider {

    const create = provider[name];

    if (!create) throw new Error("provider don't exist");

    return create();

}