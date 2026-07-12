import { pipeline, env } from '@xenova/transformers';
import dbRaw from './shell-embeddings-db.json';

// Disable trying to fetch local model binaries from WebView root folder
env.allowLocalModels = false;

export interface CommandDefinition {
  keywords: string[];
  cmd: string;
  desc: string;
  embedding: number[];
  params?: Array<{ placeholder: string; desc: string }>;
  exampleOutput?: string;
}

const db = dbRaw as CommandDefinition[];

let extractorInstance: any = null;

// Initialize or get the cached local pipeline
export async function getExtractor() {
  if (extractorInstance) return extractorInstance;
  extractorInstance = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
  return extractorInstance;
}

// Compute cosine similarity between two vectors
function cosineSimilarity(vecA: number[], vecB: number[]): number {
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

export async function semanticSearchCommands(prompt: string): Promise<{ 
  cmd: string; 
  desc: string; 
  similarity: number;
  params?: Array<{ placeholder: string; desc: string }>;
  exampleOutput?: string;
} | null> {
  try {
    const extractor = await getExtractor();
    const cleanPrompt = prompt.toLowerCase().trim();
    
    // Generate prompt embedding (mean-pooled, normalized)
    const output = await extractor(cleanPrompt, { pooling: 'mean', normalize: true });
    const promptVector = Array.from(output.data) as number[];

    let bestMatch: CommandDefinition | null = null;
    let maxSim = -1;

    for (const item of db) {
      const sim = cosineSimilarity(promptVector, item.embedding);
      if (sim > maxSim) {
        maxSim = sim;
        bestMatch = item;
      }
    }

    if (bestMatch && maxSim >= 0.58) {
      return {
        cmd: bestMatch.cmd,
        desc: bestMatch.desc,
        similarity: maxSim,
        params: bestMatch.params,
        exampleOutput: bestMatch.exampleOutput
      };
    }
  } catch (error) {
    console.error("Local semantic search failed:", error);
  }
  return null;
}
