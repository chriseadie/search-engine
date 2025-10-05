
export class SearchEngine {

    private index: any;
    private documents: Map<string, string>;
    private docCount: number;
    private uniqueWords: Set<string>;
    /**
     *
     */
    constructor() {
        this.index = {}
        this.documents = new Map<string, string>()
        this.docCount = 0;
        this.uniqueWords = new Set();
    }

    public get docs(){
        return this.documents
    }
    public set docs(docs){
        this.documents = docs;
    }

    public get indexData(){
        return this.index
    }
    public set indexData(data){
        this.index = data
    }

    public get documentCount(){
        return this.docCount;
    }
    public set documentCount(count){
        this.docCount = count
    }

    public set uniqueChars(unique:Array<string>){
        this.uniqueWords = new Set<string>(unique)
    }

    public addDocument(id: string, text: string) {
        this.documents.set(id, text);
        this.docCount++;

        const words = text.toLowerCase().match(/\w+/g);

        if (words == null)
            return;

        const termCounts: { [key: string]: number } = {};
        for (const word of words) {
            this.uniqueWords.add(word);
            termCounts[word] = (termCounts[word] || 0) + 1;
        }

        for (const [word, count] of Object.entries(termCounts)) {
            if (!this.index[word]) {
                this.index[word] = {}
            }
            this.index[word][id] = count;
        }
    }

    private static levenshtein(a: string, b: string) {
        const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));

        for (let i = 0; i <= a.length; i++) dp[i][0] = i;
        for (let j = 0; j <= b.length; j++) dp[0][j] = j;

        for (let i = 1; i <= a.length; i++) {
            for (let j = 1; j <= b.length; j++) {
                if (a[i - 1] === b[j - 1]) {
                    dp[i][j] = dp[i - 1][j - 1];
                } else {
                    dp[i][j] = 1 + Math.min(
                        dp[i - 1][j],    // deletion
                        dp[i][j - 1],    // insertion
                        dp[i - 1][j - 1] // substitution
                    );
                }
            }
        }
        return dp[a.length][b.length];
    }

    private findSimilarWords(queryWord: string, maxDistance: number = 3) {
        const matches = [];
        for (const word of this.uniqueWords) {
            const dist = SearchEngine.levenshtein(queryWord, word);
            if (dist <= maxDistance) {
                matches.push({ word, dist });
            }
        }
        return matches;
    }

    private inverseDocFreq(query: string) {
        const docsWithQuery = this.index[query] ? Object.keys(this.index[query]).length : 0;
        if (docsWithQuery === 0) return 0;
        return Math.log(this.docCount / docsWithQuery)
    }

    public search(query: string) {
        const words = query.toLowerCase().match(/\w+/g);
        if (!words) return [];

        const scores:{[key:string]:number} = {};

        for (const word of words) {
            let candidates = [];

            if (this.index[word]) {
                // exact match
                candidates = [{ word, dist: 0 }];
            } else {
                // fuzzy matches (up to 3 edits)
                candidates = this.findSimilarWords(word, 3);
            }

            for (const { word: candidate, dist } of candidates) {
                const idf = this.inverseDocFreq(candidate);

                for (const [docId, tf] of Object.entries(this.index[candidate] || {})) {
                    let score = tf * idf;

                    if (dist > 0) {
                        // Apply penalty: further distance = lower score
                        // e.g. distance 1 → 0.75x, distance 2 → 0.5x, distance 3 → 0.25x
                        score *= (1 - (dist * 0.25));
                    }

                    scores[docId] = (scores[docId] || 0) + score;
                }
            }
        }

        // Sort results by descending score
        return Object.entries(scores)
            .sort((a, b) => b[1] - a[1])
            .map(([docId, score]) => ({
                id: docId,
                text: this.documents.get(docId),
                score: score.toFixed(3)
            }));
    }
}


export default new SearchEngine();