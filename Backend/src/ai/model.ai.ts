import { ChatGoogle } from "@langchain/google";
import { ChatGroq } from "@langchain/groq";
import { ChatCohere } from "@langchain/cohere";
import config from "../config/config.js";
import dotenv from "dotenv";
dotenv.config();

export const geminiModel = new ChatGoogle({
  model: "gemini-3.5-flash-lite",
  apiKey: config.GEMINI_API_KEY,
  temperature: 0.2,
  maxOutputTokens: 1024,
});

export const groqModel = new ChatGroq({
  model: "openai/gpt-oss-120b",
  apiKey: config.GROQ_API_KEY,
  temperature: 0.4,
  maxTokens: 1024,
});

export const cohereModel = new ChatCohere({
  model: "command-r-08-2024",
  apiKey: config.COHERE_API_KEY,
  temperature: 0.4,
});
