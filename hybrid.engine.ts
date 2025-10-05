import fs from 'node:fs';
import path from 'node:path'
import { Engine, SearchResponse } from "./interfaces.ts";
import { Buffer } from "node:buffer";
import { uuidv4 } from "./modules.ts";

export class HybridSearchEngine implements Engine {

    private folder: string;
    private docFile: string;
    private index: { [key: string]: any }
    private termFrequency: { [key: string]: any }
    private indexLimit: number;
    private docOffsets: { [key: string]: any }
    private docCount: number;
    private uniqueWords: Set<string>;
    private maxFuzzyDistance: number;

    constructor(directory: string = "index", indexLimit = 10000, maxFuzzyDistance: number = 3) {
        this.folder = directory;
        this.docFile = path.join(this.folder, "documents.jsonl");
        this.index = {};         // word -> { docId -> tf }
        this.termFrequency = {}; // word -> number of times searched
        this.indexLimit = indexLimit; // max terms in memory
        this.docOffsets = {};    // docId -> byte offset
        this.docCount = 0;
        this.uniqueWords = new Set<string>(); // vocabulary for fuzzy matching
        this.maxFuzzyDistance = maxFuzzyDistance;
    }

    public initialize() {
        if (!fs.existsSync(this.folder))
            fs.mkdirSync(this.folder);
        if (!fs.existsSync(this.docFile))
            fs.writeFileSync(this.docFile, "");

        this.rebuildOffsets();
    }

    public addDocumentWithId(id: string, text: string): boolean {
        const record = JSON.stringify({ id, text }) + "\n";
        const fd = fs.openSync(this.docFile, "a");
        const offset = fs.statSync(this.docFile).size;
        fs.writeSync(fd, record);
        fs.closeSync(fd);

        this.docOffsets[id] = offset;
        this.docCount++;
        // Optionally, build partial index for words already in cache
        const words = text.toLowerCase().match(/\w+/g) || [];
        words.forEach(w => this.uniqueWords.add(w));

        for (const word of words) {
            if (this.index[word]) {
                this.index[word][id] = (this.index[word][id] || 0) + 1;
            }
        }
        return true;
    }

    public addDocument(text: string): string {
        const id = uuidv4()
        const record = JSON.stringify({ id, text }) + "\n";
        const fd = fs.openSync(this.docFile, "a");
        const offset = fs.statSync(this.docFile).size;
        fs.writeSync(fd, record);
        fs.closeSync(fd);

        this.docOffsets[id] = offset;
        this.docCount++;
        // Optionally, build partial index for words already in cache
        const words = text.toLowerCase().match(/\w+/g) || [];
        words.forEach(w => this.uniqueWords.add(w));

        for (const word of words) {
            if (this.index[word]) {
                this.index[word][id] = (this.index[word][id] || 0) + 1;
            }
        }
        return id;
    }

    public search(query: string): Array<SearchResponse> {
        const words = query.toLowerCase().match(/\w+/g);
        if (!words) return [];

        const scores: { [key: string]: any } = {};

        for (const word of words) {
            let candidates = [];

            // Exact match first
            const exactPostings = this.getWordPostings(word);
            if (Object.keys(exactPostings).length > 0) {
                candidates.push({ postings: exactPostings, dist: 0 });
            } else {
                // Try fuzzy
                const fuzzyMatches = this.findSimilarWords(word);
                for (const { word: similarWord, dist } of fuzzyMatches) {
                    const postings = this.getWordPostings(similarWord);
                    if (Object.keys(postings).length > 0) {
                        candidates.push({ postings, dist });
                    }
                }
            }

            // Score documents
            for (const { postings, dist } of candidates) {
                for (const [docId, tf] of Object.entries(postings)) {
                    let score = tf;
                    if (dist > 0) score *= (1 - dist * 0.25); // fuzzy penalty
                    scores[docId] = (scores[docId] || 0) + score;
                }
            }
        }

        return Object.entries(scores)
            .sort((a, b) => b[1] - a[1])
            .map(([id, score]) => ({
                id,
                text: this.getDocument(id).text,
                score: score.toFixed(3)
            }));
    }

    private static levenshtein(a: string, b: string) {
        const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
        for (let i = 0; i <= a.length; i++) dp[i][0] = i;
        for (let j = 0; j <= b.length; j++) dp[0][j] = j;

        for (let i = 1; i <= a.length; i++) {
            for (let j = 1; j <= b.length; j++) {
                if (a[i - 1] === b[j - 1]) dp[i][j] = dp[i - 1][j - 1];
                else dp[i][j] = 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
            }
        }
        return dp[a.length][b.length];
    }

    private rebuildOffsets() {
        this.docOffsets = {};
        this.docCount = 0;
        this.uniqueWords = new Set();

        const fd = fs.openSync(this.docFile, "r");
        const stat = fs.fstatSync(fd);
        let position = 0;
        const chunkSize = 4096;
        const buffer = Buffer.alloc(chunkSize);
        let leftover = "";

        while (position < stat.size) {
            const bytesRead = fs.readSync(fd, buffer, 0, chunkSize, position);
            if (bytesRead === 0) break;

            const chunkStr = buffer.toString("utf8", 0, bytesRead);
            const textChunk = leftover + chunkStr;

            // fileOffset is the byte position in file where textChunk begins
            const leftoverBytes = Buffer.byteLength(leftover, "utf8");
            const fileOffset = position - leftoverBytes;

            const lines = textChunk.split("\n");
            leftover = lines.pop(); // last piece may be incomplete

            // runningByteOffset is number of bytes from fileOffset to the start of the current line
            let runningByteOffset = 0;
            for (const line of lines) {
                if (!line.trim()) {
                    // account for the line and its newline char
                    runningByteOffset += Buffer.byteLength(line, "utf8") + 1;
                    continue;
                }

                // compute the exact byte offset for this line
                const lineOffset = fileOffset + runningByteOffset;

                // store offset for doc id
                try {
                    const obj = JSON.parse(line);
                    this.docOffsets[obj.id] = lineOffset;
                    this.docCount++;

                    // update vocabulary
                    const words = obj.text.toLowerCase().match(/\w+/g) || [];
                    words.forEach(w => this.uniqueWords.add(w));
                } catch (err) {
                    // If a line is malformed for any reason, skip it (or log)
                    // console.warn("Malformed line during rebuildOffsets:", err);
                }

                // advance running offset by bytes in line + newline byte
                runningByteOffset += Buffer.byteLength(line, "utf8") + 1;
            }

            position += bytesRead;
        }

        // handle leftover (final line if file does not end with newline)
        if (leftover && leftover.trim()) {
            const finalOffset = stat.size - Buffer.byteLength(leftover, "utf8");
            try {
                const obj = JSON.parse(leftover);
                this.docOffsets[obj.id] = finalOffset;
                this.docCount++;

                const words = obj.text.toLowerCase().match(/\w+/g) || [];
                words.forEach(w => this.uniqueWords.add(w));
            } catch (err) {
                // console.warn("Malformed final leftover line:", err);
            }
        }

        fs.closeSync(fd);
    }

    private findSimilarWords(queryWord: string) {
        const matches = [];
        for (const word of this.uniqueWords) {
            const dist = HybridSearchEngine.levenshtein(queryWord, word);
            if (dist <= this.maxFuzzyDistance) {
                matches.push({ word, dist });
            }
        }
        return matches;
    }

    private getWordPostings(word: string) {
        this.termFrequency[word] = (this.termFrequency[word] || 0) + 1;

        if (this.index[word]) {
            return this.index[word];
        }

        // Load from disk
        const postings = this.loadWordFromDisk(word);

        // Cache it if we have space (or evict one if needed)
        if (Object.keys(postings).length > 0) {
            this.evictIfNeeded();
            this.index[word] = postings;
        }

        return postings;
    }

    private loadWordFromDisk(word: string) {
        const fd = fs.openSync(this.docFile, "r");
        const stat = fs.fstatSync(fd);
        let position = 0;
        const chunkSize = 4096;
        let buffer = Buffer.alloc(chunkSize);
        let leftover = "";
        const postings = {};

        while (position < stat.size) {
            const bytesRead = fs.readSync(fd, buffer, 0, chunkSize, position);
            const textChunk = leftover + buffer.toString("utf8", 0, bytesRead);
            const lines = textChunk.split("\n");

            leftover = lines.pop() ?? "";
            for (const line of lines) {
                if (!line.trim()) continue;
                const doc = JSON.parse(line);
                const words = doc.text.toLowerCase().match(/\w+/g) || [];

                let tf = 0;
                for (const w of words) {
                    if (w === word) tf++;
                }
                if (tf > 0) postings[doc.id] = tf;
            }

            position += bytesRead;
        }
        fs.closeSync(fd);
        return postings;
    }

    private evictIfNeeded() {
        const currentSize = Object.keys(this.index).length;
        if (currentSize < this.indexLimit) return;

        // Find least frequently used term
        let leastUsed = null;
        let minFreq = Infinity;
        for (const term in this.termFrequency) {
            if (this.index[term] && this.termFrequency[term] < minFreq) {
                minFreq = this.termFrequency[term];
                leastUsed = term;
            }
        }
        if (leastUsed) {
            delete this.index[leastUsed];
        }
    }

    private getDocument(id: string) {
        const offset = this.docOffsets[id];
        if (offset === undefined) return null;

        const fd = fs.openSync(this.docFile, "r");
        const chunkSize = 4096;
        const buf = Buffer.alloc(chunkSize);

        let readPos = offset;
        let collected = "";
        let bytesRead = 0;

        while (true) {
            bytesRead = fs.readSync(fd, buf, 0, chunkSize, readPos);
            if (bytesRead === 0) break;
            const s = buf.toString("utf8", 0, bytesRead);
            collected += s;

            const nl = collected.indexOf("\n");
            if (nl !== -1) {
                collected = collected.slice(0, nl);
                break;
            }
            readPos += bytesRead;
        }

        fs.closeSync(fd);

        try {
            return JSON.parse(collected);
        } catch (err) {
            // fallback: if JSON parse fails, return null (or handle logging)
            return null;
        }
    }
}