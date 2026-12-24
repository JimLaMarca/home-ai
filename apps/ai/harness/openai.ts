// A thin client for programs that speak the OpenAI chat format, like oMLX and LM Studio. "OpenAI"
// is only the format here: nothing goes to OpenAI unless you point HOME_AI_MODEL_URL there.
//
// The conversation is kept in Ollama's shape. The differences: each tool call has an ID that its
// result has to repeat, and a call's arguments are a JSON string instead of an object.

import { postToRunner, type Message, type ModelReply, type ModelRequest } from "./model-client.ts";

type OpenAiToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

type OpenAiMessage = {
  role: string;
  content: string | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
};

type OpenAiReply = {
  choices: Array<{
    finish_reason?: string;
    message: OpenAiMessage & { reasoning_content?: string };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    // oMLX adds these, in seconds
    model_load_duration?: number;
    prompt_eval_duration?: number;
    generation_duration?: number;
  };
};

/**
 * Sends one request in the OpenAI chat format. The context size isn't part of that format, so it
 * has to be set in the program that runs the model.
 */
export async function callOpenAi({ settings, messages, tools, signal }: ModelRequest): Promise<ModelReply> {
  const reply = (await postToRunner(
    "The model server",
    `${settings.url}/v1/chat/completions`,
    {
      model: settings.name,
      messages: toOpenAiMessages(messages),
      ...(tools.length > 0 ? { tools } : {}), // some programs refuse an empty list
      stream: false,
      ...(settings.think === undefined ? {} : { chat_template_kwargs: { enable_thinking: settings.think } }),
      ...(settings.temperature === undefined ? {} : { temperature: settings.temperature }),
    },
    signal,
  )) as OpenAiReply;

  const choice = reply.choices[0];
  if (!choice) throw new Error("The model server sent an empty reply.");
  const { message } = choice;
  return {
    message: {
      role: "assistant",
      content: message.content ?? "",
      ...(message.reasoning_content ? { thinking: message.reasoning_content } : {}),
      ...(message.tool_calls?.length
        ? {
            tool_calls: message.tool_calls.map((toolCall) => ({
              function: { name: toolCall.function.name, arguments: toolCall.function.arguments },
            })),
          }
        : {}),
    },
    doneReason: choice.finish_reason,
    inputTokens: reply.usage?.prompt_tokens,
    outputTokens: reply.usage?.completion_tokens,
    timing: {
      loadMs: toMilliseconds(reply.usage?.model_load_duration),
      promptMs: toMilliseconds(reply.usage?.prompt_eval_duration),
      outputMs: toMilliseconds(reply.usage?.generation_duration),
    },
  };
}

function toMilliseconds(seconds: number | undefined): number | undefined {
  return seconds === undefined ? undefined : Math.round(seconds * 1000);
}

/**
 * Rewrites the conversation in the OpenAI shape. The IDs are made from each call's position, so
 * they're the same every time and the runner can reuse what it already read.
 */
export function toOpenAiMessages(messages: Message[]): OpenAiMessage[] {
  let waitingIds: string[] = []; // calls that don't have their result yet, in order
  return messages.map((message, messageIndex) => {
    if (message.role === "tool") {
      return { role: "tool", content: message.content, tool_call_id: waitingIds.shift() ?? `call_${messageIndex}` };
    }
    if (!message.tool_calls?.length) return { role: message.role, content: message.content };

    const toolCalls = message.tool_calls.map((toolCall, callIndex): OpenAiToolCall => {
      const { name, arguments: args } = toolCall.function;
      return {
        id: `call_${messageIndex}_${callIndex}`,
        type: "function",
        function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args ?? {}) },
      };
    });
    waitingIds = toolCalls.map((toolCall) => toolCall.id);
    return { role: message.role, content: message.content, tool_calls: toolCalls };
  });
}
