/**
 * Embedding (search) models can't answer a chat turn (rule 133). Ollama's nomic-embed-text is pulled for vault
 * search (rule 67) and Fleet → Setup's "Add a model" registered it as a chat engine ("Local (nomic-embed-text)"),
 * so the Hub offered it as something to talk to. One test for every list of chat models. Pure; no imports.
 */
export const EMBEDDING_MODEL_RE = /embed|bge-|(^|[/:-])e5-|gte-|minilm|mpnet|paraphrase|relace-search|^voyageai\//i;

export function isEmbeddingModel(model?: string | null): boolean {
  return !!model && EMBEDDING_MODEL_RE.test(model);
}
