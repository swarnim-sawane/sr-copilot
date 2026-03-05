import { createHash, randomUUID } from "crypto";
import { embedTexts } from "./llm.js";

const QDRANT_URL = process.env.QDRANT_URL || "http://localhost:6333";
const COLLECTION_NAME = process.env.QDRANT_COLLECTION || "sr_chunks";
const VECTOR_SIZE = 768; // nomic-embed-text dimension

let qdrantReachable: boolean | null = null; // null=unknown, false=unavailable, true=ok

function isConnectionError(err: any): boolean {
    return err?.cause?.code === 'ECONNREFUSED' ||
        err?.message?.includes('fetch failed') ||
        err?.message?.includes('ECONNREFUSED');
}

interface QdrantPoint {
    id: string;
    vector: number[];
    payload: {
        srnumber: string;
        source: string;
        text: string;
        textPreview: string;
        timestamp?: string;
        author?: string;
        messagetype?: string;
        messageIndex?: number;
    };
}

interface SearchResult {
    id: string;
    score: number;
    payload: QdrantPoint["payload"];
}

/**
 * Ensure the collection exists with proper configuration
 */
export async function ensureCollection(): Promise<void> {
    try {
        // Check if collection exists
        const checkResponse = await fetch(
            `${QDRANT_URL}/collections/${COLLECTION_NAME}`,
            { method: "GET" }
        );

        if (checkResponse.ok) {
            console.log(`[Vector] Collection ${COLLECTION_NAME} already exists`);
            return;
        }

        // Create collection
        const createResponse = await fetch(`${QDRANT_URL}/collections/${COLLECTION_NAME}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                vectors: {
                    size: VECTOR_SIZE,
                    distance: "Cosine",
                },
                optimizers_config: {
                    indexing_threshold: 10000,
                },
            }),
        });

        if (!createResponse.ok) {
            throw new Error(`Failed to create collection: ${createResponse.statusText}`);
        }

        // Create payload index for srnumber (for fast filtering)
        await fetch(
            `${QDRANT_URL}/collections/${COLLECTION_NAME}/index`,
            {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    field_name: "srnumber",
                    field_schema: "keyword",
                }),
            }
        );

        console.log(`[Vector] Created collection ${COLLECTION_NAME} with srnumber index`);
    } catch (error: any) {
        if (isConnectionError(error)) {
            if (qdrantReachable !== false) {
                qdrantReachable = false;
                console.warn(`[Vector] Qdrant not reachable at ${QDRANT_URL} — vector features disabled`);
            }
        } else {
            console.error("[Vector] Error ensuring collection:", error);
        }
        throw error;
    }
}

/**
 * Generate deterministic ID for a chunk
 */
function generateChunkId(
    srNumber: string,
    source: string,
    text: string,
    index?: number
): string {
    const content = `${srNumber}|${source}|${index ?? ""}|${text.substring(0, 100)}`;
    const hash = createHash("sha1").update(content).digest("hex");

    // Convert SHA-1 hash to UUID format (8-4-4-4-12)
    // Qdrant requires proper UUID format with dashes
    return `${hash.substring(0, 8)}-${hash.substring(8, 12)}-${hash.substring(12, 16)}-${hash.substring(16, 20)}-${hash.substring(20, 32)}`;
}
/**
 * Index an entire SR (problem + messages + resolution)
 */
export async function indexSR(srData: any): Promise<number> {
    try {
        await ensureCollection();

        const chunks: Array<{
            text: string;
            source: string;
            timestamp?: string;
            author?: string;
            messagetype?: string;
            messageIndex?: number;
        }> = [];

        // 1. Index problem description
        if (srData.problem_description && srData.problem_description.trim().length > 50) {
            chunks.push({
                text: srData.problem_description,
                source: "problem_description",
            });
        }

        // 2. Index resolution plan
        if (srData.resolution_plan && srData.resolution_plan.trim().length > 50) {
            chunks.push({
                text: srData.resolution_plan,
                source: "resolution_plan",
            });
        }

        // 3. Index resolution
        if (srData.resolution && srData.resolution.trim().length > 50) {
            chunks.push({
                text: srData.resolution,
                source: "resolution",
            });
        }

        // 4. Index messages (filter out system messages)
        if (srData.messages && Array.isArray(srData.messages)) {
            const technicalMessages = srData.messages.filter((msg: any) => {
                // Reuse your existing system message detection logic
                const content = (msg.content_text || "").toLowerCase();
                const author = (msg.author || "").toLowerCase();

                const systemPhrases = [
                    "automation performed",
                    "sr was being monitored",
                    "files have been requested",
                    "email alert sent",
                    "upload has been initiated",
                    "file was uploaded",
                    "generated by ai resolution",
                    "displayed for debugging",
                ];

                if (systemPhrases.some((phrase) => content.includes(phrase))) {
                    return false;
                }

                if (author === "unknown" || author === "na" || author === "") {
                    return false;
                }

                if (content.length < 50) {
                    return false;
                }

                return true;
            });

            technicalMessages.forEach((msg: any, idx: number) => {
                if (msg.content_text && msg.content_text.trim().length > 50) {
                    chunks.push({
                        text: msg.content_text,
                        source: "message",
                        timestamp: msg.timestamp,
                        author: msg.author,
                        messagetype: msg.message_type,
                        messageIndex: idx,
                    });
                }
            });
        }

        if (chunks.length === 0) {
            console.log(`[Vector] No content to index for SR ${srData.srnumber}`);
            return 0;
        }

        console.log(
            `[Vector] Indexing ${chunks.length} chunks for SR ${srData.srnumber}...`
        );

        // Generate embeddings in batch
        const texts = chunks.map((c) => c.text);
        const embeddings = await embedTexts(texts);

        // Build Qdrant points
        // Around line 215-230, replace with this safer version:
        const points: QdrantPoint[] = chunks.map((chunk, idx) => ({
            id: generateChunkId(
                srData.sr_number || srData.srnumber, // Handle both
                chunk.source,
                chunk.text,
                chunk.messageIndex
            ),
            vector: embeddings[idx],
            payload: {
                srnumber: srData.sr_number || srData.srnumber || "unknown",
                source: chunk.source || "unknown",
                text: chunk.text || "",
                textPreview: chunk.text?.substring(0, 200) || "",
                // Only include defined values
                ...(chunk.timestamp && { timestamp: chunk.timestamp }),
                ...(chunk.author && { author: chunk.author }),
                ...(chunk.messagetype && { messagetype: chunk.messagetype }),
                ...(chunk.messageIndex !== undefined && { messageIndex: chunk.messageIndex }),
            },
        }));


        // Upsert to Qdrant
        const upsertResponse = await fetch(
            `${QDRANT_URL}/collections/${COLLECTION_NAME}/points`,
            {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    points,
                }),
            }
        );

        if (!upsertResponse.ok) {
            // ✅ ADD THIS: Log the actual error from Qdrant
            const errorBody = await upsertResponse.text();
            console.error(`[Vector] Qdrant error response:`, errorBody);
            throw new Error(`Qdrant upsert failed: ${upsertResponse.statusText} - ${errorBody}`);
        }

        console.log(
            `[Vector] Successfully indexed ${points.length} chunks for SR ${srData.srnumber}`
        );
        return points.length;
    } catch (error: any) {
        if (isConnectionError(error)) {
            return 0; // silent — already warned in ensureCollection
        }
        console.error(`[Vector] Error indexing SR ${srData.srnumber}:`, error);
        throw error;
    }
}

// Add this helper function to backend/src/vector.ts

export async function checkSRIndexed(srNumber: string): Promise<boolean> {
    try {
        const collectionName = `sr_${srNumber.replace(/[^a-zA-Z0-9]/g, '_')}`;

        const response = await fetch(`${QDRANT_URL}/collections/${collectionName}`, {
            method: 'GET'
        });

        if (!response.ok) {
            return false;
        }

        const info = await response.json() as { result?: { points_count?: number } };

        // Check if collection has points
        return (info.result?.points_count ?? 0) > 0;

    } catch (error) {
        console.log(`[Vector] SR ${srNumber} not indexed:`, error);
        return false;
    }
}

/**
 * Search for relevant chunks within a specific SR
 */
export async function searchSRChunks(
    srNumber: string,
    queryVector: number[],
    topK: number = 10
): Promise<SearchResult[]> {
    try {
        const searchResponse = await fetch(
            `${QDRANT_URL}/collections/${COLLECTION_NAME}/points/search`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    vector: queryVector,
                    limit: topK,
                    filter: {
                        must: [
                            {
                                key: "srnumber",
                                match: {
                                    value: srNumber,
                                },
                            },
                        ],
                    },
                    with_payload: true,
                }),
            }
        );

        if (!searchResponse.ok) {
            throw new Error(`Qdrant search failed: ${searchResponse.statusText}`);
        }

        const data = await searchResponse.json() as { result?: SearchResult[] };
        const results: SearchResult[] = data.result || [];

        console.log(
            `[Vector] Found ${results.length} relevant chunks for SR ${srNumber}`
        );

        return results;
    } catch (error: any) {
        if (!isConnectionError(error)) {
            console.error(`[Vector] Search error for SR ${srNumber}:`, error);
        }
        return [];
    }
}

/**
 * Delete all chunks for a specific SR
 */
export async function deleteSRChunks(srNumber: string): Promise<void> {
    try {
        const deleteResponse = await fetch(
            `${QDRANT_URL}/collections/${COLLECTION_NAME}/points/delete`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    filter: {
                        must: [
                            {
                                key: "srnumber",
                                match: {
                                    value: srNumber,
                                },
                            },
                        ],
                    },
                }),
            }
        );

        if (!deleteResponse.ok) {
            throw new Error(`Qdrant delete failed: ${deleteResponse.statusText}`);
        }

        console.log(`[Vector] Deleted all chunks for SR ${srNumber}`);
    } catch (error) {
        console.error(`[Vector] Error deleting chunks for SR ${srNumber}:`, error);
    }
}
