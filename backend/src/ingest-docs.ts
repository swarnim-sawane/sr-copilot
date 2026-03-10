/**
 * One-time script to ingest Oracle VB/VBS documentation into Qdrant.
 * Run manually: npx tsx src/ingest-docs.ts
 */
import { embedTexts } from './llm.js';
import fs from 'fs';
import path from 'path';

const QDRANT_URL = process.env.QDRANT_URL || 'http://localhost:6333';
const DOCS_COLLECTION = 'oracle_product_docs';
const VECTOR_SIZE = 768;
const CHUNK_SIZE = 400;    // words per chunk
const CHUNK_OVERLAP = 50;  // word overlap between chunks

interface DocChunk {
    text: string;
    title: string;
    source_url: string;
    product: 'visual_builder' | 'vbs';
    section: string;
}

// Sliding window chunker
function chunkText(text: string, title: string, sourceUrl: string, product: 'visual_builder' | 'vbs'): DocChunk[] {
    const words = text.split(/\s+/).filter(w => w.length > 0);
    const chunks: DocChunk[] = [];

    for (let i = 0; i < words.length; i += CHUNK_SIZE - CHUNK_OVERLAP) {
        const chunkWords = words.slice(i, i + CHUNK_SIZE);
        if (chunkWords.length < 50) break; // skip tiny trailing chunks

        chunks.push({
            text: chunkWords.join(' '),
            title,
            source_url: sourceUrl,
            product,
            section: `chunk_${Math.floor(i / (CHUNK_SIZE - CHUNK_OVERLAP))}`
        });

        if (i + CHUNK_SIZE >= words.length) break;
    }

    return chunks;
}

async function extractTextFromFile(filePath: string): Promise<string> {
    if (filePath.endsWith('.pdf')) {
        const buffer = fs.readFileSync(filePath);
        const { default: pdfParse } = await import('pdf-parse/lib/pdf-parse.js' as any);
        const data = await pdfParse(buffer);
        return data.text;
    }
    return fs.readFileSync(filePath, 'utf-8');
}

async function ensureDocsCollection() {
    const check = await fetch(`${QDRANT_URL}/collections/${DOCS_COLLECTION}`);
    if (check.ok) {
        console.log(`Collection ${DOCS_COLLECTION} already exists`);
        return;
    }

    const create = await fetch(`${QDRANT_URL}/collections/${DOCS_COLLECTION}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            vectors: { size: VECTOR_SIZE, distance: 'Cosine' }
        })
    });

    if (!create.ok) throw new Error(`Failed to create collection: ${create.statusText}`);

    // Create payload index for product field
    await fetch(`${QDRANT_URL}/collections/${DOCS_COLLECTION}/index`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ field_name: 'product', field_schema: 'keyword' })
    });

    console.log(`Created collection ${DOCS_COLLECTION}`);
}

export async function ingestDocuments(
    documents: Array<{ text: string; title: string; url: string; product: 'visual_builder' | 'vbs' }>
) {
    await ensureDocsCollection();

    const allChunks: DocChunk[] = [];
    for (const doc of documents) {
        const chunks = chunkText(doc.text, doc.title, doc.url, doc.product);
        allChunks.push(...chunks);
        console.log(`Chunked "${doc.title}" -> ${chunks.length} chunks`);
    }

    // Batch embed and upsert in groups of 50
    const BATCH_SIZE = 50;
    let totalIngested = 0;

    for (let i = 0; i < allChunks.length; i += BATCH_SIZE) {
        const batch = allChunks.slice(i, i + BATCH_SIZE);
        console.log(`Embedding chunks ${i + 1}–${Math.min(i + BATCH_SIZE, allChunks.length)} of ${allChunks.length}...`);
        const texts = batch.map(c => c.text);
        const embeddings = await embedTexts(texts);

        const points = batch.map((chunk, idx) => ({
            id: i + idx,
            vector: embeddings[idx],
            payload: chunk
        }));

        const upsert = await fetch(`${QDRANT_URL}/collections/${DOCS_COLLECTION}/points`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ points })
        });

        if (!upsert.ok) {
            console.error(`Batch ${i} failed:`, await upsert.text());
        } else {
            totalIngested += batch.length;
            console.log(`Ingested ${totalIngested}/${allChunks.length} chunks`);
        }
    }

    console.log(`Done. Total: ${totalIngested} chunks in ${DOCS_COLLECTION}`);
    return totalIngested;
}

// CLI entry point: place .txt/.md/.pdf files in ./docs/ and run this script
const docsDir = path.resolve('./docs');

if (!fs.existsSync(docsDir)) {
    console.error('Create a /docs folder with your Oracle VB/VBS .txt/.md/.pdf files');
    process.exit(1);
}

const files = fs.readdirSync(docsDir)
    .filter(f => f.endsWith('.txt') || f.endsWith('.md') || f.endsWith('.pdf'));
if (files.length === 0) {
    console.error('No .txt, .md, or .pdf files found in /docs');
    process.exit(1);
}

console.log(`Found ${files.length} documents to ingest`);

const documents: Array<{ text: string; title: string; url: string; product: 'visual_builder' | 'vbs' }> = [];
for (const f of files) {
    const filePath = path.join(docsDir, f);
    const stats = fs.statSync(filePath);
    console.log(`Processing ${f} (${(stats.size / 1024 / 1024).toFixed(1)}MB)...`);
    const text = await extractTextFromFile(filePath);
    const isVBS = f.toLowerCase().includes('visual-builder-studio') || f.toLowerCase().includes('vbcs');
    documents.push({
        text,
        title: f.replace(/\.(txt|md|pdf)$/, ''),
        url: `local://${f}`,
        product: isVBS ? 'vbs' : 'visual_builder'
    });
}

ingestDocuments(documents)
    .then(count => console.log(`Ingested ${count} total chunks`))
    .catch(console.error);
