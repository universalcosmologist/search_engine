import { createGroq } from '@ai-sdk/groq';
import { tavily } from '@tavily/core';
import { secrets } from './secrets.ts';

export const groq = createGroq({
  apiKey: secrets.groq,
});

export const groq_judge=createGroq({
  apiKey: secrets.groq_judge,
});

export const groq_grouper=createGroq({
  apiKey: secrets.groq_grouper,
});

export const groq_planner_2=createGroq({
  apiKey: secrets.groq_planner_2,
});

export const groq_grouper_2=createGroq({
  apiKey: secrets.groq_grouper_2,
});

export const groq_judge_2=createGroq({
  apiKey: secrets.groq_judge_2,
});

export const groq_2=createGroq({
  apiKey: secrets.groq_2,
});

export const tvly = tavily({ apiKey: secrets.tvly });