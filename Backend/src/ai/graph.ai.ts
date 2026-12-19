import {
  StateGraph,
  StateSchema,
  type GraphNode,
  START,
  END,
} from "@langchain/langgraph";

import { z } from "zod";
import { HumanMessage, createAgent, providerStrategy } from "langchain";

import {
  geminiModel,
  groqModel,
  cohereModel,
} from "./model.ai.js";

const state = new StateSchema({
  problem: z.string().default(""),
  solution_1: z.string().default(""),
  solution_2: z.string().default(""),
  judge: z.object({
    solution_1_score: z.number().default(0),
    solution_2_score: z.number().default(0),
    solution_1_reasoning: z.string().default(""),
    solution_2_reasoning: z.string().default(""),
  }),
});

const extractContent = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => (typeof item === "string" ? item : (item as { text?: string }).text || JSON.stringify(item)))
      .join("\n");
  }
  return String(content || "");
};

const invokeWithFallback = async (
  primary: { invoke: (input: string) => Promise<unknown> },
  fallback: { invoke: (input: string) => Promise<unknown> },
  prompt: string,
  label: string
): Promise<string> => {
  try {
    const res = await primary.invoke(prompt);
    return extractContent((res as { content?: unknown }).content);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[${label}] primary model failed (${message}); falling back to Gemini.`);
    const fallbackRes = await fallback.invoke(prompt);
    return extractContent((fallbackRes as { content?: unknown }).content);
  }
};

const solutionNode: GraphNode<typeof state> = async (state) => {
  const [solution_1, solution_2] = await Promise.all([
    invokeWithFallback(groqModel, geminiModel, state.problem, "Solution 1 (Groq)"),
    invokeWithFallback(cohereModel, geminiModel, state.problem, "Solution 2 (Cohere)"),
  ]);

  return {
    solution_1,
    solution_2,
  };
};

const judge = createAgent({
  model: geminiModel,
  responseFormat: providerStrategy(
    z.object({
      solution_1_score: z.number().min(0).max(10),
      solution_2_score: z.number().min(0).max(10),
      solution_1_reasoning: z.string(),
      solution_2_reasoning: z.string(),
    })
  ),
  systemPrompt: `
You are an expert AI judge evaluating two candidate solutions to an engineering problem.
Evaluate both solutions objectively on correctness, clarity, performance, and best practices.

Provide:
- solution_1_score: Score out of 10 (0-10).
- solution_2_score: Score out of 10 (0-10).
- solution_1_reasoning: Concise critique highlighting strengths and weaknesses (2-3 sentences).
- solution_2_reasoning: Concise critique highlighting strengths and weaknesses (2-3 sentences).
Keep evaluations succinct and direct.
`,
});

const judgeNode: GraphNode<typeof state> = async (state) => {
  const judgeResponse = await judge.invoke({
    messages: [
      new HumanMessage(`
Problem:
${state.problem}

Solution 1:
${state.solution_1}

Solution 2:
${state.solution_2}

Please evaluate both solutions and provide scores and reasoning.
      `),
    ],
  });

  const {
    solution_1_score,
    solution_2_score,
    solution_1_reasoning,
    solution_2_reasoning,
  } = judgeResponse.structuredResponse;

  return {
    judge: {
      solution_1_score,
      solution_2_score,
      solution_1_reasoning,
      solution_2_reasoning,
    },
  };
};

const graph = new StateGraph(state)
  .addNode("solutionNode", solutionNode)
  .addNode("judge_node", judgeNode)
  .addEdge(START, "solutionNode")
  .addEdge("solutionNode", "judge_node")
  .addEdge("judge_node", END)
  .compile();

export default async function runGraph(problem: string) {
  const TIMEOUT_MS = 90_000; // 90 seconds max (allows time for rate-limit retries)

  const graphPromise = (graph as any).invoke({ problem });
  const timeoutPromise = new Promise((_, reject) =>
    setTimeout(
      () =>
        reject(
          new Error(
            "AI processing timed out. Please wait a moment and try again with a simpler prompt."
          )
        ),
      TIMEOUT_MS
    )
  );

  const result = await Promise.race([graphPromise, timeoutPromise]);
  return result;
}